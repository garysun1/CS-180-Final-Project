// The style bank: styles that belong to no scene (flat artworks and materials, made once offline by
// scripts/make_bank.py), so every scene and every uploaded video gets them, with no server.
//
// A bank texture is first stretched over the frame as it is. Once the empty scene is known it is baked:
// the texture is lit by the scene's own light and shade (the empty scene's brightness over its local
// average), so the court lines, logos and shadows of the scene show through the new material instead of
// being covered by it.
//
// The style map places the styles on a plane (by how they look: geometric to organic, calm to loud).
// A point on it mixes the nearest styles, weighted by distance, in one of two ways:
//   fade     a linear mix of the pixels (a crossfade: both styles show through each other)
//   patches  each pixel takes one style, chosen by a smooth noise field whose levels are spread evenly,
//            so a style's share of the area is exactly its weight: pieces of each style, like a collage

export async function loadBank(url = 'bank/bank.json') {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const meta = await r.json();
    const base = url.replace(/[^/]*$/, '');
    const styles = await Promise.all(meta.styles.map(async (s) => {
      const b = await (await fetch(base + s.file)).blob();
      return { ...s, img: await createImageBitmap(b) };
    }));
    return { axes: meta.axes, styles };
  } catch { return null; }
}

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

// the texture stretched over a w x h frame, as pixels
export function rawPixels(img, w, h) {
  const c = canvasOf(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  return x.getImageData(0, 0, w, h);
}

// The empty scene's shading: its brightness over its local average (about a fiftieth of the frame), so
// edges, lines and shadows read about 1 and a flat area reads 1. One per scene; shared by every style.
export function sceneShading(plate) {
  const { width: w, height: h } = plate;
  const c = canvasOf(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.putImageData(plate, 0, 0);
  const b = canvasOf(w, h), bx = b.getContext('2d', { willReadFrequently: true });
  bx.filter = `blur(${Math.max(3, Math.round(w / 60))}px)`;
  bx.drawImage(c, 0, 0);
  const p = plate.data, q = bx.getImageData(0, 0, w, h).data;
  const s = new Float32Array(w * h);
  for (let i = 0, j = 0; j < s.length; i += 4, j++) {
    const y = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    const m = 0.299 * q[i] + 0.587 * q[i + 1] + 0.114 * q[i + 2];
    s[j] = (y + 12) / (m + 12);
  }
  return { w, h, s };
}

// a texture lit by the scene: keep (0..1) is how much of the scene's shading it takes on
export function bake(img, shading, keep = 0.85) {
  const { w, h, s } = shading;
  const out = rawPixels(img, w, h), d = out.data;
  for (let i = 0, j = 0; j < s.length; i += 4, j++) {
    const f = Math.pow(s[j], keep);
    d[i] = Math.min(255, d[i] * f); d[i + 1] = Math.min(255, d[i + 1] * f); d[i + 2] = Math.min(255, d[i + 2] * f);
  }
  return out;
}

// the styles nearest (x, y) and their weights (inverse square distance, summing to 1); a point on a style
// is that style alone
export function mixWeights(styles, x, y, k = 3) {
  const d = styles.map((s, i) => ({ i, d: Math.hypot(s.x - x, s.y - y) })).sort((a, b) => a.d - b.d).slice(0, k);
  if (d[0].d < 1e-3) return [{ i: d[0].i, w: 1 }];
  const ws = d.map((e) => ({ i: e.i, w: 1 / (e.d * e.d) }));
  const t = ws.reduce((a, e) => a + e.w, 0);
  return ws.map((e) => ({ i: e.i, w: e.w / t })).filter((e) => e.w > 0.02);
}

// A smooth noise field over the frame with its levels spread evenly (each value in 0..1 covers the same
// share of pixels), at a quarter of the frame size. Seeded, so a mix looks the same every time.
export function evenNoise(w, h, seed = 7) {
  const gw = Math.max(8, Math.round(w / 4)), gh = Math.max(8, Math.round(h / 4));
  let r = seed >>> 0 || 1;
  const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n = new Float32Array(gw * gh);
  for (const [cells, amp] of [[5, 1], [11, 0.5], [23, 0.25]]) {   // three octaves of smooth value noise
    const cw = cells + 1, ch = Math.ceil(cells * gh / gw) + 1, g = new Float32Array(cw * ch).map(rnd);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const fx = x / gw * cells, fy = y / gw * cells, ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const at = (a, b) => g[Math.min(ch - 1, iy + b) * cw + Math.min(cw - 1, ix + a)];
      n[y * gw + x] += amp * ((at(0, 0) * (1 - sx) + at(1, 0) * sx) * (1 - sy) + (at(0, 1) * (1 - sx) + at(1, 1) * sx) * sy);
    }
  }
  const order = Array.from(n.keys()).sort((a, b) => n[a] - n[b]);
  const even = new Float32Array(n.length);
  order.forEach((k, rank) => { even[k] = (rank + 0.5) / n.length; });
  return { gw, gh, v: even };
}

// Mix the weighted styles' pixels (ImageData, all w x h) into out (ImageData)
export function mix(out, layers, mode, noise) {
  const d = out.data, n = d.length / 4, w = out.width, h = out.height;
  if (layers.length === 1) { d.set(layers[0].px.data); return out; }
  if (mode === 'fade') {
    d.fill(0);
    for (const { px, w: wt } of layers) { const s = px.data; for (let i = 0; i < d.length; i++) d[i] += s[i] * wt; }
    for (let i = 3; i < d.length; i += 4) d[i] = 255;
    return out;
  }
  // patches: a pixel takes the layer whose band of the cumulative weights its noise level falls in
  const cut = []; let c = 0;
  for (const l of layers) { c += l.w; cut.push(c); }
  const { gw, gh, v } = noise;                       // (sampled bilinearly, so patch edges are smooth curves)
  for (let y = 0, j = 0; y < h; y++) {
    const fy = Math.min(gh - 1.001, Math.max(0, (y + 0.5) * gh / h - 0.5)), iy = Math.floor(fy), ty = fy - iy;
    const r0 = iy * gw, r1 = r0 + gw;
    for (let x = 0; x < w; x++, j++) {
      const fx = Math.min(gw - 1.001, Math.max(0, (x + 0.5) * gw / w - 0.5)), ix = Math.floor(fx), tx = fx - ix;
      const t = (v[r0 + ix] * (1 - tx) + v[r0 + ix + 1] * tx) * (1 - ty) + (v[r1 + ix] * (1 - tx) + v[r1 + ix + 1] * tx) * ty;
      let k = 0; while (k < cut.length - 1 && t > cut[k]) k++;
      const s = layers[k].px.data, i = 4 * j;
      d[i] = s[i]; d[i + 1] = s[i + 1]; d[i + 2] = s[i + 2]; d[i + 3] = 255;
    }
  }
  return out;
}

// mix worlds are named by where they are on the map, so a saved mask can rebuild its mix
export const mixName = (x, y, mode) => `mix:${x.toFixed(3)},${y.toFixed(3)}:${mode}`;
export function parseMix(name) {
  const m = /^mix:([\d.]+),([\d.]+):(fade|patches)$/.exec(name || '');
  return m ? { x: +m[1], y: +m[2], mode: m[3] } : null;
}
