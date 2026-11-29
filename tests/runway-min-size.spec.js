// @ts-check
// Reported: "LLBG blue square resizes with zoom until it's way too small". Zoomed out, the
// runways shrank with the map to ~25 px and then became the 4 px-wide symbol. They now hold a
// minimum length (airfieldRunwayMinPx) in their own shape and direction; below
// airfieldRunwayMinZoom the symbol takes over for the country-wide view.
const { test, expect } = require('./_setup');

// A canvas that records the rectangles drawn (in the bar's own rotated frame: width = length).
const RECORDER = `({
  rects: [], save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {},
  rect(x, y, w, h) { this.rects.push({ w, h }); }, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {},
  set lineJoin(v) {}, set lineWidth(v) {}, set strokeStyle(v) {}, set fillStyle(v) {}, set lineCap(v) {},
})`;

async function barsAt(page, icao, z) {
  return page.evaluate(([icao, z, rec]) => {
    const af = airfields.find(a => a.name === icao);
    map.setView([af.lat, af.lng], z, { animate: false });
    const ctx = (0, eval)(rec);
    const ok = drawRunwayBars(ctx, af.runwayGeom, tune('airfieldMarkerRadiusPx'), '#1d6fe0', '#fff', 1.5, false);
    return { ok, longest: Math.max(0, ...ctx.rects.map(r => r.w)), n: ctx.rects.length };
  }, [icao, z, RECORDER]);
}

test('LLBG holds its crossing runways at the minimum size when zoomed out, then the symbol', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof drawRunwayBars === 'function' && Array.isArray(airfields) && airfields.length);
  const minPx = await page.evaluate(() => tune('airfieldRunwayMinPx'));
  const z11 = await barsAt(page, 'LLBG', 11);
  expect(z11.ok).toBe(true);                          // drawn as runways, not the symbol
  expect(z11.longest).toBeGreaterThanOrEqual(minPx - 1);
  expect(z11.n).toBeGreaterThanOrEqual(3);            // every runway, crossing as they do
  const z14 = await barsAt(page, 'LLBG', 14);
  expect(z14.longest).toBeGreaterThan(z11.longest);   // grows with the map once bigger
  const z9 = await barsAt(page, 'LLBG', 9);
  expect(z9.ok).toBe(false);                          // the country-wide view: the symbol
});

test('a short runway (LLHZ, 900 m) is drawn at the minimum size at zoom 10, not as a sliver', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof drawRunwayBars === 'function' && Array.isArray(airfields) && airfields.length);
  const minPx = await page.evaluate(() => tune('airfieldRunwayMinPx'));
  const z10 = await barsAt(page, 'LLHZ', 10);         // ~6 px on the map at this zoom
  expect(z10.ok).toBe(true);
  expect(z10.longest).toBeGreaterThanOrEqual(minPx - 1);
});
