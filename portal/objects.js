// Objects: the things that move through a fixed-camera clip, found once per clip and followed frame by frame.
//
// One pass over the whole clip, in the browser, right after it loads (the Prepare pass):
//   1. Find: a pixel is moving if its colour differs enough from the empty scene (background subtraction;
//      brightness counts less, so shadows mostly stay out). Any kind of thing that moves is found.
//   2. Group: small specks removed, bodies filled in (morphology), then connected blobs on a coarse grid.
//   3. Track (SORT, Bewley et al. 2016): each track predicts its box with a constant-velocity Kalman filter,
//      predictions and blobs are paired by box overlap (Hungarian assignment), a track that misses keeps
//      its id on its prediction for up to MAX_AGE, and two tracks that run into one blob split it along
//      their predicted boxes.
//   4. Filter: tracks shorter than MIN_LIFE or smaller than MIN_FRAC are noise (leaves, flicker).
//   5. Store: per frame, which object each grid cell belongs to (run-length coded), and per object its time
//      on screen, boxes and a thumbnail. Preview and Export both read this, so an export matches the preview.
// Optionally a detector (MediaPipe EfficientDet-Lite0, COCO classes) names each object from its best frame
// ("Car 2"); the pixels always come from step 1, so unnamed kinds of things still work.

export const GW = 160;                  // the grid objects live on (columns; rows follow the frame's aspect)
export const DW = 320;                  // the mask's width (the live mask in app.js has the same size)
export const MAX_AGE = 0.5;             // s a track coasts on its prediction before it ends
export const MIN_LIFE = 0.5;            // s on screen to count as an object
export const MIN_FRAC = 0.002;          // of the frame, its largest size, to count as an object
export const MAX_BLOB = 0.4;            // a blob bigger than this share of the frame is a lighting change
export const MAX_LISTED = 50;           // objects shown in the list (the longest on screen)
export const NOISE = 255;                      // grid label: moving, but not a kept object (still crosses by itself)
const MAX_OBJECTS = 254;                 // labels 1..254

// ------------------------------------------------------------------ 1-2. masks and blobs
// Separable square min (op 0, erode) / max (op 1, dilate) filter of radius r on 0/1 bytes, the window
// clipped at the image's edges. Running counts of ones, so the cost does not grow with r.
export function morph(src, w, h, r, op) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const pass = (a, b, n, m, stride, step) => {     // n lines of m pixels; pixel k of line l at l*stride + k*step
    for (let l = 0; l < n; l++) {
      const o = l * stride;
      let c = 0;
      for (let k = 0; k < Math.min(r, m); k++) c += a[o + k * step];
      for (let k = 0; k < m; k++) {
        if (k + r < m) c += a[o + (k + r) * step];
        if (k - r - 1 >= 0) c -= a[o + (k - r - 1) * step];
        const len = Math.min(m - 1, k + r) - Math.max(0, k - r) + 1;
        b[o + k * step] = op ? (c > 0 ? 1 : 0) : (c === len ? 1 : 0);
      }
    }
  };
  pass(src, tmp, h, w, w, 1);
  pass(tmp, out, w, h, 1, w);
  return out;
}
// The moving pixels of frame f (RGBA bytes) against the empty scene p (same size), exposure gain g: 0/1.
export function diffMask(f, p, w, h, g = 1) {
  let bin = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    const r = f[j] - g * p[j], gg = f[j + 1] - g * p[j + 1], b = f[j + 2] - g * p[j + 2];
    const dy = 0.5 * (0.299 * r + 0.587 * gg + 0.114 * b), dcb = 1.6 * (-0.169 * r - 0.331 * gg + 0.5 * b), dcr = 1.6 * (0.5 * r - 0.419 * gg - 0.081 * b);
    bin[i] = dy * dy + dcb * dcb + dcr * dcr > 256 ? 1 : 0;      // brightness down-weighted: shadows stay out
  }
  bin = morph(morph(bin, w, h, 1, 0), w, h, 1, 1);                 // open: drop speckle
  bin = morph(morph(bin, w, h, 3, 1), w, h, 3, 0);                 // close: fill bodies
  return bin;
}
// Exposure: the ratio of frame to empty scene over pixels nothing covers (m: the last mask, or null).
export function exposureGain(f, p, w, h, m) {
  let a = 0, b = 0;
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
    const i = y * w + x;
    if (m && m[i] > 0.2) continue;
    a += f[4 * i] + f[4 * i + 1] + f[4 * i + 2]; b += p[4 * i] + p[4 * i + 1] + p[4 * i + 2];
  }
  return b > 0 ? Math.min(1.4, Math.max(0.7, a / b)) : 1;
}
export const gridRows = (mw, mh) => Math.round(GW * mh / mw);
// Connected blobs of a mask (values > 0.5 are moving) on the GW grid: {cells, cnt, cx, cy, fx, fy, box, hw}
// in frame fractions (fx, fy: the middle of its bottom row, where it stands).
export function blobsOf(data, mw, mh) {
  const GH = gridRows(mw, mh), grid = new Uint8Array(GW * GH);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    grid[y * GW + x] = data[Math.floor((y + 0.5) * mh / GH) * mw + Math.floor((x + 0.5) * mw / GW)] > 0.5 ? 1 : 0;
  }
  return labelGrid(grid, GH, (v) => v === 1);
}
// Blobs of the cells of a grid where keep(value); min: the smallest blob kept, in cells.
export function labelGrid(grid, GH, keep, min = 12) {
  const lab = new Int32Array(GW * GH), blobs = [], stack = [];
  let nl = 0;
  for (let i = 0; i < grid.length; i++) {
    if (!keep(grid[i]) || lab[i]) continue;
    nl++; lab[i] = nl; stack.push(i);
    const cells = [];
    while (stack.length) {
      const j = stack.pop(), x = j % GW;
      cells.push(j);
      for (const k of [j - 1, j + 1, j - GW, j + GW]) {
        if (k < 0 || k >= grid.length || lab[k] || !keep(grid[k])) continue;
        if ((k === j - 1 && x === 0) || (k === j + 1 && x === GW - 1)) continue;
        lab[k] = nl; stack.push(k);
      }
    }
    if (cells.length >= min) blobs.push(blobOf(cells, GH));
  }
  return blobs;
}
export function blobOf(cells, GH) {
  let sx = 0, sy = 0, minx = GW, maxx = 0, miny = GH, maxy = 0;
  for (const j of cells) {
    const x = j % GW, y = (j / GW) | 0;
    sx += x; sy += y;
    if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
  }
  const cnt = cells.length;
  const feetXs = cells.filter((j) => ((j / GW) | 0) >= maxy - 1).map((j) => j % GW).sort((a, b) => a - b);
  return { cells, cnt, cx: (sx / cnt + 0.5) / GW, cy: (sy / cnt + 0.5) / GH,
           fx: (feetXs[feetXs.length >> 1] + 0.5) / GW, fy: (maxy + 1) / GH,
           box: [minx / GW, miny / GH, (maxx + 1) / GW, (maxy + 1) / GH], hw: (maxy - miny + 1) / (maxx - minx + 1) };
}

// ------------------------------------------------------------------ 3. tracking (SORT)
export function iou(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const i = ix * iy, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
}
// Minimum-cost assignment (Hungarian / Kuhn-Munkres, O(n^3)) of a rows x cols cost matrix; returns, per
// row, its column or -1. Rectangular matrices are padded with a cost no real pair reaches.
export function hungarian(cost) {
  const n = cost.length, m = n ? cost[0].length : 0;
  if (!n || !m) return new Array(n).fill(-1);
  const N = Math.max(n, m), BIG = 1e9, INF = Infinity;
  const a = (i, j) => (i < n && j < m ? cost[i][j] : BIG);
  const u = new Float64Array(N + 1), v = new Float64Array(N + 1), p = new Int32Array(N + 1), way = new Int32Array(N + 1);
  for (let i = 1; i <= N; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Float64Array(N + 1).fill(INF), used = new Uint8Array(N + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0]; let delta = INF, j1 = 0;
      for (let j = 1; j <= N; j++) {
        if (used[j]) continue;
        const cur = a(i0 - 1, j - 1) - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= N; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = new Array(n).fill(-1);
  for (let j = 1; j <= N; j++) if (p[j] && p[j] - 1 < n && j - 1 < m) out[p[j] - 1] = j - 1;
  return out;
}
// A constant-velocity Kalman filter for one coordinate: state (position, velocity), covariance P.
// q: how much the velocity may change per second (process noise); r: measurement noise.
class KF1 {
  constructor(x, q, r) { this.x = x; this.v = 0; this.P = [r, 0, 0, 1]; this.q = q; this.r = r; }
  predict(dt) {
    const [a, b, c, d] = this.P, q = this.q;
    this.x += this.v * dt;
    // P = F P F' + Q, F = [1 dt; 0 1], Q from white acceleration
    this.P = [a + dt * (b + c) + dt * dt * d + q * dt * dt * dt / 3, b + dt * d + q * dt * dt / 2,
              c + dt * d + q * dt * dt / 2, d + q * dt];
    return this.x;
  }
  update(z) {
    const [a, b, c, d] = this.P, s = a + this.r, k0 = a / s, k1 = c / s, y = z - this.x;
    this.x += k0 * y; this.v += k1 * y;
    this.P = [(1 - k0) * a, (1 - k0) * b, c - k1 * a, d - k1 * b];
  }
  get sigma() { return Math.sqrt(this.P[0]); }
}
// Tracks blobs frame by frame. step(blobs, t) returns, for each blob it kept (some are split into
// several), {blob, id}. Track ids are 1, 2, ... in the order tracks are born.
export class Tracker {
  constructor({ maxAge = MAX_AGE } = {}) { this.tracks = []; this.next = 1; this.maxAge = maxAge; this.t = null; }
  predict(t) {
    const dt = this.t == null ? 0 : Math.max(0, t - this.t);
    for (const k of this.tracks) {
      const cx = k.kx.predict(dt), cy = k.ky.predict(dt);
      k.pred = [cx - k.w / 2, cy - k.h / 2, cx + k.w / 2, cy + k.h / 2];
    }
    this.t = t;
  }
  // Two or more live tracks whose predictions each cover enough of one blob: the blob is split, each of its
  // cells going to the track whose predicted box it is nearest (relative to the box's size).
  split(blobs, GH) {
    const out = [];
    for (const b of blobs) {
      // (only tracks matched last frame: one that is coasting has no blob of its own to claim a share of)
      const on = this.tracks.filter((k) => k.hits >= 2 && !k.miss && cover(k.pred, b.box) > 0.3);
      if (on.length < 2) { out.push(b); continue; }
      const parts = on.map(() => []);
      for (const j of b.cells) {
        const x = (j % GW + 0.5) / GW, y = (((j / GW) | 0) + 0.5) / GH;
        let best = 0, bd = Infinity;
        on.forEach((k, i) => {
          const p = k.pred, cx = (p[0] + p[2]) / 2, cy = (p[1] + p[3]) / 2;
          const dx = Math.max(0, Math.abs(x - cx) - (p[2] - p[0]) / 2) / (p[2] - p[0] + 1e-3);
          const dy = Math.max(0, Math.abs(y - cy) - (p[3] - p[1]) / 2) / (p[3] - p[1] + 1e-3);
          const d = dx + dy + 0.01 * Math.hypot((x - cx) / (p[2] - p[0] + 1e-3), (y - cy) / (p[3] - p[1] + 1e-3));
          if (d < bd) { bd = d; best = i; }
        });
        parts[best].push(j);
      }
      for (const cells of parts) if (cells.length >= 4) out.push({ ...blobOf(cells, GH), hint: on[parts.indexOf(cells)].id });
    }
    return out;
  }
  step(blobs, t, GH) {
    this.predict(t);
    blobs = this.split(blobs, GH);
    const ks = this.tracks;
    // cost: 1 - IoU, or (no overlap) the centre distance in track sizes; pairs beyond the gate never match
    const cost = ks.map((k) => blobs.map((b) => {
      const o = iou(k.pred, b.box);
      if (b.hint != null) return b.hint === k.id ? -1 : 2e6;
      if (o > 0.05) return 1 - o;
      const cx = (b.box[0] + b.box[2]) / 2, cy = (b.box[1] + b.box[3]) / 2;
      const pcx = (k.pred[0] + k.pred[2]) / 2, pcy = (k.pred[1] + k.pred[3]) / 2;
      // the gate: the object's own size, widened by how unsure its position is (a new track has no speed)
      const gx = Math.max(k.w, b.box[2] - b.box[0]) + 2 * k.kx.sigma, gy = Math.max(k.h, b.box[3] - b.box[1]) + 2 * k.ky.sigma;
      const d = Math.hypot((cx - pcx) / gx, (cy - pcy) / gy);
      return d < 1 ? 1 + d : 2e6;
    }));
    const pick = hungarian(cost), taken = new Set(), out = [];
    ks.forEach((k, i) => {
      const j = pick[i];
      if (j < 0 || cost[i][j] >= 1e6) { k.miss = true; return; }
      taken.add(j); k.miss = false;
      const b = blobs[j];
      k.kx.update((b.box[0] + b.box[2]) / 2); k.ky.update((b.box[1] + b.box[3]) / 2);
      k.w = 0.6 * k.w + 0.4 * (b.box[2] - b.box[0]); k.h = 0.6 * k.h + 0.4 * (b.box[3] - b.box[1]);
      k.seen = t; k.hits++;
      out.push({ blob: b, id: k.id });
    });
    blobs.forEach((b, j) => {
      if (taken.has(j)) return;
      const cx = (b.box[0] + b.box[2]) / 2, cy = (b.box[1] + b.box[3]) / 2, w = b.box[2] - b.box[0], h = b.box[3] - b.box[1];
      // measurement noise ~ a grid cell; the velocity may change by about a frame width per second, per second
      const k = { id: this.next++, kx: new KF1(cx, 0.5, 1e-5), ky: new KF1(cy, 0.5, 1e-5), w, h, seen: t, hits: 1, born: t };
      k.kx.P[3] = k.ky.P[3] = 0.25;                // unknown speed at birth: up to half a frame per second
      k.pred = b.box;
      this.tracks.push(k);
      out.push({ blob: b, id: k.id });
    });
    this.tracks = this.tracks.filter((k) => t - k.seen <= this.maxAge);
    return out;
  }
}
// how much of box b the box p covers (0..1)
function cover(p, b) {
  const ix = Math.max(0, Math.min(p[2], b[2]) - Math.max(p[0], b[0])), iy = Math.max(0, Math.min(p[3], b[3]) - Math.max(p[1], b[1]));
  const pa = (p[2] - p[0]) * (p[3] - p[1]);
  return pa > 0 ? ix * iy / pa : 0;
}

// ------------------------------------------------------------------ 5. storage
// A frame's labels (Uint8, GW x GH) as runs [value, length, ...] (Uint16), and back.
export function rle(lab, Type = Uint16Array) {
  const out = [];
  for (let i = 0; i < lab.length;) {
    let j = i + 1;
    while (j < lab.length && lab[j] === lab[i] && j - i < 65535) j++;
    out.push(lab[i], j - i); i = j;
  }
  return Type.from(out);
}
export function unrle(runs, n, into = new Uint8Array(n)) {
  let p = 0;
  for (let k = 0; k < runs.length; k += 2) { into.fill(runs[k], p, p + runs[k + 1]); p += runs[k + 1]; }
  return into;
}

// Runs steps 1-5 over decoded frames. frames: an async iterable of {data (RGBA, mw x mh), t}; plate: the
// empty scene's RGBA at mw x mh. Returns {GH, times, runs, objects}: objects sorted by first appearance,
// each {id, idx (its label), first, last, best: {t, box}, area}.
export async function track(frames, plate, mw, mh, { onFrame, signal } = {}) {
  const GH = gridRows(mw, mh), tracker = new Tracker();
  const times = [], runs = [], seen = new Map();    // track id -> {first, last, best, area, maxFrac}
  let smooth = null, gain = 1, prevMask = null;
  for await (const fr of frames) {
    if (signal && signal.aborted) return null;
    if (times.length % 30 === 0) gain = 0.5 * gain + 0.5 * exposureGain(fr.data, plate, mw, mh, prevMask);
    const bin = diffMask(fr.data, plate, mw, mh, gain);
    // the same temporal smoothing as the live mask: rise at once, fade over a few frames
    if (!smooth) smooth = Float32Array.from(bin);
    else for (let i = 0; i < bin.length; i++) smooth[i] = bin[i] > smooth[i] ? bin[i] : 0.4 * smooth[i] + 0.6 * bin[i];
    prevMask = smooth;
    const blobs = blobsOf(smooth, mw, mh).filter((b) => b.cnt / (GW * GH) <= MAX_BLOB);
    const lab = new Uint32Array(GW * GH);           // track ids for now (any number of them); relabelled at the end
    for (const { blob, id } of tracker.step(blobs, fr.t, GH)) {
      let s = seen.get(id);
      if (!s) { s = { id, first: fr.t, last: fr.t, best: null, area: 0, frames: 0 }; seen.set(id, s); }
      s.last = fr.t; s.frames++;
      // the best frame: the largest, not cut by the frame's edge
      const edge = blob.box[0] <= 0 || blob.box[1] <= 0 || blob.box[2] >= 1 || blob.box[3] >= 1;
      const score = blob.cnt * (edge ? 0.5 : 1);
      if (score > s.area) { s.area = score; s.best = { t: fr.t, box: blob.box }; }
      s.maxFrac = Math.max(s.maxFrac || 0, blob.cnt / (GW * GH));
      for (const j of blob.cells) lab[j] = id;
    }
    times.push(fr.t); runs.push(rle(lab, Uint32Array));
    if (onFrame) await onFrame(times.length, fr.t);
  }
  // 4. keep the objects that lasted and were big enough; the rest stay moving pixels that cross on their own
  const kept = [...seen.values()]
    .filter((s) => s.last - s.first >= MIN_LIFE && s.maxFrac >= MIN_FRAC)
    .sort((a, b) => a.first - b.first || a.id - b.id).slice(0, MAX_OBJECTS);
  const idx = new Map(kept.map((s, i) => [s.id, i + 1]));
  // the runs hold track ids: each becomes its object's label (1..254), or NOISE
  const runs16 = runs.map((r) => {
    for (let k = 0; k < r.length; k += 2) if (r[k]) r[k] = idx.get(r[k]) || NOISE;
    return Uint16Array.from(r);
  });
  return { GH, times: Float64Array.from(times), runs: runs16, objects: kept.map((s, i) => ({ id: s.id, idx: i + 1, first: s.first, last: s.last, best: s.best })) };
}

// ------------------------------------------------------------------ the Prepare pass (decoding: Mediabunny)
const yieldToPage = () => new Promise((resolve) => {
  const c = new MessageChannel(); c.port1.onmessage = () => resolve(); c.port2.postMessage(0);
});
async function input(file) {
  const { Input, BlobSource, ALL_FORMATS } = await import('./vendor/mediabunny.min.mjs');
  const track = await new Input({ formats: ALL_FORMATS, source: new BlobSource(file) }).getPrimaryVideoTrack();
  if (!track || !(await track.canDecode())) throw new Error('This browser cannot decode this video.');
  return track;
}
async function sink(file, width, height) {
  const { CanvasSink } = await import('./vendor/mediabunny.min.mjs');
  return new CanvasSink(await input(file), { width, height, fit: 'fill', poolSize: 2 });
}
function pixels(canvas) {
  const x = canvas.getContext('2d', { willReadFrequently: true });
  return x.getImageData(0, 0, canvas.width, canvas.height).data;
}
// Every frame of the clip in order, at mw x mh: {data, t} (t: the frame's presentation time, s).
async function* frames(file, mw, mh) {
  const s = await sink(file, mw, mh);
  for await (const f of s.canvases()) yield { data: pixels(f.canvas), t: f.timestamp };
}
// The empty scene of a clip: per pixel, the median of n frames spread over the whole clip (anyone who keeps
// moving drops out). w x h; returns ImageData.
export async function medianPlate(file, w, h, n = 40, { signal, onProgress } = {}) {
  const track = await input(file);
  const t0 = await track.getFirstTimestamp(), dur = await track.computeDuration();
  const { CanvasSink } = await import('./vendor/mediabunny.min.mjs');
  const s = new CanvasSink(track, { width: w, height: h, fit: 'fill', poolSize: 2 });
  const times = Array.from({ length: n }, (_, k) => t0 + (dur - t0) * (k + 0.5) / n);
  const stack = new Uint8Array(w * h * 3 * n);
  let k = 0;
  for await (const f of s.canvasesAtTimestamps(times)) {
    if (signal && signal.aborted) return null;
    if (!f) continue;
    const d = pixels(f.canvas);
    for (let i = 0, o = k; i < w * h; i++, o += 3 * n) { stack[o] = d[4 * i]; stack[o + n] = d[4 * i + 1]; stack[o + 2 * n] = d[4 * i + 2]; }
    k++;
    if (onProgress) onProgress(k / n);
    await yieldToPage();
  }
  if (!k) throw new Error('no frames');
  // stack holds, per pixel and channel, k values (spaced n apart in memory... laid out [pixel][channel][frame])
  const out = new ImageData(w, h), o = out.data, buf = new Uint8Array(k);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) {
      const base = (3 * i + c) * n;
      for (let j = 0; j < k; j++) buf[j] = stack[base + j];
      buf.sort();
      o[4 * i + c] = buf[k >> 1];
    }
    o[4 * i + 3] = 255;
    if (i % 65536 === 0) await yieldToPage();
  }
  return out;
}

// Names: MediaPipe's object detector (EfficientDet-Lite0, the COCO classes), run once on each object's best
// frame. An object gets the class of the detection that overlaps its box best; otherwise it stays "Object".
let detector = null;
async function loadDetector(delegates = ['GPU', 'CPU']) {
  if (detector) return detector;
  detector = (async () => {
    const { FilesetResolver, ObjectDetector } = await import('./vendor/vision_bundle.mjs');
    const fileset = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', import.meta.url).href);
    const model = new URL('./models/efficientdet_lite0.tflite', import.meta.url).href;
    for (const delegate of delegates) {
      try {
        return await ObjectDetector.createFromOptions(fileset, { baseOptions: { modelAssetPath: model, delegate },
          runningMode: 'IMAGE', scoreThreshold: 0.25, maxResults: 20 });
      } catch { /* the next delegate */ }
    }
    throw new Error('no object detector');
  })();
  detector.catch(() => { detector = null; });
  return detector;
}
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// For each object: thumb (a data URL of its best frame, cropped) and kind ('Car', or null). fw x fh: the
// frame's full size. log: where detector trouble goes (names are optional).
export async function describe(file, objects, fw, fh, { signal, log = () => {}, names = true } = {}) {
  const w = Math.min(fw, 640), h = Math.round(w * fh / fw);    // the detector looks at 320 px; thumbs are 80
  const track = await input(file);
  const { CanvasSink } = await import('./vendor/mediabunny.min.mjs');
  const s = new CanvasSink(track, { width: w, height: h, fit: 'fill', poolSize: 2 });
  let det = null, onCPU = false;
  if (names) { try { det = await loadDetector(); } catch (e) { log(`object names: ${e.message || e}`); } }
  const detect = async (c) => {
    try { return det.detect(c).detections; } catch (e) {
      if (onCPU) throw e;
      // a GPU detector can build and then fail to run (a lost or software context): once more, on the CPU
      onCPU = true; log(`object names: ${e.message || e}; trying the CPU`);
      try { det.close(); } catch { /* gone already */ }
      detector = null; det = await loadDetector(['CPU']);
      return det.detect(c).detections;
    }
  };
  const order = [...objects].sort((a, b) => a.best.t - b.best.t);
  let k = 0;
  for await (const f of s.canvasesAtTimestamps(order.map((o) => o.best.t))) {
    const o = order[k++];
    if (signal && signal.aborted) return false;
    if (!f) continue;
    const [x0, y0, x1, y1] = o.best.box, bw = (x1 - x0) * w, bh = (y1 - y0) * h;
    const sc = Math.max(bw / 80, bh / 60) * 1.25, cx = (x0 + x1) / 2 * w, cy = (y0 + y1) / 2 * h;
    const t = document.createElement('canvas'); t.width = 80; t.height = 60;
    t.getContext('2d').drawImage(f.canvas, cx - 40 * sc, cy - 30 * sc, 80 * sc, 60 * sc, 0, 0, 80, 60);
    o.thumb = t.toDataURL('image/jpeg', 0.8);
    if (det) {
      try {
        let best = null, bo = 0.3;
        for (const d of await detect(f.canvas)) {
          const b = d.boundingBox, c = d.categories[0];
          if (!b || !c) continue;
          const o2 = iou([b.originX / w, b.originY / h, (b.originX + b.width) / w, (b.originY + b.height) / h], o.best.box);
          if (o2 > bo) { bo = o2; best = c.categoryName; }
        }
        o.kind = best ? title(best) : null;
      } catch (e) { log(`object names: ${e.message || e}`); det = null; }
    }
    await yieldToPage();
  }
  // numbered per kind, in order of first appearance: Car 1, Car 2, Person 1, Object 1
  const count = new Map();
  for (const o of [...objects].sort((a, b) => a.first - b.first || a.id - b.id)) {
    const kind = o.kind || 'Object', n = (count.get(kind) || 0) + 1;
    count.set(kind, n); o.name = `${kind} ${n}`;
  }
  return names && !det ? 'unnamed' : true;
}

// The whole pass for one clip. plate: the empty scene (ImageData at the frame's size, w x h). Reports
// progress (0..1, a word for what it is doing). Returns a Prepared, or null if aborted.
// onTracked(prepared): called as soon as the objects are tracked, before they have names and thumbnails.
export async function prepare(file, plate, w, h, { signal, onProgress = () => {}, onTracked = () => {}, log = () => {}, names = true, key = null } = {}) {
  const mw = DW, mh = Math.round(DW * h / w);
  if (key) {
    const c = await loadPass(key);
    if (c && c.mw === mw && c.mh === mh && c.runs) { const out = new Prepared(c, mw, mh); onTracked(out); onProgress(1); return out; }
  }
  const small = new OffscreenCanvas(mw, mh), sx = small.getContext('2d', { willReadFrequently: true });
  const big = new OffscreenCanvas(plate.width, plate.height);
  big.getContext('2d').putImageData(plate, 0, 0);
  sx.drawImage(big, 0, 0, mw, mh);
  const p = sx.getImageData(0, 0, mw, mh).data;
  const track0 = await input(file);
  const dur = Math.max(1e-3, await track0.computeDuration());
  const t0 = performance.now();
  const res = await track(frames(file, mw, mh), p, mw, mh, {
    signal,
    onFrame: async (n, t) => { if (n % 4 === 0) { onProgress(Math.min(0.9, 0.9 * t / dur)); await yieldToPage(); } },
  });
  if (!res) return null;
  onProgress(0.9);
  const out = new Prepared(res, mw, mh);
  for (const o of res.objects) o.name = `Object ${o.idx}`;   // (until describe names them)
  onTracked(out);
  const t1 = performance.now();
  const named = await describe(file, res.objects, w, h, { signal, log, names });
  if (!named) return null;
  log(`objects: tracked ${res.times.length} frames in ${((t1 - t0) / 1000).toFixed(1)} s, named in ${((performance.now() - t1) / 1000).toFixed(1)} s`);
  onProgress(1);
  // (a pass whose names failed is not kept: the next opening tries again)
  if (key && named !== 'unnamed') await savePass(key, { GH: res.GH, times: res.times, runs: res.runs, objects: res.objects, mw, mh });
  return out;
}

// ------------------------------------------------------------------ a cache of passes, in this browser (IndexedDB)
// A clip opened again skips the pass. Entries are keyed by the clip (and PASS, bumped when the pass changes).
export const PASS = 1;
// KEEP entries at most, the oldest dropped first (a video of your own keeps three: its empty scene, its
// pass and its depth). When each was saved is kept beside them ('times'), so trimming reads no passes.
const DB = 'cross-the-line', STORE = 'prepared', TIMES = 'times', KEEP = 30;
function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
      if (!d.objectStoreNames.contains(TIMES)) d.createObjectStore(TIMES);
    };
    // another tab still holds the old version open: no cache this time rather than waiting
    r.onblocked = () => reject(new Error('blocked'));
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = () => reject(r.error);
  });
}
function req(r) { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
export async function loadPass(key) {
  try {
    const d = await db(), v = await req(d.transaction(STORE).objectStore(STORE).get(`${PASS}:${key}`));
    d.close();
    return v || null;
  } catch { return null; }
}
export async function savePass(key, value) {
  try {
    const d = await db(), tx = d.transaction([STORE, TIMES], 'readwrite'), st = tx.objectStore(STORE), ts = tx.objectStore(TIMES);
    const keys = await req(st.getAllKeys()), times = await req(ts.getAllKeys()), at = await req(ts.getAll());
    const when = new Map(times.map((k, i) => [k, at[i]]));
    const k0 = `${PASS}:${key}`, rest = keys.filter((k) => k !== k0).sort((a, b) => (when.get(b) || 0) - (when.get(a) || 0));
    for (const k of rest.slice(KEEP - 1)) { st.delete(k); ts.delete(k); }
    st.put(value, k0); ts.put(Date.now(), k0);
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
    d.close();
  } catch { /* quota or private mode: the pass runs again next time */ }
}

// What the pass found, and lookups for playback and export.
export class Prepared {
  constructor({ GH, times, runs, objects }, mw, mh) {
    Object.assign(this, { GH, times, runs, objects, mw, mh });
    this.byIdx = new Map(objects.map((o) => [o.idx, o]));
    this.byId = new Map(objects.map((o) => [o.id, o]));
    this.cache = { i: -1, lab: new Uint8Array(GW * GH), blobs: null };
    // the list: the MAX_LISTED objects on screen longest, in order of first appearance
    this.listed = [...objects].sort((a, b) => (b.last - b.first) - (a.last - a.first)).slice(0, MAX_LISTED)
      .sort((a, b) => a.first - b.first || a.id - b.id);
  }
  // the frame shown at time t (s): the last one that starts at or before it (a millisecond's grace for
  // rounding in seeks)
  frameAt(t) {
    const ts = this.times; if (!ts.length) return -1;
    const e = 1e-3;
    let lo = 0, hi = ts.length - 1;
    if (t + e < ts[0]) return 0;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ts[mid] <= t + e) lo = mid; else hi = mid - 1; }
    return lo;
  }
  labels(i) {
    if (this.cache.i !== i) { unrle(this.runs[i], GW * this.GH, this.cache.lab); this.cache.i = i; this.cache.blobs = null; }
    return this.cache.lab;
  }
  // The frame's blobs: one per object on screen (obj: its record) and one per patch of moving pixels that
  // is not an object (obj: null).
  blobs(i) {
    const lab = this.labels(i);
    if (this.cache.blobs) return this.cache.blobs;
    const cells = new Map();
    for (let j = 0; j < lab.length; j++) {
      const v = lab[j]; if (!v || v === NOISE) continue;
      let c = cells.get(v); if (!c) cells.set(v, (c = [])); c.push(j);
    }
    const out = [];
    for (const [v, cs] of cells) { const b = blobOf(cs, this.GH); b.obj = this.byIdx.get(v); out.push(b); }
    for (const b of labelGrid(lab, this.GH, (v) => v === NOISE)) { b.obj = null; out.push(b); }
    this.cache.blobs = out;
    return out;
  }
  // the object at frame point (x, y) in frame i (a cell's reach of slack), or null
  objectAt(i, x, y) {
    const lab = this.labels(i), gx = Math.floor(x * GW), gy = Math.floor(y * this.GH);
    let best = null, bd = 9;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = gx + dx, yy = gy + dy;
      if (xx < 0 || yy < 0 || xx >= GW || yy >= this.GH) continue;
      const v = lab[yy * GW + xx], d = dx * dx + dy * dy;
      if (v && v !== NOISE && d < bd) { bd = d; best = this.byIdx.get(v) || null; }
    }
    return best;
  }
}
