// @ts-check
// The LLHZ ATS departure sheet was first shipped about 1 km east of where it draws the field, then
// squared to north although it is printed turned one degree, which left its edges up to 800 m out.
// plate-landmarks.spec.js checks it against the fixes it prints; this one checks the app's own copy.
const { test, expect } = require('./_setup');

test('the LLHZ ATS sheet is turned as printed and holds the field and both VORs', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof airfields !== 'undefined' && airfields);
  const { s, af } = await page.evaluate(() => {
    const af = airfields.find((a) => a.name === 'LLHZ');
    return { s: af.ifr_overlays.find((x) => x.png === 'LLHZ_ATS.png'), af: { lat: af.lat, lng: af.lng } };
  });
  expect(s.sw || s.ne).toBeFalsy();
  // Down to the right by about one degree.
  const drop = (s.tl[0] - s.tr[0]) / ((s.tr[1] - s.tl[1]) * Math.cos((32.2 * Math.PI) / 180));
  expect(Math.atan(drop) * 180 / Math.PI).toBeGreaterThan(0.8);
  expect(Math.atan(drop) * 180 / Math.PI).toBeLessThan(1.3);
  for (const [name, lat, lng] of [
    ['LLHZ', af.lat, af.lng],
    ['NAT', 32.33389, 34.96889],
    ['BGN', 32.01306, 34.87528],
    ['SFAIM', 32.21056, 34.80722],
  ]) {
    expect(lat > s.bl[0] && lat < s.tr[0], name + ' latitude').toBe(true);
    expect(lng > s.tl[1] && lng < s.tr[1], name + ' longitude').toBe(true);
  }
});
