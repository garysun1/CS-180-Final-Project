// Worlds — live portal kiosk. See README.md.
// The same code runs the local kiosk (index.html: camera, server, segmenter) and the hosted demo
// (artifact/page.html: recorded scenes with pre-made worlds), configured by window.PORTAL_CONFIG.
import { Compositor, IDENTITY_FIELD } from './compositor.js';
import { PlateCapture, fitColourField, toImageData } from './plate.js';
import { PortalAudio } from './audio.js';
import { Painting } from './paint.js';
import { styleAt, changeAt, SPREAD_S, Infection } from './timed.js';
import { canSave, exportVideo, probeVideo, saveFile, saveReady } from './export.js';
import { createEditor } from './editor.js';
import { GW, Prepared, blobsOf, diffMask, loadPass, medianPlate, prepare, savePass } from './objects.js';
import { fileId, remember, thumbOf } from './uploads.js';

const params = new URLSearchParams(location.search);
// floodHint: after the first crossing, say once that holding floods (the hosted page)
const CFG = Object.assign({
  camera: true, server: true, segmenter: true, muted: false, autostart: params.get('autostart') === '1',
  scenes: null, startScene: 0, floodHint: false,
  // editor: the hosted page's canvas editor (editor.js): Paint only, masks as regions, a timeline
  editor: false,
  // detector, depth: the object detector (names objects) and the in-browser depth model are shipped (the
  // claude.ai artifact build has neither: objects stay unnamed, and lower in the frame is nearer)
  detector: true, depth: true,
}, window.PORTAL_CONFIG || {});
const $ = (id) => document.getElementById(id);
const canvas = $('view');
// Shader rule indices; the buttons and the M key go through them in UI order (paint after the line,
// depth before whole). FEET: rules where a person changes as a whole, by where their feet are.
const MODES = ['line', 'portal', 'lens', 'whole frame', 'depth', 'paint'];
const UI_MODES = [0, 5, 1, 2, 4, 3];
const FEET = new Set([1, 4, 5]);
const SHADER_WORLDS = [
  { name: 'Sketch', kind: 1 }, { name: 'Pixel', kind: 2 }, { name: 'Glass', kind: 3 },
  { name: 'Comic', kind: 4 }, { name: 'Thermal', kind: 5 }, { name: 'Neon', kind: 6 },
  { name: 'Blueprint', kind: 7 }, { name: 'ASCII', kind: 8 },
];
// The Layers view: the pipeline, one layer per tile (shader views; 0 is the result).
const LAYERS = [
  { view: 1, name: 'Filmed', note: 'person mask, every frame' },
  { view: 2, name: 'Empty scene', note: 'median, captured once' },
  { view: 3, name: 'The world', note: 'one image, made once' },
  { view: 4, name: 'People', note: 'cut out every frame' },
  { view: 5, name: 'The rule', note: 'where the other world is' },
  { view: 0, name: 'Result', note: 'one equation per pixel' },
];
// (the editor has no single rule to show: its masks are in the result)
const layersHere = () => (editor ? LAYERS.filter((l) => l.view !== 5) : LAYERS);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const PORTAL_SQUASH = 0.38;              // the portal ring lies on the ground
// Hold to flood: a press held still for HOLD_MS and 3 drawn frames (moving less than SLOP_PX) opens a
// flood. It covers the frame after FLOOD_GROW, takes over the rule over its first FLOOD_TAKE, drains over
// FLOOD_DRAIN when let go, and stays (until the next tap) if it was held full for FLOOD_KEEP. Times in ms.
const HOLD_MS = 280, SLOP_PX = 8, FLOOD_GROW = 1400, FLOOD_TAKE = 300, FLOOD_DRAIN = 600, FLOOD_KEEP = 500;

// The page's clock, in ms: the wall clock, except while Export steps through a clip, when it follows the
// clip (so bursts, the ring's pulse and people's tracks keep their timing however slowly frames are drawn).
let clockAt = null;
const clock = () => (clockAt == null ? performance.now() : clockAt);

const S = {
  worlds: SHADER_WORLDS.map((w) => ({ ...w })), world: 0, mode: Math.max(0, MODES.indexOf(params.get('mode') || 'line')),
  mirror: params.get('mirror') !== '0', debug: params.get('debug') === '1', diff: true,
  glitchUntil: 0, autoGlitch: !REDUCED, autoCycle: false, lastCycle: 0, flash: 0, muted: !!CFG.muted,
  line: { x: 0.5, y: 0.5, angle: 0 }, portal: { x: 0.5, y: 0.78, r: 0.17 }, lens: { x: 0.5, y: 0.5, r: 0.2 },
  tau: 0.45, far: null, farPrep: null,           // farPrep: {f} while your own video's depth is found
  // your own video ({id, name}: uploads.js), and the one picked from Recent videos, until its file comes
  upload: null, expectUpload: null,
  // the seam: 'grow' (the world grows through its ladder, in a band band px wide at 768 on the line) or
  // 'cut' (the exact 3-px seam)
  seam: params.get('seam') === 'cut' ? 'cut' : 'grow', band: 120, prevW: null, slots: [null, null],
  source: params.get('source') === 'clip' || !CFG.camera ? 'clip' : 'camera', video: null,
  plate: null, plateData: null, capture: null, gain: 1,
  mask: null, segMs: 0, delegate: '', fps: 0, frames: 0, lastFpsT: clock(),
  tracks: [], trackId: 0, burst: null, across: 0, crossings: 0, bursts: 0, burstLog: [],
  server: false, job: null, loaded: new Set(), log: [],
  scenes: [], scene: -1, layers: false, layer: -1, wave: null, waveHold: null, dragged: false,
  flood: null, floods: 0, floodUsed: false, floodHinted: false,
  // the brush: radius in px at 768 wide, erasing or not, and where the pointer is (for its outline)
  brush: { r: 36, erase: false, at: null },
  // the kiosk's Paint has two tools: 'brush' (paint by hand) or 'select' (click an object to give it the world).
  // objects: the empty scene's objects (crossover.objects) {w, h, ids, names}; hover: what Select points at;
  // people: the kiosk's world for everyone walking, given with Select (the editor marks a mask instead)
  tool: 'brush', objects: null, people: null, hover: null,
  // the editor's masks (regions): {id, name, world, grow, soft, hidden, people}; the selected one
  regions: [], region: null,
  // objects (objects.js): what the Prepare pass found (null until it is done), its progress ({f, step} while
  // it runs, {error} if it failed), each object's settings by id, the selected one, and the time of the frame
  // Export is drawing
  objs: null, objPrep: null, objSet: new Map(), objDefault: null, object: null, frameT: null,
};
const painting = new Painting();
painting.objects = (id) => objectRegion(id);
// A paint key is a world index (the kiosk: one mask per world) or, in the editor, a region's id: a mask
// with its own world and seam (Cut or Morph).
function regionOf(k) { return S.regions.find((r) => r.id === k) || null; }
function keyWorld(k) {                           // (a mask since deleted: -1; a world tried on with the pointer: that one)
  if (isOwnKey(k)) return +k.slice(OWN.length);   // (a world an object carries, objects.js)
  if (S.preview && S.preview.k === k && S.region === k) return S.preview.w;
  const r = regionOf(k); return r ? (r.keys ? styleAt(r, frameTime()) : r.world) : typeof k === 'number' ? k : -1;
}
function keyGrow(k) { if (isOwnKey(k)) return false; const r = regionOf(k); return r ? r.grow : S.seam === 'grow'; }
function paintKey() { return CFG.editor ? S.region : S.world; }
// An older scene shares an AdaIN atlas per style. FLUX scenes share one aligned endpoint.
let adainCatalog = {};
const morphTextures = new Map(), morphMasks = new Set();
let fluxFlowTexture;
function morphTexture(id) {
  const style = S.morphStyles?.[id];
  if (!style) return null;
  if (morphTextures.has(id)) return morphTextures.get(id);
  const entry = { texture: null };
  entry.ready = fetchBlob(style.src).then((blob) => createImageBitmap(blob)).then((image) => {
    try {
      if (morphTextures.get(id) !== entry) return false;
      const max = comp.gl.getParameter(comp.gl.MAX_TEXTURE_SIZE);
      if (image.width > max || image.height > max) throw new Error('Style texture exceeds this device’s size limit');
      entry.texture = comp.newTexture();
      comp.uploadImage(entry.texture, image);
      return true;
    } finally { image.close(); }
  }).catch((error) => {
    if (morphTextures.get(id) === entry) {
      if (entry.texture) comp.gl.deleteTexture(entry.texture);
      morphTextures.delete(id);
      log(`Style texture: ${error.message || error}`);
      toast(`Could not load ${style.label}. Select the style again to retry.`);
    }
    return false;
  });
  morphTextures.set(id, entry);
  return entry;
}
function retainMorphTextures(ids) {
  for (const [id, { texture }] of morphTextures) {
    if (ids.has(id)) continue;
    if (texture) comp.gl.deleteTexture(texture);
    morphTextures.delete(id);
  }
}
// the key everyone walking wears (Select): the kiosk's world for them, or the editor's mask marked people
function peopleKey() {
  if (!editor) return S.people;
  const r = S.regions.find((x) => x.people && !x.hidden);
  return r ? r.id : null;
}
const paintTex = new Map();                  // world index -> its mask's GPU texture
let comp, seg = null, segmentFrame = null, audio;
const work = document.createElement('canvas');
const wctx = work.getContext('2d', { willReadFrequently: true });

function log(msg) { S.log.push(msg); console.log('[portal]', msg); }
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}
function flash(v) { if (!REDUCED) S.flash = Math.max(S.flash, v); }
const smooth01 = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------ sound (only once the browser allows it)
function aud() { return audio && audio.ctx.state === 'running' ? audio : null; }
async function ensureAudio() {
  try {
    if (!audio) audio = new PortalAudio();
    audio.setMuted(S.muted);
    if (!S.muted) { await audio.resume(); audio.setWorld(S.world); }
  } catch (e) { log(`audio: ${e}`); }
}
function audioOnFirstGesture() {
  const go = () => { removeEventListener('pointerdown', go); removeEventListener('keydown', go); ensureAudio(); };
  addEventListener('pointerdown', go); addEventListener('keydown', go);
}

// ------------------------------------------------------------------ sources
async function startCamera() {
  const v = $('cam');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
  v.srcObject = stream;
  await v.play();
  return v;
}
// A newer start (another scene, your own video, the camera) cancels an older one's waits: otherwise the older one would
// wake on the new clip's events (its first seek, even minutes later) and play it, and Export would think a
// source is still starting until then.
let clipStart = null;
async function startClip(src, startTime = 0) {
  const v = $('clip');
  if (clipStart) clipStart.abort();
  const { signal } = clipStart = new AbortController();
  const until = (type) => new Promise((resolve) => {   // the clip's next `type` event: true; a newer start first: false
    const done = (ok) => () => { v.removeEventListener(type, yes); signal.removeEventListener('abort', no); resolve(ok); };
    const yes = done(true), no = done(false);
    v.addEventListener(type, yes); signal.addEventListener('abort', no);
  });
  if (src) {
    if (v.src.startsWith('blob:') && v.src !== src) URL.revokeObjectURL(v.src);
    v.src = src;
  } else if (!v.src) v.src = params.get('clip') || './clips/fallback.mp4';
  if (startTime) {                                 // seek before play(): the first analysed frame is the start
    if (v.readyState < 1 && !(await until('loadedmetadata'))) return null;
    const seeked = until('seeked');
    v.currentTime = startTime;
    if (!(await seeked)) return null;
  }
  // a pause while the clip starts (the user, or Export) is not a failure to start it
  await v.play().catch((e) => { if (e.name !== 'AbortError') throw e; });
  return v;
}
// opts.src: clip URL; opts.plate: a ready empty scene (ImageBitmap) instead of capturing one;
// opts.startTime: where the clip starts (seconds into the clip)
let switching = 0, sourceGen = 0;                   // sources still starting (no Export meanwhile)
async function useSource(name, opts = {}) {
  switching++;
  const g = ++sourceGen;
  if (name === 'camera' && clipStart) clipStart.abort();   // (a clip still starting must not play on, hidden)
  try {
    const v = name === 'camera' ? await startCamera() : await startClip(opts.src, opts.startTime);
    if (g !== sourceGen) return;                    // a later source took over while this one started
    S.video = v;
    S.source = name;
    S.clipFile = opts.file || null;                 // (Export decodes it; without one, it fetches the clip)
  } catch (e) {
    if (g !== sourceGen) return;                    // (a superseded start fails as the next one loads)
    if (name === 'camera') { toast('No camera available, using the recorded clip'); log(`camera: ${e}`); return useSource('clip'); }
    throw e;
  } finally { switching--; }
  const w = S.video.videoWidth, h = S.video.videoHeight;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  work.width = w; work.height = h;
  S.mirror = name === 'camera' ? params.get('mirror') !== '0' : false;
  fitCanvas();
  S.plate = null; S.plateData = null; S.plateSmall = null; S.capture = null; S.gain = 1;
  resetTracks(); S.mask = null; S.flood = null; lastBlobs = [];
  scheduleSegmentation(true);
  if (opts.plate) setPlate(toImageData(opts.plate, w, h));
  else capturePlate(name === 'camera' ? 3 : 0);
}
function fitCanvas() {
  const el = $('stage'), cs = getComputedStyle(el);       // (inside the stage's padding)
  const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const s = Math.min(w / canvas.width, h / canvas.height);
  if (!(s > 0)) return;
  canvas.style.width = `${Math.floor(canvas.width * s)}px`;
  canvas.style.height = `${Math.floor(canvas.height * s)}px`;
  el.style.setProperty('--ch', canvas.style.height);   // (the phone layout puts toasts under the picture)
}
new ResizeObserver(fitCanvas).observe($('stage'));

// ------------------------------------------------------------------ the empty scene
async function capturePlate(countdown = 3) {
  const c = $('count');
  for (let k = countdown; k > 0; k--) {
    c.hidden = false; c.innerHTML = `${k}<small>Capturing the empty scene</small>`;
    await new Promise((r) => setTimeout(r, 900));
  }
  c.hidden = false; c.innerHTML = '<small>Capturing the empty scene…</small>';
  S.capture = new PlateCapture(canvas.width, canvas.height, 30, 4);
}
function setPlate(image) {
  S.plateData = image;
  S.plateSmall = shrink(image, DW, Math.round(DW * canvas.height / canvas.width));
  comp.uploadImage(comp.tex.plate, image);
  comp.setLadder(0, [image]);                     // rung 0 of every ladder
  S.plate = true;
  S.slots = [null, null];
  syncRungs();
  $('count').hidden = true;
  // worlds made on the spot are matched to this plate; worlds built offline keep their baked field
  for (const w of S.worlds) if (w.kind === 0 && w.img && !w.baked) setField(w, fitColourField(S.plateData, toImageData(w.img, canvas.width, canvas.height)));
}
function finishPlate() {
  const { image, neverEmpty } = S.capture.result();
  S.capture = null;
  setPlate(image);
  toast(neverEmpty > 0.05 ? `Empty scene captured (${Math.round(neverEmpty * 100)}% was never clear)` : 'Empty scene captured');
  lockExposure();
  if (S.server) sendPlate();
}
async function lockExposure() {
  // Keep the camera from re-exposing after the plate is taken (Chrome; driver-dependent).
  const track = S.video && S.video.srcObject && S.video.srcObject.getVideoTracks()[0];
  if (!track || !track.getCapabilities) return;
  const cap = track.getCapabilities(), adv = {};
  if (cap.exposureMode && cap.exposureMode.includes('manual')) adv.exposureMode = 'manual';
  if (cap.whiteBalanceMode && cap.whiteBalanceMode.includes('manual')) adv.whiteBalanceMode = 'manual';
  if (Object.keys(adv).length) {
    try { await track.applyConstraints({ advanced: [adv] }); log(`locked ${Object.keys(adv).join(', ')}`); }
    catch (e) { log(`exposure lock failed: ${e}`); }
  }
}

// ------------------------------------------------------------------ masks (per video frame)
let segPending = false, segGen = 0;
function scheduleSegmentation(reset = false) {
  if (reset) { segGen++; segPending = false; }      // drop callbacks still queued on a previous source
  const v = S.video;
  if (segPending || !v) return;
  segPending = true;
  const g = segGen;
  const run = (now, meta) => {
    if (g !== segGen) return;
    segPending = false;
    S.mediaT = meta && meta.mediaTime != null ? meta.mediaTime : null;   // (the shown frame's own time)
    if (!S.exporting) onVideoFrame();               // (Export analyses its own frames)
    scheduleSegmentation();
  };
  if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(run); else setTimeout(run, 33);
}
// What the page reads pixels from: the playing video, or a held frame (a canvas) in its place: while
// exporting, the frame Export decoded; in tests, a still of the video.
let heldFrame = null;
function frameSource() {
  if (heldFrame) return heldFrame;
  const v = S.video;
  return v && v.readyState >= 2 ? v : null;
}
function onVideoFrame() {
  const v = frameSource();
  if (!comp || !v || (v.videoWidth || v.width) !== canvas.width) return;
  const t0 = performance.now();
  // a scene with its own matte (scenes.json: matte) takes this frame's mask from it, as it is
  const pre = S.matte ? matteFrame(heldFrame && S.frameT != null ? S.frameT
    : S.mediaT != null && S.video && !S.video.paused ? S.mediaT : (S.video ? S.video.currentTime : 0)) : null;
  const res = !pre && seg ? segmentFrame(seg, v, t0) : null;     // without the segmenter, the background difference alone
  if (!pre && seg && !res) return;
  // the frame and its matte go up together (render() would otherwise draw the video's next frame under this
  // frame's matte, and a walker's cut-out would trail them by a frame)
  S.camWithMatte = !!(pre && !heldFrame && S.video && S.video.requestVideoFrameCallback);
  if (S.camWithMatte) comp.uploadImage(comp.tex.cam, v);
  const comb = pre || combineMasks(res, v);
  S.segMs = 0.9 * S.segMs + 0.1 * (performance.now() - t0);
  if (!S.mask || S.mask.w !== comb.w || S.mask.h !== comb.h) {
    S.mask = { data: comb.data, w: comb.w, h: comb.h, u8: new Uint8Array(comb.w * comb.h) };
  } else if (pre) {
    S.mask.data.set(pre.data);                     // (made for every frame already: no fade, so no trail behind a runner)
  } else {
    // rise at once (a walker's leading edge is solid), fade over a few frames (no flicker at the edges)
    const m = S.mask.data, d = comb.data;
    for (let i = 0; i < d.length; i++) m[i] = d[i] > m[i] ? d[i] : 0.4 * m[i] + 0.6 * d[i];
  }
  const m = S.mask;
  S.maskN = (S.maskN || 0) + 1;
  for (let i = 0; i < m.data.length; i++) m.u8[i] = m.data[i] * 255;
  comp.uploadR8(comp.tex.mask, m.u8, m.w, m.h);
  if (S.capture) {
    wctx.drawImage(v, 0, 0, work.width, work.height);
    S.capture.add(wctx.getImageData(0, 0, work.width, work.height), m);
    if (S.capture.done) finishPlate();
  } else if (S.plate && S.frames % 30 === 0) {
    updateGain();
  }
  analysePeople();
  checkCameraMoved();
}
// ------------------------------------------------------------------ a scene's own matte
// Some recorded scenes carry their person matte, made offline for every frame (a video segmenter tracked
// over the whole clip, with the edges cleaned against the empty scene): far steadier and tighter than the
// live mask. scenes.json: matte = {src, w, h, fps}; src holds the frames one after another, 8 bits a pixel,
// gzipped.
async function loadFrameBytes(m, channels = 1) {
  let bytes = new Uint8Array(await (await fetchBlob(m.src)).arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {    // (a server may have unzipped it already)
    bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  // (a file of another size, e.g. an older matte a cache still holds, is refused: the live mask stands in)
  const size = channels * m.w * m.h;
  if (!bytes.length || bytes.length % size) throw new Error(`${m.src}: not ${m.w}x${m.h} frames`);
  return { ...m, data: bytes, n: bytes.length / size };
}
function recordedFrame(track, t) {
  return Math.min(track.n - 1, Math.max(0, Math.floor(t * track.fps + 0.05)));
}
function matteFrame(t) {
  // the frame shown at time t: the one that began at or just before it (rounding to the nearest would take the
  // next frame for the second half of each, a frame early, and a walker's matte would trail them)
  const m = S.matte, px = m.w * m.h, i = recordedFrame(m, t);
  const src = m.data.subarray(i * px, (i + 1) * px), out = new Float32Array(px);
  for (let k = 0; k < px; k++) out[k] = src[k] / 255;
  return { data: out, w: m.w, h: m.h };
}
function fluxFlowAt(t) {
  const flow = S.fluxFlow;
  if (!flow) return null;
  fluxFlowTexture ||= comp.newTexture();
  const i = recordedFrame(flow, t), size = 2 * flow.w * flow.h;
  if (i !== flow.uploadedFrame) {
    comp.uploadRG8(fluxFlowTexture, flow.data.subarray(i * size, (i + 1) * size), flow.w, flow.h);
    flow.uploadedFrame = i;
  }
  return { tex: fluxFlowTexture, box: flow.box, scale: flow.scale };
}
// ------------------------------------------------------------------ background difference (quarter res)
// The selfie model finds people near the camera; a fixed camera also lets us find anyone who differs
// from the empty scene. Both are combined.
const DW = 320;
const small = document.createElement('canvas');
const sctx = small.getContext('2d', { willReadFrequently: true });
function shrink(img, w, h) {
  const c = new OffscreenCanvas(img.width, img.height); c.getContext('2d').putImageData(img, 0, 0);
  const d = new OffscreenCanvas(w, h), x = d.getContext('2d', { willReadFrequently: true });
  x.drawImage(c, 0, 0, w, h);
  return x.getImageData(0, 0, w, h);
}
function combineMasks(seg, video) {
  const w = DW, h = Math.round(DW * canvas.height / canvas.width), n = w * h;
  const out = new Float32Array(n);
  if (seg) for (let y = 0; y < h; y++) {
    const row = Math.min(seg.h - 1, Math.floor((y + 0.5) * seg.h / h)) * seg.w;
    for (let x = 0; x < w; x++) out[y * w + x] = seg.data[row + Math.min(seg.w - 1, Math.floor((x + 0.5) * seg.w / w))];
  }
  if (!S.plate || !S.diff || !S.plateSmall) return { data: out, w, h };
  if (small.width !== w || small.height !== h) { small.width = w; small.height = h; }
  sctx.drawImage(video, 0, 0, w, h);
  const bin = diffMask(sctx.getImageData(0, 0, w, h).data, S.plateSmall.data, w, h, S.gain);   // objects.js
  for (let i = 0; i < n; i++) if (bin[i]) out[i] = Math.max(out[i], 1);
  return { data: out, w, h };
}

function updateGain() {
  // global exposure match between the live frame and the plate, over background pixels
  wctx.drawImage(frameSource() || S.video, 0, 0, work.width, work.height);
  const f = wctx.getImageData(0, 0, work.width, work.height).data, p = S.plateData.data, m = S.mask;
  let a = 0, b = 0;
  for (let y = 0; y < work.height; y += 8) for (let x = 0; x < work.width; x += 8) {
    const mi = m.data[Math.floor(y * m.h / work.height) * m.w + Math.floor(x * m.w / work.width)];
    if (mi > 0.2) continue;
    const i = 4 * (y * work.width + x);
    a += f[i] + f[i + 1] + f[i + 2]; b += p[i] + p[i + 1] + p[i + 2];
  }
  if (b > 0) S.gain = 0.8 * S.gain + 0.2 * Math.min(1.4, Math.max(0.7, a / b));
}
let movedSince = 0, movedWarned = false;
function checkCameraMoved() {                    // a handheld 'your video' makes everything look like a person
  if (S.scene !== -1 || S.source !== 'clip' || !S.plate || movedWarned || S.frames % 10) return;
  const st = window.__portal.maskStats();
  if (st && st.personFrac > 0.5) {
    if (!movedSince) movedSince = clock();
    else if (clock() - movedSince > 3000) {
      movedWarned = true;
      toast('The camera moved. Use a fixed camera.', 5000);
    }
  } else movedSince = 0;
}

// ------------------------------------------------------------------ depth (farness: 0 near .. 1 far)
// Shipped as a PNG: R/G = farness as 16 bits, B = its gradient magnitude (scaled by gmax).
async function decodeFar(blob, gmax) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const w = bmp.width, h = bmp.height;
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(bmp, 0, 0);
  const d = x.getImageData(0, 0, w, h).data;
  const f = new Float32Array(w * h), fg = new Float32Array(2 * w * h);
  for (let i = 0; i < w * h; i++) {
    f[i] = (d[4 * i] * 256 + d[4 * i + 1]) / 65535;
    fg[2 * i] = f[i]; fg[2 * i + 1] = d[4 * i + 2] / 255 * gmax;
  }
  return { w, h, f, fg };
}
function setFar(far) {
  if (S.far && S.far.tex) comp.gl.deleteTexture(S.far.tex);
  S.far = far ? { ...far, tex: comp.newFar(far.w, far.h, far.fg) } : null;
  painting.setFar(S.far); S.pwStale = true;
}
function farAt(x, y) {                           // CPU copy, for the feet; without a map, lower = nearer
  if (!S.far) return 1 - y;
  const { w, h, f } = S.far;
  return f[Math.min(h - 1, Math.max(0, Math.floor(y * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(x * w)))];
}

// ------------------------------------------------------------------ the rule (also used per person)
function ruleWeight(x, y) {        // normalized camera coords -> 0 real .. 1 other world
  const W = canvas.width, H = canvas.height, s = W / 768;
  if (S.mode === 0) {
    const n = [Math.cos(S.line.angle), Math.sin(S.line.angle)];
    const d = (x - S.line.x) * W * n[0] + (y - S.line.y) * H * n[1];
    return Math.min(1, Math.max(0, 0.5 + d / (3 * s)));
  }
  if (S.mode === 1) {
    const r = S.portal.r * W * breath();
    const q = Math.hypot((x - S.portal.x) * W / r, (y - S.portal.y) * H / (r * PORTAL_SQUASH));
    return Math.min(1, Math.max(0, (1 - q) / 0.06 + 0.5));
  }
  if (S.mode === 2) {
    const d = Math.hypot((x - S.lens.x) * W, (y - S.lens.y) * H);
    return Math.min(1, Math.max(0, (S.lens.r * H - d) / (3 * s) + 0.5));
  }
  if (S.mode === 4) return smooth01((farAt(x, y) - S.tau) / 0.06 + 0.5);
  if (S.mode === 5) return Math.min(1, Math.max(0, (painting.top(x, y).v - 0.5) / 0.06 + 0.5));
  return 1;
}
// Grow: how far the world has grown at a point, 0 .. 1 (compositor.js growU); people's colour follows it
function ruleU(x, y) {
  const W = canvas.width, H = canvas.height, s = W / 768, c01 = (v) => Math.min(1, Math.max(0, v));
  if (S.mode === 0) {
    const d = (x - S.line.x) * W * Math.cos(S.line.angle) + (y - S.line.y) * H * Math.sin(S.line.angle);
    return c01(d / (S.band * s));
  }
  if (S.mode === 1) {
    const r = S.portal.r * W * breath();
    return c01((1 - Math.hypot((x - S.portal.x) * W / r, (y - S.portal.y) * H / (r * PORTAL_SQUASH))) / 0.6);
  }
  if (S.mode === 2) {
    const R = S.lens.r * H;
    return c01((R - Math.hypot((x - S.lens.x) * W, (y - S.lens.y) * H)) / (0.5 * R));
  }
  if (S.mode === 4) return c01((farAt(x, y) - S.tau) / 0.25);
  if (S.mode === 5) return painting.top(x, y).v;
  return 1;
}
function breath() { return REDUCED ? 1 : 1 + 0.05 * Math.sin(clock() / 1000 * 2 * Math.PI / 3); }

// ------------------------------------------------------------------ hold to flood
// A press held still opens a flood: a ring of its own from where you press (from a walker's feet, if you
// press on one), growing until it covers the frame: radius (rMax + 160 px) *
// (1 - (1 - u)^2.2), squash 0.38 -> 1. It takes over the rule as it opens (k: 0 the rule .. 1 the flood
// alone) and gives it back as it drains, so neither end pops. S.flood: x, y its centre (frame, 0..1);
// held (a pointer or O holds it); t0, u0, k0 (growing since t0 from u0, k0); tr, ur, kr (draining since
// tr); keep (held full: it stays until the next tap); hold (tests: a fixed u, the rule taken over).
function floodState(now) {
  const f = S.flood; if (!f) return null;
  let u, k;
  if (f.hold != null) { u = f.hold; k = 1; }
  else if (f.keep) { u = 1; k = 1; }
  else if (f.held) {
    const dt = Math.max(0, now - f.t0);
    u = Math.min(1, f.u0 + dt / FLOOD_GROW); k = Math.min(1, f.k0 + dt / FLOOD_TAKE);
  }
  else {
    const e = smooth01((now - f.tr) / FLOOD_DRAIN);
    if (e >= 1) { S.flood = null; return null; }
    u = f.ur * (1 - e); k = f.kr * (1 - e);
  }
  const W = canvas.width, H = canvas.height, s = W / 768, cx = f.x * W, cy = f.y * H;
  const rMax = Math.max(Math.hypot(cx, cy), Math.hypot(W - cx, cy), Math.hypot(cx, H - cy), Math.hypot(W - cx, H - cy));
  const r = (rMax + 160 * s) * (1 - Math.pow(1 - u, 2.2));
  // band: Grow's morph band at the front, 160 px (the outer 60% while the ring is small), as a fraction of r
  return { x: f.x, y: f.y, cx, cy, u, kLin: k, k: smooth01(k), r, sq: PORTAL_SQUASH + (1 - PORTAL_SQUASH) * smooth01(u),
           band: Math.min(0.6, 160 * s / Math.max(r, 1e-3)) };
}
// the flood at a point (frame coords): Cut's weight (a 3-px edge) and Grow's u (its band), as the shader
function floodAt(fl, x, y) {
  const s = canvas.width / 768, d = fl.r - Math.hypot(x * canvas.width - fl.cx, (y * canvas.height - fl.cy) / fl.sq);
  return { w: Math.min(1, Math.max(0, d / (3 * s) + 0.5)), u: Math.min(1, Math.max(0, d / Math.max(1e-3, fl.band * fl.r))) };
}
// A person's rule weight w (Cut's, which crossings use) and Grow's u (their colour), from where they
// stand: the lens by their centre, the other rules by their feet. A flood goes by the feet and takes over.
// In Paint, world is the painted world under their feet (-1: none); otherwise the current world.
function personRule(b, fl) {
  const fy = Math.min(0.999, b.fy), [x, y] = S.mode === 2 ? [b.cx, b.cy] : [b.fx, fy];
  const pk = S.mode === 5 ? peopleKey() : null;
  if (pk != null) return { w: 1, u: 1, world: pk };   // Select gave the people a world
  if (S.mode === 5) {
    const t = painting.top(x, y);
    if (regionOf(t.world)?.adain) return { w: 0, u: 0, world: -1 };
    return { w: Math.min(1, Math.max(0, (t.v - 0.5) / 0.06 + 0.5)), u: t.v, world: t.world };
  }
  let w = ruleWeight(x, y), u = ruleU(x, y);
  if (fl) {
    const f = floodAt(fl, b.fx, fy);
    w = Math.max(f.w, (1 - fl.k) * w); u = Math.max(f.u, (1 - fl.k) * u);
  }
  return { w, u, world: S.world };
}
// ------------------------------------------------------------------ objects (objects.js; the editor's Select lists them)
// In the editor (Paint, mode 5) everything that moves (people, cars) stays as filmed: worlds restyle the still
// scene's objects, never what crosses them (a restyle of a moving thing distorts it). The kiosk's rules (the
// line, the flood) keep 'cross': whoever steps over takes the world they step into.
const OBJ_REAL = Object.freeze({ mode: 'real', at: 'bottom' }), OBJ_CROSS = Object.freeze({ mode: 'cross', at: 'bottom' });
S.objDefault = OBJ_REAL;
function objSetting() { return S.mode === 5 ? OBJ_REAL : OBJ_CROSS; }
// A world an object carries is drawn as its own pass, under this key (no paint, only the object)
const OWN = '@w';
const ownKey = (i) => `${OWN}${i}`;
const isOwnKey = (k) => typeof k === 'string' && k.startsWith(OWN);
// the clip time the page is drawing: the frame Export decoded, or the video's
function frameTime() { return S.exporting && S.frameT != null ? S.frameT : (S.video ? S.video.currentTime : 0); }
function objectRule(b, fl) {
  const o = objSetting(b.obj ? b.obj.id : null);
  if (o.mode === 'real') return { w: 0, u: 0, world: -1 };
  if (o.mode === 'world' && S.worlds[o.world]) return { w: 1, u: 1, world: ownKey(o.world) };
  if (o.at === 'center') return personRule({ ...b, fx: b.cx, fy: b.cy }, fl);
  return personRule(b, fl);
}
// Start holding a flood at (x, y), as of time `at`; snap: on the feet of the walker whose box holds the
// point. A flood still on screen is picked up instead: it keeps its centre and grows on from where it is.
function holdFlood(x, y, by, snap = true, at = clock()) {
  if (S.mode === 3 || S.mode === 5 || S.layers || S.exporting || !S.plate || (S.flood && S.flood.held)) return false;
  const cur = floodState(at);
  if (cur) Object.assign(S.flood, { held: true, by, t0: at, u0: cur.u, k0: cur.kLin, keep: false, hold: null, fresh: false });
  else {
    const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
    const t = snap && S.tracks.filter((t) => t.box && t.fx != null && x >= t.box[0] && x <= t.box[2] && y >= t.box[1] && y <= t.box[3])
      .sort((a, b) => area(a.box) - area(b.box))[0];
    S.flood = { x: t ? t.fx : x, y: t ? Math.min(0.999, t.fy) : y, held: true, by, t0: at, u0: 0, k0: 0, fresh: true };
  }
  S.flood.from = [S.flood.x, S.flood.y, x, y];          // moving steers it, relative to the press
  S.floodUsed = true; S.floods++;
  return true;
}
function steerFlood(x, y) {
  const f = S.flood; if (!f || !f.held || !f.from) return;
  f.x = Math.min(1, Math.max(0, f.from[0] + x - f.from[2]));
  f.y = Math.min(1, Math.max(0, f.from[1] + y - f.from[3]));
}
// Let go at time `at`: it drains back, unless keepIfFull and it was held full for FLOOD_KEEP (then it
// stays, until a tap).
function releaseFlood(keepIfFull, at = clock()) {
  const f = S.flood;
  if (!f) return;
  at = Math.max(at, f.t0 || 0);
  const cur = floodState(at);
  if (!cur) return;
  const full = f.held && f.hold == null && f.u0 + (at - f.t0) / FLOOD_GROW >= 1 + FLOOD_KEEP / FLOOD_GROW;
  if (keepIfFull && (full || f.keep)) { Object.assign(f, { held: false, keep: true }); return; }
  Object.assign(f, { held: false, keep: false, hold: null, tr: at, ur: cur.u, kr: cur.kLin });
  setTimeout(() => { if (S.flood === f && !f.held && !f.keep && f.hold == null) S.flood = null; },
             Math.max(0, at + FLOOD_DRAIN + 20 - clock()));
}

// People as blobs on a coarse grid, tracked across frames. Each gets one weight from where they stand
// (portal and depth rules), and a crossing (a person going from real to the other world) plays a
// whoosh and, for a person-shaped track, a short style burst on that person only. Crossings always use
// the binary rule (w), so they fire at the line in Grow too; Grow's per-person colour is u at the feet.
// While a flood is open, it decides for everyone by their feet, so crossings and bursts follow its front.
const SPLASH_MS = 700, splashes = new Map(), splashCanvas = document.createElement('canvas');   // mask key -> {x, y, t0}
// timed styles (timed.js): each object mask's look, and the changes under way this frame (mask key -> change)
const infection = new Infection(), changes = new Map();
// a key just made while the clip is paused spreads anyway, by the clock (S.keyAnim: {key, t0})
function keyAnim() {
  const a = S.keyAnim, v = S.video;
  if (!a || S.exporting || (v && !v.paused)) return null;
  const f = (performance.now() - a.t0) / 1000 / SPREAD_S;
  if (f >= 1) { S.keyAnim = null; return null; }
  return { key: a.key, f };
}
let lostTracks = [], lastFrameT = null;        // people not seen for a moment; the clip time last analysed
// Forget who is who (a new source, another rule, a jump in the clip)
function resetTracks() { S.tracks = []; lostTracks = []; S.burst = null; lastFrameT = null; }
let pwU8 = null, lastBlobs = [];
function analysePeople() {
  const m = S.mask; if (!m) return;
  const GH = Math.round(GW * m.h / m.w);
  // a prepared clip: the objects stored for this frame (objects.js), each followed by its own id; otherwise
  // the live mask's blobs
  const prep = S.objs && S.objs.GH === GH ? S.objs : null;
  const blobs = prep ? prep.blobs(prep.frameAt(frameTime())).map((b) => ({ ...b })) : blobsOf(m.data, m.w, m.h);
  // track: a prepared object by its id; other moving pixels by prediction: each person's position is
  // predicted from their speed and the closest blob-person pairs are matched first; a person not seen for a
  // moment keeps their track (lostTracks), so a flicker of the mask or walking past someone does not make them
  // someone new. Smooth each person's weight, detect crossings.
  const now = clock(), fl = floodState(now), next = [];
  const T = frameTime(), T0 = lastFrameT;
  if (T0 != null && (T < T0 || T - T0 > 2)) {   // the clip looped or jumped: everyone is somewhere else now
    resetTracks(); lastFrameT = T0;
  }
  const prev = [...S.tracks, ...lostTracks], pairs = [], match = blobs.map(() => null);
  for (const t of prev) t.used = false;
  if (prep) blobs.forEach((b, i) => {
    const t = b.obj && prev.find((q) => q.obj === b.obj.id && !q.used);
    if (t) { match[i] = t; t.used = true; }
  });
  const predict = (t) => { const dt = Math.min(1, (now - t.seen) / 1000); return [t.cx + (t.vx || 0) * dt, t.cy + (t.vy || 0) * dt, 0.06 + 0.15 * dt]; };
  prev.forEach((t, j) => {
    if (t.used || (prep && t.obj != null)) return;   // (moving pixels no object owns: by prediction)
    const [px, py, reach] = predict(t);
    blobs.forEach((b, i) => {
      if (match[i] || (prep && b.obj)) return;
      const d = Math.hypot(px - b.cx, py - b.cy); if (d < reach) pairs.push([d, i, j]);
    });
  });
  pairs.sort((p, q) => p[0] - q[0]);
  for (const [, i, j] of pairs) if (!match[i] && !prev[j].used) { match[i] = prev[j]; prev[j].used = true; }
  let massIn = 0, mass = 0;
  blobs.forEach((b, i) => {
    const best = match[i];
    if (best) {                                  // its speed, smoothed and capped (frame widths per second)
      const dt = (now - best.seen) / 1000, cap = (v) => Math.max(-0.4, Math.min(0.4, v));
      if (dt > 0.01) { best.vx = cap(0.5 * (best.vx || 0) + 0.5 * (b.cx - best.cx) / dt); best.vy = cap(0.5 * (best.vy || 0) + 0.5 * (b.cy - best.cy) / dt); }
    }
    b.id = best ? best.id : null;
    const { w: raw, u: rawU, world } = objectRule(b, fl);
    const crosses = objSetting(b.obj && b.obj.id).mode === 'cross';   // (its behaviour, objects.js: Crosses)
    const t = best || { id: ++S.trackId, w: raw, u: rawU, inside: raw > 0.5, lastBurst: 0, obj: b.obj ? b.obj.id : null };
    b.id = t.id;
    t.used = true; t.seen = now;
    const kw = fl && S.mode !== 5 ? 0.7 : 0.35;  // a flood's front moves fast and one way: follow it closely
                                                 // (Paint's one flood, the Reveal, only gates what is drawn)
    t.cx = b.cx; t.cy = b.cy; t.w = (1 - kw) * t.w + kw * raw; t.u = (1 - kw) * t.u + kw * rawU;
    t.cnt = b.cnt; t.frac = b.cnt / (GW * GH); t.box = b.box; t.hw = b.hw; t.fx = b.fx; t.fy = b.fy;
    if (S.mode === 5 && t.inside && world !== -1 && t.world != null && t.world !== -1 && world !== t.world
        && !isOwnKey(world) && !isOwnKey(t.world)) {   // (an object's own world: a setting, not a crossing)
      // Paint: from one mask straight into another is a crossing too, once the new one holds for two looks
      // (the edge between two masks jitters). (Elsewhere `world` is simply the current world.)
      t.pendN = t.pend === world ? t.pendN + 1 : 1; t.pend = world;
      if (t.pendN >= 2) { t.world = world; t.pend = null; if (best && crosses) onCrossing(t); }
    } else {
      t.pend = null;
      if (world !== -1) t.world = world;           // (stepping off the paint, they keep the last one, fading out)
      else if (b.obj && objSetting(b.obj.id).mode === 'real') t.world = -1;
    }
    if (!t.inside && t.w > 0.7 && best && crosses) onCrossing(t);
    if (t.w > 0.7) t.inside = true; else if (t.w < 0.3) t.inside = false;
    b.w = t.w; b.u = t.u; b.world = t.world; next.push(t);
    massIn += b.cnt * t.w; mass += b.cnt;
  });
  S.tracks = next; lastBlobs = blobs;
  lostTracks = prev.filter((t) => !t.used && now - t.seen < (t.obj != null ? 1000 : 700));   // (a prepared object: a second)
  lastFrameT = T;
  if (S.burst && !S.burst.fixed) {               // the burst box follows its person
    const t = next.find((x) => x.id === S.burst.id && x.used);
    if (t) { S.burst.box = padBox(t.box); S.burst.seen = now; }
    else if (now - S.burst.seen > 300) S.burst = null;
  }
  S.across = mass ? massIn / mass : 0;
  const a = aud(); if (a) a.setAcross(S.across);
  // (while a flood is open, render() uploads them every frame, fresh from its moving front)
  if (FEET.has(S.mode) && S.mode !== 5 && !fl) uploadPW(blobs, (b) => (S.seam === 'grow' ? b.u : b.w));   // (Paint: render, per world)
}
// The per-person weights (uPW) on the GW grid: each person's cells, grown by 2, hold value(blob) in 0..1
// (r) and 255 (g: a person is here; compositor.js feetAt).
function uploadPW(blobs, value) {
  const m = S.mask; if (!m) return;
  const GH = Math.round(GW * m.h / m.w);
  if (!pwU8 || pwU8.length !== 2 * GW * GH) pwU8 = new Uint8Array(2 * GW * GH);
  pwU8.fill(0);
  for (const b of blobs) {
    if (!b.grown || b.grownH !== GH) {             // each person's cells grown by 2, worked out once per blob
      const seen = new Uint8Array(GW * GH), g = [];
      for (const j of b.cells) {
        const x = j % GW, y = (j / GW) | 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          const i = yy * GW + xx; if (!seen[i]) { seen[i] = 1; g.push(i); }
        }
      }
      b.grown = Int32Array.from(g); b.grownH = GH;
    }
    const v = Math.round(value(b) * 255);
    for (const i of b.grown) { const q = 2 * i; pwU8[q] = Math.max(pwU8[q], v); pwU8[q + 1] = 255; }
  }
  comp.uploadRG8(comp.tex.pw, pwU8, GW, GH);
}
function onCrossing(t) {
  const now = clock();
  // a ring ripples out on the floor of the world they stepped into, from their feet
  if (!S.layers && !REDUCED) S.ripple = { x: t.fx, y: t.fy, key: S.mode === 5 && t.world != null && t.world !== -1 ? t.world : null, t0: now };
  if (editor && S.source === 'clip') {            // where in the clip people cross (the editor's timeline marks them)
    const at = frameTime(), log = (S.crossLog ||= []), rk = t.world != null && t.world !== -1 ? regionOf(t.world) : null;
    const into = rk ? rk.world : t.world != null && t.world !== -1 ? keyWorld(t.world) : S.world;   // (not a world tried on)
    if (!log.some((c) => Math.abs(c.t - at) < 0.6)) { log.push({ t: at, world: into }); if (editor) editor.renderCrossings(); }
  }
  if (now - (S.lastCrossT || 0) >= 600) {
    S.lastCrossT = now; S.crossings++;
    const a = aud(); if (a && !S.muted) a.whoosh();
  }
  if (CFG.floodHint && !S.floodHinted && !S.floodUsed && !S.layers) { S.floodHinted = true; toast('Hold to flood.', 3000); }
  if (!S.autoGlitch || S.layers) return;
  // a person, not a car or a merged crowd: upright, and between 0.5% and 8% of the frame
  if (t.hw < 1.3 || t.frac < 0.005 || t.frac > 0.08) return;
  if (editor && !S.spotlit && !S.exporting && S.video && S.source === 'clip') {
    // the first crossing after a scene opens is the one that explains the page: slow it down
    S.spotlit = true;
    S.video.playbackRate = 0.35;
    setTimeout(() => { if (S.video) S.video.playbackRate = 1; }, 1800);
    startBurst(t, 1600, t.id * 7919 + S.crossings);
    return;
  }
  if (now - (t.lastBurst || 0) < 2000 || now - (S.lastBurstT || 0) < 900) return;
  startBurst(t, 900, t.id * 7919 + S.crossings);
}
const padBox = (b) => [Math.max(0, b[0] - 0.04), Math.max(0, b[1] - 0.04), Math.min(1, b[2] + 0.04), Math.min(1, b[3] + 0.04)];
// The crosser flashes through styles, faster and faster (switch every 4, then 2, then 1 frame at 30 fps),
// and lands in the world. A figure covering more than 10% of the frame switches
// at most 3 times a second (flash safety).
function startBurst(t, ms, seed, fixed = false) {
  const now = clock();
  t.lastBurst = now; S.lastBurstT = now; S.bursts++;
  S.burstLog.push(now); if (S.burstLog.length > 32) S.burstLog.shift();     // (tests: the spacing of bursts)
  const box = padBox(t.box);
  const big = (box[2] - box[0]) * (box[3] - box[1]) > 0.10;
  const sched = [];
  for (let k = 0; k < ms;) { sched.push(k); k += big ? 334 : k < ms * 0.5 ? 133 : k < ms * 0.83 ? 67 : 33; }
  const key = S.mode === 5 && t.world != null && t.world !== -1 ? t.world : null;   // Paint: the mask they stepped into
  const into = key != null && keyWorld(key) >= 0 ? keyWorld(key) : S.world;
  const here = S.worlds[into].kind;
  const kinds = [...new Set([here, 1, 2, 3, 4, 5, 6, 7, 8])];
  let rs = (seed >>> 0) || 1;
  const rnd = () => (rs = (rs * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const styles = [];
  for (let i = 0; i < sched.length; i++) {
    let k;
    do { k = kinds[Math.floor(rnd() * kinds.length)]; } while (styles.length && k === styles[styles.length - 1] && kinds.length > 1);
    styles.push(k);
  }
  styles[styles.length - 1] = here;
  S.burst = { id: t.id, t0: now, ms, box, sched, styles, seen: now, fixed, world: into, key };
}
function burstState(now) {
  const b = S.burst;
  if (!b) return null;
  const el = now - b.t0;
  if (el >= b.ms) { S.burst = null; return null; }
  let i = 0;
  while (i + 1 < b.sched.length && b.sched[i + 1] <= el) i++;
  // c: in Grow the crosser's colour is in full during the burst, easing back to the rule's own over
  // its last quarter, so the landing does not pop
  return { box: b.box, per: b.styles[i], edge: el - b.sched[i] < 70, c: 1 - smooth01((el / b.ms - 0.75) / 0.25) };
}

// ------------------------------------------------------------------ worlds
function currentWorld() { return S.worlds[S.world]; }
const groupOf = (w) => (w.kind !== 0 ? 'filter' : w.group === 'yours' ? 'yours' : 'generated');
function displayName(w) {
  if (w.kind === 0) return w.name;
  const clash = S.worlds.some((o) => o.kind === 0 && o.name.toLowerCase() === w.name.toLowerCase());
  return clash ? `${w.name} (filter)` : w.name;
}
function regionStyleName(r) {
  if (r?.adain) return S.morphStyles?.[r.adain.style]?.label;
  const world = r && S.worlds[r.world];
  return world ? displayName(world) : '';
}
function worldLabel(w) {
  const g = groupOf(w);
  return g === 'generated' ? `${w.name} · one generated image` : g === 'yours' ? `${w.name} · your image` : `${displayName(w)} · filter`;
}
// generated worlds first, then your images, the filters: the chips, keys 1-9, N and auto-cycle agree. A
// scene with AI-restyled worlds offers only those: the filters (live shader effects) are for clips without.
function visualOrder() {
  const rank = { generated: 0, yours: 1, filter: 2 }, ai = S.worlds.some((w) => w.kind === 0);
  return S.worlds.map((w, i) => i).filter((i) => !ai || S.worlds[i].kind === 0)
    .sort((a, b) => rank[groupOf(S.worlds[a])] - rank[groupOf(S.worlds[b])] || a - b);
}
function stepWorld(d) { const o = visualOrder(); setWorld(o[(o.indexOf(S.world) + d + o.length) % o.length]); }
function setWorld(i, quiet = false) {
  if (i < 0 || i >= S.worlds.length) return;
  const old = currentWorld();
  if (old && i !== S.world) S.prevW = old;
  S.world = i;
  syncRungs();
  // Grow morphs the new world in from the horizon; Cut changes at once
  if (!quiet && !REDUCED && comp && S.plate && old && old !== currentWorld() && S.mode !== 5 && S.seam === 'grow') {
    endWave();
    S.wave = { t0: clock(), prevKind: old.kind, prevTex: old.tex, prevW: old, prevPattern: old.pattern,
               field: waveField(currentWorld(), old) };
  }
  const a = aud(); if (a) a.setWorld(i);
  if (!quiet) toast(S.mode === 5 ? `Paint with ${displayName(S.worlds[i])}` : worldLabel(S.worlds[i]));
  renderControls();
}
// A generated world's ladder (scenes.json worlds[i].ladder): the rung images between the plate and the
// world. Only the current world and the one before it are on the GPU (a world change unmakes the old
// world through its own rungs), in the two slots of the compositor's ladder texture. A world without
// rungs (made on the spot, or dropped in) grows straight from the plate: one step.
function syncRungs() {
  if (!comp || !S.plate) return;
  const want = [currentWorld(), S.prevW].filter((w) => w && w.kind === 0 && w.img);
  for (const w of want) {
    if (S.slots.includes(w)) continue;
    const s = want.includes(S.slots[0]) ? 1 : 0;
    const imgs = [...(w.ladder || []).slice(0, 2).map((r) => r.img), w.img];
    comp.setLadder(1 + 3 * s, imgs.map((im) => toImageData(im, canvas.width, canvas.height)));
    S.slots[s] = w;
  }
}
// Grow keeps people behind a world change's front in the old world's colour: both colour fields in one
// texture for the wave's 1.4 s (an old filter world colours people with its own filter instead).
function waveField(cur, old) {
  if (old.kind !== 0) return null;
  const id = { gx: 1, gy: 1, coeffs: IDENTITY_FIELD };
  return comp.newWaveField(cur.fieldData || id, old.fieldData || id);
}
function endWave() {
  if (S.wave && S.wave.field) comp.gl.deleteTexture(S.wave.field.tex);
  S.wave = null;
}
function ladderOf(w) {                   // {n steps above the plate, slot}; n 0: not loaded
  const s = w ? S.slots.indexOf(w) : -1;
  return s < 0 ? { n: 0, slot: 0 } : { n: Math.min(2, (w.ladder || []).length) + 1, slot: s };
}
// The per-person weights (uPW) hold each person's value under the current rule and seam. When the rule,
// the seam or the paint changes, recompute them from where people stand now (render does it once per
// frame), or a paused frame keeps the old ones until the next analysed frame. A flood outside Paint re-uploads its own.
function refreshPW() {
  if (!comp || !FEET.has(S.mode) || (S.mode !== 5 && floodState(clock()))) return;
  if (S.mode === 5) {                              // Paint: fresh values on the blobs; render uploads them per world
    for (const b of lastBlobs) {
      const r = objectRule(b, null); b.w = r.w; b.u = r.u;
      if (r.world !== -1 || (b.obj && objSetting(b.obj.id).mode === 'real')) b.world = r.world;
    }
    return;
  }
  const grow = S.seam === 'grow';
  uploadPW(lastBlobs, (b) => { const r = personRule(b, null); return grow ? r.u : r.w; });
}
function setSeam(s, quiet = false) {
  S.seam = s === 'cut' ? 'cut' : 'grow';
  S.pwStale = true;
  if (!quiet) toast(S.seam === 'grow' ? 'Morph: the world grows out of the filmed scene' : 'Cut: the exact seam');
  renderControls();
}
const MODE_TIPS = {
  4: 'Rule: depth. Tap or drag to choose how far the other world begins.',
  5: 'Paint where the world shows. Right-drag or the eraser paints reality back; scroll sizes the brush.',
  select: 'Select: point at the sky, a building, a parked car or the people, and click to give it the world. Click again to take it back.',
};
function setMode(m, quiet = false, tool = m === 5 ? S.tool : undefined) {
  if (tool) S.tool = tool;
  if (m !== S.mode) resetTracks();
  S.mode = m; S.burst = null; S.pwStale = true; S.hover = null;
  const tip = m === 5 && S.tool === 'select' ? MODE_TIPS.select : MODE_TIPS[m];
  if (!quiet) toast(tip || `Rule: ${MODES[m]}`, m === 5 ? 4500 : 2600);
  renderControls();
}
// ------------------------------------------------------------------ the paint brush (paint.js)
// A stroke paints the current world in (or, erasing, reality back) along the pointer's path. Sizes are
// in px at 768 wide, like every other length on the page.
// Several worlds can be painted at once: the current world chip is the brush's world.
function brushPx(r = S.brush.r) { return r * canvas.width / 768; }
function ensurePainting() { if (painting.resize(canvas.width, canvas.height)) dropPaintTex(); }
function dropPaintTex() { for (const t of paintTex.values()) comp.gl.deleteTexture(t); paintTex.clear(); infection.clear(); morphMasks.clear(); }
function texOf(k) { if (!paintTex.has(k)) paintTex.set(k, comp.newTexture()); return paintTex.get(k); }
function beginStroke(x, y, erase, r = S.brush.r) {
  ensurePainting();
  if (editor && !erase) editor.ensureRegion();
  painting.begin(paintKey(), brushPx(r), erase); painting.to(x, y);
  S.pwStale = true;
}
function strokeTo(x, y) { painting.to(x, y); S.pwStale = true; }
// the editor's Paint shapes (a line, a ring, a lens, a depth, the whole frame): one stroke, in one go
function paintShape(sh) {
  ensurePainting();
  if (editor) editor.ensureRegion();
  painting.shape(paintKey(), sh); S.pwStale = true;
  if (editor) editor.stroked();
  renderControls();
}
function endStroke() { painting.end(); S.pwStale = true; if (editor) editor.stroked(); renderControls(); }
function clearPaint(quiet = false) {
  painting.clear(); S.people = null; S.pwStale = true; renderControls();
  if (!quiet) toast('Paint cleared');
}
function undoPaint() {
  const ok = painting.undo(); S.pwStale = true; renderControls();
  toast(ok ? 'Undone' : 'Nothing to undo', 1000);
}
function resetPaint() { painting.reset(); S.people = null; S.hover = null; objectCanvases.clear(); outlines.clear(); if (comp) { dropPaintTex(); retainMorphTextures(new Set()); } S.pwStale = true; }   // a new scene
// ------------------------------------------------------------------ Select: objects (crossover.objects) and moving people
// An object of the empty scene (the sky, a building, a parked car) is a region of its id map: picking it
// fills that region in the world's paint, so it works with the brush, undo and Clear. The people (everyone
// the mask finds moving) are one group: clicking any of them gives them all the world, wherever they walk.
const objectCanvases = new Map();            // object id -> its region's canvases (paint.js fillRegion)
async function loadObjects(blob, names) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(bmp, 0, 0);
  const d = x.getImageData(0, 0, bmp.width, bmp.height).data, ids = new Uint8Array(bmp.width * bmp.height);
  for (let i = 0; i < ids.length; i++) ids[i] = d[4 * i];
  return { w: bmp.width, h: bmp.height, ids, names };
}
// A region as canvases for paint.js (PaintMask.fill), its edge softened over about a pixel (anti-aliased):
// white to paint it, black ('under') to clear it for another world, and black grown by 2 px to take it back
function objectRegion(id) {
  if (!S.objects) return null;
  if (objectCanvases.has(id)) return objectCanvases.get(id);
  const o = S.objects, W = o.w, H = o.h, n = W * H;
  let a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = o.ids[i] === id ? 1 : 0;
  const blur = (src) => {                     // a 3x3 box blur
    const out = new Float32Array(n);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let t = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) { t += src[yy * W + xx]; c++; }
      }
      out[y * W + x] = t / c;
    }
    return out;
  };
  const soft = blur(a), grown = blur(blur(a));
  const make = (v, alpha) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'), img = x.createImageData(W, H);
    for (let i = 0; i < n; i++) { img.data[4 * i] = img.data[4 * i + 1] = img.data[4 * i + 2] = v; img.data[4 * i + 3] = alpha(i); }
    x.putImageData(img, 0, 0);
    return c;
  };
  const r = { white: make(255, (i) => Math.round(soft[i] * 255)), under: make(0, (i) => Math.round(soft[i] * 255)),
              black: make(0, (i) => (grown[i] > 0 ? 255 : 0)) };
  objectCanvases.set(id, r);
  return r;
}
// What is under (x, y): a moving person or car (its blob, by its box) or else an object of the empty scene
// people stay as filmed, moving or still (a person the parts map found in the empty scene too)
const PERSON = /^(person|people|man|woman|child|pedestrian)s?$/i;
const stillObject = (k) => !!(k && S.objects && S.objects.names[k] && !PERSON.test(S.objects.names[k].trim()));
function pickAt(x, y) {                            // (a person or a car is not clicked: the object under them is)
  const o = S.objects;
  if (!o) return null;
  const k = o.ids[Math.min(o.h - 1, Math.floor(y * o.h)) * o.w + Math.min(o.w - 1, Math.floor(x * o.w))];
  return stillObject(k) ? { kind: 'object', id: k, name: o.names[k] } : null;
}
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// Give what is under (x, y) the current world, or take it back if it already has it.
function selectAt(x, y) {
  const hit = pickAt(x, y), w = S.world, wn = displayName(S.worlds[w]);
  if (!hit) { toast(S.objects ? 'Nothing to select here' : 'In this clip only the people can be selected', 3000); return null; }
  let back;
  if (hit.kind === 'people') {
    back = S.people === w;                          // the people are one group: everyone walking takes it
    S.people = back ? null : w;
  } else {
    ensurePainting();
    const top = painting.top(x, y);
    back = top.world === w && top.v > 0.5;
    painting.shape(w, { kind: 'object', id: hit.id, erase: back });
  }
  toast(back ? `${cap(hit.name)}: back to the filmed scene` : `${cap(hit.name)} → ${wn}`, 1800);
  S.pwStale = true; renderControls();
  return { ...hit, back };
}
// The editor's Object shape: what is under (x, y) goes into the selected mask (a new one if none): an object of
// the empty scene, as a shape stroke (undo and saving work as for any shape), or the people, whom the mask then
// carries wherever they walk. A second click on an object already in the mask takes it back out.
function selectObject(x, y) {
  const hit = pickAt(x, y);
  if (!hit) { toast(S.objects ? 'Nothing to select here' : 'In this clip only the people can be selected', 3000); return null; }
  editor.ensureRegion();
  const r = regionOf(S.region), wn = regionStyleName(r);
  let back;
  if (hit.kind === 'people') {
    back = !!r.people;
    editor.setPeople(r.id, !back);
  } else {
    const top = painting.top(x, y);
    back = top.world === r.id && top.v > 0.5;
    painting.shape(r.id, { kind: 'object', id: hit.id, erase: back });
    editor.stroked();
  }
  toast(back ? `${cap(hit.name)}: back to the filmed scene` : `${cap(hit.name)} → ${wn}`, 1800);
  S.pwStale = true; renderControls();
  return { ...hit, back };
}
// ---------------------------------------------------------------- the magic click (the editor's Select)
// Click anything: it becomes another world; click it again for the next one. Each object clicked (all the
// grass, the road, the sky) gets its own mask, so the people walking between them cross from world to
// world. Worlds go to objects by how much they change them: the mean |world - empty scene| inside the
// object (at 96 x 72), the strongest first, skipping worlds other masks already show.
let changeCache = null;
function worldsFor(hit) {
  const ai = visualOrder().filter((i) => S.worlds[i].kind === 0), filters = visualOrder().filter((i) => S.worlds[i].kind !== 0);
  if (hit.kind === 'people') return [...filters.filter((i) => /glass|pixel|ascii|comic|thermal|neon/i.test(S.worlds[i].name)), ...ai];
  const o = S.objects;
  if (!o || !S.plateData || !ai.length) return [...ai, ...filters];
  if (!changeCache || changeCache.o !== o || changeCache.worlds !== S.worlds.length) {
    const W = 96, H = 72, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const x = cv.getContext('2d', { willReadFrequently: true });
    const read = (src) => { x.clearRect(0, 0, W, H); x.drawImage(src, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
    const pc = document.createElement('canvas'); pc.width = S.plateData.width; pc.height = S.plateData.height;
    pc.getContext('2d').putImageData(S.plateData, 0, 0);
    const plate = read(pc), ids = new Uint8Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) ids[j * W + i] = o.ids[Math.floor((j + 0.5) * o.h / H) * o.w + Math.floor((i + 0.5) * o.w / W)];
    const change = new Map();                       // world -> per object id, the mean change
    for (const wi of ai) {
      if (!S.worlds[wi].img) continue;
      const d = read(S.worlds[wi].img), sum = new Float64Array(256), n = new Float64Array(256);
      for (let p = 0; p < W * H; p++) {
        const k = ids[p], q = 4 * p;
        sum[k] += Math.abs(d[q] - plate[q]) + Math.abs(d[q + 1] - plate[q + 1]) + Math.abs(d[q + 2] - plate[q + 2]); n[k]++;
      }
      change.set(wi, sum.map((v, k) => (n[k] ? v / n[k] : 0)));
    }
    changeCache = { o, worlds: S.worlds.length, change };
  }
  const c = changeCache.change, k = hit.id;
  return [...ai.slice().sort((a, b) => ((c.get(b) || [])[k] || 0) - ((c.get(a) || [])[k] || 0)), ...filters];
}
// the world a click on this would give: the next one for a thing that has a mask, else the best unused one
function nextWorldFor(hit) {
  const key = hit.kind === 'people' ? 'people' : `o${hit.id}`;
  const r = S.regions.find((q) => q.obj === key);
  const used = new Set(S.regions.filter((q) => q !== r).map((q) => q.world));
  const order = worldsFor(hit), free = order.filter((w) => !used.has(w));
  if (!r) return free[0] ?? order[0];
  const after = order.slice(order.indexOf(r.world) + 1).concat(order.slice(0, order.indexOf(r.world)));
  return after.find((w) => !used.has(w)) ?? after[0];
}
function magicAt(x, y, { quiet = false } = {}) {
  const hit = pickAt(x, y);
  if (!hit) { if (!quiet) toast(S.objects ? 'Nothing to change here' : 'In this clip only the people can change world', 2500); return null; }
  const key = hit.kind === 'people' ? 'people' : `o${hit.id}`, w = nextWorldFor(hit);
  let r = S.regions.find((q) => q.obj === key);
  if (r) editor.setMaskWorld(r.id, w);
  else {
    const people = hit.kind === 'people';
    r = editor.makeMask({ world: w, name: cap(hit.name), obj: key, people, shape: people ? null : { kind: 'object', id: hit.id } });
    if (!people && !S.exporting && !r.keys) splashes.set(r.id, { x, y, t0: performance.now() });   // (a timed change spreads its own way)
  }
  if (!quiet) toast(`${cap(hit.name)} → ${displayName(S.worlds[w])}`, 2500);
  S.pwStale = true; renderControls();
  return { ...hit, world: w };
}
// A composition (Surprise me): one of the two biggest things people walk on in a world, the other left
// filmed (so people cross from the real into the painted), and the biggest thing above them in another
// world. pick(order) chooses a world from each object's ranking (one of the strongest few, at random).
const GROUND = /grass|lawn|road|car park|sidewalk|floor|sand|gravel|path|earth|ground|field|dirt|pavement|runway/i;
function compose(pick) {
  const o = S.objects; if (!o) return 0;
  const area = new Float64Array(256), sx = new Float64Array(256), sy = new Float64Array(256);
  for (let i = 0; i < o.ids.length; i += 3) { const k = o.ids[i]; area[k]++; sx[k] += (i % o.w) / o.w; sy[k] += Math.floor(i / o.w) / o.h; }
  const ids = Object.keys(o.names).map(Number).filter((k) => area[k] > 0).sort((a, b) => area[b] - area[a]);
  const grounds = ids.filter((k) => GROUND.test(o.names[k])).slice(0, 2);
  const ground = grounds.length > 1 ? [grounds[Math.floor(Math.random() * 2)]] : grounds;   // the other one stays filmed
  const above = ids.filter((k) => !GROUND.test(o.names[k]) && /sky|building|tree|wall|house|skyscraper|shop front/i.test(o.names[k])).slice(0, 1);
  let n = 0;
  for (const k of [...ground, ...above]) {
    const hit = { kind: 'object', id: k, name: o.names[k] };
    const used = new Set(S.regions.map((q) => q.world)), order = worldsFor(hit).filter((w) => !used.has(w));
    if (!order.length) continue;
    const r = editor.makeMask({ world: pick(order), name: cap(o.names[k]), obj: `o${k}`, shape: { kind: 'object', id: k } });
    if (!S.exporting) splashes.set(r.id, { x: sx[k] / area[k], y: sy[k] / area[k], t0: performance.now() + 500 + 450 * n });   // one after another
    n++;
  }
  S.pwStale = true; renderControls();
  return n;
}
// The opening: the biggest thing people walk on (the floor, the grass, the road) in the scene's world, so the
// first thing you see is the filmed people moving over a painted ground
function starter(world = S.world) {
  const o = S.objects; if (!o) return 0;
  const area = new Float64Array(256), sx = new Float64Array(256), sy = new Float64Array(256);
  for (let i = 0; i < o.ids.length; i++) { const k = o.ids[i]; area[k]++; sx[k] += (i % o.w) / o.w; sy[k] += Math.floor(i / o.w) / o.h; }
  const ids = Object.keys(o.names).map(Number).filter((k) => area[k] > 0).sort((a, b) => area[b] - area[a]);
  const k = ids.find((i) => GROUND.test(o.names[i].toLowerCase())) ?? ids[0];
  if (k == null || S.regions.some((q) => q.obj === `o${k}`)) return 0;
  const r = editor.makeMask({ world, name: cap(o.names[k]), obj: `o${k}`, shape: { kind: 'object', id: k } });
  if (!S.exporting) splashes.set(r.id, { x: sx[k] / area[k], y: sy[k] / area[k], t0: performance.now() + 600 });
  S.pwStale = true; renderControls();
  return 1;
}
// An object given a world from the editor's list: its mask (or the world of the one it has), splashing out
// from its middle as a double-click's does
function giveObject(k, w) {
  const o = S.objects; if (!o || !o.names[k]) return null;
  let r = S.regions.find((q) => q.obj === `o${k}`);
  if (r) { editor.setMaskWorld(r.id, w); return r; }
  r = editor.makeMask({ world: w, name: cap(o.names[k]), obj: `o${k}`, shape: { kind: 'object', id: k } });
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < o.ids.length; i++) if (o.ids[i] === k) { n++; sx += (i % o.w) / o.w; sy += Math.floor(i / o.w) / o.h; }
  if (n && !S.exporting && !r.keys) splashes.set(r.id, { x: sx / n, y: sy / n, t0: performance.now() });
  S.pwStale = true; renderControls();
  return r;
}
// A shared link's mask (editor.js share): an object of the empty scene (an older link's opening line opens
// as the opening ground; its people stay as filmed)
function sharedMask(key, w, adain = null) {
  if (key === 'line') return starter(w);
  if (key === 'people') return null;
  const id = +key.slice(1), o = S.objects;
  if (!o || !o.names[id] || !/^o\d+$/.test(key)) return null;
  return editor.makeMask({ world: w, name: cap(o.names[id]), obj: key, shape: { kind: 'object', id }, adain });
}
function surprise() {
  if (!S.objects) { toast('This clip has no objects to compose', 2500); return 0; }
  const n = editor.group(() => {                    // (one undo step)
    editor.clearMasks();
    const made = compose((order) => order[Math.floor(Math.random() * Math.min(3, order.length))]);
    if (Math.random() < 0.5) {                      // sometimes the people too
      const f = worldsFor({ kind: 'people' }).filter((w) => S.worlds[w].kind !== 0);
      if (f.length) editor.makeMask({ world: f[Math.floor(Math.random() * f.length)], name: 'People', obj: 'people', people: true });
    }
    return made;
  });
  S.pwStale = true; renderControls();
  return n;
}
function setEraser(on) { S.brush.erase = on; renderControls(); }

// ------------------------------------------------------------------ export (export.js)
// Saves what you see as a video: the clip from its start, every frame drawn once and the people analysed
// frame by frame, as in playback. Playback pauses meanwhile and resumes where it was. Pressing Export
// again stops it. If the viewer turns the save down, the file is kept and the button offers it again.
let exportJob = null;
// The before/after picture: the filmed frame on top, the result below, each labelled; two 16:9 or 4:3
// pictures stacked come close to a phone's portrait screen
function stackFrame(out, frame) {
  const x = out.getContext('2d'), W = canvas.width, H = canvas.height, s = W / 768;
  x.drawImage(frame, 0, 0, W, H);
  x.drawImage(canvas, 0, H, W, H);
  x.fillStyle = '#000'; x.fillRect(0, H - Math.round(s), W, Math.round(2 * s));
  const label = (t, y) => {
    x.font = `600 ${Math.round(18 * s)}px system-ui, sans-serif`;
    const w = x.measureText(t).width + 20 * s;
    x.fillStyle = 'rgba(10,12,16,.72)'; x.beginPath(); x.roundRect(12 * s, y, w, 30 * s, 15 * s); x.fill();
    x.fillStyle = '#fff'; x.fillText(t, 22 * s, y + 21 * s);
  };
  label('Filmed', 12 * s);
  label('Worlds', H + 12 * s);
}
// The Reveal: the editor's video opens on the filmed scene, and a glowing ring opens on the ground (a
// flood, which in Paint gates the paint) from the feet of the walker nearest the middle, the painted worlds
// pouring out behind it. It slows as it goes (floodState), so it is past the frame's corners by about 1.4 s
// and has covered it, Morph's band too, by REVEAL_MS; then it goes, and every frame is the plain result.
// (Before & after has no Reveal: its top half is the filmed scene already.)
const REVEAL_MS = 2400;
function revealFrom() {
  const d = (t) => Math.hypot(t.cx - 0.5, t.cy - 0.5);
  const t = S.tracks.filter((t) => t.fx != null).sort((a, b) => d(a) - d(b))[0];
  return t ? { x: t.fx, y: Math.min(0.999, t.fy) } : { x: 0.5, y: 0.8 };   // (nobody: a point on the ground)
}
async function exportClip({ start = 0, end = null, save = true, stack = false, reveal = !!editor && !stack } = {}) {
  if (exportJob) { exportJob.abort(); return null; }
  if (S.exportWait) { S.exportWait = null; toast('Export stopped'); renderControls(); return null; }
  if (save && S.unsaved) return saveExport(true);
  const v = S.video;
  if (!comp || !v || S.source !== 'clip' || !S.plate || switching || !isFinite(v.duration)) {
    toast('Export needs the empty scene first', 3000);
    return null;
  }
  if (save && !canSave()) { toast('Saving isn’t available here', 4000); return null; }
  if (prepJob && !S.objs && S.objTracked) {       // the export reads the objects the preview shows
    const wait = S.exportWait = {}, g = sceneGen;
    toast('Finding objects first…', 60000); renderControls();
    await S.objTracked;                             // (always settles: prepareObjects' finally)
    if (S.exportWait !== wait) return null;         // (stopped meanwhile)
    S.exportWait = null; toast('', 0);
    // (another clip, or the same one again, may have been opened meanwhile: that one is not ready)
    if (exportJob || S.exporting || g !== sceneGen || S.video !== v || switching || !S.plate) { renderControls(); return null; }
    if (editor) editor.present(false);              // (P meanwhile: the export's progress and Stop must show)
  }
  const morphs = [...new Set(S.regions.filter((r) => !r.hidden && r.adain).map((r) => r.adain.style))];
  if (morphs.some((id) => !morphTextures.get(id)?.texture)) {
    const wait = S.exportWait = {};
    toast('Loading style textures…', 60000); renderControls();
    const ready = await Promise.all(morphs.map((id) => morphTexture(id)?.ready));
    if (S.exportWait !== wait) return null;
    S.exportWait = null;
    if (!ready.every(Boolean)) { toast('Could not load the style textures for export'); renderControls(); return null; }
    if (S.video !== v || switching || exportJob) { renderControls(); return null; }
    toast('', 0);
  }
  const stop = Math.min(end == null ? v.duration : end, v.duration);
  const was = { playing: !v.paused };
  exportJob = new AbortController();
  v.pause();
  S.exporting = true; S.exportProgress = 0;
  const keep = { tracks: S.tracks, lost: lostTracks, at: lastFrameT, split: S.split };
  if (stack) S.split = null;                       // (before & after: the after half is all painted)
  reveal = reveal && S.mode === 5 && (painting.worlds().length > 0 || peopleKey() != null);   // (nothing painted: nothing to reveal)
  let from = null;                                 // where the Reveal opens, from the first frame's people
  resetTracks(); lastFrameT = start - 1e-3; S.mask = null; S.flood = null; S.ripple = null;
  renderControls();
  let res = null, err = null;
  try {
    const file = S.clipFile || await fetchBlob(v.currentSrc);   // (the kiosk's clip has no file yet)
    const base = performance.now();
    const out = stack ? Object.assign(document.createElement('canvas'), { width: canvas.width, height: 2 * canvas.height }) : canvas;
    res = await exportVideo({
      canvas, out, file, start, end: stop, signal: exportJob.signal,
      step: (frame, t, ts) => {
        heldFrame = frame; clockAt = base + t * 1000; S.frameT = ts; onVideoFrame();
        if (reveal) {
          from ||= revealFrom();
          S.flood = t * 1000 < REVEAL_MS ? { ...from, hold: t * 1000 / REVEAL_MS, held: false, by: 'reveal' } : null;
        }
        render(clockAt);
        if (stack) stackFrame(out, frame);           // (right after drawing: the WebGL picture is still there)
      },
      onProgress: (f) => { S.exportProgress = f; renderExportButton(); },
    });
  } catch (e) { err = e; }
  // Back on the wall clock. The clip's clock may have run ahead of it (a fast export) or behind: times saved
  // on it move over by the difference, so each keeps how long ago it was; tracks and bursts start afresh.
  const shift = clockAt == null ? 0 : performance.now() - clockAt;
  S.lastFpsT += shift; S.lastCycle += shift;
  if (S.glitchUntil) S.glitchUntil += shift;
  if (S.wave) S.wave.t0 += shift;
  if (S.ripple) S.ripple.t0 += shift;
  if (movedSince) movedSince += shift;
  heldFrame = null; clockAt = null; S.frameT = null; S.exporting = false; exportJob = null; S.split = keep.split;
  if (reveal) S.flood = null;                      // (stopped mid-Reveal)
  // the video resumes where it was, so do the tracks and picks
  S.tracks = keep.tracks; lostTracks = keep.lost; lastFrameT = keep.at;
  for (const t of [...S.tracks, ...lostTracks]) t.seen = performance.now();
  S.burst = null; S.lastCrossT = 0; S.lastBurstT = 0;
  if (was.playing) v.play().catch(() => {});        // (the video itself never moved)
  renderControls();
  if (err) { log(`export: ${err.message || err}`); toast(`Export failed: ${err.message || err}`, 8000); return null; }
  if (!res) { toast('Export stopped'); return null; }
  S.lastExport = res;
  const slug = (x) => String(x || 'clip').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const editName = stack ? 'before-after' : S.flux ? 'flux' : slug(displayName(currentWorld()));
  const name = `worlds-${slug(S.scenes[S.scene] ? S.scenes[S.scene].name : 'your-video')}-${editName}.${res.ext}`;
  toast(`Exported (${(res.blob.size / 1e6).toFixed(1)} MB)`);
  if (save) { S.unsaved = { blob: res.blob, name }; await saveExport(); }
  return { ext: res.ext, frames: res.frames, bytes: res.blob.size, name };
}
// Offer the exported file. Turned down the first time (or a prompt already open): it stays, and the button
// reads "Save video". Turned down again: it goes, and the button exports afresh.
async function saveExport(again = false) {
  const u = S.unsaved;
  try { await saveFile(u.blob, u.name); S.unsaved = null; }
  catch (e) {
    const code = e && e.code, keep = code === 'rate_limited' || (code === 'declined' && !again);
    if (!keep) S.unsaved = null;
    toast(code === 'rate_limited' ? 'A save prompt is already open.'
      : code === 'declined' ? (keep ? 'Not saved. Press Save video.' : 'Not saved')
      : `Could not save: ${(e && (e.message || code)) || e}`, 6000);
  }
  renderExportButton();
  return null;
}
function renderExportButton() {
  if (editor) { editor.renderTop(); return; }
  const b = $('b-export'); if (!b) return;
  b.hidden = !canSave();                             // (a view that cannot save offers no Export)
  b.textContent = S.exporting ? `Exporting ${Math.round(100 * (S.exportProgress || 0))}% · stop` : S.unsaved ? 'Save video' : 'Export';
  b.setAttribute('aria-pressed', String(!!S.exporting));
}
// No other clip while exporting: Export steps through this one.
function exportBusy() {
  if (!S.exporting) return false;
  toast('Still exporting', 2000);
  renderControls();                                  // (puts the scene menu back)
  return true;
}
function setField(w, coeffs, gx = 1, gy = 1) {
  if (w.field) comp.gl.deleteTexture(w.field.tex);
  w.field = comp.newField(gx, gy, coeffs);
  w.fieldData = { gx, gy, coeffs };
}
// ladder: [{img, n, src}] rung images from the plate's side (see syncRungs); pattern: 'dots' grows its
// detail in halftone dots (Cyberpunk, Comic)
// A world's colours from dark to light: its pixels sorted by brightness, in 16 equal groups. A person picked
// into the world is repainted along it by their own brightness (a gradient map), so they wear its palette.
function rampOf(data) {
  const d = data.data, px = [];
  for (let i = 0; i < d.length; i += 4 * 9) px.push([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
  const y = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  px.sort((a, b) => y(a) - y(b));
  const ramp = new Float32Array(48);
  for (let k = 0; k < 16; k++) {
    const part = px.slice(Math.floor(k * px.length / 16), Math.max(Math.floor((k + 1) * px.length / 16), Math.floor(k * px.length / 16) + 1));
    const m = [0, 1, 2].map((c) => part.reduce((t, q) => t + q[c], 0) / part.length), my = y(m);
    for (let c = 0; c < 3; c++) ramp[3 * k + c] = Math.min(1, Math.max(0, my + 1.3 * (m[c] - my)));   // a little more colourful
  }
  return ramp;
}
async function addImageWorld(name, src, url, { quiet = false, group = 'generated', colour = null, gen = null,
                                              ladder = null, pattern = null } = {}) {
  const bmp = src instanceof ImageBitmap ? src : await createImageBitmap(src);
  const w = { name, kind: 0, img: bmp, url, group, gen, baked: !!colour, field: null,
              ladder: (ladder || []).map((r) => ({ img: r.img, n: r.n, src: r.src })),
              pattern: pattern || (/cyberpunk|comic/i.test(name) ? 'dots' : 'noise') };
  const data = toImageData(bmp, canvas.width, canvas.height);
  w.ramp = rampOf(data);
  w.tex = comp.newTexture();
  comp.uploadImage(w.tex, data);
  if (colour) setField(w, colour.a, colour.gx, colour.gy);
  else setField(w, S.plateData ? fitColourField(S.plateData, data) : IDENTITY_FIELD);
  S.worlds.push(w);
  if (!quiet) toast(`New world: ${name}`);
  renderControls();
  return S.worlds.length - 1;
}
function removeImageWorlds() {           // image worlds belong to one view; drop them when the view changes
  endWave(); S.prevW = null; S.slots = [null, null];
  for (const w of S.worlds) if (w.kind === 0) {
    if (w.tex) comp.gl.deleteTexture(w.tex);
    if (w.field) comp.gl.deleteTexture(w.field.tex);
  }
  S.worlds = S.worlds.filter((w) => w.kind !== 0);
  S.world = Math.min(S.world, S.worlds.length - 1);
}

// ------------------------------------------------------------------ recorded scenes (hosted demo)
// A scene is a fixed-camera clip with its empty scene, generated worlds (each with its colour field),
// a depth map, and what Stable Diffusion was given, all made offline (scripts/build_portal_artifact.py).
let sceneGen = 0;
async function fetchBlob(src) {
  const r = await fetch(src);
  if (!r.ok) throw new Error(`could not load ${src} (${r.status})`);
  return r.blob();
}
// (after a scene's last await, the old clip having played on meanwhile: this scene's first crossing, its own
// timeline, and mask ids that start again at m1)
function freshScene() { S.spotlit = false; S.crossLog = []; S.ripple = null; }
async function loadScene(i) {
  const sc = S.scenes[i]; if (!sc || exportBusy()) return;
  const g = ++sceneGen;
  toast(`Loading ${sc.name}…`, 20000);
  try {
    const bitmap = (src) => fetchBlob(src).then((b) => createImageBitmap(b));
    const [clip, plate, far, objects, matte, flow, ...worlds] = await Promise.all([         // each world: [image, ...its rungs]
      fetchBlob(sc.clip), bitmap(sc.plate),
      sc.far ? fetchBlob(sc.far).then((b) => decodeFar(b, sc.farGmax || 0.02)) : null,
      sc.objects ? fetchBlob(sc.objects.src).then((b) => loadObjects(b, sc.objects.names)) : null,
      sc.matte ? loadFrameBytes(sc.matte).catch((e) => { if (sc.flux) throw e; return null; }) : null,
      sc.flux?.flow ? loadFrameBytes(sc.flux.flow, 2) : null,
      ...sc.worlds.map((w) => Promise.all([bitmap(w.src), ...(w.ladder || []).map((r) => bitmap(r.src))]))]);
    if (g !== sceneGen || exportBusy()) return;    // (also an export started while this was loading)
    if (editor) editor.flushSave();                 // (a save still pending goes under the old scene's name)
    removeImageWorlds();
    stopPrepare();
    S.scene = i; S.upload = null;
    S.unsaved = null;
    resetPaint();
    S.flux = !!sc.flux; S.fluxFlow = flow;
    S.morphStyles = sc.flux?.styles || adainCatalog[sc.id] || null;
    S.objects = objects;
    S.matte = matte;
    S.objDefault = OBJ_REAL;
    S.layers = false; S.layer = -1;
    await useSource('clip', { src: URL.createObjectURL(clip), file: clip, plate, startTime: sc.startTime || 0 });
    if (g !== sceneGen) return;                    // another clip was asked for meanwhile: it takes over
    setFar(far);
    if (sc.line) Object.assign(S.line, sc.line);
    if (sc.portal) Object.assign(S.portal, sc.portal);
    if (sc.tau != null) S.tau = sc.tau;
    for (let k = 0; k < worlds.length; k++) {
      const w = sc.worlds[k], [img, ...rungs] = worlds[k];
      const ladder = (w.ladder || []).map((r, j) => ({ img: rungs[j], n: r.n, src: r.src }));
      await addImageWorld(w.name, img, w.src, { quiet: true, colour: w.colour, gen: w.gen, ladder, pattern: w.pattern });
      if (g !== sceneGen) return;
    }
    const start = S.worlds.findIndex((w) => w.kind === 0 && w.name === sc.startWorld);
    setWorld(start >= 0 ? start : visualOrder()[0], true);
    freshScene();
    if (editor) {
      editor.sceneLoaded();
      if (!sc.flux) prepareObjects(clip, { key: `scene:${sc.id || sc.name}:${clip.size}`, tracks: sc.tracks });
    } else toast(`${sc.name}: ${worldLabel(currentWorld())}`);
  } catch (e) {
    log(`scene ${sc.name}: ${e.message || e}`);
    toast(`Could not load ${sc.name}: ${e.message || e}`, 8000);
  }
  renderControls();
}
async function useVideoFile(file) {
  if (exportBusy()) return;
  if (editor) editor.flushSave();
  const g = ++sceneGen;
  removeImageWorlds();
  stopPrepare();
  S.regions = []; S.region = null;                 // (the editor: the last scene's masks go with its worlds)
  S.scene = -1; S.plate = null; S.layers = false;
  movedSince = 0; movedWarned = false;
  S.unsaved = null; S.upload = null; S.matte = null; S.objDefault = OBJ_REAL;
  resetPaint();
  S.flux = false; S.fluxFlow = null;
  S.morphStyles = null;
  S.objects = null;
  try {
    const [id] = await Promise.all([fileId(file).catch(() => null), useSource('clip', { src: URL.createObjectURL(file), file })]);
    if (g !== sceneGen) return;
    setFar(null);
    freshScene();
    // (picked from Recent videos: say so when it is another video)
    const want = S.expectUpload; S.expectUpload = null;
    if (id) {
      S.upload = { id, name: file.name };
      remember({ id, name: file.name, duration: isFinite(S.video.duration) ? S.video.duration : null });
    }
    if (editor) {
      editor.sceneLoaded(); prepareObjects(file, { plate: true, key: id ? `upload:${id}` : null });
      if (want && id && want.id !== id) toast('Not the video you picked.', 4000);   // (after sceneLoaded's own)
    } else toast('Capturing the empty scene…', 4000);
  } catch (e) {
    toast(`Can’t play ${file.name}. Try an MP4.`, 6000);
    log(`video file: ${e}`);
  }
  renderControls();
}

// ------------------------------------------------------------------ the Prepare pass (objects.js)
// After a clip loads, the editor decodes it once: your own video's empty scene, from frames across the whole
// clip (the live capture's first seconds stand in meanwhile), then every frame's objects. Export waits for it,
// so the export and the preview read the same objects. A scene can bring its objects already tracked
// (tracks: a pass made offline, e.g. by a segmentation model), and then nothing is decoded.
let prepJob = null;
async function loadTracks(src) {
  const c = await (await fetch(src)).json();
  return new Prepared({ ...c, times: Float64Array.from(c.times), runs: c.runs.map((r) => Uint16Array.from(r)) }, c.mw, c.mh);
}
function prepareObjects(file, { plate = false, key = null, tracks = null } = {}) {
  if (!editor || !comp || !file) return null;
  if (prepJob) prepJob.abort();
  const job = prepJob = new AbortController(), { signal } = job, upload = S.upload;
  S.objs = null; S.object = null; S.tracks = [];
  const set = (f, step) => { if (prepJob === job) { S.objPrep = { f, step }; editor.objectsChanged(); } };
  set(0, plate ? 'scene' : 'objects');
  const w = canvas.width, h = canvas.height;
  let resolveTracked;
  S.objTracked = new Promise((r) => { resolveTracked = r; });
  S.objPrepPromise = (async () => {
    try {
      const base = plate ? 0.3 : 0;
      if (plate) {
        const pw = Math.min(w, 960), ph = Math.round(pw * h / w);
        const c = key ? await loadPass(`plate:${key}`) : null;
        let img = c && c.w === pw && c.h === ph ? new ImageData(new Uint8ClampedArray(c.data), pw, ph) : null;
        if (!img) {
          img = await medianPlate(file, pw, ph, 40, { signal, onProgress: (f) => set(base * f, 'scene') });
          if (img && key) savePass(`plate:${key}`, { w: pw, h: ph, data: img.data });
        }
        if (!img || signal.aborted) return;
        S.capture = null;                           // the whole clip's empty scene replaces the live one
        const full = pw === w ? img : toImageData(await createImageBitmap(img), w, h);
        if (signal.aborted) return;                 // (another clip was opened meanwhile)
        setPlate(full);
        if (key && S.plateData) findDepth(key, S.plateData);
        if (upload && S.plateData) { try { remember({ id: upload.id, thumb: thumbOf(S.plateData) }); } catch { /* no thumbnail */ } }
      }
      if (!S.plateData) return;
      let tracked = false;
      const onTracked = (P) => {
        if (signal.aborted) return;
        tracked = true;
        S.objs = P; S.tracks = []; S.pwStale = true;
        log(`objects: ${P.objects.length} in ${P.times.length} frames`);
        resolveTracked();
        editor.objectsReady();
      };
      if (tracks) {
        const P = await loadTracks(tracks);
        if (signal.aborted) return;
        onTracked(P); S.objPrep = null; editor.objectsChanged();
        return;
      }
      const res = await prepare(file, S.plateData, w, h, { signal, log, key, names: CFG.detector,
        onProgress: (f) => set(base + (1 - base) * f, tracked ? 'names' : 'objects'),
        // the objects can be used (and exported) as soon as they are tracked; names and thumbnails follow
        onTracked });
      if (!res || signal.aborted) return;
      S.objPrep = null;
      editor.objectsChanged();
    } catch (e) {
      if (signal.aborted) return;
      log(`objects: ${e.message || e}`);
      S.objPrep = { error: true }; editor.objectsChanged();
    } finally { if (prepJob === job) prepJob = null; resolveTracked(); }
  })();
  return S.objPrepPromise;
}
function stopPrepare() {
  if (prepJob) prepJob.abort();
  if (depthJob) depthJob.abort();
  prepJob = depthJob = null; S.objs = null; S.objPrep = null; S.object = null; S.farPrep = null;
}

// Your own video's depth (depth.js), from its empty scene, alongside the objects: kept per clip like the
// pass. Until it lands, depth shapes use "higher is farther"; they are redrawn with it when it does.
let depthJob = null;
function findDepth(key, img) {
  if (!CFG.depth) return;
  if (depthJob) depthJob.abort();
  const job = depthJob = new AbortController(), g = sceneGen, w = canvas.width, h = canvas.height;
  const live = () => depthJob === job && g === sceneGen;
  const set = (f) => { if (live()) { S.farPrep = f == null ? null : { f }; if (editor) editor.depthChanged(); } };
  set(0);
  (async () => {
    try {
      const fw = Math.max(1, Math.floor(w / 2)), fh = Math.max(1, Math.floor(h / 2));
      const c = await loadPass(`far:${key}`);
      let far = c && c.w === fw && c.h === fh ? { w: fw, h: fh, f: new Float32Array(c.f), fg: new Float32Array(c.fg) } : null;
      if (!far) {
        const { estimateFar } = await import('./depth.js');
        if (!live()) return;
        far = await estimateFar(img, w, h, { signal: job.signal, log, onProgress: set });
        if (live()) savePass(`far:${key}`, { w: far.w, h: far.h, f: far.f, fg: far.fg });
      }
      while (S.exporting && live()) await new Promise((r) => setTimeout(r, 300));   // not mid-export
      if (!live()) return;
      setFar(far);
      log(`depth: ${far.w}x${far.h}`);
    } catch (e) {
      if (live()) log(`depth: ${e.message || e}`);           // no model here: lower stays nearer
    } finally {
      if (depthJob === job) { depthJob = null; S.farPrep = null; if (editor) editor.depthChanged(); }
    }
  })();
}

// ------------------------------------------------------------------ local server: generated worlds
async function checkServer() {
  try {
    const r = await fetch('./api/status', { cache: 'no-store' });
    S.server = r.ok && (await r.json()).server === true;
  } catch { S.server = false; }
  log(`world server: ${S.server ? 'yes' : 'no (filter worlds only)'}`);
}
async function sendPlate() {
  const c = new OffscreenCanvas(canvas.width, canvas.height);
  c.getContext('2d').putImageData(S.plateData, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/png' });
  try {
    const r = await fetch('./api/plate', { method: 'POST', body: blob, headers: { 'Content-Type': 'image/png' } });
    const j = await r.json();
    S.job = j.job;
    toast('Generating worlds from this scene…', 4000);
  } catch (e) { log(`plate upload failed: ${e}`); }
}
async function pollWorlds() {
  if (!S.server || !S.job) return;
  try {
    const r = await fetch(`./api/worlds?job=${encodeURIComponent(S.job)}`, { cache: 'no-store' });
    const j = await r.json();
    for (const w of j.worlds || []) {
      if (S.loaded.has(w.url)) continue;
      S.loaded.add(w.url);
      const img = await (await fetch(w.url, { cache: 'no-store' })).blob();
      await addImageWorld(w.label, img, w.url);
    }
    S.progress = j.progress || '';
  } catch (e) { log(`poll failed: ${e}`); }
}
setInterval(pollWorlds, 3000);

// ------------------------------------------------------------------ render loop
// Layers view geometry: six frame-shaped tiles of W/3 x H/3, 3x2 on a wide stage and 2x3 on a tall
// one (the drawing buffer stays the frame size). Returns screen-space rects (top-left origin).
function tileRects() {
  const W = canvas.width, H = canvas.height, tw = W / 3, th = H / 3;
  const st = $('stage').getBoundingClientRect();
  const tall = st.height > st.width;
  const L = layersHere(), per = tall ? 2 : 3;
  return L.map((_, k) => {
    const col = k % per, row = (k / per) | 0, inRow = Math.min(per, L.length - row * per);
    const x0 = (tall ? W / 6 : 0) + (per - inRow) * tw / 2, y0 = tall ? 0 : H / 6;   // (a short last row is centred)
    return { x: Math.round(x0 + col * tw), y: Math.round(y0 + row * th), w: Math.round(tw), h: Math.round(th) };
  });
}
const narrowStage = () => $('stage').getBoundingClientRect().width < 520;
function frame(now) {
  requestAnimationFrame(frame);
  if (!S.exporting) render(now);                    // (Export draws its own frames)
}
// Draw one frame. `over` lets tests force a view synchronously (then read the pixels in the same task).
function render(now, over = {}) {
  if (!comp || !S.video) return false;
  const v = frameSource();
  if (v && !(S.camWithMatte && v === S.video)) comp.uploadImage(comp.tex.cam, v);   // (with a matte: onVideoFrame)
  else if (!v && over.view == null && over.rung == null) return false;   // (a forced view needs no camera frame)
  if (S.autoCycle && now - S.lastCycle > 6000 && !over.view && over.rung == null) { S.lastCycle = now; stepWorld(1); }
  const W = canvas.width, H = canvas.height, w = currentWorld();
  let bg = w.kind, per = w.kind, worldTex = w.tex, field = w.field, lad = ladderOf(w), pattern = w.pattern;
  let glitch = 0;
  if (now < S.glitchUntil) {             // the manual glitch: the person flashes through worlds, the frame tears
    glitch = 1;
    const kinds = [w.kind, 1, 2, 3, 4, 5, 6, 7, 8];
    per = kinds[(Math.random() * kinds.length) | 0];
    if (Math.random() < 0.15) {
      const kb = S.worlds[(Math.random() * S.worlds.length) | 0];
      bg = kb.kind; worldTex = kb.tex; lad = ladderOf(kb); pattern = kb.pattern;
    }
  }
  if (bg === 0 && !worldTex) bg = 1;
  const bs = burstState(now);
  // the world-change wave: Cut rolls a thin front over 1.2 s; Grow a 0.30-farness front over 1.4 s
  const grow = S.seam === 'grow';
  let wave = null;
  if (S.wave) {
    const u = S.waveHold != null ? S.waveHold : (now - S.wave.t0) / (grow ? 1400 : 1200);
    if (u >= 1 && S.waveHold == null) endWave();
    else wave = grow ? 1.25 - 1.5 * smooth01(u * 1.1) : 1.08 - 1.2 * smooth01(Math.min(1, u) * 1.15);
  }
  if (grow && wave != null && S.wave.field) field = S.wave.field;
  // a flood: everyone by their feet, fresh from its front every frame (the clip may be paused)
  holdCheck(now);
  const fl = floodState(now);
  floodShown = fl ? fl.k : 0;
  if (fl && S.mode !== 5) uploadPW(lastBlobs, (b) => { const r = personRule(b, fl); return grow ? r.u : r.w; });
  floodSound(S.exporting ? null : fl);              // (the Reveal is silent)
  ensurePainting();
  changes.clear();
  for (const [k, m] of painting.masks) {
    if (m.empty) {                                 // nothing painted (cleared, deleted): no texture (it comes back when painted)
      for (const q of [k, `${k}~`]) { const t = paintTex.get(q); if (t) { comp.gl.deleteTexture(t); paintTex.delete(q); } }
      infection.drop(k);
      morphMasks.delete(k);
      continue;
    }
    const r = regionOf(k);
    if (r?.adain) {
      if (!morphMasks.has(k) || m.dirty) {
        comp.uploadPaint(texOf(k), m.canvas);
        morphMasks.add(k);
        m.dirty = false;
        m.box = null;
      }
      continue;
    }
    if (morphMasks.delete(k)) m.dirty = true;
    const sp = splashes.get(k);
    if (sp) {                                      // a new world splashes out from where it was clicked
      const f = Math.min(1, Math.max(0, (performance.now() - sp.t0) / SPLASH_MS)), e = 1 - (1 - f) ** 3;
      if (f >= 1) { splashes.delete(k); m.dirty = true; m.box = null; }
      else {
        const c = splashCanvas, x = c.getContext('2d');
        if (c.width !== m.w || c.height !== m.h) { c.width = m.w; c.height = m.h; }
        x.globalCompositeOperation = 'copy'; x.drawImage(m.canvas, 0, 0);
        const cx = sp.x * m.w, cy = sp.y * m.h, R = e * Math.hypot(m.w, m.h), g = x.createRadialGradient(cx, cy, Math.max(0, R - 40), cx, cy, R + 1);
        g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)');
        x.globalCompositeOperation = 'destination-in'; x.fillStyle = g; x.fillRect(0, 0, m.w, m.h);
        x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#000'; x.fillRect(0, 0, m.w, m.h);
        comp.uploadPaint(texOf(k), c); m.dirty = false;
        continue;
      }
    }
    // a mask made from an object: tendrils around it, and its timed changes spreading (timed.js)
    if (r && r.obj && /^o\d+$/.test(r.obj)) {
      const F = infection.fields(k, m, m.dirty); m.dirty = false; m.box = null;
      const ch = r.keys ? changeAt(r, frameTime(), keyAnim(), !S.exporting && !!S.video && S.video.paused) : null;
      if (ch) {
        infection.change(F, ch);
        comp.uploadR8(texOf(k), F.cur, F.w, F.h); comp.uploadR8(texOf(`${k}~`), F.prev, F.w, F.h);
        changes.set(k, ch); F.shown = null;
      } else if (F.shown !== F.base) { comp.uploadR8(texOf(k), F.base, F.w, F.h); F.shown = F.base; }
      continue;
    }
    if (m.dirty) { comp.uploadPaint(texOf(k), m.canvas, m.box); m.dirty = false; m.box = null; }
  }
  if (S.pwStale) { S.pwStale = false; refreshPW(); }
  const p = {
    bg, per, worldTex, field, mode: S.mode,
    seam: grow, band: S.band, lad, pattern, prevLad: S.wave ? ladderOf(S.wave.prevW) : null,
    prevPattern: S.wave && S.wave.prevPattern, perPrev: S.wave ? S.wave.prevKind : -1, burstC: bs ? bs.c : 1,
    p0: [S.line.x * W, S.line.y * H], n: [Math.cos(S.line.angle), Math.sin(S.line.angle)],
    portal: [S.portal.x * W, S.portal.y * H, S.portal.r * W * breath()], squash: PORTAL_SQUASH,
    flood: fl && [fl.cx, fl.cy, fl.r], floodSq: fl ? fl.sq : 1, floodBand: fl ? fl.band : 0.6, floodK: fl ? fl.k : 0,
    lens: [S.lens.x * W, S.lens.y * H], lensR: S.lens.r * H,
    glitch, seed: Math.random() * 100, flash: S.flash, mirror: S.mirror, debug: S.debug,
    hasPlate: !!S.plate, diff: S.diff, gain: S.gain, clean: !!S.matte,
    farTex: S.far && S.far.tex, tau: S.tau,
    waveOn: wave != null, wave, prevKind: S.wave && S.wave.prevKind, prevTex: S.wave && S.wave.prevTex,
    burst: !!bs, burstBox: bs && bs.box, burstPer: bs ? bs.per : -1, burstEdge: bs && bs.edge,
    paintTex: paintTex.get(S.world) || null, ripple: rippleAt(now, W, H), split: S.split,
  };
  // Paint: the people standing in the current world (drawPainted uploads each painted world's own)
  // (plain Paint's drawPainted uploads each pass's own; this one is for the Layers view and the test views)
  if (S.mode === 5 && !fl && (S.layers || over.view != null || over.rung != null)) uploadPW(lastBlobs, (b) => (b.world === S.world ? (grow ? b.u : b.w) : 0));
  if (over.rung != null) {               // the background alone at a ladder rung (exposure gain 1)
    comp.draw({ ...p, view: 0, flash: 0, glitch: 0, seam: true, waveOn: false, forceRung: over.rung, gain: 1 });
  } else if (over.view != null) {
    comp.draw({ ...p, ...(over.bg != null ? { bg: over.bg } : {}), view: over.view, flash: 0 });
  } else if (S.layers) {
    comp.clear();
    // (the editor's result is its masks, one pass each)
    const tile = (view, extra = {}) => (view === 0 && S.mode === 5 ? drawPainted({ ...p, flash: 0, ...extra }, bs, grow)
      : comp.draw({ ...p, view, flash: 0, ...extra }));
    const L = layersHere();
    if (S.layer >= 0) tile(L[S.layer].view);
    else for (const [k, r] of tileRects().entries()) tile(L[k].view, { vp: [r.x, H - r.y - r.h, r.w, r.h] });
  } else if (S.mode === 5) {
    drawPainted(p, bs, grow);
  } else {
    comp.draw(p);
  }
  S.flash *= 0.82; if (S.flash < 0.01) S.flash = 0;
  S.frames++;
  placeOverlays();
  placeBrush();
  if (now - S.lastFpsT > 500) {
    S.fps = (S.frames - (S.fpsBase || 0)) * 1000 / (now - S.lastFpsT); S.fpsBase = S.frames; S.lastFpsT = now;
    const dbg = S.debug ? ` · ${S.fps.toFixed(0)} fps · mask ${S.segMs.toFixed(0)} ms (${S.delegate}) · gain ${S.gain.toFixed(2)}` : '';
    const where = S.scenes[S.scene] ? ` · ${S.scenes[S.scene].name}` : S.source === 'clip' ? ' · recorded clip' : '';
    const view = S.layers ? ' · layers' : '';
    const nPainted = S.mode === 5 ? new Set([...painting.worlds(), ...(peopleKey() != null ? [peopleKey()] : [])]).size : 0;   // painted or the people's
    const rule = nPainted > 1 ? `paint · ${nPainted} worlds` : MODES[S.mode];
    if ($('hudsub')) $('hudsub').textContent = `${displayName(w)} · ${rule}${fl ? ' · flood' : ''}${where}${view}${S.progress ? ' · ' + S.progress : ''}${dbg}`;
  }
  return true;
}
// Paint: one pass per painted world, each laid over the last by its own mask (the masks never overlap, so
// the order only matters at soft edges); the first pass also draws the camera frame everywhere else.
// Each pass gets its world's image, colour field and paint, and the people standing in that world.
const RIPPLE_MS = 900;
function rippleAt(now, W, H) {
  const rp = S.ripple, e = rp ? Math.max(0, (now - rp.t0) / RIPPLE_MS) : 1;   // (a crossing seen this frame: t0 can be after `now`)
  if (e >= 1) { S.ripple = null; return null; }
  return [rp.x * W, rp.y * H, 0.3 * W * Math.sqrt(e), Math.pow(1 - e, 1.5)];
}
function drawPainted(p, bs, grow) {
  const painted = painting.worlds(), pk = peopleKey();   // pk: the key everyone walking wears (Select)
  // objects carrying a world of their own (objects.js: Own world): a pass each, drawing only them
  const own = [...new Set(lastBlobs.filter((b) => isOwnKey(b.world)).map((b) => b.world))];
  // the Reveal (a flood in Paint): each person changes as its ring passes their feet (Morph: its band)
  const fl = floodState(clock()), gate = (b, g) => {
    if (!fl) return 1;
    const f = floodAt(fl, b.fx, Math.min(0.999, b.fy)); return g ? f.u : f.w;
  };
  const ws = [...new Set([...painted, ...(pk != null ? [pk] : []), ...own])];
  if (!ws.length) { uploadPW(lastBlobs, () => 0); comp.draw(p); return; }   // nothing painted or picked: the camera frame
  let n = 0;
  const pass = (k, { from = null, ...extra }) => {
    const w = S.worlds[from != null ? from : keyWorld(k)], burst = !!bs && !!S.burst && S.burst.key === k, g = keyGrow(k);
    if (!w) return;
    comp.draw({ ...p, seam: g, bg: w.kind === 0 && !w.tex ? 1 : w.kind, per: p.glitch ? p.per : w.kind, worldTex: w.tex,
                field: w.field, lad: ladderOf(w), pattern: w.pattern, paintTex: 'paintTex' in extra ? extra.paintTex : texOf(k), layer: n > 0,
                flash: n ? 0 : p.flash, waveOn: false, wave: null, burst, burstBox: burst ? bs.box : null,
                burstPer: burst ? bs.per : -1, burstEdge: burst && bs.edge, burstC: burst ? bs.c : 1, ramp: w.ramp,
                ripple: S.ripple && S.ripple.key === k ? p.ripple : null, ...extra });
    n++;
  };
  for (const k of ws) {
    if (regionOf(k)?.adain) continue;
    const g = keyGrow(k);
    if (painted.includes(k)) {
      uploadPW(lastBlobs, (b) => (b.world === k && pk == null ? (g ? b.u : b.w) * gate(b, g) : 0));
      const ch = changes.get(k);                    // (a timed change under way: the old style first, where it still is)
      if (ch && ch.from >= 0) pass(k, { from: ch.from, paintTex: texOf(`${k}~`) });
      pass(k, {});
      // the editor: people who stepped into this mask take its world's colours (unless it keeps them as filmed)
      const r = regionOf(k);
      if (r && r.dress !== false && pk == null && lastBlobs.some((b) => b.world === k && b.w > 0.05)) {
        uploadPW(lastBlobs, (b) => (b.world === k ? Math.min(1, b.w) * gate(b, g) : 0));   // (the same edge as the world behind them)
        pass(k, { paintTex: null, match: true });
      }
    }
    if (k === pk) {                                 // the people, alone, wearing this key's world
      // (only those its rule gives the people's world: not objects kept Real or carrying their own)
      uploadPW(lastBlobs, (b) => (objectRule(b, null).world === k ? gate(b) : 0));
      pass(k, { paintTex: null, match: true });
    }
    if (isOwnKey(k)) {                              // an object carrying this world wherever it goes: it alone
      uploadPW(lastBlobs, (b) => (b.world === k ? Math.min(1, b.w) * gate(b) : 0));
      pass(k, { paintTex: null });
    }
  }
  if (!n) { uploadPW(lastBlobs, () => 0); comp.draw({ ...p, paintTex: null }); }
  const time = frameTime();
  let flow;
  for (const k of painted) {
    const edit = regionOf(k)?.adain;
    if (!edit) continue;
    const style = S.morphStyles?.[edit.style], entry = morphTextures.get(edit.style);
    const t = smooth01((time - edit.start) / edit.duration);
    if (!style || !entry?.texture || t <= 0) continue;
    const blend = S.flux
      ? { flux: { amount: t, flow: flow ??= fluxFlowAt(time) } }
      : { adain: { columns: style.columns, rows: style.rows, frame: t * (style.samples - 1) } };
    comp.draw({ ...p, ...blend, worldTex: entry.texture, layer: true, paintTex: texOf(k), flash: 0, glitch: 0 });
  }
}
// the flood's sound follows its growth (0 lets it go); the master gain mutes it like the rest
let floodLevel = 0, floodShown = 0;
function floodSound(fl) {
  const a = aud(), v = fl ? fl.u : 0;
  if (a && (v > 0 || floodLevel > 0)) { a.flood(v); floodLevel = v; }
}

// ------------------------------------------------------------------ on-canvas DOM: line handle, side tags, layer labels
let lastOverlayKey = '';
function placeOverlays() {
  const handle = $('handle'), tagA = $('tag-real'), tagB = $('tag-world'), labels = $('layer-labels'), card = $('sdcard');
  if (!handle && !labels) return;
  const st = $('stage').getBoundingClientRect(), r = canvas.getBoundingClientRect();
  const sx = r.width / canvas.width, ox = r.left - st.left, oy = r.top - st.top;
  const showLine = !S.layers && S.mode === 0 && !!S.plate && floodShown < 0.5;     // (a flood has taken over)
  if (handle) {
    handle.hidden = !showLine; tagA.hidden = !showLine; tagB.hidden = !showLine;
    if (showLine) {
      const mx = (x) => (S.mirror ? 1 - x : x);
      const nx = (S.mirror ? -1 : 1) * Math.cos(S.line.angle), ny = Math.sin(S.line.angle);
      const hx = ox + mx(S.line.x) * r.width, hy = oy + S.line.y * r.height;
      handle.style.transform = `translate(${hx}px, ${hy}px)`;
      handle.classList.toggle('small', S.dragged);
      const ty = oy + Math.max(26, 0.1 * r.height), d = 14;
      // tags sit either side of the line, at the top: the filmed side and the world side
      const xAtTop = hx + (ty - hy) * (-ny / (Math.abs(nx) > 1e-3 ? nx : 1e-3));
      tagA.style.transform = `translate(calc(${xAtTop - d * Math.sign(nx || 1)}px - ${nx >= 0 ? 100 : 0}%), ${ty}px)`;
      tagB.style.transform = `translate(calc(${xAtTop + d * Math.sign(nx || 1)}px - ${nx >= 0 ? 0 : 100}%), ${ty}px)`;
      const name = displayName(currentWorld());
      if (tagB.textContent !== name) tagB.textContent = name;
    }
  }
  if (labels) {
    const key = `${S.layers}|${S.layer}|${Math.round(r.width)}x${Math.round(r.height)}|${narrowStage()}|${st.height > st.width}`;
    if (key !== lastOverlayKey) {
      lastOverlayKey = key;
      labels.replaceChildren();
      if (S.layers) {
        const rects = tileRects();
        const L = layersHere(), items = S.layer >= 0 ? [[S.layer, { x: 0, y: 0 }]] : L.map((_, k) => [k, rects[k]]);
        for (const [k, t] of items) {
          const el = document.createElement('div');
          el.className = 'layer-label';
          el.innerHTML = `<b>${L[k].name}</b> <span>${L[k].note}</span>`;
          el.style.transform = `translate(${ox + t.x * sx + 6}px, ${oy + t.y * sx + 6}px)`;
          labels.append(el);
        }
      }
      labels.hidden = !S.layers;
      labels.classList.toggle('one', S.layer >= 0);          // (one layer full size: present mode's large caption)
    }
  }
  if (card) {
    const sc = S.scenes[S.scene], w = currentWorld();
    const show = S.layers && S.layer < 0 && !narrowStage() && !!(sc && sc.sd && w.kind === 0 && w.gen);
    card.hidden = !show;
    if (show) {
      const key = `${S.scene}|${S.world}`;
      if (card.dataset.key !== key) {
        card.dataset.key = key;
        const gsec = Math.round(w.gen.seconds);
        card.querySelector('.sd-depth').src = sc.sd.depth;
        card.querySelector('.sd-canny').src = sc.sd.canny;
        card.querySelector('.sd-text').textContent =
          `"${w.name}" was made once from the empty scene: Stable Diffusion 1.5 guided by its depth and edges ` +
          `(ControlNet), strength ${w.gen.strength}, ${w.gen.steps} steps, ${Math.floor(gsec / 60)} min ${gsec % 60} s on a CPU.`;
      }
      const rects = tileRects(), bottom = rects[3].y + rects[3].h;
      card.style.transform = `translate(${ox}px, ${oy + bottom * sx + 6}px)`;
      card.style.width = `${r.width}px`;
    }
  }
}

// The brush's outline follows the pointer in Paint (dashed while erasing).
let brushEl = null;
function placeBrush() {
  placeHover();
  const show = !S.layers && S.mode === 5 && !!S.brush.at && !!S.plate
    && (editor ? !(editor.tool === 'select' || editor.shaping()) : S.tool === 'brush');
  if (!brushEl) {
    if (!show) return;
    brushEl = document.createElement('div');
    brushEl.className = 'overlay';
    brushEl.style.cssText = 'border-radius:50%;border:1.5px solid rgba(255,255,255,.9);box-shadow:0 0 0 1px rgba(0,0,0,.45)';
    $('stage').append(brushEl);
  }
  brushEl.hidden = !show;
  if (!show) return;
  const st = $('stage').getBoundingClientRect(), r = canvas.getBoundingClientRect();
  const d = 2 * brushPx() * r.width / canvas.width;
  const x = r.left - st.left + (S.mirror ? 1 - S.brush.at[0] : S.brush.at[0]) * r.width, y = r.top - st.top + S.brush.at[1] * r.height;
  brushEl.style.width = brushEl.style.height = `${d}px`;
  brushEl.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
  brushEl.style.borderStyle = S.brush.erase || (press && press.erase) ? 'dashed' : 'solid';
}

// Select's highlight: the object under the pointer, tinted and outlined, with its name.
let hoverEl = null, hoverTag = null, hoverKey = '';
const outlines = new Map();                  // object id -> its tinted, outlined canvas
function outlineOf(id, inner = 60) {                // inner: the inside's tint (0: the edge alone)
  const ck = `${id}:${inner}`;
  if (outlines.has(ck)) return outlines.get(ck);
  const o = S.objects, c = document.createElement('canvas'); c.width = o.w; c.height = o.h;
  const x = c.getContext('2d'), img = x.createImageData(o.w, o.h), d = img.data, ids = o.ids;
  for (let y = 0; y < o.h; y++) for (let xx = 0; xx < o.w; xx++) {
    const i = y * o.w + xx; if (ids[i] !== id) continue;
    const edge = xx === 0 || y === 0 || xx === o.w - 1 || y === o.h - 1 || ids[i - 1] !== id || ids[i + 1] !== id || ids[i - o.w] !== id || ids[i + o.w] !== id;
    d[4 * i] = d[4 * i + 1] = d[4 * i + 2] = 255; d[4 * i + 3] = edge ? 255 : inner;
  }
  x.putImageData(img, 0, 0);
  outlines.set(ck, c);
  return c;
}
function placeHover() {
  const h = !S.layers && S.mode === 5 && (editor ? editor.objecting() : S.tool === 'select') ? S.hover : null;
  if (!hoverEl) {
    if (!h) return;
    hoverEl = document.createElement('canvas'); hoverEl.className = 'overlay';
    hoverTag = document.createElement('div'); hoverTag.className = 'overlay';
    hoverTag.style.cssText = 'padding:3px 8px;border-radius:999px;background:rgba(10,12,16,.82);color:#fff;font:600 12px system-ui;white-space:nowrap';
    $('stage').append(hoverEl, hoverTag);
  }
  hoverEl.hidden = hoverTag.hidden = !h;
  if (!h) { hoverKey = ''; return; }
  const st = $('stage').getBoundingClientRect(), r = canvas.getBoundingClientRect();
  Object.assign(hoverEl.style, { left: `${r.left - st.left}px`, top: `${r.top - st.top}px`, width: `${r.width}px`, height: `${r.height}px`,
                                 transform: S.mirror ? 'scaleX(-1)' : '' });
  const sel = editor && editor.tool === 'select';
  const key = h.kind === 'object' ? `o${h.id}` : `p${lastBlobs.map((b) => b.box.map((v) => v.toFixed(2))).join()}`;
  if (key !== hoverKey) {
    hoverKey = key;
    const x = hoverEl.getContext('2d');
    if (h.kind === 'object') {
      const c = outlineOf(h.id); hoverEl.width = c.width; hoverEl.height = c.height; x.drawImage(c, 0, 0);
    } else {
      hoverEl.width = canvas.width; hoverEl.height = canvas.height; x.clearRect(0, 0, hoverEl.width, hoverEl.height);
      const W = canvas.width, H = canvas.height;                     // everyone walking: they are one group
      x.fillStyle = 'rgba(255,255,255,.18)'; x.strokeStyle = '#fff'; x.lineWidth = 2;
      for (const { box: [x0, y0, x1, y1] } of lastBlobs) { x.beginPath(); x.roundRect(x0 * W, y0 * H, (x1 - x0) * W, (y1 - y0) * H, 6); x.fill(); x.stroke(); }
    }
  }
  const at = S.brush.at || [0.5, 0.5];
  if (sel) {                                       // what it is, and its world if it has one
    const r = S.regions.find((q) => q.obj === (h.kind === 'people' ? 'people' : `o${h.id}`));
    const name = regionStyleName(r);
    hoverTag.textContent = `${cap(h.name)}${name ? ` · ${name}` : ''}`;
  } else {
    const hw = editor && regionOf(S.region) ? regionOf(S.region).world : S.world;      // the editor: the selected mask's world
    hoverTag.textContent = `${cap(h.name)}${S.worlds[hw] ? ` · ${displayName(S.worlds[hw])}` : ''}`;
  }
  hoverTag.style.transform = `translate(${r.left - st.left + (S.mirror ? 1 - at[0] : at[0]) * r.width + 14}px, ${r.top - st.top + at[1] * r.height + 14}px)`;
}

// ------------------------------------------------------------------ input
function toFrame(e) {
  const r = canvas.getBoundingClientRect();
  let x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (S.mirror) x = 1 - x;
  return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
}
function tileAt(e) {                             // tiles are laid out on screen: no mirror here
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * canvas.width, y = (e.clientY - r.top) / r.height * canvas.height;
  return tileRects().findIndex((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h);
}
// A press is a tap (placed on release: the line, ring, lens or depth contour goes there), a drag (once it
// moves more than SLOP_PX: the rule follows, as before), or, held still for HOLD_MS and at least 3 drawn
// frames, a flood (moving then steers it). A tap while a flood stays lets it drain. One pointer at a
// time. Moves arrive with frames, so the frame count keeps a drag a drag on a slow page (at 60 fps it
// adds nothing); an event from before the hold was seen still counts as before it.
let press = null;                                // {id, sx, sy (client px), x, y (frame), t, f, kind, at}
canvas.addEventListener('contextmenu', (e) => e.preventDefault());     // a long press floods; no menu
canvas.addEventListener('pointerdown', (e) => {
  if (S.exporting) { toast('Exporting: Stop it first to change the picture', 2000); return; }
  if (editor && document.querySelector('.menu')) return;   // (this click only closes the open menu)
  if (S.layers) {                                // tap a tile to see it full size; tap again to go back
    if (narrowStage()) S.layer = (S.layer + 1) % layersHere().length;
    else if (S.layer >= 0) S.layer = -1;
    else S.layer = tileAt(e);
    return;
  }
  if (S.mode === 5 && editor && editor.tool === 'select') {   // the editor's Select: a click selects (a phone's tap: the magic click; its drag paints)
    if (press && press.id !== e.pointerId && canvas.hasPointerCapture(press.id)) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic event */ }
    const [x, y] = toFrame(e);
    press = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x, y, kind: 'editor-tap', erase: e.button === 2 || e.altKey || e.button === 5 };
    return;
  }
  if (S.mode === 5 && editor && e.button === 2) return;   // the editor's tools are left-button only (the Eraser erases)
  if (S.mode === 5 && editor && editor.shaping()) {          // Paint with a shape: the editor draws it out
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic event */ }
    press = { id: e.pointerId, kind: 'shape' }; editor.shapeStart(...toFrame(e)); return;
  }
  if (press) {                                   // a second finger is ignored; a press that never ended is
    if (press.id !== e.pointerId && canvas.hasPointerCapture(press.id)) return;
    endPress({ pointerId: press.id, timeStamp: e.timeStamp }, true);
  }
  try { canvas.setPointerCapture(e.pointerId); } catch { /* not an active pointer (a synthetic event) */ }
  const [x, y] = toFrame(e);
  press = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x, y, t: clock(), f: S.frames, kind: 'tap' };
  if (S.mode === 5 && !editor && S.tool === 'select') {     // Select: a click gives the object under it the world
    press.kind = 'select';
    selectAt(x, y);
    return;
  }
  if (S.mode === 5) {                            // Paint: every press is a stroke (no tap, drag or flood)
    // the Eraser (or a pen's eraser end) paints reality back; the kiosk also takes the right button and Alt
    Object.assign(press, { kind: 'paint', erase: S.brush.erase || e.button === 5 || (!editor && (e.button === 2 || e.altKey)) });
    beginStroke(x, y, press.erase);
    S.brush.at = [x, y];
  }
});
// (each frame, from render) the press has been held still long enough: a flood, from now
function holdCheck(now) {
  const p = press;
  if (p && p.kind === 'tap' && now - p.t >= HOLD_MS && S.frames - p.f >= 3 && holdFlood(p.x, p.y, 'pointer')) {
    p.kind = 'flood'; p.at = S.flood.t0;
  }
}
// the move or release that ends the hold happened before the hold was seen: no flood after all (one it
// picked up drains)
function unhold(p, at) {
  const fresh = !!(S.flood && S.flood.fresh);
  if (fresh) S.flood = null; else releaseFlood(false, at);
  p.kind = 'tap';
  return fresh;
}
canvas.addEventListener('pointermove', (e) => {
  if (S.layers) return;
  const p = press;
  if (S.mode === 5) S.brush.at = toFrame(e);
  if (p && p.kind === 'shape' && e.pointerId === p.id) { editor.shapeMove(...toFrame(e)); return; }
  // (a phone's drag paints; on a computer Select only selects, and Paint paints)
  if (p && p.kind === 'editor-tap' && e.pointerId === p.id && editor.phone() && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 6) {
    if (!p.erase && !regionOf(S.region)) {
      const used = new Set(S.regions.map((q) => q.world)), w = visualOrder().find((i) => !used.has(i)) ?? S.world;
      editor.makeMask({ world: w, name: 'Brush' });
    }
    p.kind = 'paint';
    beginStroke(p.x, p.y, p.erase);
    S.brush.at = [p.x, p.y];
  }
  if (S.mode === 5 && !(p && p.kind === 'paint') && (editor ? editor.objecting() : S.tool === 'select')) {
    const [x, y] = toFrame(e);                     // (over a prepared object, the editor outlines it instead)
    S.hover = editor && editor.tool === 'select' && S.objs && !S.objPrep && S.video && !editor.phone()
      && S.objs.objectAt(S.objs.frameAt(frameTime()), x, y) ? null : pickAt(x, y);
    if (editor && editor.tool === 'select' && !p) editor.hover(x, y);
    return;
  }
  if (p && p.kind === 'paint' && e.pointerId === p.id) {
    // every sample the browser saw since the last event, so a fast stroke follows the hand
    for (const c of (e.getCoalescedEvents ? e.getCoalescedEvents() : []).concat([e])) strokeTo(...toFrame(c));
    return;
  }
  if (p && e.pointerId === p.id) {
    const moved = Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > SLOP_PX;
    if (p.kind === 'flood' && moved && e.timeStamp < p.at) unhold(p, e.timeStamp);
    if (p.kind === 'tap' && moved) {
      p.kind = 'drag';
      if (S.flood && S.flood.keep) releaseFlood(false, e.timeStamp);   // moving the rule lets a flood that stays go
    }
    if (p.kind === 'drag') onPointer(e);
    else if (p.kind === 'flood') steerFlood(...toFrame(e));
  } else if (S.mode === 2 && e.pointerType === 'mouse') onPointer(e);   // the lens follows the mouse
});
function endPress(e, cancelled) {
  const p = press;
  if (!p || e.pointerId !== p.id) return;
  press = null;
  if (p.kind === 'paint') { endStroke(); return; }
  if (p.kind === 'shape') { editor.shapeEnd(cancelled); return; }
  if (p.kind === 'editor-tap') { if (!cancelled && !p.erase) editor.pick(p.x, p.y); return; }
  if (p.kind === 'select') return;
  if (p.kind === 'flood' && e.timeStamp < p.at && !cancelled) {   // a tap after all: it places, unless it
    if (unhold(p, e.timeStamp)) place(p.x, p.y);             // let a flood it picked up go
    if (S.mode === 0) S.dragged = true;
    return;
  }
  if (p.kind === 'flood') { releaseFlood(true, e.timeStamp); return; }
  if (p.kind === 'tap' && !cancelled) {
    if (S.flood && S.flood.keep) releaseFlood(false, e.timeStamp);
    else place(p.x, p.y);
  }
  if (!cancelled && S.mode === 0) S.dragged = true;
}
canvas.addEventListener('pointerup', (e) => endPress(e, false));
canvas.addEventListener('pointerleave', () => { S.brush.at = null; S.hover = null; });
canvas.addEventListener('pointercancel', (e) => endPress(e, true));
canvas.addEventListener('lostpointercapture', (e) => endPress(e, true));
function onPointer(e) { place(...toFrame(e)); }
function place(x, y) {
  if (S.mode === 0) { S.line.x = x; S.line.y = y; }
  else if (S.mode === 1) { S.portal.x = x; S.portal.y = y; }
  else if (S.mode === 2) { S.lens.x = x; S.lens.y = y; }
  else if (S.mode === 4) S.tau = Math.min(0.98, Math.max(0.02, farAt(x, y)));   // the contour goes where you point
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const k = e.deltaY > 0 ? 0.92 : 1.08;
  if (S.mode === 0 && S.seam === 'grow') {       // the morph band on the line: 24 .. 420 px (at 768 wide)
    S.band = Math.min(420, Math.max(24, S.band * k));
    toast(`Morph band ${Math.round(S.band)} px`, 1200);
  }
  if (S.mode === 1) S.portal.r = Math.min(0.6, Math.max(0.05, S.portal.r * k));
  if (S.mode === 2) S.lens.r = Math.min(0.8, Math.max(0.05, S.lens.r * k));
  if (S.mode === 4) S.tau = Math.min(0.98, Math.max(0.02, S.tau + (e.deltaY > 0 ? -0.02 : 0.02)));
  if (S.mode === 5 && !(editor && editor.tool === 'select')) setBrush(S.brush.r * k);   // (Select: the wheel flips worlds, editor.js)
}, { passive: false });
function setBrush(r) {                           // 6 .. 200 px at 768 wide
  S.brush.r = Math.min(200, Math.max(6, r));
  if (editor) editor.renderTool(); else toast(`Brush ${Math.round(S.brush.r)} px`, 1000);   // (the size row only)
}

function glitchBurst() { S.glitchUntil = clock() + (REDUCED ? 500 : 1500); }
function toggleCycle() { S.autoCycle = !S.autoCycle; S.lastCycle = clock(); toast(`Auto-cycle ${S.autoCycle ? 'on' : 'off'}`); renderControls(); }
function toggleSound() {
  S.muted = !S.muted;
  if (audio || !S.muted) ensureAudio();
  toast(S.muted ? 'Sound off' : 'Sound on');
  renderControls();
}
function toggleSeam() { setSeam(S.seam === 'grow' ? 'cut' : 'grow'); }
function toggleLayers(on) {
  S.layers = on === undefined ? !S.layers : on;
  S.layer = S.layers && narrowStage() ? 0 : -1;
  if (S.layers) toast(narrowStage() ? 'Layers: tap to step through them' : 'Layers: tap a tile to see it full size');
  renderControls();
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => toast('Full screen is not available here'));
}
function toggleHelp(show) { const h = $('help'); if (h) h.hidden = show === undefined ? !h.hidden : !show; }
function switchSource() {
  if (!CFG.camera) { toast('The live camera runs in the local kiosk (see README)'); return; }
  if (exportBusy()) return;
  sceneGen++; S.scene = -1; S.upload = null; S.matte = null;
  useSource(S.source === 'camera' ? 'clip' : 'camera').then(renderControls);
}

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
  if (editor) { editor.key(e); return; }                // the editor has its own keys
  const k = e.key.toLowerCase();
  if (e.target instanceof HTMLButtonElement && (k === ' ' || k === 'enter')) return;   // the button's own click
  if ((e.ctrlKey || e.metaKey) && k === 'z') { if (S.mode === 5) { undoPaint(); e.preventDefault(); } return; }
  if (k >= '1' && k <= '9') { const o = visualOrder(); if (o[+k - 1] != null) setWorld(o[+k - 1]); }
  else if (k === 'n') stepWorld(1);
  else if (k === 'm') setMode(UI_MODES[(UI_MODES.indexOf(S.mode) + 1) % UI_MODES.length]);
  else if (k === 'l') toggleLayers();
  else if (k === 'c') capturePlate(3);
  else if (k === 'g') glitchBurst();
  else if (k === 'x') { S.autoGlitch = !S.autoGlitch; toast(`Crossing glitch ${S.autoGlitch ? 'on' : 'off'}`); }
  else if (k === ' ') { toggleCycle(); e.preventDefault(); }
  else if (k === 'b') switchSource();
  else if (k === 'r') S.mirror = !S.mirror;
  else if (k === 'd') S.debug = !S.debug;
  else if (k === 't') { S.diff = !S.diff; toast(`Hole filling ${S.diff ? 'on' : 'off'}`); }
  else if (k === 's') toggleSound();
  else if (k === 'e') toggleSeam();
  else if (k === 'o') { if (!e.repeat) keyFlood(true, e.timeStamp); }
  else if (k === 'f') toggleFullscreen();
  else if (k === 'escape' && $('help') && !$('help').hidden) toggleHelp(false);
  else if (k === 'escape' && S.layers) { if (S.layer >= 0 && !narrowStage()) S.layer = -1; else toggleLayers(false); }
  else if (k === 'h') toggleHelp();
  else if (k === 'p') setMode(5, false, 'brush');
  else if (k === 'k') setMode(5, false, 'select');
  else if (k === 'v') exportClip();
  else if (S.mode === 5 && e.key === '[') setBrush(S.brush.r / 1.2);
  else if (S.mode === 5 && e.key === ']') setBrush(S.brush.r * 1.2);
  else if (S.mode === 5 && (e.key === 'Backspace' || e.key === 'Delete')) clearPaint();
  else if (e.key === '[') S.line.angle -= 0.05;
  else if (e.key === ']') S.line.angle += 0.05;
  else if (e.key === 'ArrowLeft') S.line.x = Math.max(0, S.line.x - 0.01);
  else if (e.key === 'ArrowRight') S.line.x = Math.min(1, S.line.x + 0.01);
});
// O: hold to flood from the centre of the frame (the kiosk's press and hold); O again lets one that stays go
let keyHeld = false;
function keyFlood(down, at = clock()) {
  if (down) {
    if (S.flood && S.flood.keep) { releaseFlood(false, at); keyHeld = false; }
    else keyHeld = holdFlood(0.5, 0.5, 'key', false, at);
  } else if (keyHeld) {
    keyHeld = false;
    if (S.flood && S.flood.held && S.flood.by === 'key') releaseFlood(true, at);
  }
}
addEventListener('keyup', (e) => { if (e.key.toLowerCase() === 'o') keyFlood(false, e.timeStamp); });
addEventListener('blur', () => keyFlood(false));
async function takeFile(f) {
  if (!f) return;
  if (f.type.startsWith('video/')) await useVideoFile(f);
  else if (f.type.startsWith('image/')) {
    if (editor && !editor.yourImages) { toast('Images aren’t supported yet', 2500); return; }
    const i = await addImageWorld(f.name.replace(/\.[^.]+$/, ''), f, '', { group: 'yours' });
    if (editor) editor.useWorld(i); else setWorld(i);
  }
  else toast('Drop a fixed-camera video');
}
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  await takeFile(files.find((x) => x.type.startsWith('video/')) || files.find((x) => x.type.startsWith('image/')) || files[0]);
});

// ------------------------------------------------------------------ on-screen controls (if the page has them)
function chip(label, pressed, onClick, cls = '', key = '') {
  const b = document.createElement('button');
  b.type = 'button'; b.className = `chip ${cls}`.trim(); b.textContent = label;
  if (key) { const s = document.createElement('span'); s.className = 'key'; s.textContent = key; b.prepend(s); }
  b.setAttribute('aria-pressed', String(pressed)); b.addEventListener('click', onClick);
  return b;
}
function renderControls() {
  if (editor) editor.render();
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.setAttribute('aria-pressed', String(+b.dataset.mode === S.mode && (!b.dataset.tool || b.dataset.tool === S.tool)));
  }
  if ($('b-cycle')) $('b-cycle').setAttribute('aria-pressed', String(S.autoCycle));
  if ($('b-layers')) $('b-layers').setAttribute('aria-pressed', String(S.layers));
  if ($('b-sound')) { $('b-sound').setAttribute('aria-pressed', String(!S.muted)); $('b-sound').textContent = S.muted ? 'Sound off' : 'Sound on'; }
  if ($('b-seam')) $('b-seam').setAttribute('aria-pressed', String(S.seam === 'grow'));
  if ($('paint-tools')) $('paint-tools').hidden = S.mode !== 5;
  renderExportButton();
  if ($('b-erase')) { $('b-erase').setAttribute('aria-pressed', String(S.brush.erase)); $('b-erase').hidden = S.tool === 'select'; }
  const box = $('worlds');
  if (box) {
    const titles = { generated: 'AI-generated · made once', yours: 'Your images', filter: 'Filters (no AI)' };
    const order = visualOrder(), kids = [], painted = S.mode === 5 ? new Set([...painting.worlds(), ...(peopleKey() != null ? [peopleKey()] : [])]) : new Set();
    let last = '';
    order.forEach((i, n) => {
      const w = S.worlds[i], g = groupOf(w);
      if (g !== last) { const t = document.createElement('span'); t.className = 'group'; t.textContent = titles[g]; kids.push(t); last = g; }
      kids.push(chip(displayName(w), i === S.world, () => setWorld(i), `${g}${painted.has(i) ? ' painted' : ''}`, n < 9 ? String(n + 1) : ''));
    });
    box.replaceChildren(...kids);
    const on = box.querySelector('[aria-pressed="true"]');
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const sel = $('scene');
  if (sel) {
    const opts = S.scenes.map((s, i) => new Option(s.name, String(i)));
    if (S.scene < 0) opts.push(new Option(S.source === 'camera' ? 'Live camera' : 'Your video', '-1'));
    sel.replaceChildren(...opts);
    sel.value = String(S.scene);
  }
}
function bindControls() {
  if (!$('controls')) return;
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setMode(+b.dataset.mode, false, b.dataset.tool));
  const on = (id, fn) => { if ($(id)) $(id).addEventListener('click', fn); };
  on('b-glitch', glitchBurst); on('b-cycle', toggleCycle); on('b-sound', toggleSound); on('b-layers', () => toggleLayers());
  on('b-seam', toggleSeam);
  on('b-export', () => exportClip());
  on('b-erase', () => setEraser(!S.brush.erase)); on('b-clear', () => clearPaint()); on('b-undo', undoPaint);
  on('b-full', toggleFullscreen); on('b-help', () => toggleHelp()); on('help-close', () => toggleHelp(false));
  on('b-upload', () => {
    toast('Use a fixed-camera clip with people walking.', 4000);
    if ($('file')) $('file').click();
  });
  if ($('b-full') && !document.fullscreenEnabled) $('b-full').hidden = true;
  if ($('file')) $('file').addEventListener('change', (e) => { takeFile(e.target.files[0]); e.target.value = ''; });
  if ($('scene')) $('scene').addEventListener('change', (e) => { const i = +e.target.value; if (i >= 0) loadScene(i); });
  if ($('help')) $('help').addEventListener('click', (e) => { if (e.target === $('help')) toggleHelp(false); });
}

// ------------------------------------------------------------------ start
async function start() {
  if ($('start')) $('start').hidden = true;
  // Sound needs a user gesture. Started by a click (the kiosk's button) it can begin now; otherwise
  // (autostart, the hosted page) it waits for the first touch or key, so nothing queues up silently.
  if (!S.muted) {
    if (navigator.userActivation && navigator.userActivation.isActive) ensureAudio();
    else audioOnFirstGesture();
  }
  try {
    comp = new Compositor(canvas);
  } catch (e) { toast(e.message, 10000); throw e; }
  if (CFG.server) checkServer();
  if (CFG.segmenter) {
    try {
      const m = await import('./segment.js');
      const s = await m.createSegmenter(log);
      seg = s.seg; S.delegate = s.delegate; segmentFrame = m.segmentFrame;
    } catch (e) { log(`person segmenter unavailable, using the background difference: ${e.message || e}`); }
  }
  if (!seg) S.delegate = 'background difference';
  if (typeof CFG.scenes === 'string') {
    try { S.scenes = await (await fetchBlob(CFG.scenes)).text().then(JSON.parse); }
    catch (e) { log(`scenes: ${e.message || e}`); S.scenes = []; }
  } else S.scenes = CFG.scenes || [];
  if (CFG.adain) {
    try { adainCatalog = await (await fetchBlob(CFG.adain)).text().then(JSON.parse); }
    catch (error) { log(`AdaIN catalog: ${error.message || error}`); }
  }
  if (editor) S.mode = 5;
  requestAnimationFrame(frame);
  // a shared link names its scene (editor.js share)
  const want = new URLSearchParams(location.hash.slice(1)).get('scene');
  const asked = want ? S.scenes.findIndex((sc) => (sc.id || sc.name) === want) : -1;
  if (S.scenes.length) await loadScene(asked >= 0 ? asked : Math.min(CFG.startScene, S.scenes.length - 1));
  else await useSource(S.source);
  renderControls();
}
// The editor (the hosted page): its panel, timeline and keys drive the functions above.
const editor = CFG.editor ? createEditor({
  S, CFG, painting, canvas, toast, log, regionOf, keyWorld,
  // (a mask can briefly point past the worlds while a new source replaces them: no name then)
  displayName: (i) => (S.worlds[i] ? displayName(S.worlds[i]) : ''), groupOf: (i) => (S.worlds[i] ? groupOf(S.worlds[i]) : 'filter'), visualOrder,
  // a filter world's picture: the empty scene through it, drawn once by the shader (the gallery's tile)
  filterThumb: (i) => {
    const w = S.worlds[i]; if (!comp || !S.plate || !w || w.kind === 0) return null;
    render(clock(), { view: 3, bg: w.kind });
    const c = document.createElement('canvas'); c.width = 96; c.height = 72; c.getContext('2d').drawImage(canvas, 0, 0, 96, 72);
    return c;
  },
  // try a world on the selected mask while the pointer is on its tile (null: back)
  preview: (i) => { S.preview = i != null && regionOf(S.region) ? { k: S.region, w: i } : null; S.pwStale = true; },
  setWorld, setBrush, paintShape, selectObject, magicAt, giveObject, stillObject, toFrame, toggleLayers, layerCount: () => layersHere().length, sharedMask, nextWorldFor, pickAt, starter, surprise, farAt, undoPaint: () => painting.undo(), redoPaint: () => painting.redo(),
  clearPaint: (k) => painting.clear(k), dropPaint: (k) => painting.drop(k), ensurePainting, canSave, loadScene, takeFile, exportClip, exportBusy,
  changed: () => {
    const ids = new Set(S.regions.filter((r) => r.adain && !r.hidden).map((r) => r.adain.style));
    retainMorphTextures(ids);
    for (const id of ids) morphTexture(id);
    S.pwStale = true; renderControls();
  },
  // the object at a point of the frame shown now (objects.js), or null
  objectAt: (x, y) => (S.objs && S.video ? S.objs.objectAt(S.objs.frameAt(frameTime()), x, y) : null),
  frameTime,
}) : null;
bindControls();
saveReady.then(renderExportButton);
if ($('go')) $('go').addEventListener('click', start);
if (CFG.autostart) start();

// ------------------------------------------------------------------ for tests and debugging
function readFrame() {
  const { px, w, h } = comp.readPixels();
  return { px, w, h, at: (x, y) => 4 * ((h - 1 - y) * w + x) };      // GL rows are bottom-up
}
// mean |output - camera| (0-255) over columns [x0, x1) and rows [y0, y1) (fractions), every 2nd pixel
function diffCamera(x0, x1, y0, y1) {
  const { px, w, h } = comp.readPixels();
  wctx.drawImage(frameSource() || S.video, 0, 0, w, h);
  const cam = wctx.getImageData(0, 0, w, h).data;
  let sum = 0, n = 0;
  for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y += 2) for (let x = Math.floor(x0 * w); x < Math.floor(x1 * w); x += 2) {
    const xo = S.mirror ? w - 1 - x : x;
    const i = 4 * ((h - 1 - y) * w + xo), j = 4 * (y * w + x);
    sum += Math.abs(px[i] - cam[j]) + Math.abs(px[i + 1] - cam[j + 1]) + Math.abs(px[i + 2] - cam[j + 2]); n += 3;
  }
  return n ? sum / n : 0;
}
// mean |page - reference image| (0-255) of what was just drawn, every 2nd pixel
function diffImage(ref) {
  const { px, w, h, at } = readFrame();
  let sum = 0, n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const i = at(x, y), j = 4 * (y * w + x);
    sum += Math.abs(px[i] - ref[j]) + Math.abs(px[i + 1] - ref[j + 1]) + Math.abs(px[i + 2] - ref[j + 2]); n += 3;
  }
  return sum / n;
}
async function loadRef(url) {
  const bmp = await createImageBitmap(await fetchBlob(url), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  return toImageData(bmp, canvas.width, canvas.height).data;
}
window.__portal = {
  get state() { return S; },
  get editor() { return editor; },
  setWorld, setMode: (m, tool) => setMode(m, true, tool), setMirror: (b) => { S.mirror = b; },
  glitch: (ms) => { S.glitchUntil = clock() + ms; }, capture: () => capturePlate(0),
  setLine: (x, angle = 0) => { S.line.x = x; S.line.angle = angle; },
  setDebug: (b) => { S.debug = b; }, loadScene, visualOrder, displayName: (i) => displayName(S.worlds[i]),
  tiles: () => tileRects(), narrow: () => narrowStage(),
  audioState: () => (audio ? audio.ctx.state : 'none'),
  // the flood rush's gain (0 when none plays; null without sound)
  floodGain: () => (audio ? audio.floodGain() : null),
  setTau: (t) => { S.tau = t; },
  // hold the world-change wave at a phase in [0, 1] (null releases it)
  setWave: (u) => { S.waveHold = u; },
  // start a style burst on the largest person-shaped track now (no cooldowns); fixed = the box stays put
  crossNow({ ms = 900, seed = 1, fixed = true } = {}) {
    // prefer a person already in the other world (bursts fire on crossing into it), then person-shaped, then big
    const ts = S.tracks.filter((t) => t.box).sort((a, b) => (b.w > 0.5) - (a.w > 0.5) || (b.hw >= 1.3) - (a.hw >= 1.3) || b.cnt - a.cnt);
    if (!ts.length) return null;
    startBurst(ts[0], ms, seed, fixed);
    return { id: ts[0].id, box: S.burst.box };
  },
  // render synchronously and return mean |a - b| style digests of regions, for deterministic checks
  regions(box) {
    render(clock());
    const { px, w, h, at } = readFrame();
    const inside = [], outside = [];
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const u = (x + 0.5) / w, v = (y + 0.5) / h, i = at(x, y);
      const inBox = u >= box[0] && u <= box[2] && v >= box[1] && v <= box[3];
      (inBox ? inside : outside).push(px[i], px[i + 1], px[i + 2]);
    }
    return { inside, outside };
  },
  // mean colour of the top and bottom bands of the result (rows as fractions of the height)
  bands(top = 0.1, bottom = 0.9) {
    render(clock());
    const { px, w, h, at } = readFrame();
    const mean = (y0, y1) => { let s = 0, n = 0; for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y += 2) for (let x = 0; x < w; x += 2) { const i = at(x, y); s += px[i] + px[i + 1] + px[i + 2]; n += 3; } return s / n; };
    const rows = (y0, y1) => { const out = []; for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y += 4) for (let x = 0; x < w; x += 4) { const i = at(x, y); out.push(px[i], px[i + 1], px[i + 2]); } return out; };
    return { top: mean(0, top), bottom: mean(bottom, 1), topPx: rows(0, top), bottomPx: rows(bottom, 1) };
  },
  // colour parity: mean |page - reference| (0-255) of the person colour of the empty scene in this world
  async parity(refUrl) {
    const ref = await loadRef(refUrl);
    render(clock(), { view: 6 });
    return diffImage(ref);
  },
  // mean |output - camera| (0-255) over a column band [x0, x1) of the frame (of the last frame drawn)
  compare(x0, x1) { return diffCamera(x0, x1, 0, 1); },
  // the same over a row band [y0, y1)
  compareRows(y0, y1) { return diffCamera(0, 1, y0, y1); },
  // ... and over a box, columns [x0, x1) and rows [y0, y1)
  compareBox(x0, x1, y0, y1) { return diffCamera(x0, x1, y0, y1); },
  // Hold a still of the video, so drawing and comparing read the same pixels (a paused video can still
  // swap in a late frame between the two); holdFrame(canvas) holds a frame decoded elsewhere (the demo
  // video's capture steps through the clip that way, as Export does); holdFrame(false) lets go.
  holdFrame(on = true) {
    if (!on) { heldFrame = null; return; }
    if (on !== true) { heldFrame = on; return; }
    const v = S.video, c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
    heldFrame = c;
  },
  // analyse the current video frame again, n times: a paused frame's mask settles on it (its fading
  // trail goes, as in motion)
  reanalyse(n = 1) { for (let i = 0; i < n; i++) onVideoFrame(); return window.__portal.maskStats(); },
  // hold a flood centred at (x, y) (frame coords) at phase u in [0, 1], the rule taken over; null lets
  // it drain as a release would
  flood(x, y, u) {
    if (u == null) { if (S.flood) releaseFlood(false); return; }
    S.flood = { x, y, hold: u, held: false, by: 'test' };
  },
  // draw a frame now (then compare() reads it)
  renderNow() { return render(clock()); },
  // Paint: a stroke through points [[x, y], ...] (frame fractions) with brush radius r (px at 768 wide);
  // clear; the painted value at a point
  // (the editor paints into a mask: the first in that world, or a new one, as picking the world would)
  paint(points, { r = 36, erase = false, world = S.world } = {}) {
    const keep = S.world; S.world = world;
    if (editor && !erase) editor.maskFor(world);
    points.forEach(([x, y], i) => (i ? strokeTo(x, y) : beginStroke(x, y, erase, r)));
    endStroke(); S.world = keep;
  },
  clearPaint: () => { clearPaint(true); for (const r of S.regions) delete r.people; },
  // Select: what is at (x, y), and giving it the current world (as a click would: the editor's Object)
  pickAt,
  selectAt: (x, y) => { if (!editor) return selectAt(x, y); editor.maskFor(S.world); return selectObject(x, y); },
  people: () => { const k = peopleKey(); return k == null ? null : keyWorld(k); },   // the people's world, if any
  setLayers: (on) => { S.layers = on; S.layer = -1; renderControls(); },
  objects: () => (S.objects ? { w: S.objects.w, h: S.objects.h, names: S.objects.names } : null),
  undoPaint,
  resetPaint,
  paintAt: (x, y) => painting.top(x, y).v,                 // how much paint, of any world
  paintWorldAt: (x, y) => { const k = painting.top(x, y).world; return k === -1 ? -1 : keyWorld(k); },   // which world (-1: none)
  paintedWorlds: () => painting.worlds().map(keyWorld),
  strokes: () => painting.save(),
  // Export frames [start, end) seconds without saving; probeExport reads the file back (frames, duration, size)
  exportClip: (opts = {}) => exportClip({ save: false, ...opts }),
  probeExport: () => (S.lastExport ? probeVideo(S.lastExport.blob) : null),
  // the seam: 'grow' or 'cut'; the line's morph band in px (at 768 wide)
  setSeam: (s) => { setSeam(s, true); for (const r of S.regions) r.grow = s === 'grow'; },   // (the editor: every mask)
  setBand: (px) => { S.band = px; },
  // the current world's background at ladder rung k (0 the plate .. N the world), exposure gain 1; with a
  // reference image, mean |page - reference| (0-255), else N
  async rungView(k, refUrl) {
    const ref = refUrl ? await loadRef(refUrl) : null;
    render(clock(), { rung: k });
    return ref ? diffImage(ref) : ladderOf(currentWorld()).n;
  },
  maskStats() {
    const m = S.mask; if (!m) return null;
    let s = 0, big = 0; for (const v of m.data) { s += v; if (v > 0.5) big++; }
    return { w: m.w, h: m.h, mean: s / m.data.length, personFrac: big / m.data.length };
  },
};
