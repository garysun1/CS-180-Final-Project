// Ship a scene's moving-object pass with the site, so a first visit does not have to run it.
// Opens each scene in a fresh browser profile, waits for the editor's own pass (objects.js prepare: the
// tracking and the names) and writes what it cached as portal/hosted/media/<scene>_tracks.json, the format
// a scene's `tracks` field loads (app.js loadTracks). Run it against a build whose scenes have no `tracks`.
//   node portal/artifact/export_tracks.cjs http://127.0.0.1:8000 plaza crowd street
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [base, ...scenes] = process.argv.slice(2);
if (!base || !scenes.length) { console.error('usage: export_tracks.cjs <site url> <scene id>...'); process.exit(2); }
const out = path.join(__dirname, '..', 'hosted', 'media');

(async () => {
  const browser = await chromium.launch();
  for (const id of scenes) {
    const ctx = await browser.newContext();                  // (an empty cache: the pass runs)
    const page = await ctx.newPage();
    await page.goto(`${base}/#scene=${id}`);
    await page.waitForFunction(() => window.__portal && window.__portal.state.objs && !window.__portal.state.objPrep, null, { timeout: 600000 });
    const pass = await page.evaluate((id) => new Promise((resolve, reject) => {
      const r = indexedDB.open('cross-the-line');
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const st = r.result.transaction('prepared').objectStore('prepared'), k = st.getAllKeys();
        k.onsuccess = () => {
          const key = k.result.find((x) => String(x).startsWith(`1:scene:${id}:`));
          if (!key) { reject(new Error(`no pass for ${id}`)); return; }
          const g = st.get(key);
          g.onsuccess = () => {
            const c = g.result;
            resolve({ mw: c.mw, mh: c.mh, GH: c.GH, times: Array.from(c.times, (t) => +t.toFixed(6)), runs: c.runs.map((x) => Array.from(x)), objects: c.objects });
          };
        };
      };
    }), id);
    const file = path.join(out, `${id}_tracks.json`);
    fs.writeFileSync(file, JSON.stringify(pass));
    console.log(`${id}: ${pass.objects.length} objects, ${pass.times.length} frames -> ${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
