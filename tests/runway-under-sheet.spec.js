// @ts-check
// Reported on LLHZ: the blue runway symbol was painted over the aerodrome chart's own runway.
// Zoomed in with a sheet that draws the runway (aerodrome or circuit chart) on the map, the
// symbol gives way to it; it is back when the sheet is hidden, zoomed out, or never arrived.
const { test, expect } = require('./_setup');

const RECORDER = `({
  rects: 0, arcs: 0, save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {},
  rect() { this.rects++; }, arc() { this.arcs++; }, fill() {}, stroke() {}, moveTo() {}, lineTo() {},
})`;
const drawn = (page, icao, z) => page.evaluate(([icao, z, rec]) => {
  const af = airfields.find((a) => a.name === icao);
  map.setView([af.lat, af.lng], z, { animate: false });
  const ctx = (0, eval)(rec);
  drawAirfieldSymbol(ctx, proj(af), 8, af);
  return ctx.rects + ctx.arcs;
}, [icao, z, RECORDER]);
const toggle = (page, id, on) => page.evaluate(([id, on]) => {
  const cb = document.getElementById(id);
  cb.checked = on;
  cb.dispatchEvent(new Event('change', { bubbles: true }));
}, [id, on]);
async function open(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => Array.isArray(airfields) && airfields.length && typeof drawAirfieldSymbol === 'function');
}

for (const [id, name] of [['adc-cb', 'aerodrome'], ['circuit-cb', 'circuit']]) {
  test(`the ${name} chart's own runway is not painted over`, async ({ page }) => {
    await open(page);
    expect(await drawn(page, 'LLHZ', 14)).toBeGreaterThan(0);
    await toggle(page, id, true);
    await expect.poll(() => drawn(page, 'LLHZ', 14)).toBe(0);
    expect(await drawn(page, 'LLHZ', 10), 'zoomed out the sheet is tiny: the symbol').toBeGreaterThan(0);
    await toggle(page, id, false);
    await expect.poll(() => drawn(page, 'LLHZ', 14)).toBeGreaterThan(0);
    await toggle(page, id, true);      // shown again: the picture is cached, no second load event
    await expect.poll(() => drawn(page, 'LLHZ', 14)).toBe(0);
  });
}

test('a chart that never arrives leaves the symbol', async ({ page }) => {
  await page.route(/adc-img\/LLHZ/, (r) => r.abort());
  await open(page);
  await toggle(page, 'adc-cb', true);
  // LLHA's sheet arrives, LLHZ's does not.
  await expect.poll(() => drawn(page, 'LLHA', 14)).toBe(0);
  expect(await drawn(page, 'LLHZ', 14)).toBeGreaterThan(0);
});
