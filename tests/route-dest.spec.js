// @ts-check
// An airfield's ready-made routes, by destination: in its panel and in its right-click menu. Asked: "lets
// add a dest select to each airfield we have a source of, from the airfield inspector", "in the right click".
const { test, expect } = require('./_setup');
const { readFileSync } = require('fs');
const { join } = require('path');
const templates = JSON.parse(readFileSync(join(__dirname, '../docs/data/route-templates.json'), 'utf8')).templates;

async function boot(page, lang = 'en') {
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => Array.isArray(window.airfields) && airfields.length && typeof routeDestSelect === 'function');
}
const open = (page, code) => page.evaluate((c) => { state.selected = { type: 'airfield', index: airfields.findIndex((a) => a.name === c) }; showInspector(); }, code);

test('every airfield a route starts from offers each of them once; the others offer nothing', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => loadRouteTemplates());
  const got = await page.evaluate(() => Object.fromEntries(airfields.map((a) => [a.name, (routeTemplatesFrom(a.name) || []).map((x) => ({ id: x.template.id, label: x.label }))])));
  for (const [code, list] of Object.entries(got)) {
    expect(list.map((x) => x.id).sort(), code).toEqual(templates.filter((t) => t.waypoints[0] === code).map((t) => t.id).sort());
    expect(new Set(list.map((x) => x.label)).size, code + ' labels').toBe(list.length);      // two ways to Masada, told apart
  }
  expect(got.LLHZ.length).toBeGreaterThan(4);
});

test('picking a destination in the panel builds the route', async ({ page }) => {
  await boot(page);
  await open(page, 'LLHZ');
  await page.locator('.route-dest-row select').selectOption('llhz-llha-coastal');
  await page.waitForFunction(() => state.waypoints.length > 2);
  expect(await page.evaluate(() => state.waypoints.map((w) => w.name))).toEqual(templates.find((t) => t.id === 'llhz-llha-coastal').waypoints);
  await open(page, 'LLBO');
  await expect(page.locator('.route-dest-row')).toHaveCount(0);
});

test('a route already on the map: it asks first, and No keeps it', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.waypoints = [{ lat: 32, lng: 34.8, name: 'A' }, { lat: 32.1, lng: 34.9, name: 'B' }]; syncLegs(); window.appConfirm = async () => false; });
  await open(page, 'LLHZ');
  await page.locator('.route-dest-row select').selectOption('llhz-llha-coastal');
  await expect(page.locator('.route-dest-row select')).toHaveValue('');
  expect(await page.evaluate(() => state.waypoints.map((w) => w.name))).toEqual(['A', 'B']);
});

test('the right-click menu, in Hebrew: one dropdown, and choosing in it builds the route', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page, 'he');
  await page.evaluate(async () => { document.getElementById('boot-loading')?.remove(); await loadRouteTemplates(); map.setView([32.17944, 34.83444], 11, { animate: false }); draw(); });
  const p = await page.evaluate(() => { const q = map.latLngToContainerPoint([32.17944, 34.83444]), r = map.getContainer().getBoundingClientRect(); return [q.x + r.left, q.y + r.top]; });
  await page.mouse.click(p[0], p[1], { button: 'right' });
  await expect(page.locator('.ctx-menu .ctx-item', { hasText: 'מסלול אל' })).toHaveCount(0);      // nothing to press besides
  const sel = page.locator('.ctx-menu .route-dest-select');
  await expect(sel.locator('option')).toHaveCount(1 + templates.filter((t) => t.waypoints[0] === 'LLHZ').length);
  await sel.selectOption({ label: 'חיפה' });
  await expect(page.locator('.ctx-menu')).toHaveCount(0);
  await page.waitForFunction(() => state.waypoints.length > 2);
  expect(await page.evaluate(() => state.waypoints.at(-1).name)).toBe('LLHA');
});

// As was reported of the VOR dropdown (#3337): a name cut off in a narrow panel.
for (const lang of ['he', 'en']) {
  test(`the narrowest panel shows the longest destination whole, ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 760 });
    await boot(page, lang);
    await page.evaluate(() => loadRouteTemplates());
    await open(page, 'LLHZ');
    const r = await page.evaluate(() => {
      document.getElementById('inspector').style.width = '220px';
      const s = /** @type {HTMLSelectElement} */ (document.querySelector('.route-dest-row select')), cs = getComputedStyle(s), row = s.closest('.row').getBoundingClientRect(), b = s.getBoundingClientRect();
      const c = document.createElement('canvas').getContext('2d');
      c.font = cs.font;
      return { need: Math.max(...[...s.options].map((o) => c.measureText(o.text).width)), room: s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 16,
        inside: b.left >= row.left - 1 && b.right <= row.right + 1 };
    });
    expect(r.room).toBeGreaterThanOrEqual(r.need);
    expect(r.inside).toBe(true);
  });
}

// From the code review: the first right-click had no "Route to", and the panel was drawn again over other windows.
test('before the routes are read the dropdown is there, dimmed, and fills itself without redrawing the panel', async ({ page }) => {
  let go; const held = new Promise((r) => { go = r; });
  await page.route(/route-templates\.json/, async (r) => { await held; await r.continue(); });
  await boot(page);
  await open(page, 'LLHZ');
  const sel = page.locator('.route-dest-row select');
  await expect(sel).toBeDisabled();
  await page.evaluate(() => { document.getElementById('inspector').classList.add('hidden'); });
  go();
  await expect(sel.locator('option')).toHaveCount(1 + templates.filter((t) => t.waypoints[0] === 'LLHZ').length);
  await expect(sel).toBeEnabled();
  expect(await page.evaluate(() => document.getElementById('inspector').classList.contains('hidden'))).toBe(true);
});

test('an arrow key looks through the destinations; it does not build the first', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => loadRouteTemplates());
  await open(page, 'LLHZ');
  const sel = page.locator('.route-dest-row select');
  await sel.evaluate((s) => { s.showPicker = () => { window.__opened = (window.__opened || 0) + 1; }; });
  await sel.focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => [window.__opened, state.waypoints.length])).toEqual([1, 0]);
  await expect(sel).toHaveValue('');
});
