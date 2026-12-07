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
  await page.evaluate(() => map.setView([32.1, 34.8], 10, { animate: false }));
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
    // Shrinking with the chart when zoomed out (chart-zoom-shrink.spec.js) is its own feature;
    // this checks the slider alone.
    NavAid.tuningDefaults.chartShrinkRate.value = 0;
    map.setView([32.1, 34.8], 10, { animate: false });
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
  await page.evaluate(() => map.setView([32.1, 34.8], 10, { animate: false }));
  expect(await page.evaluate(() => mapTextPx('airfieldLabelFontPx'))).toBe(Math.round(11 * 1.5));
});

test('printing keeps the standard text size', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => map.setView([32.1, 34.8], 13, { animate: false }));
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

// Zoomed in, the labels grow with the map -- gently (1.15x a step from zoom 10), never below
// the zoom-10 size, and no further than 1.6x -- so a ceiling is readable without a slider trip.
const at = (page, z) => page.evaluate(z => {
  map.setView([32.1, 34.8], z, { animate: false });
  return mapTextPx('airfieldLabelFontPx');
}, z);

test('text grows with zoom: same size at or below 10, 1.15x a step, capped at 1.6x', async ({ page }) => {
  await boot(page);
  expect(await page.locator('#map-text-zoom-cb').isChecked()).toBe(true);
  expect(await at(page, 8)).toBe(11);
  expect(await at(page, 10)).toBe(11);
  expect(await at(page, 12)).toBe(Math.round(11 * 1.15 * 1.15));   // 15
  expect(await at(page, 15)).toBe(Math.round(11 * 1.6));           // 18, capped
  // and on top of the slider
  await page.locator('#map-text-size').fill('1.5');
  await page.locator('#map-text-size').dispatchEvent('input');
  expect(await at(page, 12)).toBe(Math.round(11 * 1.5 * 1.15 * 1.15));
  // a label with its own zoom growth (the LSA bubbles) can ask for the size without it
  const lsa = await page.evaluate(() => ({ px: mapTextPx('lsaLabelFontPx', false), raw: tune('lsaLabelFontPx') }));
  expect(lsa.px).toBe(Math.round(lsa.raw * 1.5));
  // a print keeps the standard size at any zoom
  expect(await page.evaluate(() => {
    const prev = NavAid.printOverride; NavAid.printOverride = {};
    try { return mapTextPx('airfieldLabelFontPx'); } finally { NavAid.printOverride = prev; }
  })).toBe(11);
});

test('the zoom growth can be switched off, and stays off', async ({ page }) => {
  await boot(page);
  await page.locator('#map-text-zoom-cb').uncheck();
  expect(await page.evaluate(() => localStorage.getItem('navaid.mapTextZoom'))).toBe('0');
  expect(await at(page, 13)).toBe(11);
  await page.reload();
  await page.waitForFunction(() => typeof state !== 'undefined');
  expect(await page.locator('#map-text-zoom-cb').isChecked()).toBe(false);
  expect(await at(page, 13)).toBe(11);
  const he = await page.evaluate(() => fetch('i18n/he/strings.js').then(r => r.text()));
  expect(he).toContain('tbMapTextZoom:');
  expect(he).toContain('tbMapTextZoomTitle:');
  const src = await page.evaluate(() => fetch('app/gdrive.js').then(r => r.text()));
  expect(src).toContain("'navaid.mapTextZoom'");
});

// The slider keeps the pilot's base size; beside the switch, a readout says how much the
// current zoom adds on top, so a label that looks bigger than the slider says is explained.
test('a readout shows the zoom growth at the current zoom', async ({ page }) => {
  await boot(page);
  const val = page.locator('#map-text-zoom-val');
  await page.evaluate(() => map.setView([32.1, 34.8], 10, { animate: false }));
  await expect(val).toHaveText('×1.00 at this zoom');
  await page.evaluate(() => map.setView([32.1, 34.8], 12, { animate: false }));
  await expect(val).toHaveText('×1.32 at this zoom');
  await page.evaluate(() => map.setView([32.1, 34.8], 15, { animate: false }));
  await expect(val).toHaveText('×1.60 at this zoom');
  expect(await page.locator('#map-text-size').inputValue()).toBe('1');   // the slider is not moved
  await page.locator('#map-text-zoom-cb').uncheck();
  await expect(val).toHaveText('');
  await page.locator('#map-text-zoom-cb').check();
  await expect(val).toHaveText('×1.60 at this zoom');
  const he = await page.evaluate(() => fetch('i18n/he/strings.js').then(r => r.text()));
  expect(he).toContain('tbMapTextZoomNow:');
});
