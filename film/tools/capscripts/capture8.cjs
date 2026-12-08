// 8 Dec ~3:30 am: the explanation's demos, refilmed on the crowd scene in the 7 Dec build (local mirror, 8307), Present view.
// Masks are drawn by a script straight into the editor's paint masks (geo_page.js), not with an editor tool; the
// editor renders as usual (people from its mattes). node capture8.cjs flips|blend [test]
process.env.BASE = 'http://127.0.0.1:8307/';
const L = require('./lib.cjs'); const fs = require('fs');
const SHOT = process.argv[2], TEST = process.argv[3] === 'test';
const T0 = Date.now(); const log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1), SHOT, ...a);
const fname = (i) => `f${String(i).padStart(4, '0')}`;
const FPS = 29.97, OUT = L.OUT.replace(/cap4$/, 'cap7');
const BLOB = '/tmp/claude-0/-home-user-cs-180-final-project/3b1fae60-d297-513a-95fe-6f9df871f52b/scratchpad/v12/v13/work/expl/blob_mask.png';
(async () => {
  const { browser, page, logs } = await L.open({ w: 1920, h: 1080, hash: 'scene=crowd' });
  const dir = `${OUT}/${SHOT}${TEST ? 'test' : ''}`; fs.mkdirSync(dir, { recursive: true });
  const step = (ms) => L.P(page, (ms) => window.__h.step(ms), ms);
  const frames = []; let i = 0, clip = 0;
  const frame = async (t, event = null) => {
    if (Math.abs(t - clip) > 1e-4) { clip = t; await L.seek(page, clip); }
    await L.P(page, () => window.__portal.renderNow());
    await page.screenshot({ path: `${dir}/${fname(i)}.jpg`, type: 'jpeg', quality: 90 });
    frames.push({ i, clip_t: +clip.toFixed(4), event }); if (event) log(fname(i), event, clip.toFixed(2));
    i++; await step(33);
  };
  try {
    await L.shown(page); await page.waitForTimeout(1500);
    const t0 = SHOT === 'flips' ? 0.5 : 4.0;
    await L.seek(page, t0); clip = t0;
    await L.P(page, () => { window.__h.clock(1e6); window.__h.freeze(true); });
    await L.P(page, () => { window.__portal.clearPaint(); window.__portal.state.regions = []; window.__portal.state.region = null; });
    await page.locator('[data-tool=brush]').click(); await page.mouse.move(6, 6);
    await page.addScriptTag({ content: fs.readFileSync(__dirname + '/geo_page.js', 'utf8') });
    const names = SHOT === 'flips' ? ['Van Gogh', 'Ukiyo-e', 'Stained glass'] : ['Art Deco'];
    const got = await L.P(page, (names) => { const P = window.__portal, o = P.visualOrder(), keys = [];
      names.forEach((n, j) => { const w = o.find((k) => P.displayName(k) === n);
        const before = new Set(window.__pmasks ? window.__pmasks.keys() : []);
        P.paint([[0.02 + 0.04 * j, 0.02]], { r: 3, world: w });
        keys.push([...window.__pmasks.keys()].find((k) => !before.has(k))); });
      window.__geo.keys = keys; return { keys, size: window.__geo.size() }; }, names);
    log('masks', JSON.stringify(got));
    const [W, H] = got.size;
    // mask images: all filmed / one world everywhere / the blob
    const blob = fs.readFileSync(BLOB).toString('base64');
    await L.P(page, async (a) => {
      const im = new Image(); im.src = 'data:image/png;base64,' + a.blob; await im.decode();
      const c = document.createElement('canvas'); c.width = a.W; c.height = a.H; const x = c.getContext('2d');
      x.drawImage(im, 0, 0, a.W, a.H); const d = x.getImageData(0, 0, a.W, a.H).data;
      const blobImg = new Uint8ClampedArray(a.W * a.H * 4); for (let p = 0; p < a.W * a.H; p++) { const v = d[p * 4]; blobImg[p * 4] = blobImg[p * 4 + 1] = blobImg[p * 4 + 2] = v; blobImg[p * 4 + 3] = 255; }
      const zero = new Uint8ClampedArray(a.W * a.H * 4); for (let p = 0; p < a.W * a.H; p++) zero[p * 4 + 3] = 255;
      const full = new Uint8ClampedArray(a.W * a.H * 4).fill(255);
      window.__imgs = { blob: blobImg, zero, full };
      window.__set = (which) => { const n = window.__geo.keys.length;   // which: index of the world shown everywhere, -1 none, 'blob'
        window.__geo.commit([...Array(n)].map((_, k) => (which === 'blob' ? window.__imgs.blob : which === k ? window.__imgs.full : window.__imgs.zero))); };
    }, { blob, W, H });
    await page.keyboard.press('p'); await page.mouse.move(6, 6); await step(4000); await page.waitForTimeout(3000); await step(100);
    log('state', JSON.stringify(await L.state(page)));
    if (SHOT === 'flips') {
      // as filmed, then the whole scene in three worlds, one second each (the people stay as filmed)
      const N = TEST ? 4 : 120, sched = [[0, -1], [27, 0], [57, 1], [87, 2]];
      for (let j = 0; j < N; j++) {
        const jj = TEST ? [0, 27, 57, 87][j] : j;
        const w = sched.filter(([f]) => f <= jj).pop()[1];
        await L.P(page, (w) => window.__set(w), w);
        await frame(t0 + Math.floor((jj / 30) * FPS + 1e-6) / FPS, sched.some(([f]) => f === jj) ? `world ${w} everywhere` : null);
      }
    } else {
      await L.P(page, () => window.__set('blob'));
      const N = TEST ? 3 : 105;
      for (let j = 0; j < N; j++) await frame(t0 + Math.floor((j / 30) * FPS + 1e-6) / FPS, j === 0 ? 'blob mask, Art Deco' : null);
    }
    log('end', JSON.stringify(await L.state(page)));
  } catch (e) { log('ERROR', e.stack); } finally {
    fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify({ frames, logs }, null, 1));
    log('frames', i); await browser.close();
  }
})();
