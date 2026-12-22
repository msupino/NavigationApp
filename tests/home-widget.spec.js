// @ts-check
// Home-screen widgets (#3226). The installed app hands a small snapshot to the native widget
// (iOS WidgetKit, Android app widget) through the HomeWidget plugin whenever it runs:
//   home  -- the pilot's home base (Pilot info): open or closed now by the airfield-hours rules,
//            when that changes, the METAR wind and ceiling and whether it is below the watch
//            minima, and its new NOTAMs;
//   route -- the loaded route's title, the planned departure, and its new NOTAMs;
//   at    -- when it was made, so the widget can say how old it is.
// The widget draws it; it never runs app code. A browser has no plugin: nothing is sent.
const { test, expect } = require('./_setup');

async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    window.__widget = [];
    if (o.native) {
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android',
        Plugins: { HomeWidget: { update: async (a) => { window.__widget.push(JSON.parse(a.json)); return {}; } },
          NavAidWear: o.noWatch ? undefined : {
            publishHome: async (a) => { (window.__watch = window.__watch || []).push(JSON.parse(a.json)); return {}; } } } };
    }
    try {
      localStorage.removeItem('navaid.pilot.homeBase');
      if (o.home) localStorage.setItem('navaid.pilot.homeBase', o.home);
    } catch (e) { /* */ }
  }, opts);
  await page.goto('?lang=' + (opts.lang || 'en') + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.homeWidget && typeof persist === 'function' &&
    Array.isArray(window.airfields) && window.airfields.length > 0);
  // A METAR for the home base, as the weather file carries it (true wind, kt, km, clouds).
  await page.evaluate(() => {
    window.loadWxFile = async () => ({ t: Date.now(), stations: {
      LLHZ: { metar: { wdir: 275, wspd: 12, wgst: 20, visib: '10', clouds: [{ cover: 'BKN', base: 1200 }],
        obsTime: Math.floor(Date.now() / 1000) - 600 } } } });
  });
}
const last = (page) => page.evaluate(() => window.__widget.at(-1));

test('the snapshot: home base hours, wind and ceiling, the route and its departure', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => {
    state.waypoints = [{ name: 'LLHZ', lat: 32.18, lng: 34.83 }, { name: 'LLIB', lat: 32.98, lng: 35.57 }];
    syncLegs(); persist();
    const n = new Date(); const d = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
    etdWrite(d, '23:45');
  });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const s = await last(page);
  const want = await page.evaluate(() => {
    const af = airfields.find(a => a.name === 'LLHZ');
    const st = NavAid.airfieldHours.status('LLHZ', af, new Date(), k => airfields.find(a => a.name === k) || null);
    return { state: st && st.state, until: (st && st.until) || null, opens: (st && st.opens) || null, name: af.en };
  });
  expect(s.v).toBe(1);
  expect(Math.abs(s.at - Date.now())).toBeLessThan(60e3);
  expect(s.lang).toBe('en');
  expect(s.home).toMatchObject({ icao: 'LLHZ', name: want.name, state: want.state, until: want.until, opens: want.opens });
  // The wind in magnetic, as the rest of the app shows it; BKN012 is below the 1500 ft minimum.
  expect(s.home.wind).toMatchObject({ kt: 12, gust: 20 });
  expect(Number.isFinite(s.home.wind.dir)).toBe(true);
  expect(s.home.ceilFt).toBe(1200);
  expect(s.home.below).toBe(true);
  expect(s.route).toMatchObject({ title: 'LLHZ → LLIB', etd: '23:45' });
  expect(typeof s.route.notams).toBe('number');
});

test('new NOTAMs at the home base and on the route are counted; read ones are not', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => {
    const now = Date.now(), iso = (ms) => new Date(ms).toISOString();
    window.notams = [
      { id: 'H1/26', icao: 'LLHZ', text: 'RWY CLSD', start: iso(now - 3600e3), end: iso(now + 3600e3) },
      { id: 'H2/26', icao: 'LLHZ', text: 'TWY CLSD', start: iso(now - 3600e3), end: iso(now + 3600e3) },
      { id: 'B1/26', icao: 'LLIB', text: 'X', start: iso(now - 3600e3), end: iso(now + 3600e3) },
    ];
    localStorage.setItem('navaid.notamSeen', JSON.stringify({ 'H2/26': Date.now(), 'Z9/26': Date.now() }));
    state.waypoints = [{ name: 'LLHZ', lat: 32.18, lng: 34.83 }, { name: 'LLIB', lat: 32.98, lng: 35.57 }];
    syncLegs(); persist();
  });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const s = await last(page);
  expect(s.home.notams).toBe(1);        // H1 new, H2 read
  expect(s.route.notams).toBe(2);       // H1 at the departure field, B1 at the destination
});

test('no home base and no route: the widget is told so, to point at Pilot info', async ({ page }) => {
  await boot(page, { native: true });
  await page.evaluate(() => { state.waypoints = []; syncLegs(); persist(); });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const s = await last(page);
  expect(s.home).toBeNull();
  expect(s.route).toBeNull();
});

test('only a change is sent, except the forced refresh', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const n = await page.evaluate(() => window.__widget.length);
  await page.evaluate(() => NavAid.homeWidget.sync());
  expect(await page.evaluate(() => window.__widget.length)).toBe(n);
  await page.evaluate(() => { localStorage.setItem('navaid.pilot.homeBase', 'LLBG'); return NavAid.homeWidget.sync(); });
  expect(await page.evaluate(() => window.__widget.length)).toBe(n + 1);
  expect((await last(page)).home.icao).toBe('LLBG');
});

test('Hebrew: the snapshot carries the language and the Hebrew field name', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ', lang: 'he' });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const s = await last(page);
  const he = await page.evaluate(() => airfields.find(a => a.name === 'LLHZ').he);
  expect(s.lang).toBe('he');
  expect(s.home.name).toBe(he);
});

test('in a browser nothing is sent and nothing breaks', async ({ page }) => {
  await boot(page, { home: 'LLHZ' });
  const r = await page.evaluate(async () => { await NavAid.homeWidget.sync(true); return window.__widget.length; });
  expect(r).toBe(0);
});

// The native halves, wired the same way on both platforms: the plugin the page calls
// ("HomeWidget"), the widget it feeds, and (iOS) the App Group both the app and the widget read.
test('the native widgets are wired: plugin name, widget, App Group, receiver', async () => {
  const fs = require('fs');
  const path = require('path');
  const r = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const and = 'mobile/android/app/src/main/';
  expect(r(and + 'java/org/supino/navaid/HomeWidgetPlugin.java')).toContain('@CapacitorPlugin(name = "HomeWidget")');
  expect(r(and + 'java/org/supino/navaid/MainActivity.java')).toContain('registerPlugin(HomeWidgetPlugin.class)');
  const man = r(and + 'AndroidManifest.xml');
  expect(man).toContain('android:name=".HomeWidgetProvider"');
  expect(man).toContain('@xml/home_widget_info');
  const ios = 'mobile/ios/App/';
  const app = r(ios + 'App/AppDelegate.swift');
  expect(app).toContain('public let jsName = "HomeWidget"');
  expect(app).toContain('registerPluginInstance(NavAidHomeWidgetPlugin())');
  expect(r(ios + 'NavAidWidgets/NavAidWidgetsBundle.swift')).toMatch(/NavAidLiveActivity\(\)\s*\n\s*NavAidHomeWidget\(\)/);
  const group = 'group.org.supino.navaid';
  expect(r(ios + 'Shared/HomeWidgetModel.swift')).toContain(`"${group}"`);
  for (const e of ['App/App.entitlements', 'NavAidWidgets/NavAidWidgets.entitlements']) {
    expect(r(ios + e)).toContain('com.apple.security.application-groups');
    expect(r(ios + e)).toContain(group);
  }
  const pbx = r(ios + 'App.xcodeproj/project.pbxproj');
  // The shared model compiles into both the app and the widget extension.
  expect((pbx.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g) || []).length).toBe(2);
  expect((pbx.match(/CODE_SIGN_ENTITLEMENTS = NavAidWidgets\/NavAidWidgets\.entitlements;/g) || []).length).toBe(2);
  // The app runs on iOS 15; WidgetKit (the plugin's reload) is linked weak, in Debug and Release.
  expect((pbx.match(/"-weak_framework",\s*WidgetKit,/g) || []).length).toBe(2);
});

test('widget: Hebrew lines isolate Latin and number runs on both platforms (else "1800 ft" reads "ft 1800")', () => {
  const fs = require('fs');
  const path = require('path');
  const r = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const swift = r('mobile/ios/App/Shared/HomeWidgetModel.swift');
  const java = r('mobile/android/app/src/main/java/org/supino/navaid/HomeWidgetText.java');
  expect(swift).toContain('"\\u{2066}" + x + "\\u{2069}"');
  expect(swift).toContain('"\\u{200F}" + $0');
  expect(java).toContain('"\\u2066" + s + "\\u2069"');
  expect(java).toContain('"\\u200F" + s');
  // Every line goes through it: wind/ceiling, times, the route and the NOTAM word.
  for (const src of [swift, java]) {
    expect(src).toMatch(/iso\([^;\n]*" ft"\)/);
    expect(src).toMatch(/iso\(\s*(d,\s*)?"ETD "/);
    expect(src).toMatch(/iso\(\s*(d,\s*)?"NOTAM"\)/);
  }
});

// The watch shows the same summary when there is no flight: the Wear OS tile and complication,
// the Apple Watch complication. The page hands the watch the very snapshot the widget gets.
test('the watch gets the same snapshot as the phone widget', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const [w, p] = await page.evaluate(() => [window.__watch.at(-1), window.__widget.at(-1)]);
  expect(w).toEqual(p);
  expect(w.home.icao).toBe('LLHZ');
});

test('no watch plugin: the phone widget still gets its snapshot', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ', noWatch: true });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  expect((await last(page)).home.icao).toBe('LLHZ');
});

test('the watch halves are wired: Wear OS path and tile/complication, Apple Watch complication', () => {
  const fs = require('fs');
  const path = require('path');
  const r = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const bridge = r('mobile/android/app/src/main/java/org/supino/navaid/WearBridgePlugin.java');
  expect(bridge).toContain('static final String PATH_HOME = "/navaid/home"');
  expect(bridge).toMatch(/public void publishHome\(PluginCall call\)\s*\{\s*put\(call, PATH_HOME\)/);
  const wear = 'mobile/android/wear/src/main/java/org/supino/navaid/wear/';
  expect(r(wear + 'NavRepository.kt')).toContain('const val PATH_HOME = "/navaid/home"');
  expect(r(wear + 'NavListenerService.kt')).toMatch(/NavRepository\.PATH_HOME\s*->\s*HomeStore\.save/);
  expect(r(wear + 'NavTileService.kt')).toContain('HomeStore.read(this)');
  expect(r(wear + 'NavComplicationService.kt')).toContain('HomeStore.read(this)');
  // iOS: the iPhone adds it to the watch's application context; the watch app keeps it in its
  // App Group and reloads the complication, which a watchOS widget extension draws.
  const app = r('mobile/ios/App/App/AppDelegate.swift');
  expect(app).toMatch(/@objc func publishHome\(_ call: CAPPluginCall\)[\s\S]{0,200}send\(\["home": json\]\)/);
  expect(app).toContain('CAPPluginMethod(name: "publishHome"');
  const watch = r('mobile/ios/App/NavAidWatch/NavAidWatchApp.swift');
  expect(watch).toMatch(/d\["home"\] as\? String[\s\S]{0,200}HomeWidgetStore\.write[\s\S]{0,200}reloadAllTimelines/);
  const ext = r('mobile/ios/App/NavAidWatchWidgets/NavAidWatchWidgets.swift');
  expect(ext).toContain('.accessoryRectangular');
  expect(ext).toContain('.accessoryInline');
  expect(ext).toContain('.accessoryCircular');
  expect(ext).toContain('HomeWidgetStore.read()');
  for (const f of ['NavAidWatch/NavAidWatch.entitlements', 'NavAidWatchWidgets/NavAidWatchWidgets.entitlements']) {
    expect(r('mobile/ios/App/' + f)).toContain('<string>group.org.supino.navaid</string>');
  }
  const plist = r('mobile/ios/App/NavAidWatchWidgets/Info.plist');
  expect(plist).toContain('com.apple.widgetkit-extension');
  const pbx = r('mobile/ios/App/App.xcodeproj/project.pbxproj');
  // The shared model is compiled into the app, the phone widget, the watch app and the watch widget.
  expect((pbx.match(/HomeWidgetModel\.swift in Sources \*\/,/g) || []).length).toBe(4);
  expect(pbx).toContain('PRODUCT_BUNDLE_IDENTIFIER = org.supino.navaid.watchkitapp.widgets;');
  expect(pbx).toMatch(/NavAidWatchWidgets\.appex in Embed Foundation Extensions \*\/,/);
  expect((pbx.match(/CODE_SIGN_ENTITLEMENTS = NavAidWatch\/NavAidWatch\.entitlements;/g) || []).length).toBe(2);
  expect((pbx.match(/CODE_SIGN_ENTITLEMENTS = NavAidWatchWidgets\/NavAidWatchWidgets\.entitlements;/g) || []).length).toBe(2);
  // Parity with the Pixel Watch complication: in flight the Apple Watch one shows the next
  // waypoint (NavAidWatchKit WatchFlight, tested on CI by swift test), written by the watch app.
  expect(pbx).toMatch(/D0A7C4000000000000000041 \/\* NavAidWatchKit in Frameworks \*\/,/);
  expect(watch).toMatch(/WatchFlight\.needsReload\(from: shown, to: flight\)[\s\S]{0,200}reloadAllTimelines/);
  expect(ext).toContain('entry.flight');
  expect(ext).toContain('Text(eta, style: .timer)');
  expect(r('mobile/ios/NavAidWatchKit/Tests/NavAidWatchKitTests/WatchFlightTests.swift')).toContain('testReloadsOnlyWhenWhatItShowsChanges');
  // The two watches show the same: the Apple Watch's large complication has the Pixel tile's home
  // lines (HomeGlance.lines: wind and ceiling apart, Updated last), its one-line complication the
  // Pixel long one (ICAO · status), and both are empty when there is nothing to show.
  const model = r('mobile/ios/App/Shared/HomeWidgetModel.swift');
  expect(model).toMatch(/var watchLines: \[WatchLine\]/);
  expect(model).toMatch(/watchLines[\s\S]{0,900}h\.wind[\s\S]{0,400}h\.ceilFt[\s\S]{0,500}updated/);
  expect(model).toMatch(/var inline: String \{[\s\S]{0,200}iso\(h\.icao\) \+ " · "/);
  expect(ext).toContain('t.watchLines');
  expect(ext).toMatch(/entry\.snap\.home == nil[\s\S]{0,80}Color\.clear/);
  expect(r('mobile/android/wear/src/main/java/org/supino/navaid/wear/NavComplicationService.kt')).toContain('complicationLong(g,');
  // Balanced braces: a hand-edited project that Xcode cannot open fails here, not on CI.
  expect((pbx.match(/\{/g) || []).length).toBe((pbx.match(/\}/g) || []).length);
});
