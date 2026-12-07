// @ts-check
// The Pilot details window's inputs were the tallest form in the app (44 px on the deck, taller
// than the sibling Aircraft settings window at 40 px), which made the window look oversized
// (reported: "input height is way too high"). The deck inputs now match the Aircraft window.
const { test, expect } = require('./_setup');

async function openPilot(page) {
  await page.addInitScript(() => { window.__navaidNoDisclaimer = true; });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof window.openPilotSettings === 'function');
  await page.evaluate(() => { const b = document.getElementById('boot-loading'); if (b) b.remove(); window.openPilotSettings(); });
  await page.waitForSelector('.pilot-settings-modal');
}
const inputH = (page) => page.evaluate(() =>
  Math.round(document.querySelector('.pilot-settings-body #pilot-pic').getBoundingClientRect().height));

test('deck: the pilot inputs are no taller than the Aircraft settings window (40 px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPilot(page);
  expect(await page.evaluate(() => document.body.classList.contains('deck-on'))).toBe(true);
  const h = await inputH(page);
  expect(h).toBeLessThanOrEqual(40);
  expect(h).toBeGreaterThanOrEqual(36);   // still a comfortable tap target
});

test('desktop: the pilot inputs stay compact', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openPilot(page);
  const h = await inputH(page);
  expect(h).toBeLessThanOrEqual(34);
});
