// @ts-check
// Leaflet's stylesheet ships with NavAid (docs/app/leaflet/). It came from unpkg.com, and when that
// site did not answer the map still started, with every pane and button out of place.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

const DIR = path.join(__dirname, '..', 'docs', 'app', 'leaflet');

test('the map is laid out when no outside site serves a stylesheet', async ({ page }) => {
  await page.route((url) => url.hostname !== new URL(process.env.BASE_URL || 'http://127.0.0.1:8000').hostname
    && url.pathname.endsWith('.css'), (r) => r.abort());
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof map !== 'undefined' && typeof state !== 'undefined');
  const css = await page.evaluate(() => ({
    pane: getComputedStyle(/** @type {Element} */ (document.querySelector('.leaflet-map-pane'))).position,
    corner: getComputedStyle(/** @type {Element} */ (document.querySelector('.leaflet-top'))).position,
    overflow: getComputedStyle(map.getContainer()).overflow,
  }));
  expect(css).toEqual({ pane: 'absolute', corner: 'absolute', overflow: 'hidden' });
});

test('it is the published Leaflet 1.9.4 file, with its pictures and licence', () => {
  // The hash index.html pinned while the file came from unpkg.com. A new Leaflet version needs a new one.
  const sha = createHash('sha384').update(fs.readFileSync(path.join(DIR, 'leaflet.css'))).digest('base64');
  expect(sha).toBe('sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H');
  const css = fs.readFileSync(path.join(DIR, 'leaflet.css'), 'utf8');
  const pictures = [...css.matchAll(/url\((images\/[^)]+)\)/g)].map((m) => m[1]);
  expect(pictures.length).toBeGreaterThan(0);
  for (const f of [...pictures, 'LICENSE']) expect(fs.existsSync(path.join(DIR, f)), f).toBe(true);
});
