// End-to-end check of Objects in the hosted editor (a built site, scripts/build_site.sh):
//   bash scripts/build_site.sh SITE && (cd SITE && python3 -m http.server 8123) &
//   node portal/artifact/objects_e2e.cjs http://127.0.0.1:8123/ OUT_DIR [UPLOAD.mp4]
// Checks, on each recorded scene: the Prepare pass finishes without errors and finds objects, with names
// and thumbnails; the Objects list; hover and click on the picture (outline, name chip); behaviours (Real
// keeps the object's pixels the camera's inside a painted world; Own world changes them with no paint);
// the timeline bar; undo; settings coming back on reload; Export reading the same objects as the preview
// (an Own world object is in its world in the exported frames). With UPLOAD: your own video gets its empty
// scene from the whole clip and its objects.
const { chromium } = require('playwright');
const SLOW = +(process.env.E2E_SLOW || 1);   // (waits scale on a slow machine: software WebGL, a busy CPU)
const fs = require('fs');
const path = require('path');
const [url, out, upload] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const fails = [];
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails.push(what); return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver Message/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const logs = [];
  page.on('console', (m) => { if (/\[portal\]/.test(m.text())) logs.push(m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  const P = (fn, arg) => page.evaluate(fn, arg);
  const waitObjects = async (scene, ms = 240000 * SLOW) => {
    const t0 = Date.now();
    await page.waitForFunction((sc) => { const S = window.__portal && window.__portal.state; return !!(S && S.scene === sc && ((S.objs && !S.objPrep) || (S.objPrep && S.objPrep.error))); }, scene, { timeout: ms });
    return (Date.now() - t0) / 1000;
  };
  const report = {};
  for (const [scene, name] of [[0, 'plaza'], [1, 'crowd'], [2, 'street']]) {
    if (scene) await P((i) => window.__portal.loadScene(i), scene);
    else await page.waitForFunction(() => window.__portal && window.__portal.state.scene === 0, null, { timeout: 120000 * SLOW });
    // while the detector names them, the list waits (no "Object N" rows that then get renamed)
    const naming = await page.waitForFunction((sc) => { const S = window.__portal.state; return S.scene === sc && S.objs && S.objPrep && S.objPrep.step === 'names'; }, scene, { timeout: 240000 * SLOW })
      .then(() => P(() => ({ rows: document.querySelectorAll('#obj-list .row').length, text: document.getElementById('obj-list').textContent })), () => null);
    if (naming) check(naming.rows === 0 && /^Naming objects/.test(naming.text), `${name}: the list waits while objects are named (${naming.text})`);
    const secs = await waitObjects(scene);
    const info = await P(() => {
      const S = window.__portal.state;
      if (!S.objs) return { error: true };
      return { n: S.objs.objects.length, frames: S.objs.times.length, listed: S.objs.listed.length,
               names: S.objs.objects.map((o) => o.name), thumbs: S.objs.objects.filter((o) => o.thumb && o.thumb.startsWith('data:image')).length };
    });
    report[name] = { seconds: secs, ...info, names: info.names && info.names.slice(0, 12) };
    check(!info.error && info.n > 0, `${name}: objects found (${info.n} in ${info.frames} frames, ${secs.toFixed(1)} s)`);
    check(info.thumbs === info.n, `${name}: every object has a thumbnail`);
    check(info.names && info.names.some((n) => !/^Object /.test(n)), `${name}: the detector named some objects (${(info.names || []).slice(0, 6).join(', ')})`);
    const rows = await page.$$eval('#obj-list .row', (rs) => rs.length);
    check(rows === info.listed, `${name}: the list shows ${rows} rows`);
  }
  // ---- Street: select, hover, behaviours (from a clean slate: no opening line, nothing painted)
  await P(() => window.__portal.editor.clearMasks());
  const pickFrame = async () => P(async () => {
    const S = window.__portal.state, v = S.video, Pr = S.objs;
    v.pause();
    // the frame with the largest compact object on screen (it fills most of its box: one thing, not a
    // queue of touching cars), clear of the frame's edges
    let best = null;
    for (let i = 0; i < Pr.times.length; i += 3) for (const b of Pr.blobs(i)) {
      const area = (b.box[2] - b.box[0]) * 160 * (b.box[3] - b.box[1]) * Pr.GH;
      if (!b.obj || b.cnt / area < 0.75 || b.box[0] <= 0 || b.box[1] <= 0.05 || b.box[2] >= 1 || b.box[3] >= 0.97) continue;
      if (Pr.times[i] < 1.2) continue;
      if (!best || b.cnt > best.cnt) best = { i, cnt: b.cnt, id: b.obj.id, box: b.box, t: Pr.times[i] };
    }
    await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = best.t; });
    await new Promise((r) => setTimeout(r, 300));
    window.__portal.holdFrame(); window.__portal.reanalyse(6); window.__portal.renderNow();
    return best;
  });
  const best = await pickFrame();
  const rect = await P(() => { const r = document.getElementById('view').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const at = (u, v) => [rect.x + u * rect.w, rect.y + v * rect.h];
  const centre = [(best.box[0] + best.box[2]) / 2, (best.box[1] + best.box[3]) / 2];
  // the object's own cell nearest its box centre (a car's middle is moving pixels too, but be exact)
  const target = await P(({ id, c }) => {
    const S = window.__portal.state, Pr = S.objs, i = Pr.frameAt(S.video.currentTime), b = Pr.blobs(i).find((x) => x.obj && x.obj.id === id);
    let bd = 9, pt = c;
    for (const j of b.cells) { const x = (j % 160 + 0.5) / 160, y = (Math.floor(j / 160) + 0.5) / Pr.GH, d = Math.hypot(x - c[0], y - c[1]); if (d < bd) { bd = d; pt = [x, y]; } }
    return pt;
  }, { id: best.id, c: centre });
  await page.mouse.move(...at(...target));
  await sleep(300);
  const hot = await P(() => ({ chip: !document.querySelector('.obj-chip.hot').hidden, text: document.querySelector('.obj-chip.hot').textContent }));
  check(hot.chip, `hover shows the name chip (${hot.text})`);
  await page.screenshot({ path: path.join(out, 'Objects-hover.png') });
  await page.mouse.click(...at(...target));
  await sleep(300);
  const sel = await P(() => ({ obj: window.__portal.state.object, open: document.querySelectorAll('#obj-list .drop').length, bar: !document.getElementById('obj-span').hidden }));
  check(sel.obj === best.id && sel.open === 1, 'a click on the picture selects the object and opens its row');
  check(sel.bar, 'the timeline shows its time on screen');
  await page.screenshot({ path: path.join(out, 'Objects-selected.png') });
  // the object's pixels vs the camera, in its box
  const inner = [best.box[0] + 0.25 * (best.box[2] - best.box[0]), best.box[1] + 0.25 * (best.box[3] - best.box[1]),
                 best.box[2] - 0.25 * (best.box[2] - best.box[0]), best.box[3] - 0.25 * (best.box[3] - best.box[1])];
  const diff = () => P((b) => { window.__portal.reanalyse(2); window.__portal.renderNow(); return window.__portal.compareBox(b[0], b[2], b[1], b[3]); }, inner);
  // paint the whole frame in a world (Fill frame), then: Default changes the object; Real keeps it the camera's
  // (a world tile with nothing selected starts a mask in that world; with an object selected it would give the object that world)
  await P(() => { const ed = window.__portal.editor; ed.deselect(); ed.useWorld(window.__portal.visualOrder()[0]); });
  await P(() => window.__portal.state && null);
  await page.keyboard.press('b');
  await P(() => { const b = [...document.querySelectorAll('.shapes button')].find((x) => x.getAttribute('aria-label') === 'Everything'); b.click(); });
  await page.mouse.click(...at(0.5, 0.5));
  await sleep(200);
  await page.keyboard.press('v');
  const dCross = await diff();
  await P((id) => window.__portal.editor.setObj(id, { mode: 'real' }), best.id);
  const dReal = await diff();
  check(dCross > 8 && dReal < dCross / 3, `Real keeps the object the camera's inside a painted world (cross ${dCross.toFixed(1)}, real ${dReal.toFixed(1)})`);
  // Own world with no paint at all: undo the fill, then the object alone changes
  await P(() => { window.__portal.editor.undo(); });
  const hist = await P(() => window.__portal.state.objSet.get(window.__portal.state.object));
  check(!hist || hist.mode === 'cross', 'undo puts the behaviour back');
  await P(() => { const ed = window.__portal.editor; ed.undo(); ed.undo(); });
  const painted = await P(() => window.__portal.paintedWorlds().length);
  const dNone = await diff();
  await P((id) => { const o = window.__portal.visualOrder(); window.__portal.editor.setObj(id, { mode: 'world', world: o[0] }); }, best.id);
  const dOwn = await diff();
  const outside = await P((b) => window.__portal.compareBox(0, 1, 0, Math.max(0.01, b[1] - 0.05)), best.box);
  check(painted === 0 && dNone < 3 && dOwn > 8, `Own world changes only the object with nothing painted (none ${dNone.toFixed(1)}, own ${dOwn.toFixed(1)}, painted ${painted})`);
  check(outside < 3, `the frame around it stays the camera's (${outside.toFixed(1)})`);
  await page.screenshot({ path: path.join(out, 'Objects-own-world.png') });
  // settings come back on reload
  await sleep(800);
  await P(() => window.__portal.holdFrame(false));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__portal && window.__portal.state.scene === 0, null, { timeout: 120000 * SLOW });
  await P(() => window.__portal.loadScene(2));
  await waitObjects(2);
  const back = await P((id) => window.__portal.state.objSet.get(id), best.id);
  check(back && back.mode === 'world', `settings come back on reload (${JSON.stringify(back)})`);
  // the preview after reload, at the object's time
  await P(async (t) => { const v = window.__portal.state.video; v.pause(); await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; }); }, best.t);
  await sleep(300);
  await P(() => { window.__portal.holdFrame(); });
  const dBack = await diff();
  await P(() => window.__portal.holdFrame(false));
  check(dBack > 8, `after reload the preview shows it in its world (${dBack.toFixed(1)})`);
  // Export: the exported frame at the object's time shows it in its world, as the preview does
  const exp = await P(async (t) => {
    const start = Math.max(0, t - 1);
    const r = await window.__portal.exportClip({ start, end: t + 0.2, save: false });
    return r && { frames: r.frames, start };
  }, best.t);
  check(exp && exp.frames > 5, `export ran (${exp && exp.frames} frames)`);
  const expDiff = await P(async ({ t, b, start }) => {
    // decode the export at the object's time and compare it with the camera frame there
    const mb = await import('./vendor/mediabunny.min.mjs');
    const blob = window.__portal.state.lastExport.blob;
    const tr = await new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(blob) }).getPrimaryVideoTrack();
    const s = new mb.CanvasSink(tr, { width: 320, height: 180, fit: 'fill' });
    const f = await s.getCanvas(t - start);
    const cam = await new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(window.__portal.state.clipFile) }).getPrimaryVideoTrack();
    const c = await new mb.CanvasSink(cam, { width: 320, height: 180, fit: 'fill' }).getCanvas(t);
    const px = (cv) => cv.canvas.getContext('2d').getImageData(0, 0, 320, 180).data;
    const A = px(f), B = px(c);
    const mean = (x0, y0, x1, y1) => { let s = 0, n = 0; for (let y = Math.floor(y0 * 180); y < y1 * 180; y++) for (let x = Math.floor(x0 * 320); x < x1 * 320; x++) { const i = 4 * (y * 320 + x); s += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]); n += 3; } return s / n; };
    return { inside: mean(b[0], b[1], b[2], b[3]), top: mean(0, 0, 1, Math.max(0.01, b[1] - 0.05)) };
  }, { t: best.t, b: inner, start: exp.start });
  check(expDiff.inside > 8 && expDiff.top < 6, `the export shows the object in its own world (inside ${expDiff.inside.toFixed(1)}, elsewhere ${expDiff.top.toFixed(1)})`);
  if (upload) {
    await P(() => document.getElementById('video-file').scrollIntoView());
    await page.setInputFiles('#video-file', upload);
    const secs = await waitObjects(-1);
    const u = await P(() => ({ n: window.__portal.state.objs ? window.__portal.state.objs.objects.length : -1, cap: window.__portal.state.capture }));
    check(u.n > 0 && !u.cap, `your video: empty scene from the whole clip and ${u.n} objects (${secs.toFixed(1)} s)`);
    await page.screenshot({ path: path.join(out, 'Objects-upload.png') });
  }
  check(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);
  report.logs = logs.filter((l) => /objects/.test(l));
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 1));
  await browser.close();
  if (fails.length) { console.log(`${fails.length} failed`); process.exit(1); }
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
