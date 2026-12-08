// Shared start state for the capture (same as the dry run's setup.cjs, minus the line):
// fresh context, plaza, paused at 29.4, Grass deleted off camera, nothing selected, toasts gone.
const L = require('./lib.cjs');
const toastNow = (page) => L.P(page, () => { const t = document.getElementById('toast'); return `${t.classList.contains('on') ? 'ON' : 'off'} "${t.textContent}" op=${getComputedStyle(t).opacity}`; });
async function startState(page, log) {
  await L.shown(page); log('shown', JSON.stringify(await L.state(page)));
  log('localStorage keys', JSON.stringify(await L.P(page, () => Object.keys(localStorage))));
  await page.waitForTimeout(1500);
  await L.seek(page, 29.4);
  await L.P(page, () => { window.__h.clock(1e6); window.__h.freeze(true); });
  await page.locator('#mask-list .row', { hasText: 'Grass' }).first().click();
  await page.keyboard.press('Delete');
  await L.P(page, () => window.__h.step(1500));
  await page.keyboard.press('Escape');
  const tDel = Date.now();
  // park the pointer off the picture (one jump, no path, so nothing on the canvas is hovered)
  await page.mouse.move(96, 560);
  while (Date.now() - tDel < 3600) await page.waitForTimeout(200);   // the "Deleted Grass" toast (2.6 s + fade)
  await L.P(page, () => window.__portal.renderNow());
  log('start state', JSON.stringify(await L.state(page)), await toastNow(page));
  log('rows', JSON.stringify(await L.P(page, () => [...document.querySelectorAll('#mask-list .row')].map((r) => r.textContent.trim().slice(0, 40)))));
}
const box = async (page, loc) => { const b = await loc.boundingBox(); return b && { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), cx: +(b.x + b.width / 2).toFixed(1), cy: +(b.y + b.height / 2).toFixed(1) }; };
module.exports = { startState, toastNow, box };
