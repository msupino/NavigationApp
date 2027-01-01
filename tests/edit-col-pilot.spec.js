// @ts-check
// A Pilot details button sits at the foot of the top-left edit column, directly under Fit,
// and opens the Settings -> Pilot window (its licence/medical/English expiry dates). It is a
// settings window, always usable, so unlike the route tools it is never dimmed or locked.
const { test, expect } = require('./_setup');

for (const [lang, w, h] of [['he', 1280, 800], ['en', 1280, 800], ['he', 390, 844], ['en', 390, 844]]) {
  test(`pilot button opens Pilot details, below Fit (${lang}, ${w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => !!document.getElementById('edit-col-pilot') && !!document.getElementById('edit-col-fit'));
    // The column reads top-to-bottom, so Pilot sits lower on screen than Fit.
    const fit = await page.locator('#edit-col-fit').boundingBox();
    const pilot = await page.locator('#edit-col-pilot').boundingBox();
    expect(pilot.y).toBeGreaterThan(fit.y);
    // ...and it is the very last button in the column.
    const lastId = await page.evaluate(() =>
      [...document.querySelectorAll('.edit-col-ctrl > button:not(#legend-toggle)')].pop().id);   // the Legend button follows it
    expect(lastId).toBe('edit-col-pilot');
    // A click opens the Pilot details modal.
    await page.locator('#edit-col-pilot').click();
    await expect(page.locator('.pilot-settings-modal')).toHaveCount(1);
  });
}

test('the pilot button stays usable even with a locked route', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => !!document.getElementById('edit-col-pilot'));
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'A' }, { lat: 32.05, lng: 34.81, name: 'B' }];
    syncLegs(); draw();
    window.editLocked = true; if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
  });
  await expect(page.locator('#edit-col-pilot')).not.toHaveAttribute('aria-disabled', 'true');
  await page.locator('#edit-col-pilot').click();
  await expect(page.locator('.pilot-settings-modal')).toHaveCount(1);
});

test('the pilot button is coloured while a document expires soon or has expired, and says which', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof window.pilotWrite === 'function' && !!document.getElementById('edit-col-pilot'));
  const b = page.locator('#edit-col-pilot');
  const until = (days) => page.evaluate((days) => {
    const d = new Date(Date.now() + days * 864e5), p = n => String(n).padStart(2, '0');
    pilotWrite('medicalUntil', d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()));
  }, days);
  await expect(b).not.toHaveClass(/pilot-(soon|expired)/);      // nothing filled in
  await until(200);
  await expect(b).not.toHaveClass(/pilot-(soon|expired)/);
  await until(10);
  await expect(b).toHaveClass(/pilot-soon/);
  await expect(b).toHaveAttribute('title', /Medical.*expires on/);
  await expect(b).toHaveAttribute('aria-label', /Medical.*expires on/);
  await until(-2);
  await expect(b).toHaveClass(/pilot-expired/);
  await expect(b).not.toHaveClass(/pilot-soon/);
  await expect(b).toHaveAttribute('title', /Medical.*expired on/);
  // Leaflet builds the column again when it changes corner.
  await page.evaluate(() => { editColCtrl.remove(); editColCtrl.addTo(map); });
  await expect(page.locator('#edit-col-pilot')).toHaveClass(/pilot-expired/);
  await until(200);
  await expect(page.locator('#edit-col-pilot')).not.toHaveClass(/pilot-(soon|expired)/);
  await expect(page.locator('#edit-col-pilot')).not.toHaveAttribute('title', /Medical/);
});
