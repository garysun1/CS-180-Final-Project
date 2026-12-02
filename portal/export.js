// Export: the result as a video file, every frame of the clip drawn exactly once.
//
// The clip's file is decoded once, frame by frame in order (no seeking, so no frame is decoded twice). For
// each frame the page analyses the people and draws (step), then the canvas goes to the encoder; between
// frames the page gets the main thread back, so it stays responsive. Decoding and encoding are Mediabunny
// (MPL-2.0, vendored by fetch_vendor.sh) on the browser's WebCodecs: H.264 in MP4 where the browser can,
// VP9 in WebM otherwise. However slow the machine, no frame is dropped: nothing here runs in real time.
const LIB = './vendor/mediabunny.min.mjs';

let mb = null;
export async function loadEncoder() {
  if (!mb) mb = await import(LIB);
  return mb;
}

// Give the browser a turn (input, painting) between frames. A message, not a timer: timers in a background
// tab wait a second.
const yieldToPage = () => new Promise((resolve) => {
  const c = new MessageChannel(); c.port1.onmessage = () => resolve(); c.port2.postMessage(0);
});

// Encode frames [start, end) seconds of the video `file` (a Blob). step(frame, t, ts) draws `frame` (a canvas
// holding the decoded frame at `canvas`'s size, t seconds into the export, ts its time in the clip); the
// encoder takes `out` (by default `canvas` itself; the before/after export stacks two pictures on a taller
// one). onProgress(fraction) reports; an aborted `signal` stops and returns null. Returns {blob, ext, frames}.
export async function exportVideo({ canvas, out = canvas, file, start, end, step, onProgress, signal }) {
  const { Input, BlobSource, ALL_FORMATS, CanvasSink, Output, Mp4OutputFormat, WebMOutputFormat, BufferTarget,
          CanvasSource, QUALITY_HIGH, canEncodeVideo } = await loadEncoder();
  const track = await new Input({ formats: ALL_FORMATS, source: new BlobSource(file) }).getPrimaryVideoTrack();
  if (!track || !(await track.canDecode())) throw new Error('This browser cannot decode this video.');
  const frames = new CanvasSink(track, { width: canvas.width, height: canvas.height, fit: 'fill', poolSize: 2 });
  const size = { width: out.width, height: out.height };
  let codec = 'avc', ext = 'mp4', format = new Mp4OutputFormat({ fastStart: 'in-memory' });
  if (!(await canEncodeVideo('avc', size))) {
    if (!(await canEncodeVideo('vp9', size))) throw new Error('This browser cannot encode video (no WebCodecs).');
    codec = 'vp9'; ext = 'webm'; format = new WebMOutputFormat();
  }
  const output = new Output({ format, target: new BufferTarget() });
  const source = new CanvasSource(out, { codec, bitrate: QUALITY_HIGH });
  output.addVideoTrack(source);
  await output.start();
  let n = 0, first = null;
  try {
    for await (const f of frames.canvases(start, end)) {
      if (signal && signal.aborted) { await output.cancel(); return null; }
      if (first == null) first = f.timestamp;
      const t = f.timestamp - first;                 // the export starts at 0
      step(f.canvas, t, f.timestamp);
      await source.add(t, f.duration);
      n++;
      if (onProgress) onProgress(Math.min(1, (f.timestamp + f.duration - start) / (end - start)));
      await yieldToPage();
    }
    if (!n) throw new Error('no frames in that part of the clip');
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  return { blob: new Blob([output.target.buffer], { type: `video/${ext}` }), ext, frames: n };
}

// Frame count, duration and size of an exported file (tests).
export async function probeVideo(blob) {
  const { Input, BlobSource, ALL_FORMATS } = await loadEncoder();
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  const track = await input.getPrimaryVideoTrack();
  const stats = await track.computePacketStats();
  return { frames: stats.packetCount, seconds: await input.computeDuration(), width: track.displayWidth,
           height: track.displayHeight, codec: track.codec };
}

// Can this view save a file? A page of its own can (a link); a framed one (the artifact viewer) only through
// the `downloads` capability, asked once at load. Until the answer comes, canSave() says no.
let canSaveHere = window.self === window.top;
export const saveReady = canSaveHere || !(window.claude && window.claude.use) ? Promise.resolve(canSaveHere)
  : window.claude.use('downloads').then((d) => (canSaveHere = !!d), () => false);
export const canSave = () => canSaveHere;

// Hand the file to the viewer: the artifact page's `downloads` capability where it exists, else a link.
// A framed page without the capability cannot download at all, so it says so instead of failing silently.
export async function saveFile(blob, filename) {
  const downloads = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
  if (downloads) return (await downloads.save({ filename, data: blob })).status;
  if (window.self !== window.top) throw { code: 'unavailable', message: 'saving is not available in this view' };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return 'saved';
}
