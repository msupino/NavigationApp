// @ts-check
// The watch companion's feed (wear.js): on each fix the Android app hands the live navigation
// picture to the NavAidWear native plugin, which puts it on the Wear OS Data Layer for the watch
// app (mobile/android/wear). The plugin here is a stand-in that records what it was given.
const { test, expect } = require('./_setup');

async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    window.__wear = { nav: [], route: [], clear: 0 };
    const W = {
      publishNav: async (a) => { window.__wear.nav.push(JSON.parse(a.json)); return { ok: true }; },
      publishRoute: async (a) => { window.__wear.route.push(JSON.parse(a.json)); return { ok: true }; },
      clear: async () => { window.__wear.clear++; },
    };
    window.Capacitor = { isNativePlatform: () => !!o.native, getPlatform: () => (o.native ? 'android' : 'web'),
      Plugins: o.noPlugin ? {} : { NavAidWear: W } };
    if (o.tune) window.__navaidTune = Object.assign(window.__navaidTune || {}, o.tune);
  }, opts);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.wear && typeof onLivePosition === 'function');
}

// A three-point route LLHZ -> mid -> LLBG-ish, and the aircraft on the first leg, heading east.
async function flyFirstLeg(page) {
  await page.evaluate(() => {
    state.waypoints = [
      { lat: 32.18, lng: 34.83, name: 'LLHZ' },
      { lat: 32.18, lng: 35.00, name: 'MID' },
      { lat: 32.00, lng: 34.88, name: 'LLBG' },
    ];
    if (typeof recalc === 'function') recalc();
    new Function('gpsAlertLegIndex = 0; gpsLastGS = 100; gpsLastAlt = 2500')();
    new Function('gpsOwn = { lat: 32.18, lng: 34.90, hdg: 90, t: Date.now() }')();
    NavAid.wear.publish(true);
  });
}
const wear = (page) => page.evaluate(() => window.__wear);

test('each fix sends the next waypoint, its bearing and distance, ETE, GS and altitude', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  const w = await wear(page);
  expect(w.nav.length).toBe(1);
  const n = w.nav[0];
  expect(n.v).toBe(1);
  expect(n.fix).toBe(true);
  expect(n.next.name).toBe('MID');
  // 0.10 deg of longitude east at 32.18N: ~5.08 NM, bearing ~090 true.
  expect(n.next.distNm).toBeGreaterThan(4.9);
  expect(n.next.distNm).toBeLessThan(5.3);
  expect(Math.abs(n.next.brgTrue - 90)).toBeLessThan(1);
  // ETE at 100 kt: ~3 minutes.
  expect(n.next.eteSec).toBeGreaterThan(170);
  expect(n.next.eteSec).toBeLessThan(195);
  expect(n.gs).toBe(100);
  expect(n.alt).toBe(2500);
  expect(n.dest.name).toBe('LLBG');
  expect(n.dest.distNm).toBeGreaterThan(n.next.distNm);
  expect(Number.isFinite(n.magVar)).toBe(true);
});

test('the route goes once, and again only when it changes', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => NavAid.wear.publish(true));
  let w = await wear(page);
  expect(w.route.length).toBe(1);
  expect(w.route[0].pts.map(p => p[2])).toEqual(['LLHZ', 'MID', 'LLBG']);
  await page.evaluate(() => { state.waypoints.push({ lat: 31.9, lng: 34.8, name: 'END' }); NavAid.wear.publish(true); });
  w = await wear(page);
  expect(w.route.length).toBe(2);
  expect(w.route[1].pts.length).toBe(4);
});

test('fixes faster than once a second are not all sent', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => { for (let i = 0; i < 5; i++) NavAid.wear.publish(); });
  expect((await wear(page)).nav.length).toBe(1);
});

test('without a position the watch is told there is no fix', async ({ page }) => {
  await boot(page, { native: true });
  await page.evaluate(() => { new Function('gpsOwn = null')(); NavAid.wear.publish(true); });
  const n = (await wear(page)).nav[0];
  expect(n.fix).toBe(false);
});

test('past the last waypoint there is no next waypoint, and nothing breaks', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => { new Function('gpsAlertLegIndex = 5')(); NavAid.wear.publish(true); });
  const n = (await wear(page)).nav.at(-1);
  expect(n.fix).toBe(true);
  expect(n.next).toBe(null);
});

test('a browser, an APK without the plugin, or the switch off: nothing is sent', async ({ page }) => {
  await boot(page, { native: false });
  await flyFirstLeg(page);
  expect((await wear(page)).nav.length).toBe(0);
});

test('switched off by the gist: nothing is sent', async ({ page }) => {
  await boot(page, { native: true, tune: { featureWear: false } });
  await flyFirstLeg(page);
  expect((await wear(page)).nav.length).toBe(0);
});

test('a live fix reaches the watch through the normal position path', async ({ page }) => {
  await boot(page, { native: true });
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'A' }, { lat: 32.18, lng: 35.0, name: 'B' }];
    new Function('gpsLiveOn = true; gpsFollow = false')();
    onLivePosition({ coords: { latitude: 32.18, longitude: 34.9, accuracy: 5, speed: 50, heading: 90, altitude: 600 }, timestamp: Date.now() });
  });
  await expect.poll(async () => (await wear(page)).nav.length).toBeGreaterThan(0);
  expect((await wear(page)).nav.at(-1).next.name).toBe('B');
});
