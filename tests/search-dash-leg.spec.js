// @ts-check
// A leg is written with a dash between its points: "LLOV–SIZFN" in the PRs and the route-graph
// notes, "LLOV-SIZFN" when typed. Search read that as one unknown word; it must find what
// "LLOV SIZFN" finds. A name with a dash in it still searches whole.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.addInitScript(() => {
    try {
      if (localStorage.getItem('__test_dash_init') !== '1') {
        for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
        sessionStorage.clear();
        for (const s of ['build', 'view', 'display', 'charts', 'export', 'print'])
          localStorage.setItem('navaid.sec.' + s, '1');
        localStorage.setItem('__test_dash_init', '1');
      }
    } catch (e) {}
  });
  await page.goto('?lang=en');
  await page.waitForFunction(() => typeof state !== 'undefined');
  await page.evaluate(() => loadNavWaypoints());
  await page.waitForFunction(() => Array.isArray(window.navWP) && window.navWP.length > 0);
  await page.evaluate(() => loadAirfields && loadAirfields());
  await page.waitForFunction(() => Array.isArray(window.airfields) && window.airfields.length > 0);
  await page.locator('#search-trigger').click();
  await page.locator('#wp-search').waitFor();
}

for (const typed of ['LLOV–SIZFN', 'LLOV-SIZFN', 'LLOV — SIZFN', 'llov−sizfn']) {
  test(`Enter on "${typed}" builds the same route as "LLOV SIZFN"`, async ({ page }) => {
    await boot(page);
    await page.fill('#wp-search', typed);
    await page.locator('#wp-search').press('Enter');
    await page.waitForFunction(() => state.waypoints.length === 2);
    expect(await page.evaluate(() => state.waypoints.map(w => w.name))).toEqual(['LLOV', 'SIZFN']);
  });
}

// Three points, all dashes or dashes mixed with spaces: every dash is a separator.
for (const typed of ['LLOV–SIZFN–SITIM', 'LLOV-SIZFN-SITIM', 'LLOV–SIZFN SITIM', 'LLOV - SIZFN — SITIM']) {
  test(`Enter on "${typed}" builds LLOV SIZFN SITIM`, async ({ page }) => {
    await boot(page);
    await page.fill('#wp-search', typed);
    await page.locator('#wp-search').press('Enter');
    await page.waitForFunction(() => state.waypoints.length === 3);
    expect(await page.evaluate(() => state.waypoints.map(w => w.name))).toEqual(['LLOV', 'SIZFN', 'SITIM']);
  });
}

test('the dropdown completes the point after the dash, as after a space', async ({ page }) => {
  await boot(page);
  await page.fill('#wp-search', 'LLOV–SIZF');
  const item = page.locator('.wp-search-item').filter({ hasText: 'SIZFN' }).first();
  await expect(item).toBeVisible();
  await item.click();
  // The picked code replaces the last word, and the leg reads as a route of codes.
  await expect(page.locator('#wp-search')).toHaveValue('LLOV SIZFN ');
});

test('a name that has a dash in it is still searched whole', async ({ page }) => {
  await boot(page);
  // No point in the loaded charts has a dash in its name today, so one is added: the rule is
  // "a dash inside a name stays", and a future point like "Beer-Sheba" must not be split.
  await page.evaluate(() => navWP.push({ name: 'DASHT', he: 'בית-דש', en: 'Beit-Dash', lat: 31.5, lng: 34.8 }));
  expect(await page.evaluate(() => searchQueryText('Beit-Dash'))).toBe('Beit-Dash');
  expect(await page.evaluate(() => searchQueryText('בית-דש'))).toBe('בית-דש');
  expect(await page.evaluate(() => searchQueryText('LLOV–SIZFN'))).toBe('LLOV SIZFN');
  await page.fill('#wp-search', 'Beit-Dash');
  await expect(page.locator('.wp-search-item').filter({ hasText: 'DASHT' }).first()).toBeVisible();
  await page.locator('#wp-search').press('Enter');
  // One point picked from the dropdown, not a two-word route through "Beit" and "Dash".
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => state.waypoints.length)).toBeLessThan(2);
});
