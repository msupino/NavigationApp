// @ts-check
// Adding a waypoint used to open its panel over the chart on any screen wider than a phone. That
// is now a setting (Settings: "Open the panel after adding a point"), OFF by default on every
// device: the answer to "put a point here" is the point on the map. It covers every way of
// adding one -- a tap in add mode, inserting a point on a leg, and the panel's "Add to route".
const { test, expect } = require('./_setup');

test.use({ viewport: { width: 1280, height: 800 } });

async function boot(page, stored) {
  await page.addInitScript((v) => {
    try {
      if (sessionStorage.getItem('__ioa') !== '1') {
        localStorage.removeItem('navaid.inspectorOnAdd');
        if (v !== null) localStorage.setItem('navaid.inspectorOnAdd', v);
        sessionStorage.setItem('__ioa', '1');
      }
    } catch (e) { /* */ }
  }, stored === undefined ? null : stored);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof setMode === 'function'
    && Array.isArray(window.airfields) && window.airfields.length > 0);
  await page.evaluate(() => {
    state.waypoints = [];
    state.legs = [];
    state.selected = null;
    syncLegs();
    map.setView([32.4, 35.0], 10, { animate: false });
    draw();
  });
}

const open = (page) => page.evaluate(() => !document.getElementById('inspector').classList.contains('hidden'));

async function tapAdd(page, lat, lng) {
  await page.evaluate(([lat, lng]) => {
    const cp = map.latLngToContainerPoint([lat, lng]);
    map.fire('click', { latlng: L.latLng(lat, lng), containerPoint: cp,
      layerPoint: map.containerPointToLayerPoint(cp), originalEvent: new MouseEvent('click') });
  }, [lat, lng]);
}

test('off by default: a tap in add mode places the point and leaves the chart clear', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => setMode('add'));
  await tapAdd(page, 32.30, 34.95);
  await tapAdd(page, 32.50, 35.10);
  expect(await page.evaluate(() => state.waypoints.length)).toBe(2);
  expect(await open(page)).toBe(false);
});

test('off by default: inserting a point on a leg leaves the chart clear', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.waypoints = [{ name: 'A', lat: 32.3, lng: 34.95 }, { name: 'B', lat: 32.5, lng: 35.1 }];
    syncLegs(); draw();
    splitLegAt(0, { lat: 32.4, lng: 35.02 });
  });
  expect(await page.evaluate(() => state.waypoints.length)).toBe(3);
  expect(await open(page)).toBe(false);
});

test('switched on: a tap in add mode opens the new point\'s panel', async ({ page }) => {
  await boot(page, '1');
  await page.evaluate(() => setMode('add'));
  await tapAdd(page, 32.30, 34.95);
  expect(await open(page)).toBe(true);
  expect(await page.evaluate(() => state.selected && state.selected.index)).toBe(0);
});

test('switched on: inserting a point on a leg opens its panel', async ({ page }) => {
  await boot(page, '1');
  await page.evaluate(() => {
    state.waypoints = [{ name: 'A', lat: 32.3, lng: 34.95 }, { name: 'B', lat: 32.5, lng: 35.1 }];
    syncLegs(); draw();
    splitLegAt(0, { lat: 32.4, lng: 35.02 });
  });
  expect(await open(page)).toBe(true);
});

test('the setting is a checkbox in Settings, off, and remembered on this device', async ({ page }) => {
  await boot(page);
  const cb = page.locator('#insp-on-add-cb');
  await expect(cb).toHaveCount(1);
  expect(await cb.evaluate(el => el.checked)).toBe(false);
  await cb.evaluate(el => { el.checked = true; el.dispatchEvent(new Event('change')); });
  expect(await page.evaluate(() => localStorage.getItem('navaid.inspectorOnAdd'))).toBe('1');
  expect(await page.evaluate(() => inspectorOnAddOn())).toBe(true);
  // A label in both languages.
  expect(await page.evaluate(() => S.tbInspectorOnAdd)).toBeTruthy();
});
