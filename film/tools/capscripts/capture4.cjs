// 8 Dec night: shots for the 1:30 film, local mirror (8302 = main @ 14c9262). One shot per run: node capture4.cjs <shot>
// Every frame is one render + one screenshot; the clip advances at 1x (30 output frames per clip second).
// Off-camera setup is logged; the cursor is drawn in the edit from the manifest.
const L = require('./lib.cjs'); const fs = require('fs');
const { startState, box } = require('./common.cjs');
const SHOT = process.argv[2];
const T0 = Date.now(); const log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1), SHOT, ...a);
const r1 = (v) => Math.round(v * 10) / 10;
const mj = (u) => u * u * u * (10 - 15 * u + 6 * u * u);
const fname = (i) => `f${String(i).padStart(4, '0')}`;
const SCENE = { reveal: 'plaza', scroll: 'plaza', portal: 'plaza', van: 'plaza', road: 'plaza', porthole: 'plaza', fog: 'plaza', hover: 'plaza', sweep: 'plaza', sweeptest: 'plaza', mandel: 'plaza', mandeltest: 'plaza', penrose: 'plaza', penrosetest: 'plaza', crowd: 'crowd', street: 'street', tunnel: 'street', tunnel2: 'street', tunnel2test: 'street' }[SHOT];
const FPS = { plaza: 10, crowd: 29.97, street: 25 }[SCENE];
(async () => {
  const { browser, page, logs } = await L.open({ w: 1920, h: 1080, hash: 'scene=' + SCENE });
  const dir = `${L.OUT}/${SHOT}`; fs.mkdirSync(dir, { recursive: true });
  const step = (ms) => L.P(page, (ms) => window.__h.step(ms), ms);
  const frames = []; let pos = [1760, 700], down = false, i = 0, clip0 = 0, playing = false, k = 0, clip = 0, flood = null;
  const toast = () => L.P(page, () => { const t = document.getElementById('toast'); return +getComputedStyle(t).opacity > 0 ? t.textContent : null; });
  const frame = async (event = null) => {
    if (playing) {   // 1x: output frame k shows the clip frame at clip0 + k/30 (snapped to the clip's frame grid)
      const t = clip0 + Math.floor((k / 30) * FPS + 1e-6) / FPS;
      if (Math.abs(t - clip) > 1e-4) { clip = t; await L.seek(page, clip); }
      k++;
    }
    if (flood) await L.P(page, (a) => window.__portal.flood(...a), flood);
    await L.P(page, () => window.__portal.renderNow());
    await page.screenshot({ path: `${dir}/${fname(i)}.jpg`, type: 'jpeg', quality: 90 });
    frames.push({ i, clip_t: +clip.toFixed(4), cursor: pos.map(r1), button: down ? 'down' : 'up', event, toast: await toast(), flood });
    if (event) log(fname(i), event, JSON.stringify(pos.map(r1)), clip.toFixed(2));
    i++; await step(33);
  };
  const moveTo = async (x, y) => { pos = [x, y]; await page.mouse.move(x, y); };
  const hold = async (n) => { for (let j = 0; j < n; j++) await frame(); };
  const travel = async (to, n) => { const from = pos; for (let j = 1; j <= n; j++) { const u = mj(j / n);
    await moveTo(from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u - 40 * Math.sin(Math.PI * u)); await frame(); } };
  const click = async (label, dwell) => { down = true; await page.mouse.down(); await frame(`press ${label}`); await frame();
    down = false; await page.mouse.up(); await frame(`release ${label}`); await hold(dwell); };
  const play = (t) => { clip0 = t; clip = -1; playing = true; k = 0; };
  const shape = (s) => page.locator('.shapes button', { hasText: s }).first().click();
  const world = (w) => page.locator('#world-grid .sw', { hasText: w }).first().click();
  const objClick = async (fx, fy) => { const p = await L.at(page, fx, fy); await page.mouse.move(...p); await page.mouse.down(); await page.mouse.up(); await step(33); await page.mouse.move(1760, 700); };
  const quiet = async () => { await page.mouse.move(1760, 700); await step(4000); await page.waitForTimeout(3800); await step(100); };
  const openScene = async (t) => { await L.shown(page); await page.waitForTimeout(1500); await L.seek(page, t); clip = t;
    await L.P(page, () => { window.__h.clock(1e6); window.__h.freeze(true); }); };
  try {
    if (SCENE === 'plaza') { await startState(page, log); clip = 29.4; } else await openScene({ crowd: 3.0, street: SHOT.startsWith('tunnel') ? 9.0 : 6.0 }[SCENE]);
    if (SHOT === 'reveal') {
      // off camera: four objects get worlds (Object shape), then Present; the Reveal as Export opens it
      await page.locator('[data-tool=brush]').click(); await shape('Object');
      for (const [o, w, x, y] of [['grass', 'Van Gogh', 0.4, 0.651], ['road', 'Chalkboard', 0.636, 0.458], ['building', 'Cyberpunk', 0.532, 0.078], ['van', 'Toy', 0.892, 0.124]]) { await world(w); await objClick(x, y); }
      await page.keyboard.press('p'); await quiet();
      await L.seek(page, 28.0); clip = 28.0; await L.P(page, () => window.__portal.reanalyse(3));
      const from = await L.P(page, () => { const S = window.__portal.state; const d = (t) => Math.hypot(t.cx - 0.5, t.cy - 0.5);
        const t = S.tracks.filter((t) => t.fx != null).sort((a, b) => d(a) - d(b))[0]; return t ? [t.fx, Math.min(0.999, t.fy)] : [0.5, 0.8]; });
      log('off-camera', JSON.stringify(await L.state(page)), 'reveal from', JSON.stringify(from));
      play(28.0);
      for (let j = 0; j < 240; j++) { const u = (j / 30) / 2.4; flood = u < 1 ? [from[0], from[1], u] : null;
        if (!flood) await L.P(page, () => { window.__portal.state.flood = null; });
        await frame(j === 0 ? 'reveal starts (Export’s Reveal: u = t / 2.4 s)' : null); }
    } else if (SHOT === 'van') {
      await page.locator('[data-tool=brush]').click(); await shape('Object'); await world('Toy'); await quiet();
      log('off-camera', JSON.stringify(await L.state(page)));
      play(29.4); await hold(3);
      const V = await L.at(page, 0.885, 0.13); await travel([V[0] - 4, V[1] + 2], 22); await hold(2);
      await click('on the van (Object, Toy bricks)', 30);
    } else if (SHOT === 'scroll') {
      await page.locator('[data-tool=brush]').click(); await shape('Object'); await world('Van Gogh'); await objClick(0.532, 0.078);
      await page.keyboard.press('v'); await page.keyboard.press('Escape'); await quiet();
      log('off-camera', JSON.stringify(await L.state(page)));
      play(29.4); await hold(3);
      const B = await L.at(page, 0.52, 0.09); await travel(B, 20); await hold(2);
      await click('on the building (Select)', 8);
      for (let w = 0; w < 4; w++) { await page.mouse.wheel(0, 120); await frame(`wheel ${w + 1}`); await hold(13); }
      await hold(6);
    } else if (SHOT === 'portal') {
      await page.locator('[data-tool=brush]').click(); await shape('Portal'); await world('Cyberpunk'); await quiet();
      log('off-camera', JSON.stringify(await L.state(page)));
      play(29.4); await hold(3);
      const C = await L.at(page, 0.42, 0.76), R = await L.at(page, 0.53, 0.76);
      await travel(C, 18); await hold(2);
      down = true; await page.mouse.down(); await frame('press (Portal: ring centre)');
      for (let j = 1; j <= 14; j++) { const u = mj(j / 14); await moveTo(C[0] + (R[0] - C[0]) * u, C[1]); await frame(); }
      down = false; await page.mouse.up(); await frame('release (ring)');
      await travel([1760, 700], 14); await hold(60);
    } else if (SHOT === 'road') {
      // Brush: a toy-brick road painted along the path the woman in the black coat is about to walk (paused), then she walks it
      await page.locator('[data-tool=brush]').click(); await shape('Brush'); await world('Toy');
      for (let j = 0; j < 4; j++) await page.keyboard.press(']');
      await quiet(); log('off-camera', JSON.stringify(await L.state(page)), 'brush r', await L.P(page, () => window.__portal.state.brush.r));
      await hold(4);
      const path = [[0.50, 0.99], [0.47, 0.88], [0.44, 0.78], [0.41, 0.68], [0.38, 0.58], [0.36, 0.50]];
      const P0 = await L.at(page, ...path[0]); await travel(P0, 18); await hold(2);
      down = true; await page.mouse.down(); await frame('press (Brush: the road)');
      for (let q = 1; q < path.length; q++) { const A = await L.at(page, ...path[q - 1]), B = await L.at(page, ...path[q]);
        for (let j = 1; j <= 7; j++) { const u = j / 7; await moveTo(A[0] + (B[0] - A[0]) * u + 4 * Math.sin(q + u * 3), A[1] + (B[1] - A[1]) * u); await frame(); } }
      down = false; await page.mouse.up(); await frame('release (road done)');
      await travel([1760, 700], 12); await hold(4);
      play(29.4); await frame('play'); await hold(149);
    } else if (SHOT === 'porthole') {
      await page.locator('[data-tool=brush]').click(); await shape('Circle'); await world('Cyberpunk'); await quiet();
      log('off-camera', JSON.stringify(await L.state(page)));
      play(29.4); await hold(3);
      const C = await L.at(page, 0.60, 0.10), R = await L.at(page, 0.68, 0.10);
      await travel(C, 18); await hold(2);
      down = true; await page.mouse.down(); await frame('press (Circle: centre)');
      for (let j = 1; j <= 14; j++) { const u = mj(j / 14); await moveTo(C[0] + (R[0] - C[0]) * u, C[1]); await frame(); }
      down = false; await page.mouse.up(); await frame('release (circle)');
      await travel([1760, 700], 14); await hold(50);
    } else if (SHOT === 'fog') {
      // Depth, three clicks, each nearer: the painted world comes closer
      await page.locator('[data-tool=brush]').click(); await shape('Depth'); await world('Ukiyo'); await quiet();
      log('off-camera', JSON.stringify(await L.state(page)));
      play(29.4); await hold(3);
      for (const [n, fx, fy] of [[1, 0.62, 0.22], [2, 0.58, 0.40], [3, 0.52, 0.60]]) {
        const P = await L.at(page, fx, fy); await travel(P, 16); await hold(2);
        await click(`depth click ${n}`, 22);
        log('masks', JSON.stringify(await L.state(page)));
      }
      await travel([1760, 700], 12); await hold(20);
    } else if (SHOT === 'hover') {
      // Select: hovering outlines what is under the pointer (building, road, lamp, grass), nothing clicked
      await page.keyboard.press('v'); await quiet();
      play(29.4); await hold(3);
      for (const [fx, fy, n] of [[0.40, 0.08, 18], [0.62, 0.45, 18], [0.55, 0.26, 14], [0.30, 0.72, 18], [0.89, 0.13, 16]]) {
        const P = await L.at(page, fx, fy); await travel(P, n); await frame(`hover ${fx},${fy}`); await hold(12);
      }
      await travel([1760, 700], 12); await hold(6);
    } else if (SHOT === 'tunnel') {
      // Street: the opening Road mask deleted off camera; Depth + Van Gogh, six clicks from the horizon toward the camera
      await page.locator('#mask-list .row', { hasText: 'Road' }).first().click(); await page.keyboard.press('Delete'); await step(1500); await page.keyboard.press('Escape');
      await page.locator('[data-tool=brush]').click(); await shape('Depth'); await world('Van Gogh'); await quiet();
      log('off-camera', JSON.stringify(await L.state(page)));
      play(clip); await hold(4);
      const pts = [[0.20, 0.335], [0.29, 0.37], [0.38, 0.43], [0.46, 0.52], [0.53, 0.64], [0.58, 0.80]];
      for (let n = 0; n < pts.length; n++) { const P = await L.at(page, ...pts[n]); await travel(P, n ? 7 : 16); await click(`depth click ${n + 1}`, 6); }
      await travel([1760, 700], 12); await hold(36);
      log('masks', JSON.stringify(await L.state(page)));
    } else if (SHOT === 'tunnel2' || SHOT === 'tunnel2test') {
      // Depth, smooth: one click makes the Depth mask (Van Gogh), its Edge slider set to Softer (the editor's own
      // setting); then, in Present, a script moves the depth threshold a little every frame, from the horizon in.
      await page.locator('#mask-list .row', { hasText: 'Road' }).first().click(); await page.keyboard.press('Delete'); await step(1500); await page.keyboard.press('Escape');
      await page.locator('[data-tool=brush]').click(); await shape('Depth'); await world('Van Gogh'); await quiet();
      const P0 = await L.at(page, 0.22, 0.33); await page.mouse.move(...P0); await page.mouse.down(); await page.mouse.up(); await step(100);
      const edge = await L.P(page, () => { const f = [...document.querySelectorAll('input[type=range]')];
        const r = f.find((x) => (x.closest('.field, label, div') || {}).textContent?.includes('Edge')) || null; if (!r) return 'no edge slider';
        r.value = '1'; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); return 'edge ' + r.value; });
      const dk = await L.P(page, () => { window.__dkey = [...window.__pmasks.keys()].pop(); window.__dsoft = 0.9; return window.__dkey; });
      log('off-camera', edge, 'mask', dk, JSON.stringify(await L.state(page)));
      await travel([6, 6], 4); await page.keyboard.press('p'); await quiet();
      const N = SHOT === 'tunnel2test' ? 4 : 180, t0 = 0.97, t1 = 0.12;
      play(9.0);
      for (let j = 0; j < N; j++) {
        const u = SHOT === 'tunnel2test' ? j / 3 : Math.min(1, j / 150), e = u * u * (3 - 2 * u), tau = t0 + (t1 - t0) * e;
        // the editor's own depth fill (paint.js PaintMask.fill + depthCanvas), at this frame's threshold, Softer edge
        await L.P(page, (tau) => { const m = window.__pmasks.get(window.__dkey), far = window.__portal.state.far, W = m.w, H = m.h;
          const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d'), img = x.createImageData(W, H), d = img.data;
          for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) {
            const v = far.f[Math.min(far.h - 1, Math.floor(y / H * far.h)) * far.w + Math.min(far.w - 1, Math.floor(i / W * far.w))];
            const o = 4 * (y * W + i); d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = v >= tau ? 255 : 0; }
          x.putImageData(img, 0, 0);
          const c = m.ctx, feather = window.__dsoft * 0.1 * W; c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
          c.save(); c.filter = `blur(${(feather / 2).toFixed(1)}px)`; c.drawImage(cv, 0, 0); c.restore();
          m.empty = false; m.dirty = true; m.box = null; m.ext = [-Infinity, -Infinity, Infinity, Infinity]; }, tau);
        await frame(j === 0 ? 'depth threshold moved by a script every frame' : null);
      }
      log('masks', JSON.stringify(await L.state(page)));
    } else if (SHOT === 'sweep' || SHOT === 'sweeptest') {
      // A mask moved by a script: two beams turning about the lamp post's foot, redrawn every frame with the editor's
      // own brush (window.__portal.paint), in Present. Not an editor tool.
      // Paint tool (no hover outlines) and the pointer parked off the picture, then Present
      await page.locator('[data-tool=brush]').click(); await travel([6, 6], 4); await page.keyboard.press('p'); await quiet();
      const piv = [0.525, 0.43], N = SHOT === 'sweeptest' ? 4 : 240, laps = 1.0;
      const iv = await L.P(page, () => { const P = window.__portal; const o = P.visualOrder(); const f = (n) => o.find((k) => P.displayName(k) === n); return [f('Van Gogh'), f('Cyberpunk')]; });
      log('worlds', JSON.stringify(iv));
      play(28.0);
      for (let j = 0; j < N; j++) {
        const th0 = -Math.PI / 2 + 2 * Math.PI * laps * (SHOT === 'sweeptest' ? j / 4 : j / N);
        await L.P(page, ({ piv, th0, iv }) => {
          const P = window.__portal; P.clearPaint();
          [0, 1].forEach((b) => { const th = th0 + b * Math.PI;
            for (let a = -0.30; a <= 0.301; a += 0.06) { const t = th + a, pts = [];
              for (let r = 0.0; r <= 1.3; r += 0.05) pts.push([piv[0] + r * Math.cos(t) * 0.75, piv[1] + r * Math.sin(t)]);
              P.paint(pts, { r: 30, world: iv[b] }); } });
        }, { piv, th0, iv });
        await frame(j === 0 ? 'sweep starts (mask redrawn by script every frame)' : null);
      }
      log('masks', JSON.stringify(await L.state(page)));
    } else if (/^(mandel|penrose)/.test(SHOT)) {
      // A geometric mask drawn by a script straight into the editor's paint masks every frame (geo_page.js), in
      // Present. Not an editor tool. One small dab per world first, so each world has its own mask.
      const kind = SHOT.startsWith('mandel') ? 'mandel' : 'penrose';
      await page.locator('[data-tool=brush]').click(); await travel([6, 6], 4);
      await page.addScriptTag({ content: fs.readFileSync(__dirname + '/geo_page.js', 'utf8') });
      const names = kind === 'mandel' ? ['Van Gogh', 'Cyberpunk', 'Ukiyo-e'] : ['Van Gogh', 'Cyberpunk'];
      const got = await L.P(page, (names) => { const P = window.__portal, o = P.visualOrder(), keys = [];
        names.forEach((n, j) => { const w = o.find((k) => P.displayName(k) === n);
          const before = new Set(window.__pmasks ? window.__pmasks.keys() : []);
          P.paint([[0.02 + 0.04 * j, 0.02]], { r: 3, world: w });
          keys.push([...window.__pmasks.keys()].find((k) => !before.has(k))); });
        window.__geo.keys = keys; return { keys, size: window.__geo.size() }; }, names);
      log('geo masks', JSON.stringify(got), JSON.stringify(await L.state(page)));
      await page.keyboard.press('p'); await quiet();
      const test = SHOT.endsWith('test'), N = test ? 4 : 180, [W, H] = got.size;
      const far = Math.max(...[[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => Math.hypot(x - 0.525 * W, y - 0.43 * H)));
      play(28.0);
      for (let j = 0; j < N; j++) {
        const u = test ? j / 3 : j / (N - 1);
        // Mandelbrot: the whole set first (inside: Ukiyo-e), then a zoom into the seahorse valley; bands alternate
        // Van Gogh, filmed, Cyberpunk, filmed. Penrose: the tiles split (deflate) every quarter while the tiling turns 72 degrees.
        const T = [-0.743643887, 0.131825904], s0 = 2.4, p0 = [(-0.62 - T[0]) / s0, (0 - T[1]) / s0], sz = s0 * Math.pow(1 / 80, u);
        const p = kind === 'mandel'
          ? { cx: T[0] + p0[0] * sz * sz / s0, cy: T[1] + p0[1] * sz * sz / s0, s: sz, th: 0.35 * u, band: 1.6, cycle: [0, -1, 1, -1], inside: 2, ss: test ? 1 : 2, maxit: 220 }
          : { n: 3 + Math.min(3, Math.floor(u * 4)), px: 0.525, py: 0.43, R: 1.03 * far / Math.cos(Math.PI / 10), th: -Math.PI / 2 + (2 * Math.PI / 5) * u, tk: 0, tn: 1, line: 3 };
        await L.P(page, (a) => window.__geo[a.kind](a.p), { kind, p });
        await frame(j === 0 ? `${SHOT} starts (mask drawn by a script every frame)` : null);
      }
      log('masks', JSON.stringify(await L.state(page)));
    } else if (SHOT === 'crowd' || SHOT === 'street') {
      const [w, x, y] = SHOT === 'crowd' ? ['Cyberpunk', 0.56, 0.30] : ['Van Gogh', 0.70, 0.17];
      await page.locator('[data-tool=brush]').click(); await shape('Object'); await world(w); await quiet();
      log('off-camera', JSON.stringify(await L.state(page)));
      play(clip); await hold(3);
      const P = await L.at(page, x, y); await travel(P, 20); await hold(2);
      await click(`on the ${SHOT === 'crowd' ? 'buildings' : 'trees'} (Object, ${w})`, 6);
      await travel([1760, 700], 12); await hold(54);
    }
    log('masks', JSON.stringify(await L.state(page)));
  } catch (e) { log('ERROR', e.stack); } finally {
    fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify({ frames, logs }, null, 1));
    log('frames', i); await browser.close();
  }
})();
