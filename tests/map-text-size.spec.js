// @ts-check
// Map text was small on a phone -- a cloud ceiling, an airfield name, a SIGMET tag at 11-12 px.
// Display -> "Map text size" scales every chart label the app draws on the map (weather,
// airspace, airfields, VORs, NOTAMs, wind), keeps the choice, and leaves the tuning values
// themselves alone (so the tuning panel and its resets still read the real numbers).
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.addInitScript(() => {
    try {
      if (localStorage.getItem('__test_mts') !== '1') {
        localStorage.clear();
        localStorage.setItem('navaid.sec.display', '1');
        localStorage.setItem('__test_mts', '1');
      }
    } catch (e) {}
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof draw === 'function');
}

test('slider: 0.6..2 on a 0.1 grid, starts at 1, labelled in EN and HE', async ({ page }) => {
  await boot(page);
  const s = page.locator('#map-text-size');
  expect(await s.getAttribute('min')).toBe('0.6');
  expect(await s.getAttribute('max')).toBe('2');
  expect(await s.getAttribute('step')).toBe('0.1');
  expect(await s.inputValue()).toBe('1');
  const he = await page.evaluate(() => fetch('i18n/he/strings.js').then(r => r.text()));
  expect(he).toContain('tbMapTextSize:');
  expect(he).toContain('tbMapTextSizeTitle:');
});

test('moving it scales the labels drawn on the map, persists, and restores on reload', async ({ page }) => {
  await boot(page);
  await page.locator('#map-text-size').fill('1.5');
  await page.locator('#map-text-size').dispatchEvent('input');
  expect(parseFloat(await page.evaluate(() => localStorage.getItem('navaid.mapTextScale')))).toBeCloseTo(1.5, 2);
  const r = await page.evaluate(() => ({
    af: mapTextPx('airfieldLabelFontPx'), afRaw: tune('airfieldLabelFontPx'),
    swx: mapTextPx('swxLabelFontPx'), swxRaw: tune('swxLabelFontPx'),
  }));
  expect(r.af).toBe(Math.round(r.afRaw * 1.5));
  expect(r.swx).toBe(Math.round(r.swxRaw * 1.5));
  expect(r.afRaw).toBe(11);                    // the tunable itself is untouched

  // The airfield labels really come out at that size: record every font the overlay sets.
  const fonts = await page.evaluate(() => {
    map.setView([32.1, 34.8], 11, { animate: false });
    const seen = new Set();
    const proto = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
    Object.defineProperty(octx, 'font', { configurable: true, get() { return proto.get.call(this); },
      set(v) { seen.add(v); proto.set.call(this, v); } });
    draw();
    delete octx.font;
    return [...seen];
  });
  expect(fonts).toContain('bold ' + Math.round(11 * 1.5) + 'px sans-serif');

  await page.reload();
  await page.waitForFunction(() => typeof state !== 'undefined');
  expect(await page.locator('#map-text-size').inputValue()).toBe('1.5');
  expect(await page.evaluate(() => mapTextPx('airfieldLabelFontPx'))).toBe(Math.round(11 * 1.5));
});

test('printing keeps the standard text size', async ({ page }) => {
  await boot(page);
  await page.locator('#map-text-size').fill('2');
  await page.locator('#map-text-size').dispatchEvent('input');
  const v = await page.evaluate(() => {
    const prev = NavAid.printOverride;
    NavAid.printOverride = {};
    try { return mapTextPx('airfieldLabelFontPx'); } finally { NavAid.printOverride = prev; }
  });
  expect(v).toBe(11);
});

test('the setting syncs with the pilot\'s other Display sizes', async ({ page }) => {
  await boot(page);
  const src = await page.evaluate(() => fetch('app/gdrive.js').then(r => r.text()));
  expect(src).toContain("'navaid.mapTextScale'");
});
