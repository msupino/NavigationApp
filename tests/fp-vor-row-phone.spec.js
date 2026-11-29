// @ts-check
// Reported from the APK: "VOR leaves only freq, not station name". On a phone the two VOR pickers
// shared one line; each select shrank to its arrow and only the MHz showed. In the deck the row
// wraps, and each select keeps room for its station name.
const { test, expect } = require('./_setup');

for (const lang of ['he', 'en']) {
  test(`phone (${lang}): each VOR picker shows its station name`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => typeof state !== 'undefined' && typeof syncLegs === 'function'
      && Array.isArray(airfields) && airfields.length && document.getElementById('deck-bar')
      && typeof vors !== 'undefined' && vors && vors.length);
    await page.evaluate(() => {
      document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting');
      const a = airfields.find(x => x.name === 'LLBS'), b = airfields.find(x => x.name === 'LLHZ');
      state.waypoints = [{ lat: a.lat, lng: a.lng, name: 'LLBS' }, { lat: b.lat, lng: b.lng, name: 'LLHZ' }];
      syncLegs(); draw(); setReferenceVor('ROP'); setReferenceVor2('NAT');
    });
    await page.locator('#deck-bar [class*="plan"]').first().click();
    await page.locator('.fp-vor-row').waitFor();
    for (const id of ['#fp-vor-select', '#fp-vor-select-2']) {
      const fits = await page.locator(id).evaluate(sel => {
        const probe = document.createElement('span');
        const cs = getComputedStyle(sel);
        probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:' + cs.font;
        probe.textContent = sel.options[sel.selectedIndex].textContent;
        document.body.appendChild(probe);
        const need = probe.getBoundingClientRect().width; probe.remove();
        return { need: Math.round(need), have: Math.round(sel.getBoundingClientRect().width) };
      });
      // The name and the arrow fit: the select is wider than its text.
      expect(fits.have, id + ' ' + JSON.stringify(fits)).toBeGreaterThan(fits.need);
    }
  });
}
