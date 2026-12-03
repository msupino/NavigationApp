// @ts-check
// Airways from the AIP (ENR 3.1, docs/data/ats-airways.json) drawn as a map layer: each
// segment with its designator, at closer zoom its limits, conditional segments dashed and
// one-way segments arrowed. Off by default -- it is IFR furniture on a VFR planner.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof loadAirways === 'function');
}

const turnOn = (page) => page.evaluate(async () => {
  const cb = document.getElementById('airways-cb');
  cb.checked = true;
  cb.dispatchEvent(new Event('change', { bubbles: true }));
  await loadAirways();
});

// Every string the overlay draws in one frame at this view.
const textsAt = (page, lat, lng, zoom) => page.evaluate(([la, lo, z]) => {
  map.setView([la, lo], z, { animate: false });
  const seen = [];
  const orig = octx.fillText;
  octx.fillText = function (t, ...rest) { seen.push(String(t)); return orig.call(this, t, ...rest); };
  try { draw(); } finally { octx.fillText = orig; }
  return seen;
}, [lat, lng, zoom]);

test('off by default', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#airways-cb')).not.toBeChecked();
  expect(await page.evaluate(() => window.showAirways)).toBe(false);
});

test('turning it on loads the airways and remembers the choice', async ({ page }) => {
  await boot(page);
  await turnOn(page);
  const r = await page.evaluate(() => ({
    n: airways.segments.length, nat: !!airways.points.NAT, adlod: !!airways.points.ADLOD,
    stored: localStorage.getItem('navaid.showAirways'),
  }));
  expect(r.n).toBeGreaterThan(30);
  expect(r.nat).toBe(true);           // a VOR only ENR 3.1 prints (extraPoints)
  expect(r.adlod).toBe(true);         // a point from the ATS graph
  expect(r.stored).toBe('1');
});

test('designators show from zoom 8, limits from zoom 10', async ({ page }) => {
  await boot(page);
  await turnOn(page);
  expect(await textsAt(page, 32.17, 35.11, 9)).toContain('J10');
  const z10 = await textsAt(page, 32.17, 35.11, 10);
  expect(z10.some(t => t.includes('6000') && t.includes('FL370'))).toBe(true);
  expect(await textsAt(page, 32.17, 35.11, 7)).not.toContain('J10');
});

test('a one-way airway is arrowed in its direction of flight', async ({ page }) => {
  await boot(page);
  await turnOn(page);
  const arrows = await page.evaluate(() => {
    map.setView([32.45, 34.6], 9, { animate: false });
    draw();
    return window._airwayArrows;
  });
  expect(arrows).toContainEqual({ route: 'H11', from: 'NAT', to: 'DAFNA' });
});

test('a failed load leaves the map working and says so', async ({ page }) => {
  await page.route('**/ats-airways.json**', r => r.abort());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await boot(page);
  const r = await page.evaluate(async () => {
    const cb = document.getElementById('airways-cb');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    const got = await loadAirways();
    draw();
    return { got: got.segments.length, still: airways, checked: cb.checked };
  });
  expect(r.got).toBe(0);
  expect(r.still).toBeNull();          // not "loaded and empty": the next draw retries
  expect(r.checked).toBe(true);
  expect(errors).toEqual([]);
  await expect(page.locator('.toast, #toast').filter({ hasText: /Airways unavailable/ })).toBeVisible();
});

test('the Layers popover offers it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await page.locator('#edit-col-layers').click();
  await expect(page.locator('#quick-layers .ql-switch[data-for="airways-cb"]')).toHaveCount(1);
});
