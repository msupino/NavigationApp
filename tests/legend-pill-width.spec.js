// @ts-check
// The route totals pill fits its text. It once kept the widest it had ever been, saved in
// navaid.legendPillW, for the old draggable legend card; with the card gone, one oversized
// measurement stretched the pill into a band across the desktop map for good (reported
// 2026-12-22, cleared only by wiping storage).
const { test, expect } = require('./_setup');

// The app has finished booting: its loading screen is gone (setMode reads the ruler's state,
// which does not exist until then).
async function bootDone(page) {
  await page.waitForFunction(() => {
    const b = document.getElementById('boot-loading');
    return typeof setMode === 'function' && typeof state !== 'undefined' &&
      (!b || b.hidden || getComputedStyle(b).display === 'none');
  }, null, { timeout: 30000 });
}

async function addRoute(page) {
  await page.evaluate(() => setMode('add'));
  for (const [x, y] of [[700, 250], [760, 420], [820, 600]]) {
    await page.mouse.click(x, y);
    await page.waitForTimeout(150);
  }
  await page.evaluate(() => { setMode(null); draw(); });
}

test('a large width saved by an older version no longer stretches the totals', async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 800 });
  await page.addInitScript(() => localStorage.setItem('navaid.legendPillW', '1400'));
  await page.goto('?lang=he');
  await bootDone(page);
  await addRoute(page);
  const pill = page.locator('#route-summary');
  await expect(pill).toBeVisible();
  const box = await pill.boundingBox();
  expect(box && box.width).toBeLessThan(500);
  // The stale value is cleared, so it cannot come back.
  expect(await page.evaluate(() => localStorage.getItem('navaid.legendPillW'))).toBeNull();
});

test('the totals pill is as wide as its text, and nothing is saved for it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en');
  await bootDone(page);
  await addRoute(page);
  const pill = page.locator('#route-summary');
  await expect(pill).toBeVisible();
  const fit = await pill.evaluate(el => ({ w: el.getBoundingClientRect().width, min: el.style.minWidth }));
  expect(fit.min).toBe('');
  expect(fit.w).toBeLessThan(400);
  expect(await page.evaluate(() => localStorage.getItem('navaid.legendPillW'))).toBeNull();
});
