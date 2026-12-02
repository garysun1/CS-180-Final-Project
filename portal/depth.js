// Depth for your own videos: Depth Anything V2 Small, run in the browser (depth_worker.js, ONNX Runtime
// Web on WebGPU, else WebAssembly) on the empty scene. The result has the shape app.js decodes from a
// built-in scene's far PNG: farness (0 near .. 1 far) at half the frame size, and its gradient per frame
// pixel, made the way scripts/build_portal_artifact.py makes it offline.
//
// The model and runtime are only on the hosted site (scripts/fetch_depth_web.sh); without them,
// estimateFar rejects and the editor keeps its "lower is nearer" fallback.

export const SIZE = 518;                       // the model's input, square
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

// The empty scene (ImageData) -> the model's input: RGB, resized to SIZE x SIZE, normalized, NCHW.
export function toInput(img) {
  const src = new OffscreenCanvas(img.width, img.height);
  src.getContext('2d').putImageData(img, 0, 0);
  const c = new OffscreenCanvas(SIZE, SIZE), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, SIZE, SIZE);
  const d = x.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) out[k * n + i] = (d[4 * i + k] / 255 - MEAN[k]) / STD[k];
  return out;
}

// Bilinear resize of a single-channel sw x sh map to w x h (pixel centres aligned).
export function resize(src, sw, sh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sh / h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sw / w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx, b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * w + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

// The p-th percentile (0 .. 100) of a, linearly interpolated (as numpy's default).
export function percentile(a, p) {
  const s = Float32Array.from(a).sort(), k = (s.length - 1) * p / 100, i = Math.floor(k);
  return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (k - i) : s[i];
}

// Model output (disparity: higher is nearer, sw x sh) -> {w, h, f, fg} at w x h (half the frame size).
// f: farness, (p98 - d) / (p98 - p2) clipped to 0 .. 1. fg: [f, gradient] per pixel, the gradient
// a 3x3 Sobel / 8, its magnitude blurred (sigma 1) and halved: per frame pixel.
export function farFromDisparity(disp, sw, sh, w, h) {
  const d = resize(disp, sw, sh, w, h), n = w * h;
  const lo = percentile(d, 2), hi = percentile(d, 98), f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = Math.min(1, Math.max(0, (hi - d[i]) / (hi - lo + 1e-6)));
  const refl = (i, m) => (m === 1 ? 0 : i < 0 ? -i : i >= m ? 2 * m - 2 - i : i);      // reflect101, as OpenCV
  const at = (x, y) => f[refl(y, h) * w + refl(x, w)];
  const g = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 8;
    const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / 8;
    g[y * w + x] = Math.hypot(gx, gy);
  }
  // Gaussian, sigma 1: OpenCV's 9-tap kernel for float maps (ksize = round(sigma * 4 * 2 + 1) | 1)
  const K = [], R = 4;
  for (let i = -R; i <= R; i++) K.push(Math.exp(-i * i / 2));
  const ks = K.reduce((a, b) => a + b, 0);
  const tmp = new Float32Array(n), gb = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0; for (let i = -R; i <= R; i++) s += K[i + R] * g[y * w + refl(x + i, w)];
    tmp[y * w + x] = s / ks;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0; for (let i = -R; i <= R; i++) s += K[i + R] * tmp[refl(y + i, h) * w + x];
    gb[y * w + x] = s / ks / 2;
  }
  const fg = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) { fg[2 * i] = f[i]; fg[2 * i + 1] = gb[i]; }
  return { w, h, f, fg };
}

// The empty scene's depth, at half the frame size (fw x fh). onProgress(0 .. 1) follows the model's
// download (the first time) and the run. Rejects when the model or runtime is missing or fails.
export function estimateFar(img, fw, fh, { signal, onProgress, log } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new DOMException('aborted', 'AbortError')); return; }
    let worker;
    try { worker = new Worker(new URL('./depth_worker.js', import.meta.url), { type: 'module' }); } catch (e) { reject(e); return; }
    const done = () => { worker.terminate(); if (signal) signal.removeEventListener('abort', abort); };
    const abort = () => { done(); reject(new DOMException('aborted', 'AbortError')); };
    if (signal) signal.addEventListener('abort', abort);
    worker.onerror = (e) => { done(); reject(new Error(e.message || 'depth worker failed')); };
    worker.onmessage = ({ data: m }) => {
      if (m.progress != null) { if (onProgress) onProgress(m.progress); return; }
      if (m.log) { if (log) log(m.log); return; }
      done();
      if (m.error) { reject(new Error(m.error)); return; }
      resolve(farFromDisparity(m.disp, m.w, m.h, Math.max(1, Math.floor(fw / 2)), Math.max(1, Math.floor(fh / 2))));
    };
    const input = toInput(img);
    worker.postMessage({ input, size: SIZE }, [input.buffer]);
  });
}
