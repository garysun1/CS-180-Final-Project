// The style bank: styles that belong to no scene (flat artworks and materials, made once offline by
// scripts/make_bank.py), so every scene and every uploaded video gets them, with no server.
//
// A bank texture is first stretched over the frame as it is. Once the empty scene is known it is baked:
// the texture is lit by the scene's own light and shade (the empty scene's brightness over its local
// average), so the court lines, logos and shadows of the scene show through the new material instead of
// being covered by it.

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
    return { styles };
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
