// Test the hosted page (the editor) in a CSP harness: no camera, recorded scenes. The engine's own rules
// (line, flood, layers, depth) are set by hook, as the kiosk sets them.
//   python scripts/build_portal_artifact.py SITE --harness && (cd SITE && python -m http.server 8770) &
//   node portal/artifact/test.cjs http://127.0.0.1:8770/harness.html some_fixed_camera_clip.mp4 OUT_DIR [CLIP_FPS]
// Checks: errors and CSP; the opening crossing; colour parity of every generated world against the
// Python colour field; real side vs world side (video paused); Grow, the default seam (video paused: the
// real side is the camera bit for bit, no step at the line, the world forms across the band, every
// ladder exact at its rungs, depth leaves nearer rows untouched) and Cut; Hold to flood (held at phases
// with the video paused, the mouse gesture, a held full flood with the clip playing, its sound, a phone
// long press); a person-only burst (deterministic, video paused); Layers; Depth; the world-change wave
// (held at half way); Paint (exact outside the paint, erasing, several worlds at once, undo, the controls,
// a crossing onto it); Select (an object of the empty scene, the people); Present (P, the arrow keys); Export (two seconds read back frame by frame, the scene menu refused meanwhile,
// stopping one, a declined save offered again); the editor with the mouse (a click selects, a double-click
// gives a world, Share > Export video and keys frozen meanwhile, P after a slider); the other scenes; your
// own video (and its export's frame rate); phone (the opening line selected, a tap, then a world from the strip).
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const [url, upload, out, uploadFpsArg] = process.argv.slice(2);
const uploadFps = +(uploadFpsArg || 10);   // the upload clip's frame rate (portal/clips/fallback.mp4: 10)
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const check = (ok, what) => { if (!ok) fails.push(what); return ok; };

// Errors only: console errors, page errors, failed requests and CSP violations. GL driver performance notes
// ("GPU stall due to ReadPixels", caused by the test's own readbacks) are not failures.
function watch(page, errors) {
  page.on('console', (m) => {
    if (m.type() === 'error' && !/GL Driver Message/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 3).join(' | ')));
  page.on('requestfailed', (r) => {
    const why = r.failure() && r.failure().errorText;
    // a video element aborts its own range request when it seeks or its blob is replaced: not an error
    if (r.url().startsWith('blob:') && why === 'net::ERR_ABORTED') return;
    errors.push(`requestfailed: ${r.url()} ${why}`);
  });
  page.addInitScript(() => document.addEventListener('securitypolicyviolation',
    (e) => console.error(`CSP blocked ${e.blockedURI} (${e.violatedDirective})`)));
}
const ready = (sc) => { const s = window.__portal && window.__portal.state; return !!(s && s.plate && s.scene === sc && s.worlds.length > 6); };
const meanAbs = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const report = {};
  // ---------------- desktop
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
      recordVideo: { dir: out, size: { width: 1280, height: 800 } } });
    const page = await ctx.newPage(); page.setDefaultTimeout(120000);   // (software WebGL is slow)
    const errors = []; watch(page, errors);
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(ready, 0, { timeout: 120000 });
    report.secondsToScene = (Date.now() - t0) / 1000;
    // the opening: the editor on the plaza, Select on, one line across the scene with a world beyond it (the
    // starter), so the picture is part camera, part world
    report.videoTimeAtReady = await page.evaluate(() => window.__portal.state.video.currentTime);
    check(report.videoTimeAtReady > 15, `opening at clip time ${report.videoTimeAtReady}`);
    await sleep(1500);
    report.editorOpening = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause(); await new Promise((r) => setTimeout(r, 400)); p.holdFrame(); p.renderNow();
      const out = { editor: !!p.editor, tool: p.editor && p.editor.tool, masks: s.regions.length, camera: p.compare(0, 1),
                    worlds: new Set(s.regions.map((r) => r.world)).size, saved: !!localStorage.getItem('cross-the-line:masks:plaza'),
                    scene: document.getElementById('scene-name').textContent,
                    hint: !document.getElementById('tool-view').hidden && (document.querySelector('#tool-props .hint') || {}).textContent };
      p.holdFrame(false); s.video.play().catch(() => {});
      return out;
    });
    { const o = report.editorOpening;
      check(o.editor && o.tool === 'select' && o.masks === 1 && o.camera > 8 && o.camera < 120 && !o.saved && o.scene === 'Plaza' &&
            o.hint === 'Double-click anything to give it another world.',
            `editor opening ${JSON.stringify(o)}`); }
    await page.screenshot({ path: path.join(out, 'd1_opening.png') });
    report.opening = await page.evaluate(() => { const s = window.__portal.state;
      return { world: window.__portal.displayName(s.world), worlds: window.__portal.visualOrder().map((i) => window.__portal.displayName(i)),
               bursts: s.bursts, crossings: s.crossings, videoTime: s.video.currentTime, fps: s.fps, maskMs: s.segMs }; });

    // colour parity of every generated world: the page's person colour of the plate vs the Python field
    report.parity = await page.evaluate(async () => {
      const p = window.__portal, s = p.state, out = {};
      const keep = s.world;
      for (let i = 0; i < s.worlds.length; i++) {
        const w = s.worlds[i];
        if (w.kind !== 0) continue;
        p.setWorld(i, true);
        out[w.name] = +(await p.parity(w.url.replace('.jpg', '_lacref.png'))).toFixed(2);
      }
      p.setWorld(keep, true);
      return out;
    });
    for (const [k, v] of Object.entries(report.parity)) check(v <= 3, `colour parity ${k}: ${v} > 3 levels`);

    // real side matches the clip, the world side differs. Measured on a paused frame drawn just before:
    // with the clip playing, compare() can read a newer video frame than the one drawn (2-6 levels in
    // either seam), so that reading is only reported (live)
    await page.evaluate(() => { const p = window.__portal; p.setMode(0); p.setLine(0.5); });
    await page.waitForFunction(() => window.__portal.state.flash === 0 && !window.__portal.state.wave, null, { timeout: 20000 });
    report.sides = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      const live = { real: p.compare(0.02, 0.45), other: p.compare(0.55, 0.98) };
      s.video.pause(); s.autoGlitch = false; s.burst = null;
      await new Promise((r) => setTimeout(r, 400));
      p.renderNow();
      const out = { real: p.compare(0.02, 0.45), other: p.compare(0.55, 0.98), live };
      s.video.play().catch(() => {}); s.autoGlitch = true;
      return out;
    });
    check(report.sides.real < 8 && report.sides.other > 2 * report.sides.real, `sides ${JSON.stringify(report.sides)}`);

    // Grow, the default seam: video paused, Van Gogh (its ladder rises steadily; a look-first filter like
    // Ukiyo-e's is nearly the world already), line at 0.5, band 120 px; then the same frame in Cut
    report.grow = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause(); s.autoGlitch = false; s.burst = null;
      await new Promise((r) => setTimeout(r, 400));
      const ref = s.worlds.findIndex((w) => w.kind === 0 && w.name === 'Van Gogh');
      p.setWorld(ref, true); p.setMode(0); p.setLine(0.5); p.setBand(120);
      const bands = [[0.52, 0.56], [0.60, 0.66], [0.75, 0.98]];
      const look = (seam) => {
        p.setSeam(seam); p.renderNow();
        return { real: p.compare(0.02, 0.45), step: p.compare(0.500, 0.506), other: p.compare(0.55, 0.98),
                 bands: bands.map((b) => p.compare(b[0], b[1])) };
      };
      const grow = look('grow'), cut = look('cut');
      p.setSeam('grow');
      // every generated world's ladder at its integer rungs against the JPEGs it was made from
      const sc = s.scenes[s.scene], ladders = {};
      for (const wj of sc.worlds) {
        p.setWorld(s.worlds.findIndex((w) => w.kind === 0 && w.name === wj.name), true);
        const n = await p.rungView(0), refs = [sc.plate, ...(wj.ladder || []).map((r) => r.src), wj.src];
        ladders[wj.name] = { n, want: refs.length - 1, diffs: [] };
        for (let k = 0; k <= n; k++) ladders[wj.name].diffs.push(+(await p.rungView(k, refs[k])).toFixed(3));
      }
      p.setWorld(ref, true);
      // depth ('AI fog') at tau 0.45: rows nearer than tau (by 0.05, all along the row) stay the camera's
      p.setMode(4); p.setTau(0.45); p.renderNow();
      const f = s.far, H = s.video.videoHeight;
      let y0 = H;
      for (let y = H - 1; y >= 0; y--) {
        const fy = Math.min(f.h - 1, Math.floor((y + 0.5) / H * f.h));
        let mx = 0;
        for (let x = 0; x < f.w; x++) mx = Math.max(mx, f.f[fy * f.w + x]);
        if (mx < 0.40) y0 = y; else break;
      }
      const depth = { fromRow: y0 / H, near: p.compareRows(y0 / H, 1), far: p.compareRows(0, 0.3) };
      p.setMode(0); s.video.play().catch(() => {}); s.autoGlitch = true;
      return { grow, cut, ladders, depth };
    });
    {
      const g = report.grow;
      check(g.grow.real === 0, `grow: the real side is not the camera (${g.grow.real})`);
      check(g.grow.step < 6, `grow: step across the line ${g.grow.step} (cut ${g.cut.step})`);
      // how far the world has formed: each band against the full world over the same columns (Cut),
      // since columns differ in how much Van Gogh changes them
      g.formed = g.grow.bands.map((v, i) => +(v / Math.max(1e-6, g.cut.bands[i])).toFixed(3));
      check(g.formed[0] < g.formed[1] && g.formed[1] < g.formed[2] && g.formed[2] > 0.97, `grow: not rising into the band ${JSON.stringify(g.formed)}`);
      // every world has the rungs scenes.json lists (n = rungs + 1), and some have an SD middle rung
      for (const [name, l] of Object.entries(g.ladders)) {
        check(l.n === l.want && l.n >= 2 && l.diffs[0] < 1.5 && l.diffs[l.n] < 1.5 && Math.max(...l.diffs) < 1.5,
              `ladder ${name} ${JSON.stringify(l)}`);
      }
      check(Object.values(g.ladders).some((l) => l.n === 3), 'no plaza world has a middle rung (plate, filter, SD rung, world)');
      check(g.depth.near === 0 && g.depth.far > 10, `grow depth ${JSON.stringify(g.depth)}`);
      check(g.cut.real < 8 && g.cut.other > 2 * g.cut.real && g.cut.step > 30, `cut sides ${JSON.stringify(g.cut)}`);
    }

    // Paint, video paused, Ukiyo-e, in Grow and in Cut: nothing painted is the camera; a stroke changes only
    // where it is painted (outside it the camera, exactly); erasing it gives the camera back, exactly
    report.paint = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause(); s.autoGlitch = false; s.burst = null;
      // (always the same frame: how much the stroke's box changes depends on who walks through it)
      await new Promise((r) => { s.video.addEventListener('seeked', r, { once: true }); s.video.currentTime = 8; });
      await new Promise((r) => setTimeout(r, 400));
      // a still of the video: a paused video can still swap in a late frame between drawing and comparing
      // (in this headless browser that gave 1.5-3 levels instead of 0 in some runs)
      p.holdFrame();
      p.setWorld(s.worlds.findIndex((w) => w.kind === 0 && w.name === 'Ukiyo-e'), true);
      p.setMode(5);
      const path = [[0.08, 0.75], [0.25, 0.8], [0.42, 0.72]], out = {};
      for (const seam of ['grow', 'cut']) {
        p.setSeam(seam); p.clearPaint(); p.renderNow();
        const empty = p.compare(0, 1);
        p.paint(path, { r: 40 }); p.renderNow();
        const stroke = { inside: p.compareBox(0.15, 0.3, 0.74, 0.86), outside: p.compareBox(0, 1, 0, 0.45),
                         at: p.paintAt(0.25, 0.8) };
        p.paint(path, { r: 90, erase: true }); p.renderNow();
        out[seam] = { empty, stroke, erased: p.compare(0, 1) };
      }
      p.clearPaint(); p.setSeam('grow'); p.holdFrame(false);
      return out;
    });
    for (const [seam, r] of Object.entries(report.paint)) {
      check(r.empty === 0 && r.stroke.outside === 0 && r.stroke.inside > 20 && r.stroke.at > 0.99 && r.erased === 0,
            `paint (${seam}) ${JSON.stringify(r)}`);
    }
    // Several worlds at once, video paused, in Cut and Grow: Ukiyo-e painted on the left lawn and Toy bricks on the
    // right each look as they do painted alone; outside both the frame is the camera; Toy bricks painted over
    // Ukiyo-e takes that part over; undo brings Ukiyo-e back; Clear gives the camera back, and undo the paint
    report.paintMulti = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause(); s.autoGlitch = false; s.burst = null;
      await new Promise((r) => setTimeout(r, 400));
      const idx = (n) => s.worlds.findIndex((w) => w.kind === 0 && w.name === n);
      const W = idx('Ukiyo-e'), N = idx('Toy bricks');
      const L = [[0.05, 0.85], [0.3, 0.85]], R = [[0.6, 0.8], [0.9, 0.85]];
      const boxL = [0.1, 0.78, 0.25, 0.9], boxR = [0.65, 0.75, 0.85, 0.88];
      const mean = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) t += Math.abs(a[i] - b[i]); return t / a.length; };
      p.setMode(5);
      const out = {};
      for (const seam of ['grow', 'cut']) {
        p.setSeam(seam);
        p.resetPaint(); p.paint(L, { r: 50, world: W }); const refL = p.regions(boxL).inside;
        p.resetPaint(); p.paint(R, { r: 50, world: N }); const refR = p.regions(boxR).inside;
        p.resetPaint(); p.paint(L, { r: 50, world: W }); p.paint(R, { r: 50, world: N });
        const both = { left: mean(p.regions(boxL).inside, refL), right: mean(p.regions(boxR).inside, refR),
                       outside: p.compareBox(0, 1, 0, 0.5), worlds: p.paintedWorlds().length };
        p.paint([[0.1, 0.85], [0.2, 0.85]], { r: 50, world: N });
        const takenOver = p.paintWorldAt(0.15, 0.85) === N;
        p.undoPaint();
        const undone = { first: p.paintWorldAt(0.15, 0.85) === W, left: mean(p.regions(boxL).inside, refL) };
        p.clearPaint(); p.renderNow();
        const cleared = p.compare(0, 1);
        p.undoPaint();
        out[seam] = { both, takenOver, undone, cleared, afterUndoClear: p.paintedWorlds().length };
      }
      p.resetPaint(); p.setSeam('grow'); p.setMode(0);
      return out;
    });
    for (const [seam, m] of Object.entries(report.paintMulti)) {
      check(m.both.left < 1.5 && m.both.right < 1.5 && m.both.outside === 0 && m.both.worlds === 2 && m.takenOver &&
            m.undone.first && m.undone.left < 1.5 && m.cleared === 0 && m.afterUndoClear === 2,
            `paint, several worlds (${seam}) ${JSON.stringify(m)}`);
    }
    // the editor's Paint: key B, a mouse stroke starts a mask; the wheel sizes the brush; key E erases;
    // the top bar's undo and redo; key V (Select) hides the brush
    {
      const view = await page.locator('#view').boundingBox();
      const at = (x, y) => [view.x + x * view.width, view.y + y * view.height];
      await page.evaluate(() => { const p = window.__portal; p.clearPaint(); p.setMode(5); });
      await page.keyboard.press('b'); await sleep(200);
      const tool = await page.evaluate(() => window.__portal.editor.tool);
      await page.mouse.move(...at(0.45, 0.12)); await page.mouse.down();
      await page.mouse.move(...at(0.75, 0.15), { steps: 10 }); await page.mouse.up();
      const painted = await page.evaluate(() => window.__portal.paintAt(0.6, 0.135));
      const masks = await page.$$eval('#mask-list .row', (rs) => rs.length);
      const r0 = await page.evaluate(() => window.__portal.state.brush.r);
      await page.mouse.wheel(0, -100); await sleep(200);
      const r1 = await page.evaluate(() => window.__portal.state.brush.r);
      await page.keyboard.press('e'); await sleep(200);
      const eraser = await page.evaluate(() => window.__portal.editor.tool);
      await page.mouse.move(...at(0.45, 0.13)); await page.mouse.down();
      await page.mouse.move(...at(0.75, 0.14), { steps: 10 }); await page.mouse.up();
      const erased = await page.evaluate(() => window.__portal.paintAt(0.6, 0.135));
      await page.click('#b-undo'); await sleep(200);
      const undone = await page.evaluate(() => window.__portal.paintAt(0.6, 0.135));
      await page.click('#b-redo'); await sleep(200);
      const redone = await page.evaluate(() => window.__portal.paintAt(0.6, 0.135));
      await page.keyboard.press('v'); await sleep(200);
      const select = await page.evaluate(() => window.__portal.editor.tool);
      await page.evaluate(() => window.__portal.clearPaint());
      const cleared = await page.evaluate(() => { const p = window.__portal; p.renderNow(); return p.paintedWorlds().length; });
      report.paintUi = { tool, painted, masks, r0, r1, eraser, erased, undone, redone, select, cleared };
      check(tool === 'brush' && painted > 0.99 && masks >= 1 && r1 > r0 && eraser === 'eraser' && erased === 0 && undone > 0.99 &&
            redone === 0 && select === 'select' && cleared === 0, `editor paint ${JSON.stringify(report.paintUi)}`);
    }
    // a walker steps onto painted ground and crosses into the world (as at the opening, the right half is
    // painted instead of the line drawn there)
    // Select, video paused on a held frame: an object of the empty scene (the plaza's road) takes the world,
    // and outside it the frame is the camera exactly; clicking it again takes it back. A walker picked
    // into a world wears it alone: the rest of the frame stays the camera.
    report.select = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause(); s.autoGlitch = false; s.burst = null;
      await new Promise((r) => setTimeout(r, 400));
      p.holdFrame(); p.clearPaint(); p.setMode(5, 'select');
      p.reanalyse(2);                                 // (after setMode, which drops the tracks)
      const vg = s.worlds.findIndex((w) => w.kind === 0 && w.name === 'Van Gogh');
      p.setWorld(vg, true);
      const names = p.objects() ? Object.values(p.objects().names) : [];
      let road = null, grass = null;                  // a point on the road and one on a lawn, away from people
      for (let y = 0.95; y > 0.3 && !(road && grass); y -= 0.05) for (let x = 0.05; x < 0.95; x += 0.05) {
        const h = p.pickAt(x, y);
        if (h && h.kind === 'object' && h.name === 'road' && !road) road = [x, y];
        if (h && h.kind === 'object' && h.name === 'grass' && !grass && y > 0.7) grass = [x, y];
      }
      const box = (q) => p.compareBox(q[0] - 0.03, q[0] + 0.03, q[1] - 0.03, q[1] + 0.03);
      const hit = p.selectAt(...road); p.renderNow();
      const on = { world: p.paintWorldAt(...road), road: box(road), grass: box(grass) };
      const again = p.selectAt(...road); p.renderNow();
      const back = { back: again && again.back, paint: p.paintAt(...road), all: p.compare(0, 1) };
      // the people: clicking a walker gives everyone walking the world (step the clip on until there is a walker)
      let t = null;
      for (let i = 0; i < 6 && !t; i++) {
        t = s.tracks.find((t) => t.box && t.hw > 1.3 && t.frac > 0.004);
        if (t) break;
        const seeked = new Promise((r) => s.video.addEventListener('seeked', r, { once: true }));
        s.video.currentTime += 1.5; await seeked; await new Promise((r) => setTimeout(r, 300));
        p.holdFrame(); p.reanalyse(2);
      }
      let walker = null;
      if (t) {
        const c = [(t.box[0] + t.box[2]) / 2, (t.box[1] + t.box[3]) / 2];
        const picked = p.selectAt(...c); p.reanalyse(1); p.renderNow();
        const far = c[0] < 0.5 ? [0.9, 0.9] : [0.1, 0.9];
        walker = { kind: picked && picked.kind, people: p.people(), inside: p.compareBox(t.box[0], t.box[2], t.box[1], t.box[3]), far: box(far) };
      }
      p.clearPaint(); p.holdFrame(false); p.setMode(5, 'brush'); s.video.play().catch(() => {}); s.autoGlitch = true;
      return { names, road, grass, hit: hit && hit.name, on, back, walker, people: p.people() };
    });
    {
      const r = report.select;
      check(r.names.includes('road') && r.road && r.grass && r.hit === 'road' && r.on.world >= 0 && r.on.road > 8 &&
            r.on.grass === 0 && r.back.back && r.back.paint === 0 && r.back.all === 0, `select object ${JSON.stringify(r)}`);
      check(r.walker && r.walker.kind === 'people' && r.walker.people >= 0 && r.walker.inside > 3 && r.walker.far === 0 && r.people === null,
            `select walker ${JSON.stringify(r.walker)}`);
    }

    report.paintCross = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      p.setMode(5); p.clearPaint(); s.tracks = []; s.crossings = 0;
      for (const x of [0.6, 0.72, 0.84, 0.96]) p.paint([[x, 0], [x, 1]], { r: 60 });
      s.video.currentTime = s.scenes[s.scene].startTime || 0; s.video.play().catch(() => {}); s.autoGlitch = true;
      const t0 = performance.now();
      // (60 s: the Prepare pass, objects.js, shares this slow machine's one CPU meanwhile)
      while (s.crossings === 0 && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 250));
      const out = { crossings: s.crossings, seconds: (performance.now() - t0) / 1000 };
      p.clearPaint(); p.setMode(0);
      return out;
    });
    check(report.paintCross.crossings > 0, `paint: nobody crossed onto the paint ${JSON.stringify(report.paintCross)}`);

    // drag the line (the kiosk's rule, still in the engine; the handle takes no pointer events)
    await page.evaluate(() => window.__portal.setMode(0));
    const box = await page.locator('#view').boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5, { steps: 8 }); await page.mouse.up();
    report.lineAfterDrag = await page.evaluate(() => window.__portal.state.line.x);
    check(Math.abs(report.lineAfterDrag - 0.3) < 0.02, 'line drag');
    await page.evaluate(() => window.__portal.setLine(0.5));

    // Grow and Cut; the wheel on the line widens the band
    const afterCut = await page.evaluate(() => { const p = window.__portal; p.setSeam('cut'); return p.state.seam; });
    const afterGrow = await page.evaluate(() => { const p = window.__portal; p.setSeam('grow'); return p.state.seam; });
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -100); await sleep(300);
    report.seamUi = { afterCut, afterGrow, band: await page.evaluate(() => window.__portal.state.band) };
    check(afterCut === 'cut' && afterGrow === 'grow' && report.seamUi.band > 120, `seam ${JSON.stringify(report.seamUi)}`);
    await page.evaluate(() => window.__portal.setBand(120));

    // Hold to flood, held at phases (video paused, Ukiyo-e, line at 0.5), in Grow and in Cut: a small flood
    // changes the ground around the press and leaves the far corner the camera's; a full one covers the
    // frame; let go, it drains back to the line (in Grow, the real side is the camera again, exactly)
    report.flood = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause(); s.autoGlitch = false; s.burst = null;
      await new Promise((r) => setTimeout(r, 400));
      p.setWorld(s.worlds.findIndex((w) => w.kind === 0 && w.name === 'Ukiyo-e'), true);
      p.setMode(0); p.setLine(0.5);
      const out = {};
      for (const seam of ['grow', 'cut']) {
        p.setSeam(seam);
        p.flood(0.3, 0.8, 0.15); p.renderNow();
        const early = { near: p.compareBox(0.25, 0.35, 0.74, 0.86), corner: p.compareBox(0.9, 1, 0, 0.1) };
        p.flood(0.3, 0.8, 1); p.renderNow();
        const full = { real: p.compare(0.02, 0.45), top: p.compareRows(0, 0.1), bottom: p.compareRows(0.9, 1) };
        p.flood(null);
        await new Promise((r) => setTimeout(r, 700));      // (runs after the drain's own 620-ms timer)
        const drained = !s.flood;
        p.renderNow();
        out[seam] = { early, full, drained, after: { real: p.compare(0.02, 0.45), other: p.compare(0.55, 0.98) } };
      }
      p.setSeam('grow'); s.video.play().catch(() => {}); s.autoGlitch = true;
      return out;
    });
    {
      const { grow: g, cut: c } = report.flood;
      check(g.early.near > 10 && g.early.corner === 0 && g.full.real > 20 && g.full.top > 10 && g.full.bottom > 10 &&
            g.drained && g.after.real === 0, `flood (grow) ${JSON.stringify(g)}`);
      check(c.early.near > 10 && c.early.corner < 1 && c.full.real > 20 && c.full.top > 10 && c.full.bottom > 10 &&
            c.drained && c.after.real < 8 && c.after.other > 2 * c.after.real, `flood (cut) ${JSON.stringify(c)}`);
    }

    // the gesture, with the mouse: held still for 700 ms it floods; let go, the flood is gone 900 ms later
    // (on the page's clock: a check timer due then runs after the drain's own timer, however busy the
    // page) and the line has not moved; a quick click still moves the line; the drag above still works.
    // A hold needs 280 ms and 3 drawn frames, which here (1-3 fps) can take longer than 700 ms: it waits.
    await page.evaluate(() => {
      window.__portal.setLine(0.5);
      const c = document.getElementById('view'), fp = (window.__floodProbe = {});
      c.addEventListener('pointerup', () => setTimeout(() => { fp.goneAt900 = !window.__portal.state.flood; }, 900), { once: true });
    });
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.7);
    await page.mouse.down(); await sleep(700);
    const heldMouse = await page.waitForFunction(() => { const f = window.__portal.state.flood; return !!(f && f.held); },
      null, { timeout: 10000, polling: 50 }).then(() => true, () => false);
    await page.mouse.up();
    await page.waitForFunction(() => window.__floodProbe.goneAt900 !== undefined, null, { timeout: 15000 });
    report.holdMouse = await page.evaluate((held) => ({ held, goneAt900: window.__floodProbe.goneAt900,
      lineAfterHold: window.__portal.state.line.x }), heldMouse);
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.5);
    report.holdMouse.lineAfterClick = await page.evaluate(() => window.__portal.state.line.x);
    {
      const h = report.holdMouse;
      check(h.held && h.goneAt900 && h.lineAfterHold === 0.5 && Math.abs(h.lineAfterClick - 0.7) < 0.02, `hold to flood (mouse) ${JSON.stringify(h)}`);
    }

    // a held full flood with the clip playing: walkers cross as its front reaches their feet (at least one
    // crossing), their bursts stay at least 900 ms apart, and, held full, it stays after the release until
    // a tap lets it go (the tap does not move the line). A busy stretch of the clip, and the line at the
    // right edge, so that the walkers start in the filmed scene.
    report.floodPlay = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      p.setLine(0.98); s.autoGlitch = true;
      s.video.currentTime = 22;
      await new Promise((r) => s.video.addEventListener('seeked', r, { once: true }));
      await s.video.play();
      await new Promise((r) => setTimeout(r, 1500));
      return { c0: s.crossings, t0: performance.now(), tracks: s.tracks.length };
    });
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.8);
    await page.mouse.down(); await sleep(6000); await page.mouse.up(); await sleep(1500);
    Object.assign(report.floodPlay, await page.evaluate((t0) => {
      const s = window.__portal.state, b = s.burstLog.filter((t) => t > t0), gaps = b.slice(1).map((t, i) => t - b[i]);
      return { crossings: s.crossings, bursts: b.length, gapsMs: gaps.map(Math.round),
               minGapMs: gaps.length ? Math.round(Math.min(...gaps)) : null, kept: !!(s.flood && s.flood.keep) };
    }, report.floodPlay.t0));
    report.floodPlay.crossings -= report.floodPlay.c0;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    report.floodPlay.letGo = await page.waitForFunction(() => !window.__portal.state.flood, null, { timeout: 15000 }).then(() => true, () => false);
    report.floodPlay.lineAfterTap = await page.evaluate(() => window.__portal.state.line.x);
    await page.evaluate(() => window.__portal.setLine(0.5));
    {
      const f = report.floodPlay;
      check(f.crossings >= 1 && (f.minGapMs == null || f.minGapMs >= 900) && f.kept && f.letGo && f.lineAfterTap === 0.98,
            `flood with the clip playing ${JSON.stringify(f)}`);
    }

    // the flood's sound (sound on, clip paused): a rush while it grows, which ends at full cover, so a
    // flood held full and kept is quiet (no hiss until the next tap), and quiet again once let go
    report.floodSound = await page.evaluate(() => {
      const p = window.__portal, s = p.state;
      s.video.pause(); s.autoGlitch = false; s.burst = null;
      const r = (window.__rush = { max: 0 });
      r.timer = setInterval(() => { r.max = Math.max(r.max, p.floodGain() || 0); }, 40);
      return { state: p.audioState() };
    });
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.6);
    await page.mouse.down(); await sleep(6000); await page.mouse.up(); await sleep(1500);
    Object.assign(report.floodSound, await page.evaluate(() => { const p = window.__portal, s = p.state;
      return { kept: !!(s.flood && s.flood.keep), rising: +window.__rush.max.toFixed(3), whileKept: p.floodGain() }; }));
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    report.floodSound.letGo = await page.waitForFunction(() => !window.__portal.state.flood, null, { timeout: 15000 }).then(() => true, () => false);
    await sleep(1200);
    Object.assign(report.floodSound, await page.evaluate(() => { const p = window.__portal, s = p.state;
      clearInterval(window.__rush.timer);
      const after = p.floodGain();
      s.video.play().catch(() => {}); s.autoGlitch = true; p.setLine(0.5);
      return { afterLetGo: after }; }));
    {
      const f = report.floodSound;
      check(f.state !== 'running' || (f.rising > 0.05 && f.kept && f.whileKept === 0 && f.letGo && f.afterLetGo === 0),
            `flood sound ${JSON.stringify(f)}`);
    }

    // a burst stays on the person: with the video paused, nothing outside the box changes
    await page.waitForFunction(() => window.__portal.state.tracks.some((t) => t.box && t.hw >= 1.3), null, { timeout: 20000 }).catch(() => {});
    report.burst = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause();
      await new Promise((r) => setTimeout(r, 400));
      const b = p.crossNow({ ms: 5000, seed: 1 });
      if (!b) { s.video.play().catch(() => {}); return { ok: false, why: 'no track' }; }
      p.setLine(Math.max(0.01, b.box[0] - 0.05));          // the chosen person stands in the world
      await new Promise((r) => setTimeout(r, 100));
      const samples = [];
      for (let k = 0; k < 4; k++) { samples.push(p.regions(b.box)); await new Promise((r) => setTimeout(r, 300)); }
      let outsideSame = true, insideChanged = false;
      for (let k = 1; k < samples.length; k++) {
        const a = samples[k - 1], c = samples[k];
        for (let i = 0; i < a.outside.length; i++) if (a.outside[i] !== c.outside[i]) { outsideSame = false; break; }
        for (let i = 0; i < a.inside.length; i++) if (a.inside[i] !== c.inside[i]) { insideChanged = true; break; }
      }
      s.video.play().catch(() => {}); p.setLine(0.5);
      return { ok: true, box: b.box.map((v) => +v.toFixed(3)), outsideSame, insideChanged };
    });
    check(report.burst.ok && report.burst.outsideSame && report.burst.insideChanged, `burst ${JSON.stringify(report.burst)}`);
    await sleep(500);
    await page.evaluate(() => window.__portal.crossNow({ ms: 3000, seed: 3, fixed: false }));
    await sleep(350);
    await page.screenshot({ path: path.join(out, 'd2_burst.png') });
    await sleep(3000);

    // Layers (How it works in the editor: five tiles, the kiosk has six); tap one to see it full size
    await page.evaluate(() => window.__portal.setLayers(true)); await sleep(1200);
    await page.screenshot({ path: path.join(out, 'd3_layers.png') });
    report.layers = await page.evaluate(() => ({ tiles: window.__portal.tiles() }));
    check(report.layers.tiles.length === 5, `layer tiles ${report.layers.tiles.length}`);   // (the editor: no single rule tile)
    const t = report.layers.tiles[2], cw = await page.evaluate(() => document.getElementById('view').width);
    const sc = box.width / cw;
    await page.mouse.click(box.x + (t.x + t.w / 2) * sc, box.y + (t.y + t.h / 2) * sc); await sleep(800);
    report.layerAfterTap = await page.evaluate(() => window.__portal.state.layer);
    check(report.layerAfterTap === 2, `layer tap ${report.layerAfterTap}`);
    await page.screenshot({ path: path.join(out, 'd4_layer_world.png') });
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await sleep(300);
    await page.evaluate(() => window.__portal.setLayers(false)); await sleep(300);
    report.layersOff = await page.evaluate(() => !window.__portal.state.layers);
    check(report.layersOff, 'layers did not close');

    // Depth: a tap sets the contour at that distance
    await page.evaluate(() => window.__portal.setMode(4));
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.3); await sleep(1500);
    report.depth = await page.evaluate(() => ({ mode: window.__portal.state.mode, tau: +window.__portal.state.tau.toFixed(3) }));
    check(report.depth.mode === 4 && report.depth.tau > 0.3, `depth ${JSON.stringify(report.depth)}`);
    await page.screenshot({ path: path.join(out, 'd5_depth.png') });

    // the world-change wave, held half way: far rows already show the new world, near rows the old one
    report.wave = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      p.setMode(3); s.video.pause();
      const gens = s.worlds.map((w, i) => i).filter((i) => s.worlds[i].kind === 0);
      p.setWorld(gens[0], true);
      await new Promise((r) => setTimeout(r, 300));
      const A = p.bands();
      p.setWave(0.5); p.setWorld(gens[1]);
      const M = p.bands();
      p.setWave(null);
      await new Promise((r) => setTimeout(r, 1600));
      const B = p.bands();
      s.video.play().catch(() => {}); p.setMode(0);
      const d = (x, y) => { let t = 0; for (let i = 0; i < x.length; i++) t += Math.abs(x[i] - y[i]); return t / x.length; };
      return { topMidVsNew: d(M.topPx, B.topPx), topMidVsOld: d(M.topPx, A.topPx), bottomMidVsOld: d(M.bottomPx, A.bottomPx),
               bottomMidVsNew: d(M.bottomPx, B.bottomPx), waveCleared: !s.wave };
    });
    const w = report.wave;
    check(w.topMidVsNew < w.topMidVsOld && w.bottomMidVsOld < w.bottomMidVsNew && w.waveCleared, `wave ${JSON.stringify(w)}`);

    // Export: two seconds of the clip, every frame drawn once. The file reads back with that many frames at
    // the canvas size, and playback carries on afterwards. While one runs, the scene menu is refused, and
    // pressing Export stops it. Saving through the hosted page's downloads capability (a stand-in here):
    // turned down, the file stays and the button offers it again; accepted, it goes.
    report.export = await page.evaluate(async () => {
      const p = window.__portal, s = p.state, view = document.getElementById('view'), btn = document.getElementById('b-share');
      const res = await p.exportClip({ start: 20, end: 22 });
      const file = await p.probeExport();
      const after = { exporting: s.exporting, playing: !s.video.paused };
      const job = p.exportClip({ start: 0, end: 10 });
      await new Promise((r) => setTimeout(r, 1500));
      const label = btn.textContent;
      document.getElementById('scene-btn').click();
      const item = [...document.querySelectorAll('.menu button')].find((b) => b.textContent === 'Crowd');
      if (item) item.click();
      await new Promise((r) => setTimeout(r, 300));
      const sceneKept = !!item && s.scene === 0 && s.exporting;
      const stop = await p.exportClip();
      const stopped = await job;
      const idle = !s.exporting && btn.textContent === 'Share';
      const saves = [];
      window.claude = { use: async (name) => (name !== 'downloads' ? null : {
        save: async ({ filename, data }) => {
          saves.push({ filename, bytes: data.size, blob: data instanceof Blob });
          if (saves.length === 1) throw { code: 'declined', message: 'no' };
          return { status: 'saved' };
        } }) };
      await p.exportClip({ start: 5, end: 5.5, save: true });
      const offered = btn.textContent;
      btn.click();
      await new Promise((r) => setTimeout(r, 300));
      delete window.claude;
      return { res, file, after, label, sceneKept, stop, stopped, size: [view.width, view.height], idle,
               saves, offered, afterSave: btn.textContent };
    });
    {
      const e = report.export, want = 20;              // two seconds of the plaza, a 10 fps clip
      check(e.res.frames === want && e.file.frames === want && Math.abs(e.file.seconds - 2) < 0.15 &&
            e.file.width === e.size[0] && e.file.height === e.size[1] && !e.after.exporting && e.after.playing &&
            /^Exporting \d+% · Stop$/.test(e.label) && e.sceneKept && e.stop === null && e.stopped === null && e.idle,
            `export ${JSON.stringify(e)}`);
      check(e.saves.length === 2 && e.saves.every((x) => x.blob && x.bytes > 0 && /^cross-the-line-plaza-.+\.mp4$/.test(x.filename)) &&
            e.offered === 'Save video' && e.afterSave === 'Share', `export save ${JSON.stringify(e.saves)} ${e.offered} ${e.afterSave}`);
    }
    // A world change late in an export keeps rolling in afterwards: times saved on the clip's clock move onto
    // the wall clock when the export ends (here the clip's clock lags far behind, so without that the wave
    // would end at once; on a fast machine it would freeze instead)
    report.exportClock = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      p.setMode(0);
      const next = s.worlds.findIndex((w, i) => w.kind === 0 && i !== s.world);
      let changed = false;
      const watch = setInterval(() => { if (!changed && s.exportProgress >= 0.85) { changed = true; p.setWorld(next); } }, 5);
      await p.exportClip({ start: 10, end: 11 });
      clearInterval(watch);
      return { changed, waveAgeMs: s.wave ? Math.round(performance.now() - s.wave.t0) : null };
    });
    check(report.exportClock.changed && report.exportClock.waveAgeMs != null && report.exportClock.waveAgeMs >= 0 &&
          report.exportClock.waveAgeMs < 1400, `export clock ${JSON.stringify(report.exportClock)}`);

    // the editor's extras: a walker crossing from one mask straight into another (the clip stepped a tenth of a
    // second at a time), Compare (C), How it works (H), scrolling over a mask to flip its world, and a shared
    // link's masks
    report.extras = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      s.video.pause(); p.holdFrame(false); p.setMode(5); p.clearPaint(); s.tracks = []; s.crossings = 0; s.autoGlitch = false;
      const gen = s.worlds.map((w, i) => i).filter((i) => s.worlds[i].kind === 0);
      for (const x of [0.53, 0.64, 0.76, 0.88, 0.97]) p.paint([[x, 0], [x, 1]], { r: 60, world: gen[0] });
      for (const x of [0.03, 0.14, 0.26, 0.37, 0.47]) p.paint([[x, 0], [x, 1]], { r: 60, world: gen[1] });
      const gapless = p.paintAt(0.5, 0.8) > 0.5 && p.paintAt(0.5, 0.3) > 0.5;
      const seek = (t) => new Promise((r) => { s.video.addEventListener('seeked', r, { once: true }); s.video.currentTime = t; });
      for (let t = 19.6; t < 25.2 && s.crossings === 0; t += 0.1) { await seek(t); p.reanalyse(1); }
      return { gapless, crossings: s.crossings, log: (s.crossLog || []).length };
    });
    await page.keyboard.press('c');                  // (the handle sweeps in from the right to 0.35, a frame at a time)
    await page.waitForFunction(() => window.__portal.state.split != null && window.__portal.state.split < 0.36, null, { timeout: 60000 }).catch(() => {});
    report.extras.compare = await page.evaluate(() => { const p = window.__portal; p.holdFrame(); p.renderNow();
      const out = { split: p.state.split, filmed: p.compare(0.02, 0.32), painted: p.compare(0.55, 0.98) };
      p.holdFrame(false); return out; });            // (let go: a held frame would starve the upload's capture)
    await page.keyboard.press('c');
    await page.keyboard.press('h'); await sleep(300);
    report.extras.how = await page.evaluate(() => ({ on: window.__portal.state.layers, tiles: window.__portal.tiles().length }));
    // Present (P): the picture alone, as tall as the window; the arrow keys (a clicker's PageDown) step How it works
    const presented = () => page.evaluate(() => ({ on: document.body.classList.contains('present'), layer: window.__portal.state.layer,
      h: Math.round(document.getElementById('view').getBoundingClientRect().height), panel: document.querySelector('aside').offsetWidth }));
    await page.keyboard.press('p'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('PageDown'); await sleep(500);
    report.extras.present = await presented();
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
    report.extras.present.back = (await presented()).layer;   // (from the first layer, back to the grid... and round to the last)
    await page.keyboard.press('Escape');
    report.extras.howOff = await page.evaluate(() => !window.__portal.state.layers && window.__portal.state.split == null);
    await page.keyboard.press('Escape'); await sleep(500);
    report.extras.present.off = await presented();
    {
      const vb = await page.locator('#view').boundingBox();
      await page.keyboard.press('v');                // (Select: the wheel flips worlds)
      const before = await page.evaluate(() => {         // (the wheel flips only the selected thing)
        const p = window.__portal, w = p.paintWorldAt(0.8, 0.8), r = p.state.regions.find((q) => q.world === w);
        if (r) p.editor.selectMask(r.id);
        return w;
      });
      await page.mouse.move(vb.x + vb.width * 0.8, vb.y + vb.height * 0.8); await page.mouse.wheel(0, 120); await sleep(400);
      report.extras.scroll = { before, after: await page.evaluate(() => window.__portal.paintWorldAt(0.8, 0.8)) };
    }
    report.extras.shared = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      const grass = Object.entries(p.objects().names).find(([, n]) => n === 'grass')[0];
      location.hash = `#scene=${s.scenes[s.scene].id}&w=o${grass}:pixel,line:van-gogh`;
      await p.loadScene(s.scene);
      s.video.play().catch(() => {});
      return { masks: s.regions.map((r) => `${r.name}:${p.displayName(r.world)}`), hash: location.hash };
    });
    // the Sweep (W): the line's world grows over the whole frame (the filmed corner too); W again takes it back
    {
      const at = () => page.evaluate(() => { const p = window.__portal, l = p.state.regions.find((r) => r.obj === 'line');
        return { line: p.displayName(l.world), corner: p.displayName(p.paintWorldAt(0.03, 0.97)), top: p.paintWorldAt(0.03, 0.03), masks: p.state.regions.length }; });
      const before = await at();
      await page.keyboard.press('w');
      await page.waitForFunction(() => window.__portal.paintAt(0.03, 0.03) > 0.5, null, { timeout: 60000 }).catch(() => {});
      await sleep(4000);                               // (~3 s, then one stroke)
      const swept = await at();
      await page.keyboard.press('w'); await sleep(300);
      report.extras.sweep = { before, swept, back: await at() };
    }
    // X: the crossing glitch (and the slow first crossing) off, then on again
    {
      const g = () => page.evaluate(() => window.__portal.state.autoGlitch);
      const was = await g();
      await page.keyboard.press('x'); const off = await g();
      await page.keyboard.press('x');
      report.extras.glitchKey = { was, off, back: await g() };
    }
    {
      const x = report.extras;
      check(x.gapless && x.crossings > 0 && x.log > 0, `crossing from one mask into another ${JSON.stringify(x)}`);
      { const g = x.glitchKey; check(g && g.off === !g.was && g.back === g.was, `X turns the crossing glitch off and on ${JSON.stringify(g)}`); }
      check(Math.abs(x.compare.split - 0.35) < 1e-6 && x.compare.filmed < 2 && x.compare.painted > 10, `compare ${JSON.stringify(x.compare)}`);
      check(x.how.on && x.how.tiles === 5 && x.howOff, `how it works ${JSON.stringify(x.how)}`);
      { const r = x.present; check(r.on && r.layer === 1 && r.h === 800 && r.panel === 0 && r.back === 4 && !r.off.on && r.off.h < 700 && r.off.panel > 0,
              `present ${JSON.stringify(r)}`); }
      check(x.scroll.before >= 0 && x.scroll.after >= 0 && x.scroll.after !== x.scroll.before, `scroll to flip ${JSON.stringify(x.scroll)}`);
      check(x.shared.masks.join() === 'Grass:Pixel,Beyond the line:Van Gogh' && x.shared.hash === '', `shared link ${JSON.stringify(x.shared)}`);
      const w = x.sweep;
      check(w.swept.corner === w.swept.line && w.swept.top !== -1 && w.swept.masks === w.before.masks && JSON.stringify(w.back) === JSON.stringify(w.before),
            `sweep ${JSON.stringify(w)}`);
    }

    // Gary's model, with the real mouse and keys: a single click on scenery changes no world, a double-click
    // gives it one; Share > Export video > Video starts an export, during which keys change nothing (the
    // frame drawn is the same before and after H or C), and Stop stops it; after a click on a slider, P
    // still toggles Present
    {
      const vb = await page.locator('#view').boundingBox();
      const at = (q) => [vb.x + q[0] * vb.width, vb.y + q[1] * vb.height];
      const masks = () => page.evaluate(() => JSON.stringify(window.__portal.state.regions.map((r) => [r.id, r.world])));
      await page.keyboard.press('v');
      const pt = await page.evaluate(() => {         // unpainted scenery on the filmed side, a building if there is one
        const p = window.__portal, found = [];
        for (let y = 0.04; y < 0.5; y += 0.04) for (let x = 0.04; x < 0.45; x += 0.04) {
          const h = p.pickAt(x, y);
          if (h && h.kind === 'object' && p.paintAt(x, y) < 0.5) found.push({ q: [x, y], name: h.name });
        }
        return (found.find((f) => f.name === 'building') || found[0] || {}).q || null;
      });
      const g = { pt };
      if (pt) {
        const m0 = await masks(), w0 = await page.evaluate((q) => window.__portal.paintWorldAt(...q), pt);
        await page.mouse.click(...at(pt)); await sleep(1500);
        g.click = { same: (await masks()) === m0, w0, world: await page.evaluate((q) => window.__portal.paintWorldAt(...q), pt) };
        const n0 = JSON.parse(m0).length;
        await page.mouse.dblclick(...at(pt));
        await page.waitForFunction((n) => window.__portal.state.regions.length > n, n0, { timeout: 60000 }).catch(() => {});
        g.dbl = await page.evaluate((q) => { const p = window.__portal, s = p.state, r = s.regions[s.regions.length - 1];
          return { masks: s.regions.length, name: r.name, obj: r.obj || null, world: r.world, here: p.paintWorldAt(...q) }; }, pt);
        g.dbl.added = g.dbl.masks - n0;
      }
      // Share > Export video > Video (once the objects are found: an export waits for them)
      const tw = Date.now();
      await page.waitForFunction(() => !!window.__portal.state.objs && !window.__portal.state.objPrep, null, { timeout: 900000 }).catch(() => {});
      g.objectsWaitS = (Date.now() - tw) / 1000;
      await page.click('#b-share');
      await page.locator('.menu.share button', { hasText: 'Export video' }).click();
      await page.locator('.menu button', { hasText: /^Video$/ }).click();
      g.started = await page.waitForFunction(() => window.__portal.state.exporting && window.__portal.state.exportProgress > 0, null,
        { timeout: 300000, polling: 200 }).then(() => true, () => false);
      g.label = await page.textContent('#b-share');
      // the same export frame drawn again after H and C, in one go (no export step in between): unchanged
      g.frame = await page.evaluate(() => {
        const p = window.__portal, all = [0, 0, 1, 1], mean = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) t += Math.abs(a[i] - b[i]); return t / a.length; };
        const before = p.regions(all).inside;
        for (const key of ['h', 'c']) dispatchEvent(new KeyboardEvent('keydown', { key }));
        return { diff: +mean(before, p.regions(all).inside).toFixed(3), layers: p.state.layers, split: p.state.split };
      });
      const m1 = await masks();
      for (const key of ['h', 'c', 'Delete', 'Control+z', 's', 'w']) await page.keyboard.press(key);
      await sleep(500);
      g.keys = await page.evaluate((m) => { const s = window.__portal.state;
        return { exporting: s.exporting, layers: s.layers, split: s.split, masksSame: JSON.stringify(s.regions.map((r) => [r.id, r.world])) === m,
                 present: document.body.classList.contains('present') }; }, m1);
      await page.click('#b-share');                    // (Stop)
      g.stopped = await page.waitForFunction(() => !window.__portal.state.exporting, null, { timeout: 60000 }).then(() => true, () => false);
      await sleep(300);
      g.after = await page.textContent('#b-share');
      // a click on a mask's Edge slider, then P: Present on, P again: off (the mask the double-click made is
      // still selected, its settings open; else open the top one's)
      const slider = page.locator('#mask-list .drop input[type=range]').first();
      if (!(await slider.count())) { await page.locator('#mask-list .row').first().click(); await sleep(500); }
      if (await slider.count()) {
        await slider.click(); await sleep(300);
        g.focused = await page.evaluate(() => document.activeElement && document.activeElement.type);
        await page.keyboard.press('p'); await sleep(800);
        g.presentOn = await page.evaluate(() => document.body.classList.contains('present'));
        await page.keyboard.press('p'); await sleep(800);
        g.presentOff = await page.evaluate(() => !document.body.classList.contains('present'));
      }
      report.gary = g;
      check(g.pt && g.click.same && g.click.world === g.click.w0, `a single click changed a world ${JSON.stringify(g)}`);
      check(g.dbl && g.dbl.added === 1 && /^o\d+$/.test(g.dbl.obj) && g.dbl.world >= 0 && g.dbl.here === g.dbl.world,
            `a double-click gives a mask a world ${JSON.stringify(g.dbl)}`);
      check(g.started && /^Exporting \d+% · Stop$/.test(g.label), `Share > Export video > Video ${JSON.stringify(g)}`);
      check(g.frame.diff < 0.5 && !g.frame.layers && g.frame.split == null, `keys changed the export's frame ${JSON.stringify(g.frame)}`);
      check(g.keys.exporting && !g.keys.layers && g.keys.split == null && g.keys.masksSame && !g.keys.present, `keys during an export ${JSON.stringify(g.keys)}`);
      check(g.stopped && g.after === 'Share', `Stop ${g.stopped} ${g.after}`);
      check(g.focused === 'range' && g.presentOn && g.presentOff, `P after a slider ${JSON.stringify(g)}`);
    }

    // the other scenes
    for (const [i, name] of [[1, 'crowd'], [2, 'street']]) {
      const ts = Date.now();
      await page.click('#scene-btn');
      await page.click(`.menu button:text-is("${name[0].toUpperCase() + name.slice(1)}")`);
      await page.waitForFunction(ready, i, { timeout: 120000 });
      await sleep(3000);
      report[name] = await page.evaluate(() => { const p = window.__portal, s = p.state;
        return { world: p.displayName(s.world), mask: p.maskStats(), real: p.compare(0.02, 0.45), other: p.compare(0.55, 0.98) }; });
      report[name].seconds = (Date.now() - ts) / 1000;
      await page.screenshot({ path: path.join(out, `d6_${name}.png`) });
    }
    // your own video
    await page.setInputFiles('#video-file', upload);
    await page.waitForFunction(() => { const s = window.__portal.state; return s.scene === -1 && s.plate && s.video.videoWidth === 640; }, null, { timeout: 300000 });
    await sleep(3000);
    report.upload = await page.evaluate(() => { const p = window.__portal, s = p.state;
      return { worlds: s.worlds.length, mask: p.maskStats(), far: !!s.far, sceneLabel: document.getElementById('scene-name').textContent }; });
    check(report.upload.mask && report.upload.mask.personFrac > 0, 'no people found in the uploaded video');
    // its export holds exactly the file's own frames (decoded in order): one second of them
    report.uploadExport = await page.evaluate(() => window.__portal.exportClip({ start: 0, end: 1 }));
    check(report.uploadExport && report.uploadExport.frames === Math.round(uploadFps),
          `upload export ${JSON.stringify(report.uploadExport)} (file: ${uploadFps} fps)`);
    await page.screenshot({ path: path.join(out, 'd7_upload.png') });
    check(report.upload.sceneLabel === 'fallback.mp4', `upload label ${report.upload.sceneLabel}`);   // (your own video: its file's name)
    report.desktopErrors = errors;
    check(errors.length === 0, 'desktop errors');
    await ctx.close();
  }
  // ---------------- phone: only the picture, the header and a strip of worlds; a tap turns what it touches into another world
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await ctx.newPage(); page.setDefaultTimeout(120000);
    const errors = []; watch(page, errors);
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(ready, 0, { timeout: 120000 });
    await sleep(2000);
    await page.screenshot({ path: path.join(out, 'p1_phone.png') });
    const vis = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; };
    // (the panel is the aside; the strip of worlds stands in for it, its tiles live from the start: the
    // opening line is selected)
    report.phone = await page.evaluate((vis) => {
      const v = eval(vis), c = document.getElementById('view').getBoundingClientRect(), s = window.__portal.state;
      return { canvasW: Math.round(c.width), panel: v('aside'), stripShown: v('#strip'), timeline: v('#timeline'), surprise: v('#b-surprise'),
               surpriseLabel: v('#b-surprise .lbl'), share: v('#b-share'), masks: s.regions.length,
               selected: (s.regions.find((r) => r.id === s.region) || {}).name || null,
               tiles: [...document.querySelectorAll('#strip-tiles .sw')].filter((b) => !b.disabled).length,
               scrollW: document.documentElement.scrollWidth, innerW: innerWidth };
    }, vis.toString());
    // a tap on the grass in the filmed half (the opening's world is beyond the line, on the right)
    const box = await page.locator('#view').boundingBox();
    await page.touchscreen.tap(box.x + box.width * 0.2, box.y + box.height * 0.85);
    await page.waitForFunction((n) => window.__portal.state.regions.length > n, report.phone.masks, { timeout: 60000 }).catch(() => {});
    report.phone.afterTap = await page.evaluate(() => window.__portal.state.regions.map((r) => r.name));
    const ph = report.phone;
    check(ph.canvasW > ph.innerW * 0.8 && !ph.panel && ph.stripShown && !ph.timeline && ph.surprise && ph.surpriseLabel && ph.share
          && ph.scrollW <= ph.innerW && ph.selected === 'Beyond the line' && ph.tiles > 6 && ph.afterTap.length === ph.masks + 1,
          `phone ${JSON.stringify(ph)}`);
    // the strip under the picture names what the tap selected; a tap on another tile gives it that world
    await page.waitForFunction(() => /: pick a world$/.test(document.getElementById('strip-for').textContent), 0, { timeout: 60000 }).catch(() => {});
    const tile = page.locator('#strip-tiles .sw:not([aria-pressed=true])').nth(2);
    await tile.scrollIntoViewIfNeeded();
    const tb = await tile.boundingBox(), name = await tile.locator('span').textContent();   // (before the strip redraws)
    const before = await page.evaluate(() => { const s = window.__portal.state; return { id: s.region, label: document.getElementById('strip-for').textContent }; });
    await page.touchscreen.tap(tb.x + tb.width / 2, tb.y + tb.height / 2);
    report.phone.strip = await page.evaluate(({ id, label }) => {
      const p = window.__portal, r = p.state.regions.find((q) => q.id === id), s = document.getElementById('strip').getBoundingClientRect();
      return { label, picked: r && p.state.worlds[r.world].name, pressed: document.querySelector('#strip-tiles .sw[aria-pressed=true] span').textContent,
               below: s.top >= document.getElementById('view').getBoundingClientRect().bottom, inView: s.bottom <= innerHeight };
    }, before);
    report.phone.strip.tile = name;
    const st = report.phone.strip;
    check(st.label === `${ph.afterTap[ph.afterTap.length - 1]}: pick a world` && st.picked === st.tile && st.pressed === st.tile && st.below && st.inView,
          `phone strip ${JSON.stringify(st)}`);
    await page.screenshot({ path: path.join(out, 'p2_phone_strip.png') });
    report.phoneErrors = errors;
    check(errors.length === 0, 'phone errors');
    await ctx.close();
  }
  await browser.close();
  report.fails = fails;
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report, null, 1));
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
