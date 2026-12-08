// @ts-check
// Checkboxes are drawn by the app, not the engine: iOS WKWebView sizes the native control
// larger than its CSS box and pushes it past dialog edges (reported on the ICAO submit modal).
// appearance:none + a drawn box/checkmark makes it the same 18px everywhere.
const { test, expect } = require('./_setup');

async function pilotCheckbox(page, theme) {
  await page.addInitScript(() => { window.__navaidNoDisclaimer = true; });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof window.openPilotSettings === 'function');
  await page.evaluate((t) => {
    const b = document.getElementById('boot-loading'); if (b) b.remove();
    document.body.classList.toggle('theme-light', t === 'light');
    document.body.classList.toggle('theme-dark', t === 'dark');
    window.openPilotSettings();
  }, theme);
  await page.waitForSelector('#pilot-ratingNight');
}

test('a checkbox is drawn, not native, at a fixed 18px (dark)', async ({ page }) => {
  await pilotCheckbox(page, 'dark');
  const g = await page.evaluate(() => {
    const cb = document.getElementById('pilot-ratingNight');
    const c = getComputedStyle(cb);
    const r = cb.getBoundingClientRect();
    return { app: c.appearance || c.webkitAppearance, w: Math.round(r.width), h: Math.round(r.height) };
  });
  expect(g.app).toBe('none');   // not the native control -> iOS cannot oversize it
  expect(g.w).toBe(18);
  expect(g.h).toBe(18);
});

test('checking a box draws the checkmark', async ({ page }) => {
  await pilotCheckbox(page, 'dark');
  const before = await page.evaluate(() => getComputedStyle(document.getElementById('pilot-ratingNight')).backgroundImage);
  expect(before).toBe('none');
  await page.locator('#pilot-ratingNight').check();
  const after = await page.evaluate(() => {
    const c = getComputedStyle(document.getElementById('pilot-ratingNight'));
    return { img: c.backgroundImage, bg: c.backgroundColor };
  });
  expect(after.img).toContain('svg');          // the checkmark
  expect(after.bg).toBe('rgb(29, 111, 224)');  // the toolbar selected blue #1d6fe0
});
