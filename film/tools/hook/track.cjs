const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  p.on('console', (m) => console.log('console', m.text()));
  await p.goto('http://127.0.0.1:8307/_hook/index.html'); await p.waitForFunction(() => window.ready);
  const t0 = Date.now(); const r = await p.evaluate(([a, z]) => window.run(a, z), [+process.argv[2], +process.argv[3]]);
  fs.writeFileSync(process.argv[4], JSON.stringify(r)); console.log('frames', r.length, 'with hands', r.filter((x) => x.hands.length).length, (Date.now() - t0) / 1000, 's');
  await b.close();
})();
