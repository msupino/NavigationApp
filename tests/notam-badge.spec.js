// @ts-check
// #3235: the app icon counts unread NOTAMs on the loaded route; reading the list clears them.
const { test, expect } = require('./_setup');

async function boot(page, { perm = 'granted', native = true, tune = {} } = {}) {
  await page.addInitScript(({ perm, native, tune }) => {
    window.__badge = [];
    const Badge = {
      async checkPermissions() { window.__badge.push('check'); return { display: perm }; },
      async requestPermissions() { window.__badge.push('REQUEST'); return { display: perm }; },
      async set({ count }) { window.__badge.push('set ' + count); },
      async clear() { window.__badge.push('clear'); },
    };
    window.Capacitor = { isNativePlatform: () => native, getPlatform: () => (native ? 'ios' : 'web'), Plugins: native ? { Badge } : {} };
    window.__navaidTune = Object.assign(window.__navaidTune || {}, tune);
    // Something read before, so new ones count (a first run marks nothing new).
    localStorage.setItem('navaid.notamSeen', JSON.stringify({ OLD1: Date.now() }));
  }, { perm, native, tune });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.notamBadge && typeof notamSeenMark === 'function' && typeof draw === 'function');
  await page.evaluate(() => {
    const iso = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    window.notams = [
      { id: 'A1', icao: 'LLHZ', start: iso(-1), end: iso(5), text: 'RWY CLSD' },   // at the departure field
      { id: 'A2', icao: 'LLER', start: iso(-1), end: iso(5), text: 'far away' },   // not on the route
      { id: 'OLD1', icao: 'LLHZ', start: iso(-1), end: iso(5), text: 'read' },     // already read
      { id: 'A3', icao: 'LLHZ', start: iso(10), end: iso(12), text: 'later' },     // not in force yet
    ];
    // eslint-disable-next-line no-global-assign
    notams = window.notams;
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' }, { lat: 32.0, lng: 34.88, name: 'LLBG' }];
    syncLegs();
  });
}
const log = (page) => page.evaluate(() => window.__badge);

test('the icon counts the unread NOTAMs on the route, and clears once they are read', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => NavAid.notamBadge.count())).toBe(1);
  await page.evaluate(() => NavAid.notamBadge.refresh());
  expect(await log(page)).toEqual(['check', 'set 1']);
  await page.evaluate(() => { notamSeenMark(['A1']); return NavAid.notamBadge.refresh(); });
  expect(await log(page)).toEqual(['check', 'set 1', 'clear']);
});

test('no route: no badge', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.waypoints = []; syncLegs(); });
  expect(await page.evaluate(() => NavAid.notamBadge.count())).toBe(0);
});

test('never asks for a permission; without one there is no badge', async ({ page }) => {
  await boot(page, { perm: 'prompt' });
  await page.evaluate(() => NavAid.notamBadge.refresh());
  expect(await log(page)).toEqual(['check']);
});

test('the gist switch off clears it; the web build does nothing', async ({ page }) => {
  await boot(page, { tune: { featureNotamBadge: false } });
  await page.evaluate(() => NavAid.notamBadge.refresh());
  expect(await log(page)).toEqual(['check', 'clear']);
});

test('web build: nothing', async ({ page }) => {
  await boot(page, { native: false });
  expect(await page.evaluate(() => NavAid.notamBadge.refresh())).toBeNull();
});
