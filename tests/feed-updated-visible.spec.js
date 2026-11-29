// @ts-check
// When each feed was last fetched shows under its Extra layers toggle with the layer on OR off.
// The NOTAM line sat inside the controls that show only with the layer on, so a pilot with it
// off never saw how old the list was -- which is part of deciding whether to turn it on.
const { test, expect } = require('./_setup');

const GEN = '2026-11-29T06:24:00Z';
async function boot(page, sigmetGen = GEN) {
  await page.route(/notam-data\/notam\.json/, (r) => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ generatedAt: GEN, notams: [{ id: 'C1/26', icao: 'LLBG', end: '', geom: null, text: 'C1 LLBG one.' }] }) }));
  await page.route(/sigmet-data\/sigmet\.json/, (r) => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ generatedAt: sigmetGen, sigmets: [] }) }));
  await page.addInitScript(() => {
    try {
      localStorage.setItem('navaid.sec.weather', '1');
      localStorage.setItem('navaid.showNotam', '0');
      localStorage.setItem('navaid.showSigmet', '0');
    } catch (e) { /* */ }
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => Array.isArray(window.notams) && notams.length === 1);
}

test('the NOTAM feed age shows with the layer off, and stays with it on', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#notam-cb')).not.toBeChecked();
  const line = page.locator('#notam-updated');
  await expect(line).toBeVisible();
  await expect(line).toContainText('29/11/2026 06:24Z');
  await page.locator('#notam-cb').check();
  await expect(line).toBeVisible();
});

test('the SIGMET feed age shows with the layer off too', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => window.sigmetMeta && sigmetMeta.generatedAt);
  await page.evaluate(() => refreshMetUpdated('sigmet'));
  await expect(page.locator('#sigmet-cb')).not.toBeChecked();
  await expect(page.locator('#sigmet-updated')).toBeVisible();
  await expect(page.locator('#sigmet-updated')).toContainText('06:24Z');
});

// Asked with a screenshot of the map's Layers popover: "if selected from the button, I can't
// know when it was last updated". The NOTAM switch there carries the same line, under its name.
test('the Layers popover NOTAM switch says when the feed was updated', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await page.locator('#edit-col-layers').click();
  const row = page.locator('#quick-layers .ql-switch[data-for="notam-cb"]');
  await expect(row.locator('.ql-sub')).toContainText('29/11/2026 06:24Z');
  expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(44);
  // a layer with no feed time keeps its one-line row
  await expect(page.locator('#quick-layers .ql-switch[data-for="airspace-cb"] .ql-sub')).toHaveCount(0);
});

// Asked: "if the NOTAM or SIGMET/AIRMET is old, will it be noticeable in the new locations?"
// NOTAM already turned amber past notamStaleHours; the met feeds now do past metStaleHours (2 h),
// in the menu card and in the Layers popover alike.
test('an old SIGMET feed reads as a caution in the card and the popover', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, new Date(Date.now() - 5 * 3600e3).toISOString());
  await page.waitForFunction(() => window.sigmetMeta && sigmetMeta.generatedAt);
  await page.evaluate(() => refreshMetUpdated('sigmet'));
  const card = page.locator('#sigmet-updated');
  await expect(card).toHaveClass(/notam-stale/);
  await expect(card).toContainText('may be out of date');
  await page.locator('#edit-col-layers').click();
  const sub = page.locator('#quick-layers .ql-switch[data-for="sigmet-cb"] .ql-sub');
  await expect(sub).toHaveClass(/ql-stale/);
  await expect(sub).toContainText('may be out of date');
});

test('an old NOTAM feed reads as a caution in the popover too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/notam-data\/notam\.json/, (r) => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ generatedAt: new Date(Date.now() - 26 * 3600e3).toISOString(),
      notams: [{ id: 'C1/26', icao: 'LLBG', end: '', geom: null, text: 'C1 LLBG one.' }] }) }));
  await page.addInitScript(() => { try { localStorage.setItem('navaid.showNotam', '0'); } catch (e) { /* */ } });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => Array.isArray(window.notams) && notams.length === 1 && document.getElementById('edit-col-layers'));
  await page.locator('#edit-col-layers').click();
  const sub = page.locator('#quick-layers .ql-switch[data-for="notam-cb"] .ql-sub');
  await expect(sub).toHaveClass(/ql-stale/);
  await expect(sub).toContainText('may be out of date');
});
