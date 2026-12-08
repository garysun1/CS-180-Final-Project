// 8 Dec ~3 am: the crowd scene in the 7 Dec build (origin/main d94e158, local mirror on 8307): Select tool with
// Timed on, the buildings double-clicked one at a time while the clip plays at 1x. The editor picks each style. node capture7.cjs <shot> [test]
process.env.BASE = 'http://127.0.0.1:8307/';
const L = require('./lib.cjs'); const fs = require('fs');
const SHOT = process.argv[2], TEST = process.argv[3] === 'test';
const T0 = Date.now(); const log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1), SHOT, ...a);
const r1 = (v) => Math.round(v * 10) / 10;
const mj = (u) => u * u * u * (10 - 15 * u + 6 * u * u);
const fname = (i) => `f${String(i).padStart(4, '0')}`;
const FPS = 29.97;
const OUT = L.OUT.replace(/cap4$/, 'cap7');
// the editor picks each style itself (a double-click with Select gives an object its best-matched unused world)
const TARGETS = [['Building 1', 0.120, 0.456], ['Building 2', 0.233, 0.494], ['Tower 1', 0.540, 0.187],
  ['Tower 2', 0.611, 0.075], ['Building 3', 0.794, 0.128], ['Shop front 3', 0.934, 0.487]];
(async () => {
  const { browser, page, logs } = await L.open({ w: 1920, h: 1080, hash: 'scene=crowd' });
  const dir = `${OUT}/${SHOT}${TEST ? 'test' : ''}`; fs.mkdirSync(dir, { recursive: true });
  const step = (ms) => L.P(page, (ms) => window.__h.step(ms), ms);
  const frames = []; let pos = [1760, 700], down = false, i = 0, clip0 = 0, playing = false, k = 0, clip = 0;
  const toast = () => L.P(page, () => { const t = document.getElementById('toast'); return +getComputedStyle(t).opacity > 0 ? t.textContent : null; });
  const frame = async (event = null) => {
    if (playing) { const t = clip0 + Math.floor((k / 30) * FPS + 1e-6) / FPS; if (Math.abs(t - clip) > 1e-4) { clip = t; await L.seek(page, clip); } k++; }
    await L.P(page, () => window.__portal.renderNow());
    await page.screenshot({ path: `${dir}/${fname(i)}.jpg`, type: 'jpeg', quality: 90 });
    frames.push({ i, clip_t: +clip.toFixed(4), cursor: pos.map(r1), button: down ? 'down' : 'up', event, toast: await toast() });
    if (event) log(fname(i), event, JSON.stringify(pos.map(r1)), clip.toFixed(2));
    i++; await step(33);
  };
  const moveTo = async (x, y) => { pos = [x, y]; await page.mouse.move(x, y); };
  const hold = async (n) => { for (let j = 0; j < n; j++) await frame(); };
  const travel = async (to, n) => { const from = pos; for (let j = 1; j <= n; j++) { const u = mj(j / n);
    await moveTo(from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u - 30 * Math.sin(Math.PI * u)); await frame(); } };
  const click = async (label, dwell) => { down = true; await frame(`press ${label}`); await page.mouse.dblclick(...pos); await frame();
    down = false; await frame(`release ${label}`); await hold(dwell); };
  const play = (t) => { clip0 = t; clip = -1; playing = true; k = 0; };
  const world = async (w) => { await page.locator('#world-grid .sw', { hasText: w }).first().click(); await page.mouse.move(...pos); };
  try {
    await L.shown(page); await page.waitForTimeout(1500); await L.seek(page, 1.0); clip = 1.0;
    await L.P(page, () => { window.__h.clock(1e6); window.__h.freeze(true); });
    await page.locator('[data-tool=select]').click();
    await L.P(page, () => { window.__portal.clearPaint(); window.__portal.state.regions = []; window.__portal.state.region = null; });   // (off camera: no masks to start)
    await page.keyboard.press('t'); log('timed toast', await L.P(page, () => document.getElementById('toast').textContent), 'S.timed', await L.P(page, () => window.__portal.state.timed));
    await page.mouse.move(1760, 700); await step(4000); await page.waitForTimeout(3000); await step(100);
    log('off-camera', JSON.stringify(await L.state(page)));
    const T = TEST ? TARGETS.slice(0, 2) : TARGETS;
    play(1.0); await hold(TEST ? 1 : 6);
    for (const [n, x, y] of T) {
      const P = await L.at(page, x, y); await travel(P, TEST ? 3 : 14);
      await click(`double-click on ${n} (Select, Timed)`, TEST ? 2 : 6); log('toast', await toast());
    }
    await travel([1760, 700], TEST ? 2 : 12); await hold(TEST ? 6 : 40);
    log('masks', JSON.stringify(await L.state(page)));
    log('keys', JSON.stringify(await L.P(page, () => window.__portal.state.regions.map((r) => ({ n: r.name, keys: r.keys })))));
  } catch (e) { log('ERROR', e.stack); } finally {
    fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify({ frames, logs }, null, 1));
    log('frames', i); await browser.close();
  }
})();
