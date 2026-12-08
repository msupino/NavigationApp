// @ts-check
// A button in the edit column, between Fit to screen and Pilot details, hides everything the
// pilot drew -- legs, waypoint discs, notes and their labels -- for a clean look at the chart
// underneath, and shows it again on a second tap. Dim when there is nothing drawn to hide.
const { test, expect } = require('./_setup');

const PHONE = { width: 390, height: 844 };

async function boot(page) {
  await page.setViewportSize(PHONE);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof setMode === 'function' && !!document.getElementById('edit-col-route'));
}

async function drawRoute(page) {
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' }, { lat: 32.98, lng: 35.57, name: 'LLIB' }];
    syncLegs(); draw();
  });
}

test('the hide button sits between Fit and Pilot in the column', async ({ page }) => {
  await boot(page);
  const ids = await page.evaluate(() =>
    [...document.querySelector('.edit-col-ctrl').querySelectorAll('button')].map(b => b.id));
  const fit = ids.indexOf('edit-col-fit');
  const route = ids.indexOf('edit-col-route');
  const pilot = ids.indexOf('edit-col-pilot');
  expect(route).toBe(fit + 1);
  expect(pilot).toBe(route + 1);
});

test('dim with nothing drawn, live once there is a route', async ({ page }) => {
  await boot(page);
  const btn = page.locator('#edit-col-route');
  await expect(btn).toHaveClass(/is-dim/);
  await drawRoute(page);
  await expect(btn).not.toHaveClass(/is-dim/);
});

test('tapping hides the drawn route, tapping again shows it', async ({ page }) => {
  await boot(page);
  await drawRoute(page);
  // Spy the route draws so we can tell they are skipped while hidden.
  await page.evaluate(() => {
    window.__legCalls = 0;
    const orig = window.drawLegs;
    window.drawLegs = function () { window.__legCalls++; return orig.apply(this, arguments); };
  });
  const btn = page.locator('#edit-col-route');

  await btn.click();
  expect(await page.evaluate(() => window.routeHidden)).toBe(true);
  await expect(btn).toHaveClass(/edit-col-on/);
  await expect(btn).toHaveAttribute('data-icon', 'routeHidden');   // the route, struck through
  const hiddenCalls = await page.evaluate(() => { window.__legCalls = 0; draw(); return window.__legCalls; });
  expect(hiddenCalls).toBe(0);   // legs not drawn while hidden

  await btn.click();
  expect(await page.evaluate(() => window.routeHidden)).toBe(false);
  await expect(btn).not.toHaveClass(/edit-col-on/);
  await expect(btn).toHaveAttribute('data-icon', 'route');   // plain route again
  const shownCalls = await page.evaluate(() => { window.__legCalls = 0; draw(); return window.__legCalls; });
  expect(shownCalls).toBeGreaterThan(0);   // legs drawn again
});

test('clearing the route resets it to shown', async ({ page }) => {
  await boot(page);
  await drawRoute(page);
  await page.locator('#edit-col-route').click();
  expect(await page.evaluate(() => window.routeHidden)).toBe(true);
  await page.evaluate(() => { state.waypoints = []; state.notes = []; syncLegs(); draw(); });
  expect(await page.evaluate(() => window.routeHidden)).toBe(false);
});
