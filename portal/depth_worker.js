// Runs the depth model off the main thread (depth.js). In: {input: Float32Array NCHW, size}.
// Out: {progress}, {log}, then {disp, w, h} (the model's disparity map) or {error}.
const BASE = new URL('./', import.meta.url);
const CACHE = 'cross-the-line-depth';

const post = (m, t) => self.postMessage(m, t || []);

// The model's bytes: from this browser's cache, else downloaded (with progress) and kept.
async function modelBytes(name, models, onProgress) {
  const url = new URL(`models/depth/${name}`, BASE).href;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* no Cache Storage (private mode): download each time */ }
  const hit = cache && await cache.match(url);
  if (hit) { onProgress(1); return new Uint8Array(await hit.arrayBuffer()); }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`depth model: HTTP ${r.status}`);
  const total = +r.headers.get('content-length') || 0, parts = [];
  let got = 0;
  const rd = r.body.getReader();
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (total) onProgress(Math.min(1, got / total));
  }
  const bytes = new Uint8Array(got);
  let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
  if (cache) {
    try {
      // drop models this site no longer names (keeps both of its own, for the WebGPU-to-WebAssembly fallback)
      const keep = new Set(Object.values(models).map((n) => new URL(`models/depth/${n}`, BASE).href));
      for (const k of await cache.keys()) if (!keep.has(k.url)) await cache.delete(k);
      await cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }));
    } catch { /* quota: download again next time */ }
  }
  return bytes;
}

// float32 <-> float16 (as Uint16 bits), for a half-precision model's input and output
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v) {
  f32[0] = v; const x = u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
  if (e <= 0) return s;
  if (e >= 31) return s | 0x7c00;
  return s | (e << 10) | ((m + 0x1000) >>> 13);
}
function fromHalf(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >>> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

self.onmessage = async ({ data: { input, size } }) => {
  try {
    const ort = await import('./vendor/ort/ort.webgpu.min.mjs');
    ort.env.wasm.wasmPaths = new URL('vendor/ort/', BASE).href;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const models = await (await fetch(new URL('models/depth/models.json', BASE))).json();
    let gpu = false;
    try { gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { /* no WebGPU */ }
    // WebAssembly runs the half-precision model too (it casts at the edges); ONNX Runtime Web's WebAssembly build
    // has no ConvInteger, so the int8 model fails to load there and is only a last resort
    const tries = [...(gpu && models.webgpu ? [['webgpu', models.webgpu]] : []), ['wasm', models.webgpu || models.wasm], ['wasm', models.wasm]]
      .filter(([ep, n], i, a) => n && a.findIndex(([e2, n2]) => e2 === ep && n2 === n) === i);
    const dims = [1, 3, size, size];
    let out = null, err = null;
    for (const [ep, name] of tries) {               // WebGPU, and WebAssembly if it fails (loading or running)
      if (!name) continue;
      try {
        const bytes = await modelBytes(name, models, (f) => post({ progress: 0.9 * f }));
        const session = await ort.InferenceSession.create(bytes, { executionProviders: [ep] });
        const inName = session.inputNames[0], outName = session.outputNames[0];
        try {
          out = (await session.run({ [inName]: new ort.Tensor('float32', input, dims) }))[outName];
        } catch (e) {                               // a half-precision model takes float16
          if (!/float16|type/i.test(String(e.message || e))) throw e;
          out = (await session.run({ [inName]: new ort.Tensor('float16', Uint16Array.from(input, toHalf), dims) }))[outName];
        }
        post({ log: `depth: ${name} on ${ep}` });
        break;
      } catch (e) { err = e; post({ log: `depth: ${ep} failed: ${e.message || e}` }); }
    }
    if (!out) throw err || new Error('no depth model');
    const h = out.dims[out.dims.length - 2], w = out.dims[out.dims.length - 1];
    // (float16 data is Uint16 bits, or a Float16Array where the browser has one)
    const disp = out.data instanceof Uint16Array ? Float32Array.from(out.data, fromHalf) : Float32Array.from(out.data);
    post({ progress: 1 });
    post({ disp, w, h }, [disp.buffer]);
  } catch (e) {
    post({ error: String(e && e.message || e) });
  }
};
