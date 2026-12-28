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

// chart: the bars as measured off the CVFR chart, which is what that layer draws.
async function barsAt(page, icao, z, chart = false) {
  return page.evaluate(([icao, z, rec, chart]) => {
    const af = airfields.find(a => a.name === icao);
    map.setView([af.lat, af.lng], z, { animate: false });
    const ctx = (0, eval)(rec);
    const ok = drawRunwayBars(ctx, chart ? af.runwayChart : af.runwayGeom, tune('airfieldMarkerRadiusPx'), '#1d6fe0', '#fff', 1.5, chart);
    return { ok, longest: Math.max(0, ...ctx.rects.map(r => r.w)), n: ctx.rects.length };
  }, [icao, z, RECORDER, chart]);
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

// Reported at zoom 10.25, "llhz for example": zoomed out, a short field was drawn as long as LLBG.
// The minimum was 40 px where LLHZ's 900 m is about 8, so LLHZ, LLRS and LLBG all came out alike. A
// short field is now about the size of the symbol that replaces it below airfieldRunwayMinZoom.
test('zoomed out, a short field is drawn well under LLBG, and close to the symbol it becomes', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof drawRunwayBars === 'function' && Array.isArray(airfields) && airfields.length);
  const symbol = await page.evaluate(() => {
    map.setView([32.0, 34.85], 9.75, { animate: false });
    return tune('airfieldMarkerRadiusPx') * symbolZoomScale() * chartZoomOutScale() * 3.6;
  });
  for (const z of [10, 10.25, 10.5]) {
    const big = await barsAt(page, 'LLBG', z, true);
    for (const icao of ['LLHZ', 'LLRS']) {
      const small = await barsAt(page, icao, z, true);
      expect(small.ok).toBe(true);
      expect(small.longest, `${icao} against LLBG at z${z}`).toBeLessThan(big.longest * 0.75);
      expect(small.longest, `${icao} against the symbol at z${z}`).toBeLessThan(symbol * 1.3);
    }
  }
});

// Reported: "some airfields grow out of proportion to the zoom, LLBG looks ok". Held at the
// minimum length, a short runway's WIDTH was stretched by the same factor, so a field with a
// wide chart bar (LLRS) ballooned as the map zoomed out. Only the length is held now: zooming
// out never makes a frame wider.
for (const icao of ['LLRS', 'LLHZ']) {
  test(`${icao}: zooming out narrows its runway frame with the map, never widens it`, async ({ page }) => {
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof drawRunwayBars === 'function' && Array.isArray(airfields) && airfields.length);
    const widths = await page.evaluate(([icao, rec]) => {
      const af = airfields.find(a => a.name === icao);
      const out = {};
      for (const chart of [true, false]) {
        const geom = chart && Array.isArray(af.runwayChart) && af.runwayChart.length ? af.runwayChart : af.runwayGeom;
        out[chart ? 'chart' : 'true'] = [13, 12, 11, 10].map(z => {
          map.setView([af.lat, af.lng], z, { animate: false });
          const ctx = (0, eval)(rec);
          drawRunwayBars(ctx, geom, tune('airfieldMarkerRadiusPx'), '#1d6fe0', '#fff', 1.5, geom === af.runwayChart);
          return Math.max(0, ...ctx.rects.map(r => Math.abs(r.h)));
        });
      }
      return out;
    }, [icao, RECORDER]);
    for (const [kind, ws] of Object.entries(widths)) {
      for (let i = 1; i < ws.length; i++) {
        expect(ws[i], `${icao} ${kind} widths z13..z10 ${JSON.stringify(ws)}`).toBeLessThanOrEqual(ws[i - 1] + 0.5);
      }
    }
    // ...and the chart frame narrows with the map, as LLBG's does: before, it was held at one
    // pixel size (36 x 13.5 for LLRS from z12 down to z10) while the chart shrank under it.
    const c = widths.chart;
    expect(c[3], `${icao} chart widths z13..z10 ${JSON.stringify(c)}`).toBeLessThan(c[1] * 0.6);
  });
}

// Asked: "some airfields disappear on zoom out, some stay, make it persistent". Below
// airfieldRunwayMinZoom the frames give way to the chart symbol; a field with no runway
// designators in the data (LLRS, LLEV, LLFK...) drew only the small ARP crosshair there, as
// small as a reporting point, while LLHZ kept its runway bars. Every civil field now keeps them.
test('zoomed out past the frames, every civil airfield still draws its runway symbol', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof drawAirfieldSymbol === 'function' && Array.isArray(airfields) && airfields.length);
  const bare = await page.evaluate((rec) => {
    map.setView([32.0, 34.85], 9, { animate: false });
    const r = tune('airfieldMarkerRadiusPx') * symbolZoomScale();
    return airfields.filter(a => a.type !== 'military').filter(af => {
      const ctx = (0, eval)(rec);
      drawAirfieldSymbol(ctx, proj(af), r, af);
      return ctx.rects.length === 0;
    }).map(a => a.name);
  }, RECORDER);
  expect(bare, 'civil fields drawn without runway bars at zoom 9').toEqual([]);
});
