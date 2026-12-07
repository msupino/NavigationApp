// @ts-check
// Reported: "flight plan scroll injected into map" (desktop, a Mac). A trackpad keeps sending a
// gesture's wheel samples after the fingers lift; once the window under the cursor is gone
// (closed with Escape mid-scroll, or shrunk), the rest landed on the map and zoomed it. The
// inspector already kept its gesture (search-inspector-escape.spec.js); every window does now.
const { test, expect } = require('./_setup');

async function gestureClock(page) {
  // Runner latency must not turn one continuous gesture into a real 250 ms quiet gap.
  await page.evaluate(() => {
    let t = performance.now();
    Object.defineProperty(performance, 'now', { configurable: true, value: () => t });
    window.advanceGesture = ms => { t += ms; };
  });
}
async function wheel(page, dy) {
  const n = await page.evaluate(() => window.__wheels || 0);
  await page.mouse.wheel(0, dy);
  await expect.poll(() => page.evaluate(() => window.__wheels || 0)).toBeGreaterThan(n);
}

const WINDOWS = {
  'flight plan': { open: () => showFlightPlan(), sel: '.modal-back.flight-plan .modal' },
  'NOTAM list': { open: () => showNotamModal(), sel: '.modal-back .modal' },
};
for (const [name, w] of Object.entries(WINDOWS)) {
  test(`closing the ${name} keeps its trackpad gesture off the map`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => { window.addEventListener('wheel', () => { window.__wheels = (window.__wheels || 0) + 1; }, { capture: true }); });
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof showFlightPlan === 'function' && Array.isArray(airfields) && airfields.length && !document.getElementById('boot-loading'));
    await page.evaluate(() => {
      const a = airfields.find(x => x.name === 'LLBS'), b = airfields.find(x => x.name === 'LLHZ');
      state.waypoints = [{ lat: a.lat, lng: a.lng, name: 'LLBS' }, { lat: b.lat, lng: b.lng, name: 'LLHZ' }]; syncLegs(); draw();
    });
    await page.waitForFunction(() => !map._animatingZoom && !map._panAnim?._inProgress);
    await page.evaluate((src) => (0, eval)('(' + src + ')')(), w.open.toString());
    const box = await page.locator(w.sel).first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const zoom = await page.evaluate(() => map.getZoom());
    await gestureClock(page);
    await wheel(page, 120);                                   // the window scrolls
    await page.keyboard.press('Escape');
    await expect(page.locator(w.sel)).toHaveCount(0);
    for (let i = 0; i < 5; i++) {                              // the rest of the same gesture
      await page.evaluate(() => window.advanceGesture(70));
      await wheel(page, 60);
    }
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => map.getZoom())).toBe(zoom);
    // A real pause, then a new gesture over the map: the map zooms as usual.
    await page.evaluate(() => window.advanceGesture(400));
    await wheel(page, 120);
    await expect.poll(() => page.evaluate(() => map.getZoom())).not.toBe(zoom);
  });
}
