// Timed styles: an object's style changing over the clip, and how a change looks.
//
// A mask made from an object (editor.js) may carry keys: [{t, w, x, y}], sorted by t, the first at 0. w is a
// world index (-1: as filmed); x, y are where the change starts (frame fractions; null: the object's middle).
// Without keys the mask has region.world for the whole clip.
//
// A change spreads over the object like an infection: from where it starts, its front ragged with noise,
// in SPREAD_S seconds. It does not stop at the object's edge: thin tendrils reach a little way into what is
// around it, whatever style it is in. Going back to as filmed heals the same way, from where it starts.

export const SPREAD_S = 1.6;

export function keyIndex(r, t) {
  const ks = r && r.keys; if (!ks) return -1;
  let i = -1;
  for (let j = 0; j < ks.length; j++) if (ks[j].t <= t + 1e-4) i = j;
  return i;
}
export function styleAt(r, t) { const i = keyIndex(r, t); return i < 0 ? r.world : r.keys[i].w; }
// the change under way at t: {f: 0..1, from, to, key}, or null. Paused, a change shows done, except one just
// made (anim: {key, f}), which spreads by the clock
export function changeAt(r, t, anim = null, paused = false) {
  const i = keyIndex(r, t); if (i < 1) return null;
  const key = r.keys[i], from = r.keys[i - 1].w;
  if (from === key.w) return null;
  if (paused && !(anim && anim.key === key)) return null;
  const f = anim && anim.key === key ? anim.f : (t - key.t) / SPREAD_S;
  return f >= 0 && f < 1 ? { f, from, to: key.w, key } : null;
}
// keys with one more change: at t (replacing any within 0.2 s of it), w from (x, y). A key that changes
// nothing is dropped; with only the first left, null and the style for the whole clip.
export function withKey(keys, base, t, w, x = null, y = null) {
  const ks = (keys ? keys : [{ t: 0, w: base, x: null, y: null }]).filter((k) => Math.abs(k.t - t) > 0.2 || (k.t === 0 && t > 0.2));
  if (t <= 0.2) ks.splice(0, ks[0] && ks[0].t === 0 ? 1 : 0, { t: 0, w, x: null, y: null });
  else ks.push({ t, w, x, y });
  ks.sort((a, b) => a.t - b.t);
  const out = ks.filter((k, i) => i === 0 || k.w !== ks[i - 1].w);
  return out;
}

// ------------------------------------------------------------------ the look
const RAG = 0.035, BLEED = 0.045, EDGE = 5;      // (fractions of the frame's width; EDGE in px)

function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rand(seed) { let a = seed || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// smooth value noise in a w x h box, about -1..1: a few grid sizes (px) added up
function noise(w, h, seed, cells) {
  const out = new Float32Array(w * h), rnd = rand(seed);
  let tot = 0;
  for (const c of cells) {
    const gw = Math.ceil(w / c) + 2, gh = Math.ceil(h / c) + 2, g = new Float32Array(gw * gh);
    for (let i = 0; i < g.length; i++) g[i] = rnd() * 2 - 1;
    const amp = Math.sqrt(c); tot += amp;
    for (let y = 0; y < h; y++) {
      const fy = y / c, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < w; x++) {
        const fx = x / c, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx), o = iy * gw + ix;
        const a = g[o] + (g[o + 1] - g[o]) * sx, b = g[o + gw] + (g[o + gw + 1] - g[o + gw]) * sx;
        out[y * w + x] += amp * (a + (b - a) * sy);
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot * 0.5;
  return out;
}
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export class Infection {
  constructor() { this.byKey = new Map(); }
  drop(k) { this.byKey.delete(k); }
  clear() { this.byKey.clear(); }
  // the mask's look without a change under way: its own pixels and the tendrils around it (rebuilt when the
  // mask changed). Returns the fields; .base is the texture (one byte a frame pixel).
  fields(k, m, changed) {
    let F = this.byKey.get(k);
    if (F && !changed && F.w === m.w && F.h === m.h) return F;
    const W = m.w, H = m.h, d = m.ctx.getImageData(0, 0, W, H).data, a = new Uint8Array(W * H);
    let x0 = W, y0 = H, x1 = -1, y1 = -1, sx = 0, sy = 0, n = 0;
    for (let i = 0, y = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      const v = d[4 * i]; a[i] = v;
      if (v > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; sx += x; sy += y; n++; }
    }
    const B = Math.ceil(BLEED * W) + 3;
    F = { w: W, h: H, a, base: new Uint8Array(W * H), cur: new Uint8Array(W * H), prev: new Uint8Array(W * H), fronts: new WeakMap(), shown: null };
    if (!n) { F.box = [0, 0, 0, 0]; F.mid = [0.5, 0.5]; this.byKey.set(k, F); return F; }
    x0 = Math.max(0, x0 - B); y0 = Math.max(0, y0 - B); x1 = Math.min(W - 1, x1 + B); y1 = Math.min(H - 1, y1 + B);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    // distance outside the object (a two-pass chamfer, px)
    const dist = new Float32Array(bw * bh).fill(1e9);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (a[(y + y0) * W + x + x0] > 127) dist[y * bw + x] = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = y * bw + x; let v = dist[i];
      if (x > 0) v = Math.min(v, dist[i - 1] + 1);
      if (y > 0) { v = Math.min(v, dist[i - bw] + 1); if (x > 0) v = Math.min(v, dist[i - bw - 1] + 1.414); if (x < bw - 1) v = Math.min(v, dist[i - bw + 1] + 1.414); }
      dist[i] = v;
    }
    for (let y = bh - 1; y >= 0; y--) for (let x = bw - 1; x >= 0; x--) {
      const i = y * bw + x; let v = dist[i];
      if (x < bw - 1) v = Math.min(v, dist[i + 1] + 1);
      if (y < bh - 1) { v = Math.min(v, dist[i + bw] + 1); if (x < bw - 1) v = Math.min(v, dist[i + bw + 1] + 1.414); if (x > 0) v = Math.min(v, dist[i + bw - 1] + 1.414); }
      dist[i] = v;
    }
    // tendrils: thin veins (where a fine noise crosses 0) reaching out by a coarse noise's amount
    const seed = hash(k), fine = noise(bw, bh, seed, [8, 4]), coarse = noise(bw, bh, seed + 1, [40, 16]);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = y * bw + x, o = (y + y0) * W + x + x0;
      if (dist[i] === 0) { F.base[o] = a[o]; continue; }
      const ridge = Math.max(0, 1 - Math.abs(fine[i]) / 0.9) ** 1.5;
      const reach = BLEED * W * Math.min(1, Math.max(0.1, 0.6 + 0.4 * coarse[i])) * (0.3 + 0.7 * ridge);
      F.base[o] = Math.max(a[o], Math.round(255 * smooth((reach - dist[i]) / 2)));
    }
    // the object's middle: its pixel nearest its centroid
    const cx = sx / n, cy = sy / n; let best = 1e18, mx = cx, my = cy;
    for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) {
      if (a[y * W + x] <= 127) continue;
      const e = (x - cx) ** 2 + (y - cy) ** 2; if (e < best) { best = e; mx = x; my = y; }
    }
    Object.assign(F, { box: [x0, y0, bw, bh], dist, mid: [mx / W, my / H], seed });
    this.byKey.set(k, F);
    return F;
  }
  // a change under way: .cur, what the new style covers; .prev, what the old one still covers
  change(F, ch) {
    const [x0, y0, bw, bh] = F.box, W = F.w;
    let fr = F.fronts.get(ch.key);
    if (!fr) {                                     // when the front reaches each pixel: from where it starts, ragged
      const ox = (ch.key.x != null ? ch.key.x : F.mid[0]) * W - x0, oy = (ch.key.y != null ? ch.key.y : F.mid[1]) * F.h - y0;
      const nz = noise(bw, bh, F.seed + 7 + Math.round(ch.key.t * 100), [36, 14, 6]), t = new Float32Array(bw * bh);
      let max = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const i = y * bw + x;
        t[i] = Math.hypot(x - ox, y - oy) + RAG * W * nz[i] + 2.5 * F.dist[i];
        if (F.base[(y + y0) * W + x + x0] > 0 && t[i] > max) max = t[i];
      }
      fr = { t, max: max + 2 * EDGE };
      F.fronts.set(ch.key, fr);
    }
    const R = smooth(ch.f) * fr.max, heal = ch.to < 0;
    F.cur.fill(0); F.prev.fill(0);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = y * bw + x, o = (y + y0) * W + x + x0, b = F.base[o];
      if (!b) continue;
      const c = smooth((R - fr.t[i]) / EDGE);
      F.cur[o] = Math.round(b * c);
      F.prev[o] = heal ? Math.round(b * (1 - c)) : b;
    }
    return F;
  }
}
