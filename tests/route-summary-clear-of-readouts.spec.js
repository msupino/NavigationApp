// @ts-check
// Reported with a phone screenshot: "VOR hides totals of route". The two-line VOR readout (bottom
// right) sat on the right half of the route totals pill (bottom left). The pill now lifts clear
// of any readout it overlaps, and comes back down when the readout goes.
const { test, expect } = require('./_setup');

const rect = (page, sel) => page.evaluate(s => {
  const e = document.querySelector(s);
  if (!e || !e.getClientRects().length) return null;
  const b = e.getBoundingClientRect();
  return { l: b.left, t: b.top, r: b.right, b: b.bottom };
}, sel);
const overlap = (a, b) => !!(a && b && a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t);

for (const lang of ['he', 'en']) {
  test(`phone (${lang}): the VOR readout never covers the route totals`, async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => typeof state !== 'undefined' && typeof syncLegs === 'function'
      && Array.isArray(airfields) && airfields.length && document.getElementById('deck-bar')
      && typeof vors !== 'undefined' && vors && vors.length);
    await page.evaluate(() => {
      document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting');
      const a = airfields.find(x => x.name === 'LLBS'), b = airfields.find(x => x.name === 'LLHZ');
      const pts = [{ lat: a.lat, lng: a.lng, name: 'LLBS' }];
      for (let i = 1; i < 20; i++) pts.push({ lat: a.lat + (b.lat - a.lat) * i / 20, lng: a.lng + (b.lng - a.lng) * i / 20 + 0.03 * (i % 2), name: 'P' + i });
      pts.push({ lat: b.lat, lng: b.lng, name: 'LLHZ' });
      state.waypoints = pts; syncLegs(); draw();
      setReferenceVor('ROP'); setReferenceVor2('NAT'); map.setView([31.54, 34.62], 10);
    });
    await page.mouse.move(200, 500);
    const vor = page.locator('.vor-readout');
    await expect(vor).toBeVisible();
    await expect.poll(async () => overlap(await rect(page, '#route-summary'), await rect(page, '.vor-readout'))).toBe(false);
    // The pill stays on screen, above the key's button.
    const pill = await rect(page, '#route-summary');
    const btn = await rect(page, '.legend-ctrl .legend-toggle');
    expect(pill.b).toBeLessThanOrEqual(btn.t);
    expect(pill.t).toBeGreaterThan(0);
    // No VOR: the readout goes, and the pill comes back down to the dock.
    await page.evaluate(() => { setReferenceVor(''); setReferenceVor2(''); draw(); });
    await page.mouse.move(210, 520);                // the readout redraws as the pointer moves
    await expect(vor).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.getElementById('route-summary').dataset.lift || '0')).toBe('0');
  });
}
