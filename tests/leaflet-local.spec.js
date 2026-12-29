// @ts-check
// Leaflet ships with NavAid (docs/app/leaflet/). It came from unpkg.com: without its stylesheet the
// map started with every pane and button out of place, and without its scripts it did not start.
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

test('the app starts with every outside site down', async ({ page }) => {
  const own = new URL(process.env.BASE_URL || 'http://127.0.0.1:8000').hostname;
  await page.route((url) => url.hostname !== own, (r) => r.abort());
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => document.documentElement.classList.contains('nav-booted') && typeof draw === 'function');
  await expect(page.locator('#boot-error')).toHaveCount(0);
  // The map, its rotation and the turned chart overlays: one from each of the three files.
  expect(await page.evaluate(() => [L.version, typeof map.setBearing, typeof L.imageOverlay.rotated]))
    .toEqual(['1.9.4', 'function', 'function']);
});

test('the scripts are the published files, each named by its version', () => {
  // The hashes index.html pinned while they came from unpkg.com. No ?v= is needed: a new version is a new name.
  const html = fs.readFileSync(path.join(DIR, '..', '..', 'index.html'), 'utf8');
  for (const [f, want] of Object.entries({
    'leaflet-1.9.4.js': 'cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH',
    'leaflet-rotate-0.2.8.js': 'MtIdllebpZyms2pw9K3YJl8BEqrKNQCdSFAySjeglab6z2PkeFdF4Lb9cDsnxQuG',
    'leaflet-imageoverlay-rotated-0.2.1.js': '7oBmAX73N5DMKPSTLhXDB3qYFCIcDn1NtkLTsqtvLbzJjwYn/GF+0TnSMG6o4Bg9',
  })) {
    expect(createHash('sha384').update(fs.readFileSync(path.join(DIR, f))).digest('base64'), f).toBe(want);
    expect(html).toContain(`'app/leaflet/${f}',`);
  }
  expect(html).not.toContain('unpkg.com');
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
