// @ts-check
// Reported from the APK: "on mobile, I can only scroll once in the flight plan, next scrolls are
// ignored". The legs table's sideways scroller (.fp-scroll) had overscroll-behavior: contain on
// BOTH axes. Its overflow-x makes it a scroller on both axes, and in Chromium (Android's WebView)
// a vertical swipe that began on the table -- every swipe after the first had moved the table
// under the finger -- was contained there and scrolled nothing. Contained sideways only now; the
// panel itself still contains, so nothing reaches the map. (Headless Chromium does not scroll on
// synthesized touch gestures, so this checks the rule that decides it.)
const { test, expect } = require('./_setup');
test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 } });

test('on a phone, vertical swipes on the legs table pass on to the flight plan window', async ({ page }) => {
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof syncLegs === 'function'
    && Array.isArray(airfields) && airfields.length && document.getElementById('deck-bar'));
  await page.evaluate(() => {
    document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting');
    const a = airfields.find(x => x.name === 'LLBS'), b = airfields.find(x => x.name === 'LLHZ');
    state.waypoints = [{ lat: a.lat, lng: a.lng, name: 'LLBS' }, { lat: b.lat, lng: b.lng, name: 'LLHZ' }]; syncLegs(); draw();
  });
  await page.locator('#deck-bar [class*="plan"]').first().click();
  await page.locator('.modal-back.flight-plan').waitFor();
  const s = await page.evaluate(() => {
    const sc = getComputedStyle(document.querySelector('.modal-back.flight-plan .fp-scroll'));
    const win = getComputedStyle(document.querySelector('.modal-back.flight-plan .modal'));
    return { x: sc.overscrollBehaviorX, y: sc.overscrollBehaviorY, winY: win.overscrollBehaviorY, ovx: sc.overflowX };
  });
  expect(s.ovx).toBe('auto');            // still scrolls sideways
  expect(s.x).toBe('contain');           // a sideways swipe stays in the table
  expect(s.y).toBe('auto');              // a vertical one goes on to the window
  expect(s.winY).toBe('contain');        // and stops there, off the map
});
