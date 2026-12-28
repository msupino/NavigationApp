// @ts-check
// A frequency change can be added at ANY route point, not only a named chart point (asked
// 2026-12-22: "add option for freq change of any point, not just vfr point"). A point the pilot
// placed has a sequence name (WP 2 / נק׳ 2) that renumbers as the route changes, so the callout
// links to an id saved on the point (ccId) and follows it when it moves, is renumbered, or the
// route is saved, reloaded or shared.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem('navaid.showFreqChanges', '1'));
  await page.goto('?lang=en');
  await page.waitForFunction(() => {
    const b = document.getElementById('boot-loading');
    return typeof setMode === 'function' && typeof state !== 'undefined' &&
      (!b || b.hidden || getComputedStyle(b).display === 'none');
  }, null, { timeout: 30000 });
}

// Three points in the open, well away from any chart point, so none takes a chart name.
async function openPointRoute(page) {
  await page.evaluate(() => {
    const c = map.getCenter();
    state.waypoints = [
      { lat: c.lat + 0.0, lng: c.lng - 0.6, name: 'WP 1', _defaultWpName: 1 },
      { lat: c.lat + 0.05, lng: c.lng - 0.55, name: 'WP 2', _defaultWpName: 1 },
      { lat: c.lat + 0.1, lng: c.lng - 0.5, name: 'WP 3', _defaultWpName: 1 },
    ];
    state.legs = [];
    state.notes = [];
    syncLegs();
    draw();
  });
}

async function addFreqChangeAt(page, index) {
  await page.evaluate(i => { state.selected = { type: 'wp', index: i }; showInspector(); }, index);
  const add = page.locator('#inspector .add-freq-change-btn');
  await expect(add).toBeVisible();
  await expect(add).toBeEnabled();
  await add.click();
}

const linked = page => page.evaluate(() => {
  const n = state.notes.find(x => x && x.cc);
  return n ? { cc: n.cc, wp: commCalloutWaypointIndex(n), ids: state.waypoints.map(w => w.ccId || '') } : null;
});

test('an unnamed point offers Add freq change and gets its own callout', async ({ page }) => {
  await boot(page);
  await openPointRoute(page);
  await addFreqChangeAt(page, 1);
  const l = await linked(page);
  expect(l).not.toBeNull();
  expect(l.cc).toMatch(/^@[a-z0-9]{1,12}$/);
  expect(l.ids[1]).toBe(l.cc);
  expect(l.wp).toBe(1);
  // The callout reads as a frequency change, never the internal id.
  const name = await page.evaluate(() => state.notes.find(x => x && x.cc).freqName);
  expect(name).not.toContain('@');
  // ...and it is drawn: an arrow from the point to its label.
  const drawn = await page.evaluate(() => {
    const n = state.notes.find(x => x && x.cc);
    const t = commCalloutTarget(n);
    return { target: t === state.waypoints[1], geom: !!commCalloutGeom(n) };
  });
  expect(drawn).toEqual({ target: true, geom: true });
});

test('the callout follows its point when it moves and when the route renumbers', async ({ page }) => {
  await boot(page);
  await openPointRoute(page);
  await addFreqChangeAt(page, 1);
  const before = await linked(page);
  await page.evaluate(() => {
    const w = state.waypoints[1];
    w.lat += 0.2; w.lng += 0.2;
    // A point inserted ahead renumbers WP 2 to WP 3.
    state.waypoints.splice(1, 0, { lat: w.lat - 0.3, lng: w.lng - 0.3, name: 'WP 2', _defaultWpName: 1 });
    state.legs.splice(1, 0, newLeg());
    syncLegs();
    draw();
  });
  const after = await linked(page);
  expect(after).not.toBeNull();
  expect(after.cc).toBe(before.cc);
  expect(after.wp).toBe(2);
});

test('the link survives save and reload', async ({ page }) => {
  await boot(page);
  await openPointRoute(page);
  await addFreqChangeAt(page, 2);
  const before = await linked(page);
  await page.evaluate(() => persist());
  await page.reload();
  await page.waitForFunction(() => typeof state !== 'undefined' && Array.isArray(state.waypoints) && state.waypoints.length === 3);
  await page.waitForTimeout(500);
  const after = await linked(page);
  expect(after).not.toBeNull();
  expect(after.cc).toBe(before.cc);
  expect(after.wp).toBe(2);
});

test('a shared link carries it to the receiver', async ({ page }) => {
  await boot(page);
  await openPointRoute(page);
  await addFreqChangeAt(page, 1);
  await page.evaluate(() => { const n = state.notes.find(x => x && x.cc); n.freqName = 'TEL AVIV'; n.freq = '120.5'; });
  const url = await page.evaluate(() => buildShareUrl().url);
  const back = await page.evaluate(u => {
    const r = decodeShareUrl(new URL(u).search);
    const fn = r.freqNotes[0];
    return { fn, idx: r.waypoints.findIndex(w => w.ccId && w.ccId === fn.cc) };
  }, url);
  expect(back.fn.cc).toMatch(/^@/);
  expect(back.idx).toBe(1);
  expect(back.fn.freq).toBe('120.5');
});

test('a malformed point id is refused by the route check', async ({ page }) => {
  await boot(page);
  const errs = await page.evaluate(() => validateRoute({
    waypoints: [{ lat: 32, lng: 35, name: 'A', ccId: 'not an id' }, { lat: 32.1, lng: 35.1, name: 'B' }],
    legs: [{}], notes: [],
  }));
  expect(String(errs)).toMatch(/ccId/);
});

test('Z adds one at a selected unnamed point too', async ({ page }) => {
  await boot(page);
  await openPointRoute(page);
  await page.evaluate(() => { state.selected = { type: 'wp', index: 1 }; showInspector(); document.activeElement && document.activeElement.blur(); });
  await page.keyboard.press('z');
  const l = await linked(page);
  expect(l).not.toBeNull();
  expect(l.wp).toBe(1);
  expect(l.ids[1]).toBe(l.cc);
});
