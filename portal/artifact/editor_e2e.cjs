// End-to-end check of picking styles in the hosted editor (a built site, scripts/build_site.sh), with real
// mouse clicks on the Plaza scene:
//   node portal/artifact/editor_e2e.cjs http://127.0.0.1:8123/
// Nothing changes under the pointer until it clicks: no outline, no style tried on. Select: a click on an
// object with no mask selects it (its row opens, in view) and a style tile gives it that style; double-clicks
// step through the styles in the panel's order; a redraw of the panel between press and release does not lose
// the click. Paint: a style picked changes nothing painted; the next stroke is in it, strokes in one style build
// one mask and another style starts another; objects clicked with the Object shape each get a mask of their
// own. Clear sets every mask back to filmed and undo brings them back. Surprise me shows a different look each
// press, each one undo step. A scene change closes the object row that was open.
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
  const ready = (i = 0) => page.waitForFunction((i) => {
    const s = window.__portal && window.__portal.state;
    return !!(s && s.scene === i && s.plate && s.video && s.video.readyState >= 2 && s.objects && !document.body.classList.contains('empty'));
  }, i, { timeout: 180000 * SLOW });
  await page.goto(url + '#scene=plaza'); await P(() => { try { localStorage.clear(); } catch { /* none */ } }); await page.reload();
  await ready(); await sleep(1500);
  // a fixed moment (whatever the clip reached while loading): nobody moving on the road where the pointer goes
  await P(() => new Promise((r) => { const v = window.__portal.state.video; v.pause(); v.addEventListener('seeked', r, { once: true }); v.currentTime = 20; }));
  await sleep(600);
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

  // the picture, paused, as pixels: a hover must not change it
  const shot = () => page.screenshot({ clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
  const same = (a, b) => a.length === b.length && a.equals(b);
  const regionsNow = () => P(() => window.__portal.state.regions.map((q) => `${q.id}=${q.name}:${window.__portal.state.worlds[q.world].name}`).join(' | '));

  // ---- Select
  let s;
  check((await state()).n === 0, 'a scene opens as filmed: no masks');
  await page.mouse.move(...ROAD, { steps: 4 }); await sleep(900);
  s = await state();
  check(!s.open && !s.sel && await P(() => [...document.querySelectorAll('div.overlay')].some((e) => !e.hidden && e.textContent === 'Road')),
    `the pointer over the road outlines it with its name and selects nothing (${JSON.stringify(s)})`);
  await click(...ROAD);
  s = await state();
  check(s.open === 'Road' && s.inView && !s.sel, `a click on the road selects it: its row opens, in view (${JSON.stringify(s)})`);
  let t = await tile('#mask-list .drop .sw', 5);
  await click(t.x, t.y);
  s = await state();
  check(s.sel === `Road:${t.name}`, `a style tile gives the selected object that style (${s.sel}, clicked ${t.name})`);
  await page.mouse.move(box.x + box.w / 2, box.y - 10); await sleep(2500);   // (off the picture; the style's splash is over)
  const pic0 = await shot(); t = await tile('#mask-list .drop .sw', 11);
  await page.mouse.move(t.x, t.y, { steps: 4 }); await sleep(900);
  check(same(pic0, await shot()) && (await state()).sel === s.sel, `the pointer on a style tile changes nothing on the picture (${t.name})`);
  const steps = [];
  for (let k = 0; k < 3; k++) { await page.mouse.dblclick(...BUILDING); await sleep(1500); steps.push((await state()).sel); }
  const idx = steps.map((x) => order.indexOf(String(x).split(':')[1]));
  check(steps.every((x) => /^Windows:/.test(x)) && idx[1] === (idx[0] + 1) % order.length && idx[2] === (idx[1] + 1) % order.length,
    `double-clicks step through the panel's order (${steps.join(' → ')})`);
  t = await tile('#mask-list .drop .sw', 7);
  await click(t.x, t.y, () => P(() => window.__portal.editor.render()));
  s = await state();
  check(s.sel === `Windows:${t.name}`, `a panel redraw between press and release does not lose the click (${s.sel}, clicked ${t.name})`);

  // ---- Paint: the style first, then what to paint
  const drag = async (u, v) => {
    const [x, y] = at(u, v); await page.mouse.move(x, y); await page.mouse.down();
    for (let k = 1; k <= 8; k++) { await page.mouse.move(x + k * 16, y); await sleep(40); }
    await page.mouse.up(); await sleep(1200);
  };
  await page.click('[data-tool=brush]'); await sleep(800);
  const chosen = () => P(() => { const t = document.querySelector('#world-grid [aria-pressed=true]'); return t ? t.innerText.split('\n')[0] : null; });
  const P0 = await chosen();
  check(!!P0, `Paint opens with a style to paint with, shown chosen (${P0})`);
  let r0 = await regionsNow();
  const A = await tile('#world-grid .sw', 8);
  await page.mouse.move(A.x, A.y, { steps: 4 }); await sleep(600);
  await click(A.x, A.y);
  check(await regionsNow() === r0 && await chosen() === A.name,
    `a style picked in Paint is shown chosen and changes no mask (${A.name})`);
  let n0 = (await state()).n;
  await drag(0.3, 0.72);
  s = await state();
  check(s.n === n0 + 1 && s.sel === `Brush:${A.name}`, `the next stroke is in it, in a new mask (${s.sel})`);
  await drag(0.3, 0.8);
  check((await state()).n === n0 + 1, 'a second stroke in the same style joins that mask');
  r0 = await regionsNow();
  const B = await tile('#world-grid .sw', 10);
  await click(B.x, B.y);
  check(await regionsNow() === r0, `picking another style (${B.name}) leaves the strokes as they are`);
  await drag(0.6, 0.85);
  s = await state();
  check(s.n === n0 + 2 && s.sel === `Brush:${B.name}` && s.all.includes(`Brush:${A.name}`), `the next stroke starts a mask in the new style (${s.all})`);
  await page.keyboard.press('n'); await sleep(400); await drag(0.6, 0.92);
  check((await state()).n === n0 + 3, 'N: the next stroke starts a mask of its own in the same style');
  // the Object shape: each thing clicked gets the style in a mask of its own
  await page.click('.shapes button[aria-label=Object]'); await sleep(500);
  const C = await tile('#world-grid .sw', 12);
  await click(C.x, C.y);
  for (const p of [ROAD, BUILDING, LAWN]) await click(...p);
  const objs = () => P(() => window.__portal.state.regions.filter((q) => q.obj).map((q) => `${q.name}:${window.__portal.state.worlds[q.world].name}`));
  let o = await objs(), inC = o.filter((x) => x.endsWith(`:${C.name}`));
  check(inC.length === 3 && new Set(inC).size === 3, `three things clicked with the Object shape: three masks in ${C.name} (${inC.join(', ')})`);
  r0 = await regionsNow();
  const D = await tile('#world-grid .sw', 13);
  await click(D.x, D.y);
  check(await regionsNow() === r0, `picking another style (${D.name}) after them changes none of the three`);
  await page.click('.shapes button[aria-label=Brush]'); await sleep(300);

  // ---- Clear, undo
  const before = (await state()).all;
  await page.click('#b-clear'); await sleep(800);
  check((await state()).n === 0 && await P(() => document.getElementById('b-clear').disabled), 'Clear sets every mask back to filmed (then it is off)');
  await page.keyboard.press('Control+z'); await sleep(800);
  check((await state()).all === before, 'undo brings the masks back');

  // ---- Surprise me: each press the next look (things of the scene in styles), one undo step each
  const look = () => P(() => { const s = window.__portal.state; return { all: s.regions.map((q) => `${q.name}:${s.worlds[q.world].name}`).join(' | '), objs: s.regions.every((q) => /^o\d+$/.test(q.obj || '')) }; });
  await page.click('#b-surprise'); await sleep(2500);
  const s1 = await look();
  await page.click('#b-surprise'); await sleep(2500);
  const s2 = await look();
  check(!!s1.all && !!s2.all && s1.objs && s2.objs && s1.all !== s2.all, `Surprise me: two presses, two looks made of the scene's things (${s1.all} / ${s2.all})`);
  await page.keyboard.press('Control+z'); await sleep(800);
  check((await look()).all === s1.all, 'undo takes back one Surprise as one step');
  await page.keyboard.press('Control+z'); await sleep(800);
  check((await state()).all === before, 'and the next undo brings back what was there before');

  // ---- a scene change closes the open object
  await page.click('[data-tool=select]'); await sleep(600);
  await P(() => window.__portal.editor.deselect());
  await click(...ROAD); await sleep(300);
  await P(() => window.__portal.loadScene(1)); await ready(1); await sleep(1500);
  s = await state();
  check(!s.open && !s.sel, `another scene opens with nothing selected (${JSON.stringify(s)})`);

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await browser.close();
  console.log(fails.length ? `${fails.length} failed` : 'all passed');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
