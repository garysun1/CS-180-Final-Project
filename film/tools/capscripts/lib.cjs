// Driver for the local Worlds build under SwiftShader (one render costs ~1 s there): a virtual clock and a
// freezable requestAnimationFrame, so frames can be drawn and grabbed deterministically.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8302/';
const OUT = '/tmp/claude-0/-home-user-cs-180-final-project/3b1fae60-d297-513a-95fe-6f9df871f52b/scratchpad/v12/film/cap4';
const INIT = `(() => {
  const realNow = performance.now.bind(performance);
  let virt = null;
  performance.now = () => (virt == null ? realNow() : virt);
  const rAF = window.requestAnimationFrame.bind(window);
  let frozen = false, queued = [];
  window.requestAnimationFrame = (cb) => { if (frozen) { queued.push(cb); return 0; } return rAF(() => cb(performance.now())); };
  // (geometric-mask shots) remember the Map that holds the editor's paint masks, so a script can draw into them
  const _mset = Map.prototype.set;
  Map.prototype.set = function (k, v) { if (v && typeof v === 'object' && v.ctx && v.canvas && typeof v.dab === 'function') window.__pmasks = this; return _mset.call(this, k, v); };
  window.__h = {
    freeze(on) { frozen = on; if (!on) { const q = queued; queued = []; for (const cb of q) rAF(() => cb(performance.now())); } },
    clock(t) { virt = t; }, step(ms) { if (virt == null) virt = realNow(); virt += ms; return virt; }, real() { virt = null; }, now: () => performance.now(),
  };
})();`;
async function open({ w = 1920, h = 1080, hash = '', search = '', mobile = false } = {}) {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE.replace(/\/$/, '') });
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || /\[portal\]/.test(m.text())) logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) logs.push(`http ${r.status()} ${r.url()}`); });
  const t0 = Date.now();
  await page.goto(BASE + search + (hash ? '#' + hash : ''));
  return { browser, ctx, page, logs, t0 };
}
async function shown(page, ms = 120000) {
  await page.waitForFunction(() => {
    const P = window.__portal; if (!P) return false; const S = P.state;
    return S.scene >= 0 && S.plate && S.worlds.length > 0 && S.video && S.video.readyState >= 2 && !document.getElementById('toast').textContent.startsWith('Loading');
  }, null, { timeout: ms, polling: 250 });
}
const P = (page, fn, arg) => page.evaluate(fn, arg);
// pause on time t (seconds), its frame and matte uploaded
async function seek(page, t) {
  await page.evaluate(async (t) => {
    const v = window.__portal.state.video; v.pause();
    if (Math.abs(v.currentTime - t) > 1e-3) await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; });
    await new Promise((r) => setTimeout(r, 120));
  }, t);
  await page.evaluate(() => window.__portal.reanalyse(1));
}
// draw now and save the canvas itself (no page UI) as JPEG
async function grab(page, name) {
  const data = await page.evaluate(() => { window.__portal.renderNow(); return document.getElementById('view').toDataURL('image/jpeg', 0.9); });
  const path = `${OUT}/${name}.jpg`; fs.writeFileSync(path, Buffer.from(data.split(',')[1], 'base64')); return path;
}
// let the page run for ms (real), then freeze it, draw the current state once, and screenshot the page
async function settle(page, ms = 2500) { await P(page, () => window.__h.freeze(false)); await page.waitForTimeout(ms); await P(page, () => { window.__h.freeze(true); window.__portal.renderNow(); }); }
async function shot(page, name, { clip = null } = {}) {
  const path = `${OUT}/${name}.jpg`;
  await page.screenshot({ path, type: 'jpeg', quality: 88, ...(clip ? { clip } : {}) });
  return path;
}
async function canvasBox(page) { return page.locator('#view').boundingBox(); }
async function at(page, fx, fy) { const b = await canvasBox(page); return [b.x + fx * b.width, b.y + fy * b.height]; }
const state = (page) => P(page, () => { const S = window.__portal.state; return { t: +S.video.currentTime.toFixed(2), masks: S.regions.map((r) => `${r.name}=${window.__portal.displayName(r.world)}`).join(', '), toast: document.getElementById('toast').textContent }; });
module.exports = { open, shown, P, seek, grab, settle, shot, canvasBox, at, state, OUT, BASE };
