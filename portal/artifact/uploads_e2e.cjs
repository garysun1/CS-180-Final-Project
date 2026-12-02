// End-to-end check of your own videos in the hosted editor (a built site with the depth model,
// scripts/build_site.sh):
//   node portal/artifact/uploads_e2e.cjs http://127.0.0.1:8123/ OUT_DIR
// Uploads the Plaza clip as if it were your own and checks: its depth, found in the browser, against the
// map the offline pipeline made for the built-in Plaza; a Depth shape painted before the depth arrives is
// redrawn with it; masks and depth come back when the same video (also renamed) is opened again, from
// Recent videos, without the depth or objects running again; a different video picked there starts fresh.
const { chromium } = require('playwright');
const SLOW = +(process.env.E2E_SLOW || 1);   // (waits scale on a slow machine: software WebGL, a busy CPU)
const fs = require('fs');
const os = require('os');
const path = require('path');
const [url, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const CLIP = path.join(__dirname, '..', 'hosted', 'media', 'plaza.mp4');
const OTHER = path.join(__dirname, '..', 'hosted', 'media', 'crowd.mp4');
const fails = [];
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails.push(what); return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [], logs = [], toasts = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/GL Driver Message/.test(m.text())) errors.push(m.text());
    if (/\[portal\]/.test(m.text())) logs.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const P = (fn, arg) => page.evaluate(fn, arg);
  const report = {};
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__portal && window.__portal.state.scene === 0 && window.__portal.state.far, null, { timeout: 120000 * SLOW });
  // the offline map of the built-in Plaza (same clip, same frame size)
  await P(() => { const F = window.__portal.state.far; window.__ref = { w: F.w, h: F.h, f: Float32Array.from(F.f) }; });
  // watch the toasts (again after a reload)
  const watchToasts = () => P(() => {
    window.__toasts = [];
    const t = document.getElementById('toast');
    if (t) new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true });
  });
  await watchToasts();
  const ready = (ms) => page.waitForFunction(() => {
    const S = window.__portal.state;
    return S.upload && S.objs && !S.objPrep && !S.farPrep;
  }, null, { timeout: ms, polling: 250 });
  const rect = async () => P(() => { const r = document.getElementById('view').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });

  // ---- 1. upload, paint a Depth shape while the depth is still being found
  let t0 = Date.now();
  await page.setInputFiles('#video-file', CLIP);
  await page.waitForFunction(() => { const S = window.__portal.state; return S.upload && S.farPrep; }, null, { timeout: 240000 * SLOW, polling: 100 });
  await P(() => window.__portal.editor.setTool('brush'));
  await P(() => { const b = [...document.querySelectorAll('.shapes button')].find((x) => x.getAttribute('aria-label') === 'Far away'); b.click(); });   // (the Depth shape)
  // click where the depth and "higher is farther" disagree most, so the redraw shows
  const AT = await P(() => {
    const R = window.__ref; let best = [0.5, 0.6], bd = -1;
    for (let y = 0.3; y <= 0.85; y += 0.05) for (let x = 0.1; x <= 0.9; x += 0.05) {
      const d = Math.abs(R.f[Math.floor(y * R.h) * R.w + Math.floor(x * R.w)] - (1 - y));
      if (d > bd) { bd = d; best = [x, y]; }
    }
    return best;
  });
  report.clickAt = AT;
  let r = await rect();
  await page.mouse.click(r.x + AT[0] * r.w, r.y + AT[1] * r.h);
  await sleep(300);
  report.pendingHint = await P(() => { const h = document.querySelector('#tool-props .hint'); return h && h.textContent; });
  check(/Finding depth/.test(report.pendingHint || ''), `the Depth shape says depth is on its way ("${report.pendingHint}")`);
  const sample = () => P(() => {
    const out = []; for (let j = 0; j < 24; j++) for (let i = 0; i < 40; i++) out.push(window.__portal.paintAt((i + 0.5) / 40, (j + 0.5) / 24) > 0.5 ? 1 : 0);
    return out;
  });
  const before = await sample();
  await ready(30 * 60000);
  report.firstSecs = (Date.now() - t0) / 1000;
  const after = await sample();
  // agreement of the painted mask with the new map, thresholded at the clicked point's farness
  const agree = await P(({ m, at }) => {
    const F = window.__portal.state.far, fa = (x, y) => F.f[Math.min(F.h - 1, Math.floor(y * F.h)) * F.w + Math.min(F.w - 1, Math.floor(x * F.w))];
    const tau = Math.min(0.98, Math.max(0.02, fa(at[0], at[1])));
    let same = 0, n = 0;
    for (let j = 0; j < 24; j++) for (let i = 0; i < 40; i++) {
      const x = (i + 0.5) / 40, y = (j + 0.5) / 24, d = Math.abs(fa(x, y) - tau);
      if (d < 0.03) continue;                        // the soft edge
      n++; if ((fa(x, y) >= tau ? 1 : 0) === m[j * 40 + i]) same++;
    }
    return same / n;
  }, { m: after, at: AT });
  const changed = before.filter((v, k) => v !== after[k]).length;
  check(changed > 20 && agree > 0.95, `the Depth shape is redrawn with the depth when it lands (${changed} of 960 cells changed, ${(100 * agree).toFixed(1)}% match the map)`);
  // the depth against the offline map
  const cmp = await P(() => {
    const F = window.__portal.state.far, R = window.__ref;
    if (F.w !== R.w || F.h !== R.h) return { size: [F.w, F.h, R.w, R.h] };
    let s = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, side = 0, gs = 0;
    const n = F.f.length;
    for (let i = 0; i < n; i++) {
      const a = F.f[i], b = R.f[i]; s += Math.abs(a - b); sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
      if ((a >= 0.45) === (b >= 0.45)) side++;
      gs += F.fg[2 * i + 1];
    }
    const cov = sab / n - sa * sb / n / n, r = cov / Math.sqrt((saa / n - (sa / n) ** 2) * (sbb / n - (sb / n) ** 2));
    return { mae: s / n, r, side: side / n, gmean: gs / n, size: [F.w, F.h] };
  });
  report.depth = cmp;
  check(cmp.mae < 0.06 && cmp.r > 0.95 && cmp.side > 0.93, `depth matches the offline Plaza map (mean diff ${cmp.mae?.toFixed(3)}, r ${cmp.r?.toFixed(3)}, ${(100 * cmp.side).toFixed(1)}% on the same side of 0.45)`);
  check(await P(() => document.getElementById('scene-name').textContent) === 'plaza.mp4', 'the top bar names the video');
  await page.screenshot({ path: path.join(out, 'upload-depth.png') });
  // (saved: the editor says so only when it fails, so look in the browser's storage)
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('cross-the-line:masks:upload:')), null, { timeout: 10000 * SLOW });
  const regions = await P(() => window.__portal.state.regions.length);

  // ---- 2. reload: Recent videos lists it with a thumbnail; picking it and giving the same file restores
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__portal && window.__portal.state.scene === 0, null, { timeout: 120000 * SLOW });
  await watchToasts();
  await page.click('#scene-btn');
  const menu = await P(() => [...document.querySelectorAll('.menu button.recent')].map((b) => ({ name: b.querySelector('.name').textContent, thumb: !!b.querySelector('img'), len: b.querySelector('.len').textContent })));
  report.recent = menu;
  check(menu.length === 1 && menu[0].name === 'plaza.mp4' && menu[0].thumb && /\d/.test(menu[0].len), `Recent videos lists it, with a thumbnail and length (${JSON.stringify(menu)})`);
  await page.screenshot({ path: path.join(out, 'recent-menu.png') });
  // the same video under another name
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctl-')), renamed = path.join(tmp, 'renamed.mp4');
  fs.copyFileSync(CLIP, renamed);
  let [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.menu button.recent')]);
  t0 = Date.now();
  await chooser.setFiles(renamed);
  await page.waitForFunction(() => window.__portal.state.upload, null, { timeout: 60000 * SLOW });
  const sawPrep = await P(() => !!window.__portal.state.farPrep);
  await ready(240000);
  report.againSecs = (Date.now() - t0) / 1000;
  const back = await P(() => ({ regions: window.__portal.state.regions.length, far: !!window.__portal.state.far }));
  const again = await sample();
  const same = again.filter((v, k) => v === after[k]).length / again.length;
  check(back.regions === regions && back.far && same > 0.98, `opening it again (renamed) restores its masks and depth (${back.regions} masks, ${(100 * same).toFixed(1)}% the same paint)`);
  check(report.againSecs < 60, `... from this browser, without running depth and objects again (${report.againSecs.toFixed(1)} s)`);
  report.toastsAgain = await P(() => window.__toasts.slice());
  check(!report.toastsAgain.some((t) => /not the video/i.test(t)), 'no "not the video you picked" note for the same video');

  // ---- 3. Recent videos, but another file: starts fresh and says so
  await page.click('#scene-btn');
  [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.menu button.recent')]);
  await chooser.setFiles(OTHER);
  await page.waitForFunction(() => window.__portal.state.upload && window.__portal.state.upload.name === 'crowd.mp4', null, { timeout: 60000 * SLOW });
  await sleep(500);
  const fresh = await P(() => ({ regions: window.__portal.state.regions.length, toasts: window.__toasts.slice(-5) }));
  check(fresh.regions === 0 && fresh.toasts.some((t) => /not the video you picked/i.test(t)), `another video starts fresh and says so (${JSON.stringify(fresh.toasts)})`);
  await P(() => window.__portal.loadScene(0));                 // (stop its pass)

  check(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);
  report.logs = logs.filter((l) => /depth|objects/.test(l));
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 1));
  await browser.close();
  if (fails.length) { console.log(`${fails.length} failed`); process.exit(1); }
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
