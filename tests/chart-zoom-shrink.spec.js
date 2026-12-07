// @ts-check
// Reported with two screenshots (z11.25 and z10.75): zooming out, the chart shrank under the
// airfields and reporting points while their triangles and names kept their size, so they
// crowded and overlapped -- "should not grow when zooming out". Below chartShrinkFromZoom they
// now shrink with the chart, partly (chartShrinkRate) and never below chartShrinkSmallest, names
// never below chartShrinkMinTextPx. Print keeps its size.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof chartZoomOutScale === 'function' && typeof draw === 'function');
}
const at = (page, z) => page.evaluate((z) => { map.setZoom(z, { animate: false }); return chartZoomOutScale(); }, z);

test('full size from the set zoom up; smaller below it, never under the floor', async ({ page }) => {
  await boot(page);
  const from = await page.evaluate(() => tune('chartShrinkFromZoom'));
  expect(await at(page, from)).toBe(1);
  expect(await at(page, from + 1)).toBe(1);
  const a = await at(page, 11.25), b = await at(page, 10.75);
  expect(a).toBeLessThan(1);
  expect(b).toBeLessThan(a);                         // zooming out shrinks them further
  expect(await at(page, 6)).toBeCloseTo(await page.evaluate(() => tune('chartShrinkSmallest')), 5);
});

test('rate 0 turns it off; print is always full size', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { NavAid.tuningDefaults.chartShrinkRate.value = 0; });
  expect(await at(page, 9)).toBe(1);
  await page.evaluate(() => { NavAid.tuningDefaults.chartShrinkRate.value = 0.5; NavAid.printOverride = { on: true }; });
  expect(await at(page, 9)).toBe(1);
});

test('airfield and reporting-point names are drawn smaller zoomed out, not under the minimum', async ({ page }) => {
  await boot(page);
  const fonts = await page.evaluate(() => {
    const seen = {};
    const ctx = octx; const orig = ctx.fillText.bind(ctx);
    ctx.fillText = function (t, x, y) { const m = /(\d+(?:\.\d+)?)px/.exec(ctx.font); if (m) (seen[map.getZoom()] = seen[map.getZoom()] || []).push(+m[1]); return orig(t, x, y); };
    const out = {};
    for (const z of [12, 10.75]) { map.setZoom(z, { animate: false }); draw(); out[z] = Math.max(...(seen[z] || [0])); }
    ctx.fillText = orig;
    return { out, min: tune('chartShrinkMinTextPx') };
  });
  expect(fonts.out[10.75]).toBeLessThan(fonts.out[12]);
  expect(fonts.out[10.75]).toBeGreaterThanOrEqual(fonts.min);
});
