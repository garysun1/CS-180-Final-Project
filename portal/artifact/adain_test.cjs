// Run against the Vercel build. Pass the URL and optionally set CHROME_PATH.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const url = process.argv[2] || 'http://127.0.0.1:8767';

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__portal?.state.adainStyles?.impasto && window.__portal.state.video?.readyState >= 2
      && window.__portal.state.plate && window.__portal.state.worlds.length > 10);
    const boxes = await page.evaluate(async () => {
      const p = window.__portal, s = p.state;
      p.editor.clearMasks();
      s.video.pause();
      s.video.currentTime = 2;
      await new Promise((resolve) => s.video.addEventListener('seeked', resolve, { once: true }));
      p.holdFrame();
      p.reanalyse();
      const o = s.objects, scores = [];
      for (let y = 8; y < 46; y++) for (let x = 8; x < 56; x++) {
        const u = x / 64, v = y / 54, radius = 0.04;
        const id = p.pickAt(u, v)?.id;
        if (!id) continue;
        const box = [u - radius, u + radius, v - radius, v + radius];
        if (box[0] < 0 || box[1] > 1 || box[2] < 0 || box[3] > 1) continue;
        let interior = true;
        for (let row = Math.floor(box[2] * o.h) - 1; interior && row <= Math.ceil(box[3] * o.h) + 1; row++) {
          for (let column = Math.floor(box[0] * o.w) - 1; column <= Math.ceil(box[1] * o.w) + 1; column++) {
            if (o.ids[row * o.w + column] !== id) { interior = false; break; }
          }
        }
        if (!interior) continue;
        const label = o.names[id];
        scores.push({ id, label, u, v, box });
      }
      const first = scores.find((point) => /^sky$/i.test(point.label)) || scores[0];
      const second = scores.filter((point) => point.id !== first?.id)
        .sort((a, b) => Math.hypot(b.u - first.u, b.v - first.v) - Math.hypot(a.u - first.u, a.v - first.v))[0];
      return { first, second };
    });
    assert.ok(boxes.first && boxes.second, 'Plaza contains two separately selectable objects');
    const canvas = page.locator('#view');
    const bounds = await canvas.boundingBox();
    const choose = async (point) => {
      await page.mouse.click(bounds.x + point.u * bounds.width, bounds.y + point.v * bounds.height);
      const modes = page.locator('#mask-list').getByRole('group', { name: 'Style type' });
      await modes.waitFor();
      await modes.getByRole('button', { name: 'AdaIN Morph' }).click();
      await page.getByRole('group', { name: 'AdaIN styles' }).waitFor();
    };
    const errorsAt = () => page.evaluate(({ first, second }) => {
      const p = window.__portal;
      p.renderNow();
      return [p.compareBox(...first.box), p.compareBox(...second.box)];
    }, boxes);

    await choose(boxes.first);
    const palette = page.getByRole('group', { name: 'AdaIN styles' });
    const modes = page.locator('#mask-list').getByRole('group', { name: 'Style type' });
    const presets = page.locator('#mask-list').getByRole('group', { name: 'Preset styles' });
    assert.equal(await presets.count(), 0, 'AdaIN and presets occupy separate views');
    await modes.getByRole('button', { name: 'Presets', exact: true }).click();
    await presets.waitFor();
    assert.equal(await palette.count(), 0);
    await modes.getByRole('button', { name: 'AdaIN Morph' }).click();
    const tile = palette.getByRole('button', { name: 'Impasto oil painting', exact: true });
    const preview = tile.locator('canvas');
    await page.waitForFunction(() => {
      const c = document.querySelector('#mask-list [aria-label="Impasto oil painting"] canvas');
      return c && c.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255;
    });
    const readPreview = (selection) => preview.evaluate((c, { u, v }) => {
      const pixels = c.getContext('2d').getImageData(
        Math.floor(c.width * u), Math.floor(c.height * v), 1, 1).data;
      return Array.from(pixels);
    }, selection);
    const poster = await readPreview(boxes.second);
    await tile.hover();
    const previewing = await readPreview(boxes.second);
    assert.notDeepEqual(previewing, poster, 'the preview animates pixels outside the selected object');
    assert.equal(await page.evaluate(() => window.__portal.state.regions.length), 0, 'preview does not edit the scene');

    const request = page.waitForResponse((response) => response.url().endsWith('/adain/plaza-impasto.webp') && response.ok());
    await tile.click();
    await request;
    const source = page.getByRole('link', { name: "The Poet's Garden by Vincent van Gogh" });
    assert.equal(await source.getAttribute('href'), 'https://www.artic.edu/artworks/14586');
    assert.equal(await page.getByRole('link', { name: 'CC0 1.0' }).getAttribute('href'), 'https://creativecommons.org/publicdomain/zero/1.0/');
    const start = page.getByLabel('Start (s)');
    const duration = page.getByLabel('Duration (s)');
    await duration.fill('2');
    await duration.press('Tab');
    await start.fill('3');
    await start.press('Tab');
    const before = await errorsAt();
    assert.ok(before.every((difference) => difference < 0.5), `before transition: ${before}`);
    await start.fill('1');
    await start.press('Tab');
    const middle = await errorsAt();
    await start.fill('0');
    await start.press('Tab');
    const full = await errorsAt();
    assert.ok(middle[0] > 2 && full[0] > middle[0] + 2, `interpolated middle and endpoint: ${middle}, ${full}`);
    assert.ok(middle[1] < 0.5 && full[1] < 0.5, `second object stays filmed: ${middle}, ${full} in ${JSON.stringify(boxes)}`);

    await choose(boxes.second);
    await palette.getByRole('button', { name: 'Impasto oil painting', exact: true }).click();
    assert.equal(await page.getByLabel('Start (s)').inputValue(), '2.00');
    assert.equal(await page.evaluate(() => window.__portal.state.regions.filter((region) => region.adain).length), 2);
    const settings = await page.evaluate(() => window.__portal.state.regions.map((r) => r.adain).filter(Boolean));
    assert.notEqual(settings[0].start, settings[1].start, 'separate masks retain separate timings');
    await page.locator('#b-undo').click();
    assert.equal(await page.evaluate(() => window.__portal.state.regions.filter((r) => r.adain).length), 1);
    await page.locator('#b-redo').click();
    assert.equal(await page.evaluate(() => window.__portal.state.regions.filter((r) => r.adain).length), 2);


    await page.waitForFunction(() => {
      const saved = JSON.parse(localStorage.getItem('cross-the-line:masks:plaza') || '{}');
      return saved.regions?.filter((region) => region.adain).length === 2;
    });
    await page.reload();
    await page.waitForFunction(() => window.__portal?.state.regions.filter((region) => region.adain).length === 2);
    const probe = await page.evaluate(async () => {
      const p = window.__portal;
      p.holdFrame(false);
      const result = await p.exportClip({ start: 1.8, end: 2.2, reveal: false });
      return result?.frames || 0;
    });
    assert.ok(probe > 2, 'video export encodes the AdaIN composite');
    const shared = new URL(url);
    shared.hash = `scene=plaza&w=o${boxes.first.id}:adain~watercolor~1.5~2.5`;
    await page.goto('about:blank');
    await page.goto(shared.href);
    await page.waitForFunction(() => window.__portal?.state.regions.some((r) => r.adain?.style === 'watercolor'
      && r.adain.start === 1.5 && r.adain.duration === 2.5));
    assert.deepEqual(errors, []);

    const phone = await browser.newPage({ viewport: { width: 420, height: 810 }, hasTouch: true, isMobile: true });
    await phone.goto(url);
    await phone.waitForFunction(() => window.__portal?.state.adainStyles?.watercolor
      && window.__portal.state.video?.readyState >= 2 && window.__portal.state.worlds.length > 10);
    const small = await phone.locator('#view').boundingBox();
    await phone.touchscreen.tap(small.x + small.width * boxes.second.u, small.y + small.height * boxes.second.v);
    await phone.locator('#strip-for').getByRole('button', { name: 'AdaIN Morph' }).tap();
    const mobilePalette = phone.locator('#strip-tiles').getByRole('group', { name: 'AdaIN styles' });
    assert.equal(await phone.locator('#strip-tiles').getByRole('group', { name: 'Preset styles' }).count(), 0);
    await mobilePalette.getByRole('button', { name: 'Watercolor', exact: true }).tap();
    await phone.waitForFunction(() => window.__portal.state.regions.some((r) => r.adain?.style === 'watercolor'));
    console.log(`Full-scene preview, separate style views, AdaIN playback, mask isolation, per-object timing, undo/redo, save/restore, share links, phone selection, and export passed (${probe} frames)`);
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
