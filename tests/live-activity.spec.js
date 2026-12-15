// @ts-check
// The iPhone's in-flight Live Activity (lock screen + Dynamic Island): live-activity.js feeds the
// NavAidLiveActivity plugin with the watch's nav message and the route, every UPDATE_MS while a
// position shows -- watch or no watch -- and ends it when the position goes. The plugin is a
// stand-in here; the widget extension's wiring is checked in the Xcode project (CI compiles it).
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

async function boot(page, { native = true, tune = {} } = {}) {
  await page.addInitScript(({ native, tune }) => {
    window.__la = [];
    const NavAidLiveActivity = {
      async update(a) { window.__la.push(['update', JSON.parse(a.nav), JSON.parse(a.route)]); },
      async end() { window.__la.push(['end']); },
    };
    // No watch: NavAidWear says none, so the watch feed sends nothing -- the lock screen still does.
    const NavAidWear = { async nodes() { return { count: 0 }; }, async publishNav() { window.__la.push(['watch']); }, async publishRoute() {} };
    window.Capacitor = { isNativePlatform: () => native, getPlatform: () => (native ? 'ios' : 'web'),
      Plugins: native ? { NavAidLiveActivity, NavAidWear } : {} };
    window.__navaidTune = Object.assign(window.__navaidTune || {}, tune);
  }, { native, tune });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.liveActivity && NavAid.wear && typeof draw === 'function');
}

// A two-leg route and a fix 2/3 of the way along the first leg.
const fly = (page) => page.evaluate(() => {
  state.waypoints = [{ lat: 32.0, lng: 34.8, name: 'AAA' }, { lat: 32.3, lng: 34.8, name: 'BBB' }, { lat: 32.3, lng: 35.1, name: 'CCC' }];
  new Function('gpsLiveOn = true; gpsFollow = false; gpsLastGS = 100; gpsAlertLegIndex = 0; gpsOwn = { lat: 32.2, lng: 34.8, hdg: 0, t: Date.now() }')();
});
const sent = (page) => page.evaluate(() => window.__la);

test('in flight the lock screen gets the next waypoint and the route, without a watch', async ({ page }) => {
  await boot(page);
  await fly(page);
  expect(await page.evaluate(() => NavAid.liveActivity.tick(false, 1e12))).toBe('sent');
  const [kind, nav, route] = (await sent(page)).find(c => c[0] === 'update');
  expect(kind).toBe('update');
  expect(nav.fix).toBe(true);
  expect(nav.next.name).toBe('BBB');
  expect(nav.next.distNm).toBeCloseTo(6, 0);
  expect(route.pts).toEqual([[32, 34.8], [32.3, 34.8], [32.3, 35.1]]);
  expect((await sent(page)).some(c => c[0] === 'watch')).toBe(false);
});

test('updates at most every UPDATE_MS, and ends when the position goes', async ({ page }) => {
  await boot(page);
  await fly(page);
  const r = await page.evaluate(async () => {
    const t = 1e12, la = NavAid.liveActivity, out = [];
    out.push(await la.tick(false, t));
    out.push(await la.tick(false, t + 1000));
    out.push(await la.tick(false, t + la.UPDATE_MS));
    new Function('gpsLiveOn = false; gpsOwn = null')();
    out.push(await la.tick(true, t + la.UPDATE_MS + 10));
    out.push(await la.tick(true, t + la.UPDATE_MS + 20));
    return out;
  });
  expect(r).toEqual(['sent', 'wait', 'sent', 'ended', 'idle']);
  expect((await sent(page)).map(c => c[0])).toEqual(['update', 'update', 'end']);
});

test('the position fix drives it (through the watch feed\'s hook)', async ({ page }) => {
  await boot(page);
  await fly(page);
  await page.evaluate(() => NavAid.wear.publish(true));
  await expect.poll(() => sent(page).then(s => s.filter(c => c[0] === 'update').length)).toBe(1);
});

test('the gist switch turns it off', async ({ page }) => {
  await boot(page, { tune: { featureLiveActivity: false } });
  await fly(page);
  expect(await page.evaluate(() => NavAid.liveActivity.tick(false, 1e12))).toBe('idle');
});

test('web build: no plugin, nothing sent', async ({ page }) => {
  await boot(page, { native: false });
  await fly(page);
  expect(await page.evaluate(() => NavAid.liveActivity.tick(false, 1e12))).toBe('none');
});

test('the widget extension is embedded in the iOS app, with the Live Activity and its plugin', () => {
  const p = read('mobile/ios/App/App.xcodeproj/project.pbxproj');
  expect(p).toMatch(/name = NavAidWidgets;/);
  expect(p).toMatch(/productType = "com\.apple\.product-type\.app-extension";/);
  expect(p).toMatch(/PRODUCT_BUNDLE_IDENTIFIER = org\.supino\.navaid\.widgets;/);
  expect(p).toMatch(/dstSubfolderSpec = 13;/);                                   // PlugIns
  expect(p).toMatch(/NavAidWidgets\.appex in Embed Foundation Extensions/);
  // The attributes are compiled into both the app and the extension.
  expect((p.match(/NavAidActivityAttributes\.swift in Sources \*\/,/g) || []).length).toBe(2);
  // One version everywhere, as the TestFlight build sets it.
  expect(new Set([...p.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(m => m[1])).size).toBe(1);
  expect(read('mobile/ios/App/NavAidWidgets/Info.plist')).toContain('com.apple.widgetkit-extension');
  expect(read('mobile/ios/App/App/Info.plist')).toMatch(/<key>NSSupportsLiveActivities<\/key>\s*<true\/>/);
  const d = read('mobile/ios/App/App/AppDelegate.swift');
  expect(d).toMatch(/jsName = "NavAidLiveActivity"/);
  for (const m of ['update', 'end', 'available']) expect(d).toContain(`CAPPluginMethod(name: "${m}"`);
  expect(d).toMatch(/registerPluginInstance\(NavAidLiveActivityPlugin\(\)\)/);
  expect(read('mobile/ios/App/NavAidWidgets/NavAidWidgetsBundle.swift')).toContain('NavAidLiveActivity()');
});
