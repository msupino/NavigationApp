// @ts-check
// Delete leg (asked: "Can a leg be deleted? ... if route is only two [waypoints], deleting the leg
// should delete both waypoints, if 3 or more, delete the last waypoint depending on direction").
// The first leg takes the first waypoint with it, the last leg the last one, a one-leg route goes
// whole. A middle leg is dimmed with its reason: removing it would leave a gap, not a route.
const { test, expect } = require('./_setup');

async function boot(page, n, lang = 'en') {
  await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('navaid.tourSeen', '1'); } catch (e) {} });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof showInspector === 'function');
  await page.evaluate((n) => {
    state.waypoints = Array.from({ length: n }, (_, i) => ({ lat: 32 + i * 0.1, lng: 34.8, name: 'P' + i }));
    syncLegs();
    draw(); persist();
  }, n);
}
const names = (page) => page.evaluate(() => state.waypoints.map(w => w.name));
const selectLeg = (page, i) => page.evaluate((i) => { state.selected = { type: 'leg', index: i }; draw(); showInspector(); }, i);

test('one-leg route: Delete leg removes both waypoints', async ({ page }) => {
  await boot(page, 2);
  await selectLeg(page, 0);
  await page.locator('#insp-del-leg-btn').click();
  expect(await names(page)).toEqual([]);
  expect(await page.evaluate(() => state.legs.length)).toBe(0);
  await expect(page.locator('.toast.show').last()).toContainText('Leg deleted');
});

test('first leg takes the first waypoint, last leg the last', async ({ page }) => {
  await boot(page, 4);
  await selectLeg(page, 0);
  await page.locator('#insp-del-leg-btn').click();
  expect(await names(page)).toEqual(['P1', 'P2', 'P3']);
  await selectLeg(page, 1);
  await page.locator('#insp-del-leg-btn').click();
  expect(await names(page)).toEqual(['P1', 'P2']);
  expect(await page.evaluate(() => state.legs.length)).toBe(1);
});

test('a middle leg is dimmed with its reason, and nothing is removed', async ({ page }) => {
  await boot(page, 4);
  await selectLeg(page, 1);
  const btn = page.locator('#insp-del-leg-btn');
  await expect(btn).toHaveAttribute('aria-disabled', 'true');
  await btn.click({ force: true });
  expect(await names(page)).toEqual(['P0', 'P1', 'P2', 'P3']);
  await expect(page.locator('.toast.show').last()).toContainText('first or last leg');
});

test('D on a selected end leg deletes it; on a middle leg it says why', async ({ page }) => {
  await boot(page, 3);
  await selectLeg(page, 1);
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
  await page.keyboard.press('d');
  expect(await names(page)).toEqual(['P0', 'P1']);
  await boot(page, 4);
  await selectLeg(page, 1);
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
  await page.keyboard.press('d');
  expect(await names(page)).toEqual(['P0', 'P1', 'P2', 'P3']);
  await expect(page.locator('.toast.show').last()).toContainText('first or last leg');
});

test('Undo brings the deleted leg back', async ({ page }) => {
  await boot(page, 3);
  await selectLeg(page, 0);
  await page.locator('#insp-del-leg-btn').click();
  expect(await names(page)).toEqual(['P1', 'P2']);
  await page.evaluate(() => undo());
  expect(await names(page)).toEqual(['P0', 'P1', 'P2']);
});

test('Hebrew: button and reason in Hebrew', async ({ page }) => {
  await boot(page, 4, 'he');
  await selectLeg(page, 1);
  const btn = page.locator('#insp-del-leg-btn');
  expect(await btn.textContent()).toMatch(/[֐-׿]/);
  expect(await btn.getAttribute('data-why')).toMatch(/[֐-׿]/);
});

test('a locked route: D and the button refuse with the lock message', async ({ page }) => {
  await boot(page, 3);
  await page.evaluate(() => { window.editLocked = true; window.editUnlockOverride = false; });
  await selectLeg(page, 0);
  const btn = page.locator('#insp-del-leg-btn');
  await expect(btn).toHaveAttribute('aria-disabled', 'true');
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
  await page.keyboard.press('d');
  expect(await names(page)).toEqual(['P0', 'P1', 'P2']);
  await btn.click({ force: true });
  expect(await names(page)).toEqual(['P0', 'P1', 'P2']);
  await expect(page.locator('.toast.show').last()).toContainText(/locked/i);
});
