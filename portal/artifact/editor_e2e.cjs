// End-to-end check of picking styles in the hosted editor (a built site, scripts/build_site.sh), with real
// mouse clicks on the Plaza scene:
//   node portal/artifact/editor_e2e.cjs http://127.0.0.1:8123/
// Select: a click on an object with no mask selects it (its row opens, in view) and a style tile gives it that
// style; double-clicks step through the styles in the panel's order; a redraw of the panel between press and
// release does not lose the click. Paint: a style picked after a stroke restyles that stroke's mask (New mask
// starts another). Clear sets every mask back to filmed and undo brings them back. A scene change closes the
// object row that was open.
const { chromium } = require('playwright');
const SLOW = +(process.env.E2E_SLOW || 1);   // (waits scale on a slow machine: software WebGL, a busy CPU)
const [url] = process.argv.slice(2);
const fails = [];
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails.push(what); return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SLOW));

(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const P = (fn, arg) => page.evaluate(fn, arg);
  const ready = () => page.waitForFunction(() => {
    const s = window.__portal && window.__portal.state;
    return !!(s && s.plate && s.video && s.video.readyState >= 2 && s.objects && s.regions.length);
  }, null, { timeout: 180000 * SLOW });
  await page.goto(url + '#scene=plaza'); await P(() => { try { localStorage.clear(); } catch { /* none */ } }); await page.reload();
  await ready(); await sleep(1500);
  await P(() => window.__portal.state.video.pause());
  const box = await P(() => { const b = document.getElementById('view').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  const at = (u, v) => [box.x + box.w * u, box.y + box.h * v];
  const ROAD = at(0.85, 0.45), BUILDING = at(0.55, 0.12), LAWN = at(0.3, 0.72);
  // the selected mask (name:style), what each mask is, and the open row
  const state = () => P(() => {
    const s = window.__portal.state, r = s.regions.find((q) => q.id === s.region), on = document.querySelector('#mask-list .row.on');
    const list = document.getElementById('mask-list'), a = on && on.getBoundingClientRect(), b = list.getBoundingClientRect();
    return { sel: r ? `${r.name}:${s.worlds[r.world].name}` : null, n: s.regions.length, open: on ? on.querySelector('.n').textContent : null,
      inView: a ? a.top >= b.top - 1 && a.bottom <= b.bottom + 1 : null, all: s.regions.map((q) => `${q.name}:${s.worlds[q.world].name}`).join(' | ') };
  });
  // the n-th visible style tile in a panel, scrolled into view: its centre and name
  const tile = (sel, n) => P(([sel, n]) => {
    const t = [...document.querySelectorAll(sel)].filter((e) => e.offsetParent)[n]; if (!t) return null;
    t.scrollIntoView({ block: 'nearest' }); const b = t.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, name: t.innerText.split('\n')[0] };
  }, [sel, n]);
  const click = async (x, y, mid = null) => { await page.mouse.move(x, y, { steps: 4 }); await sleep(300); await page.mouse.down(); if (mid) await mid(); await sleep(90); await page.mouse.up(); await sleep(1200); };
  const order = await P(() => window.__portal.visualOrder().map((i) => window.__portal.state.worlds[i].name));

  // ---- Select
  await click(...ROAD);
  let s = await state();
  check(s.open === 'Road' && s.inView && !s.sel, `a click on the road selects it: its row opens, in view (${JSON.stringify(s)})`);
  let t = await tile('#mask-list .drop .sw', 5);
  await click(t.x, t.y);
  s = await state();
  check(s.sel === `Road:${t.name}`, `a style tile gives the selected object that style (${s.sel}, clicked ${t.name})`);
  const steps = [];
  for (let k = 0; k < 3; k++) { await page.mouse.dblclick(...BUILDING); await sleep(1500); steps.push((await state()).sel); }
  const idx = steps.map((x) => order.indexOf(String(x).split(':')[1]));
  check(steps.every((x) => /^Windows:/.test(x)) && idx[1] === (idx[0] + 1) % order.length && idx[2] === (idx[1] + 1) % order.length,
    `double-clicks step through the panel's order (${steps.join(' → ')})`);
  t = await tile('#mask-list .drop .sw', 9);
  await click(t.x, t.y, () => P(() => window.__portal.editor.render()));
  s = await state();
  check(s.sel === `Windows:${t.name}`, `a panel redraw between press and release does not lose the click (${s.sel}, clicked ${t.name})`);

  // ---- Paint
  await page.click('[data-tool=brush]'); await sleep(800);
  await page.click('#b-new-mask'); await sleep(800);
  const n0 = (await state()).n;
  await page.mouse.move(...LAWN); await page.mouse.down();
  for (let k = 1; k <= 8; k++) { await page.mouse.move(LAWN[0] + k * 20, LAWN[1]); await sleep(40); }
  await page.mouse.up(); await sleep(1200);
  t = await tile('#world-grid .sw', 12);
  await click(t.x, t.y);
  s = await state();
  check(s.n === n0 && s.sel === `Brush:${t.name}`, `a style picked after a stroke restyles that stroke's mask, no new mask (${s.all})`);

  // ---- Clear, undo
  const before = (await state()).all;
  await page.click('#b-clear'); await sleep(800);
  check((await state()).n === 0 && await P(() => document.getElementById('b-clear').disabled), 'Clear sets every mask back to filmed (then it is off)');
  await page.keyboard.press('Control+z'); await sleep(800);
  check((await state()).all === before, 'undo brings the masks back');

  // ---- a scene change closes the open object
  await page.click('[data-tool=select]'); await sleep(600);
  await P(() => window.__portal.editor.deselect());
  await click(...ROAD); await sleep(300);
  await P(() => window.__portal.loadScene(1)); await ready(); await sleep(1500);
  s = await state();
  check(!s.open && !s.sel, `another scene opens with nothing selected (${JSON.stringify(s)})`);

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await browser.close();
  console.log(fails.length ? `${fails.length} failed` : 'all passed');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
