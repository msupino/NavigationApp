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
    const obsTime = Math.floor(Date.now() / 1000) - 600;
    window.loadWxFile = async () => ({ t: Date.now(), stations: {
      LLHZ: { metar: { wdir: 275, wspd: 12, wgst: 20, visib: '10', clouds: [{ cover: 'BKN', base: 1200 }],
        obsTime } } } });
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
  expect(s.home).toMatchObject({ icao: 'LLHZ', name: want.name, state: want.state, until: want.until });
  if (want.opens) expect(s.home.opens).toBe(want.opens);     // the panel names one later today only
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
  expect(w).toEqual({ ...p, others: undefined });     // the choices are the phone widget's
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
  // The corner too (#3223), offered by the NavAid complication itself and drawn in flight and at
  // home; and the distance in the rectangular one, as in the Pixel Watch's long complication.
  expect(ext).toMatch(/supportedFamilies\(\[\.accessoryRectangular[^\]]*\.accessoryCorner/);
  expect((ext.match(/case \.accessoryCorner:/g) || []).length).toBe(3);
  // One line in the small corner: "29.92" broke into "29.9" and "2".
  expect((ext.match(/\.lineLimit\(1\)\.minimumScaleFactor\(0\.5\)\s*\.widgetLabel/g) || []).length).toBe(3);
  // The list of complications shows an example, not an empty slot, before there is a home base.
  expect(ext).toContain('context.isPreview && snap.home == nil ? Self.example(now) : snap');
  expect(ext).toContain('f.distText(at:');
  expect(ext).toContain('f.redraws(from:');
  expect(r('mobile/android/wear/src/main/java/org/supino/navaid/wear/NavComplicationService.kt')).toContain('complicationDist(g)');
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

// --- With the app closed (#3226) -------------------------------------------------------------
// The phone's widget works the weather and the NOTAMs out itself. These shared cases hold the
// app's own rules, the Android widget (HomeWidgetRefreshTest.java) and the iPhone's
// (HomeWidgetRefreshTests.swift) to the same answers.
const CASES = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'mobile/testdata/home-widget-cases.json'), 'utf8'));

test('the shared weather cases are what the app itself works out', async ({ page }) => {
  await boot(page);
  const got = await page.evaluate((cases) => cases.map((c) => {
    NavAid.tuning.magVarAuto = false; NavAid.tuning.magneticVariationDeg = c.check.magVar;
    const runways = [];
    for (let i = 0; i < c.check.ends.length; i += 2) runways.push([c.check.ends[i], c.check.ends[i + 1]].map(d => String(d / 10).padStart(2, '0')).join('/'));
    const w = NavAid.watchExtras.wxOf(c.metar, { runways }, c.metar.obsTime * 1000);
    return { wind: w.kt === null ? null : { dir: w.dirMag, kt: w.kt, gust: w.gust }, ceilFt: w.ceilFt, below: w.below, qnh: NavAid.homeWidget._qnhOf(c.metar) };
  }), CASES.weather);
  CASES.weather.forEach((c, i) => expect(got[i], c.name).toEqual(c.expect));
});

test('the shared NOTAM cases are what the app itself counts as new', async ({ page }) => {
  await boot(page);
  for (const c of CASES.notams) {
    const n = await page.evaluate((c) => {
      const seen = Object.fromEntries((c.seen || []).map(id => [id, 1]));
      // An empty list of read ones is not "never read any": something else was read.
      if (c.seen) seen.OTHER = 1;
      return c.list.filter(x => notamActive(x, c.now) && notamIsNew(x, seen, Object.keys(seen).length === 0) &&
        x.icao.toUpperCase() === c.icao).length;
    }, c);
    expect(n, c.name).toBe(c.expect);
  }
});

test('the opening hours are sent for the days ahead and agree with the panel at any time', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  const r = await page.evaluate(async () => {
    await NavAid.airfieldHours.load();
    const now = Date.now();
    const t0 = performance.now();
    const h = NavAid.homeWidget.snapshot(now).home;
    const ms = performance.now() - t0;
    const af = airfields.find(a => a.name === 'LLHZ');
    const bad = [];
    for (let t = now; t < h.hoursTo; t += 37 * 60e3) {
      const st = NavAid.airfieldHours.status('LLHZ', af, new Date(t), k => airfields.find(a => a.name === k) || null);
      const want = st && (st.state === 'open' || st.state === 'closed') ? st.state : null;
      let got = null;
      for (const x of h.hours) if (x.t <= t) got = x.state;
      if (got !== want) bad.push([new Date(t).toISOString(), got, want]);
    }
    // The same picture a minute later: the hours text has not changed, so nothing is re-sent. The span
    // moves on every six hours (HOURS_AHEAD ends on such a mark), so not in the minute before one:
    // there the minute is looked at before it (the test failed at 17:59 UTC).
    const MARK = 6 * 3600e3, cross = Math.ceil(now / MARK) !== Math.ceil((now + 60e3) / MARK);
    const other = cross ? now - 60e3 : now + 60e3;
    const later = NavAid.homeWidget.snapshot(other).home;
    return { bad, ms, n: h.hours.length, span: h.hoursTo - now, first: h.hours[0].t,
      steady: JSON.stringify(later.hours) === JSON.stringify(h.hours) || later.state !== h.state };
  });
  expect(r.bad).toEqual([]);
  expect(r.first).toBe(0);
  expect(r.n).toBeGreaterThan(3);                      // three days: it opens and closes
  expect(r.span).toBeGreaterThanOrEqual(72 * 3600e3);
  expect(r.steady).toBe(true);
  expect(r.ms, 'working the hours out').toBeLessThan(400);
});

test('the snapshot carries what the widget needs to refresh itself', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => {
    notams = [{ id: 'C1/26', icao: 'LLHZ' }, { id: 'C2/26', icao: 'LLHZ' }, { id: 'C3/26', icao: 'LLBG' }];
    localStorage.setItem('navaid.notamSeen', JSON.stringify({ 'C1/26': Date.now(), 'C3/26': Date.now() }));
  });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const h = (await last(page)).home;
  expect(h.check).toMatchObject({ ends: [100, 280], minCeilFt: 1500, minVisKm: 5, maxXwKt: 15, seen: ['C1/26'] });
  expect(h.check.wxMaxAgeMin).toBeGreaterThan(0);
  expect(Number.isFinite(h.check.magVar)).toBe(true);
  expect(Math.abs(h.wxAt - (Date.now() - 600e3))).toBeLessThan(30e3);
  await page.evaluate(() => localStorage.removeItem('navaid.notamSeen'));
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  expect((await last(page)).home.check.seen).toBeNull();
});

test('both phones refresh the widget with the app closed, and only from the public feeds', () => {
  const fs = require('fs'), path = require('path');
  const r = (/** @type {string} */ p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  expect(r('mobile/android/app/src/main/res/xml/home_widget_info.xml')).toContain('android:updatePeriodMillis="1800000"');
  expect(r('mobile/android/app/src/main/AndroidManifest.xml')).toMatch(/\.HomeWidgetJob"\s+android:permission="android\.permission\.BIND_JOB_SERVICE"\s+android:exported="false"/);
  // Our own redraw never asks for a fetch: a feed that keeps failing would be asked again at once.
  const prov = r('mobile/android/app/src/main/java/org/supino/navaid/HomeWidgetProvider.java');
  expect(prov).toContain('if (mayFetch && ');
  expect(prov).toContain('i.putExtra(REDRAW_ONLY, true);');
  expect(r('mobile/ios/App/NavAidWidgets/NavAidWidgetsBundle.swift')).toContain('policy: .after(');
  const java = r('mobile/android/app/src/main/java/org/supino/navaid/HomeWidgetRefresh.java');
  const swift = r('mobile/ios/App/Shared/HomeWidgetModel.swift');
  for (const f of ['wx-data/wx.json', 'notam-data/notam.json']) for (const src of [java, swift]) {
    expect(src).toContain('https://raw.githubusercontent.com/msupino/NavigationApp/' + f);
  }
});

// Seen on a phone (1.59): "Hours not known" for Herzliya at 17:19 on a weekday. The hours file is
// read when an airfield panel opens; the widget never asked for it, and the tests here loaded it
// themselves. Nothing but the app's own sync runs here.
test('the opening hours reach the widget without opening any airfield panel', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T10:00:00Z'));      // Thursday, 12:00 in Israel
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const h = (await last(page)).home;
  expect(h).toMatchObject({ state: 'open', until: '14:00' });
  expect(h.hours.length).toBeGreaterThan(3);
});

test('the shared nearest-station cases are what the app itself picks', async ({ page }) => {
  await boot(page);
  for (const c of CASES.near) {
    expect(await page.evaluate((c) => NavAid.homeWidget._nearestCurrent(c.stations, c.near, c.maxAgeMin, c.now), c), c.name).toBe(c.expect);
  }
});

// Seen on a phone: Herzliya had a forecast only, and the widget left the weather out without a
// word. The nearest airfield's goes along in a field of its own: a widget that does not know the
// field (1.59) must never show it as Herzliya's.
test('no METAR at the home base: the nearest one is sent apart, never as the home base\'s own', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => {
    const obsTime = Math.floor(Date.now() / 1000) - 600;
    window.loadWxFile = async () => ({ t: Date.now(), stations: { LLHZ: { taf: {} },
      LLHA: { metar: { wdir: 140, wspd: 11, visib: '10+', clouds: [], obsTime } },
      LLBG: { metar: { wdir: 275, wspd: 12, visib: '2', clouds: [{ cover: 'BKN', base: 900 }], obsTime } } } });
  });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const h = (await last(page)).home;
  expect(h).toMatchObject({ wind: null, ceilFt: null, below: false, wxAt: null });
  expect(h.near).toMatchObject({ icao: 'LLBG', ceilFt: 900, wind: { kt: 12 } });
  expect(h.near).not.toHaveProperty('below');
  expect(h.check.near).toEqual(['LLBG', 'LLHA']);
});

// Asked: "add qnh to widget, and wind on home field". With no METAR there the wind is still the
// home base's own, from the airfield-wind layer's forecast, sent apart so it is shown as one.
test('no METAR at the home base: its own forecast wind and the nearest QNH are sent', async ({ page }) => {
  const asked = [];
  await page.route('**/api.open-meteo.com/**', (route) => {
    const u = new URL(route.request().url());
    asked.push(u.searchParams.get('latitude').split(',').length);
    const h0 = Math.floor(Date.now() / 3600e3) * 3600e3, time = [], sp = [], di = [], gs = [];
    for (let i = 0; i < 30; i++) { time.push(new Date(h0 + i * 3600e3).toISOString().slice(0, 16)); sp.push(12); di.push(275); gs.push(i ? 14 : 20); }
    const loc = { hourly: { time, wind_speed_10m: sp, wind_direction_10m: di, wind_gusts_10m: gs } };
    return route.fulfill({ json: Array.from({ length: asked[asked.length - 1] }, () => loc) });
  });
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => {
    const obsTime = Math.floor(Date.now() / 1000) - 600;
    window.__own = null;
    window.loadWxFile = async () => ({ t: Date.now(), stations: { LLHZ: window.__own || { taf: {} },
      LLBG: { metar: { wdir: 90, wspd: 3, altim: 1015, clouds: [], obsTime } } } });
    window.__own = null;
  });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const h = (await last(page)).home;
  expect(h).toMatchObject({ wind: null, qnh: null });
  expect(h.fc.length).toBeGreaterThan(20);
  expect(h.fc[0].slice(2)).toEqual([12, 20]);
  expect(h.fc[1].slice(2)).toEqual([12, null]);                  // 14 over 12 is no gust to report
  expect(h.near).toMatchObject({ icao: 'LLBG', qnh: 1015 });
  expect(h.check.qnhUnit).toBe('inHg');
  // Every airfield is asked for, never just this one: the request does not give the home base away.
  expect(Math.min(...asked)).toBeGreaterThan(20);
  // Its own METAR again: no forecast is sent, or asked for.
  const n = asked.length;
  await page.evaluate(() => { window.__own = { metar: { wdir: 275, wspd: 9, altim: 1016, clouds: [], obsTime: Math.floor(Date.now() / 1000) - 60 } }; });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  expect((await last(page)).home).toMatchObject({ fc: null, qnh: 1016, wind: { kt: 9 } });
  expect(asked.length).toBe(n);
});

test('the shared runway cases are what the app itself picks', async ({ page }) => {
  await boot(page);
  const picked = CASES.runway.filter((c) => c.expect);          // calm and variable are the widget's own rule
  const got = await page.evaluate((cases) => cases.map((c) => {
    NavAid.tuning.magVarAuto = false; NavAid.tuning.magneticVariationDeg = 0;
    const w = NavAid.watchExtras.wxOf({ wdir: c.wind.dir, wspd: c.wind.kt, wgst: c.wind.gust || undefined }, { runways: c.runways }, Date.now());
    return { end: w.rwy, xwKt: w.xwKt, xwSide: w.xwSide };
  }), picked);
  picked.forEach((c, i) => expect(got[i], c.name).toEqual(c.expect));
});

test('the runways and the calm limit are sent for the runway picture', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  expect((await last(page)).home.check).toMatchObject({ runways: ['10/28'], calmKt: 2 });
});

test('the refresh button fetches at once on both phones, and an offline tap ends', () => {
  const fs = require('fs'), path = require('path');
  const r = (/** @type {string} */ f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const prov = r('mobile/android/app/src/main/java/org/supino/navaid/HomeWidgetProvider.java');
  expect(prov).toContain('setOnClickPendingIntent(R.id.hw_refresh,');
  expect(prov).toContain('setScrollPosition(R.id.hw_list, 0)');     // a redraw starts at the top line
  // Whatever happens, the widget is drawn again and the broadcast let go.
  expect(prov).toMatch(/finally \{\s+redraw\(ctx\);[^\n]*\n\s+pending\.finish\(\);/);
  const ios = r('mobile/ios/App/NavAidWidgets/NavAidWidgetsBundle.swift');
  expect(ios).toContain('Button(intent: RefreshHomeWidget())');
  expect(ios).toContain('HomeProvider.refresh(force: true)');
});

// Asked: "runway closed shows preferred?" It did: the wind alone picked it.
test('the shared runway-closure cases are what the app itself reads', async ({ page }) => {
  await boot(page);
  for (const c of CASES.closures) {
    expect(await page.evaluate((c) => NavAid.homeWidget._closedEnds(c.notam, c.icao, c.runways), c), c.name).toEqual(c.expect);
  }
});

test('the shared daily hours are what the app itself reads', async ({ page }) => {
  await boot(page);
  for (const c of CASES.dailyHours) expect(await page.evaluate((c) => NavAid.runwayRules.daily(c), c), String(c.sched)).toEqual(c.expect);
  for (const c of CASES.closedByNotam.filter(x => x.closure.day)) {
    expect(await page.evaluate((c) => NavAid.runwayRules.inDay(c.closure.day, c.now), c), c.name).toBe(c.expect.status === 'Closed by NOTAM' || c.name.includes('midnight'));
  }
});

test('a runway closed by NOTAM is sent with its times, also one still to come', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => { notams = [
    { id: 'C1/26', icao: 'LLHZ', type: 'MRLC', text: 'RWY 10/28 CLSD.', start: '2027-01-02T06:00:00Z', end: '2027-01-02T09:00:00Z' },
    { id: 'C2/26', icao: 'LLHZ', type: 'OBCE', text: 'CRANE ERECTED.' }]; });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  expect((await last(page)).home.rwyClosed).toEqual([{ ends: ['10', '28'], from: Date.parse('2027-01-02T06:00:00Z'), to: Date.parse('2027-01-02T09:00:00Z'), day: null }]);
});

test('the widget gets other airfields to choose from, the watch does not', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate(() => { state.waypoints = [{ name: 'LLHZ', lat: 32.18, lng: 34.83 }, { name: 'LLIB', lat: 32.98, lng: 35.57 }]; syncLegs(); persist(); });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const s = await last(page);
  const codes = s.others.map((o) => o.icao);
  // The user's list, nearest to the home base first.
  expect(codes).toEqual(['LLBG', 'LLMG', 'LLHA', 'LLBS', 'LLMZ', 'LLIB', 'LLER']);
  await page.evaluate(() => { localStorage.setItem('navaid.pilot.homeBase', 'LLES'); return NavAid.homeWidget.sync(true); });
  expect((await last(page)).others.map((o) => o.icao).sort()).toEqual(['LLBG', 'LLBS', 'LLER', 'LLHA', 'LLHZ', 'LLIB', 'LLMG', 'LLMZ']);
  expect(codes).not.toContain('LLHZ');
  for (const o of s.others) { expect(o.check).toBeTruthy(); expect(o.hours.length).toBeGreaterThan(0); }
  expect(s.home.icao).toBe('LLHZ');
  expect(JSON.stringify(s).length).toBeLessThan(120e3);
  expect(await page.evaluate(() => 'others' in window.__watch.at(-1))).toBe(false);
});

// Reported in the evening: "widget says LLHZ is closed, not when it opens".
test('after the last closing of the day the widget still says when the field opens', async ({ page }) => {
  await boot(page, { native: true, home: 'LLHZ' });
  const r = await page.evaluate(() => {
    const at = (d, h, m = 0) => Date.UTC(2027, 0, d, h - 2, m), c = (t, opens = null) => ({ t, state: 'closed', until: null, opens });
    const open = (t) => ({ t, state: 'open', until: '14:00', opens: null }), f = NavAid.homeWidget._withOpening;
    return {
      evening: f([c(0), c(at(5, 0), '07:00'), open(at(5, 7))], at(4, 21)),
      // Friday 14:00 to Sunday 07:00: the day until it is a day away, then the time alone.
      weekend: f([c(0), open(at(3, 7))], at(1, 14)), split: at(2, 7),
      unknown: f([c(0), { t: at(5, 7), state: null, until: null, opens: null }], at(4, 21)),
      never: f([c(0)], at(4, 21)),
      shut: f([c(0), c(at(5, 0), '07:00'), open(at(5, 7))], at(4, 21), (t) => t === at(5, 7)),
    };
  });
  expect(r.evening.map((h) => [h.state, h.opens])).toEqual([['closed', '07:00'], ['closed', '07:00'], ['open', null]]);
  expect(r.weekend.map((h) => [h.t, h.opens]).slice(0, 2)).toEqual([[0, 'Sun 07:00'], [r.split, '07:00']]);
  expect(r.unknown[0].opens).toBe(null);
  expect(r.shut.map((h) => h.opens)).toEqual([null, null, null]);     // every runway closed by NOTAM then
  expect(r.never).toEqual([{ t: 0, state: 'closed', until: null, opens: null }]);
});

// Asked: "widget says there is a new notam, how can I tell which it is?"
const LINK_FEED = [
  { id: 'A1/26', icao: 'LLHZ', text: 'CRANE ERECTED' }, { id: 'A2/26', icao: 'LLHZ', text: 'TWY CLSD' },
  { id: 'A3/26', icao: 'LLBG', text: 'TWY B CLSD' }, { id: 'A4/26', icao: 'LLLL', text: 'GPS JAMMING' }];
const shownIds = (page) => page.evaluate(() => [...document.querySelectorAll('.notam-item .notam-id')].map((e) => e.textContent.split(' ')[0]));
async function linkBoot(page) {
  await boot(page, { native: true, home: 'LLHZ' });
  await page.evaluate((feed) => {
    localStorage.setItem('navaid.notamSeen', JSON.stringify({ 'A1/26': Date.now(), 'A4/26': Date.now() }));
    notamMeta = { generatedAt: '2026-12-27T00:00:00Z' };
    notams = []; window.loadNotam = async () => { notams = feed; return feed; };     // the app's copy is older than the widget's
  }, LINK_FEED);
}
test('a tap on the widget NOTAM count opens that airfield, the new one first, from a fresh feed', async ({ page }) => {
  await linkBoot(page);
  expect(await page.evaluate(() => NavAid.homeWidget.openLink('navaid://notams/LLHZ'))).toBe(true);
  expect(await shownIds(page)).toEqual(['A2/26', 'A1/26']);
  await expect(page.locator('.notam-item').first()).toHaveClass(/notam-item-new/);
  // The app is told twice when the tap starts it: one list.
  await page.evaluate(() => { window.__first = document.querySelector('.notam-modal'); return NavAid.homeWidget.openLink('navaid://notams/LLHZ'); });
  expect(await page.evaluate(() => window.__first.isConnected)).toBe(true);
  await expect(page.locator('.modal-back[data-chart-modal="notam-list"]')).toHaveCount(1);
  // Only what was displayed is read: LLBG's new one was never on the screen.
  await page.locator('.notam-modal .modal-close-x').click();
  expect(await page.evaluate(() => Object.keys(notamSeenRead()).sort())).toEqual(['A1/26', 'A2/26', 'A4/26']);
});
test('tapped again with the list still open, the new one is still marked', async ({ page }) => {
  await linkBoot(page);
  await page.evaluate(() => NavAid.homeWidget.openLink('navaid://notams/LLHZ'));
  await page.evaluate(() => { const t = Date.now(); Date.now = () => t + 5000; return NavAid.homeWidget.openLink('navaid://notams/LLHZ'); });
  await expect(page.locator('.modal-back[data-chart-modal="notam-list"]')).toHaveCount(1);
  await expect(page.locator('.notam-item').first()).toHaveClass(/notam-item-new/);
  expect((await shownIds(page))[0]).toBe('A2/26');
});
test('a slow feed fills the open list when it comes; with nothing held, no list says there are none', async ({ page }) => {
  await linkBoot(page);
  await page.evaluate((feed) => {
    const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 4000 ? 50 : ms, ...a);
    notams = [feed[0]]; window.loadNotam = () => new Promise((r) => { window.__feed = () => { notams = feed; r(feed); }; });
    window.__open = NavAid.homeWidget.openLink('navaid://notams/LLHZ');
  }, LINK_FEED);
  await expect.poll(() => shownIds(page)).toEqual(['A1/26']);
  await page.evaluate(() => window.__feed());
  await expect.poll(() => shownIds(page)).toEqual(['A2/26', 'A1/26']);
  await page.locator('.notam-modal .modal-close-x').click();
  await page.evaluate(() => { const t = Date.now(); Date.now = () => t + 5000; notams = null; NavAid.homeWidget.openLink('navaid://notams/LLHZ'); });
  await page.waitForTimeout(400);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
  await page.evaluate(() => window.__feed());
  await expect(page.locator('.notam-item')).toHaveCount(2);
});
test('a held feed with nothing at the airfield still opens that airfield, not them all', async ({ page }) => {
  await linkBoot(page);
  await page.evaluate((feed) => {
    const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 4000 ? 50 : ms, ...a);
    notams = [feed[2], feed[3]]; window.loadNotam = () => new Promise((r) => { window.__feed = () => { notams = feed; r(feed); }; });
    NavAid.homeWidget.openLink('navaid://notams/LLHZ');
  }, LINK_FEED);
  await expect(page.locator('.notam-modal')).toHaveCount(1);
  expect(await shownIds(page)).toEqual([]);
  await page.evaluate(() => window.__feed());
  await expect.poll(() => shownIds(page)).toEqual(['A2/26', 'A1/26']);
});
test('a late feed also brings its counts, and draws the map', async ({ page }) => {
  await linkBoot(page);
  await page.evaluate((feed) => {
    const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 4000 ? 50 : ms, ...a);
    notams = [feed[2]]; window.loadNotam = () => new Promise((r) => { window.__feed = () => { notams = feed; r(feed); }; });
    NavAid.homeWidget.openLink('navaid://notams/LLHZ');
  }, LINK_FEED);
  await expect(page.locator('.notam-modal')).toHaveCount(1);
  // What the pilot chose meanwhile stays.
  await page.locator('#notam-show-all').check();
  await page.locator('.notam-modal .notam-find').fill('c');
  await page.locator('.notam-modal select').first().selectOption('number');
  await page.evaluate(() => { window.__draws = 0; const d = draw; window.draw = draw = (...a) => { window.__draws++; return d(...a); }; window.__feed(); });
  await expect.poll(() => shownIds(page)).toEqual(['A1/26', 'A2/26']);
  await expect(page.locator('.notam-item').last()).toHaveClass(/notam-item-new/);
  await expect(page.locator('#notam-show-all')).toBeChecked();
  await expect(page.locator('.notam-modal .notam-find')).toHaveValue('c');
  await expect(page.locator('.notam-modal select').first()).toHaveValue('number');
  expect(await page.evaluate(() => [...document.querySelectorAll('.notam-modal option')].filter((o) => o.value === 'LLHZ' || o.value === 'LLLL').map((o) => o.textContent.match(/\((\d+)\)$/)[1]))).toEqual(['1', '2']);
  expect(await page.evaluate(() => window.__draws)).toBeGreaterThan(0);
  expect(await page.evaluate(() => Object.keys(notamSeenRead()).length)).toBe(2);      // nothing marked read by that
});
test('offline with nothing held, it says the NOTAMs are not available', async ({ page }) => {
  await linkBoot(page);
  expect(await page.evaluate(() => { window.__said = []; window.showToast = showToast = (m) => { window.__said.push(m); };
    window.loadNotam = async () => { notams = []; notamMeta = { generatedAt: null }; return []; };
    return NavAid.homeWidget.openLink('navaid://notams/LLHZ'); })).toBe(false);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
  expect(await page.evaluate(() => window.__said)).toEqual(['NOTAMs unavailable.']);
});
test('the list waits for the safety notice, and an update waits for the list', async ({ page }) => {
  // Switched off in the tests, the notice says it is done at once and again when the opening screen goes.
  await page.addInitScript(() => { window.__done = 0; window.addEventListener('navaid-disclaimer-done', () => { window.__done++; }); });
  await linkBoot(page);
  await page.waitForFunction(() => window.__done >= 2, null, { timeout: 20000 });
  await page.evaluate(() => { NavAid.disclaimerDone = false; window.__p = NavAid.homeWidget.openLink('navaid://notams/LLHZ'); });
  await page.waitForTimeout(400);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
  expect(await page.evaluate(() => NavAid.homeWidget.opening())).toBe(true);
  expect(await page.evaluate(() => { NavAid.disclaimerDone = true; window.dispatchEvent(new Event('navaid-disclaimer-done')); return window.__p; })).toBe(true);
  await expect(page.locator('.notam-item')).toHaveCount(2);
  expect(await page.evaluate(() => NavAid.homeWidget.opening())).toBe(false);
});
test('a card is a way to the map only when this chart draws it', async ({ page }) => {
  await linkBoot(page);
  const n = await page.evaluate(async (feed) => {
    window.notamMappable = notamMappable = () => true;
    const real = activeNotams; window.activeNotams = activeNotams = (o) => real(o).filter((x) => (o && o.allCharts) || x.id !== 'A2/26');
    await NavAid.homeWidget.openLink('navaid://notams/LLHZ');
    return [...document.querySelectorAll('.notam-item')].map((e) => e.classList.contains('notam-item-clickable'));
  }, LINK_FEED);
  expect(n).toEqual([false, true]);
});
test('another line tapped at once is the one that opens', async ({ page }) => {
  await linkBoot(page);
  await page.evaluate(() => { NavAid.homeWidget.openLink('navaid://notams/LLHZ'); return NavAid.homeWidget.openLink('navaid://notams/route'); });
  expect((await shownIds(page)).length).toBe(4);
  await expect(page.locator('.notam-modal')).toHaveCount(1);
});
test('one listener takes the links: ours to the list, a file to the importer', async ({ page }) => {
  await page.addInitScript(() => {
    window.__on = []; window.__read = [];
    localStorage.setItem('navaid.notamSeen', JSON.stringify({ x: 1 }));
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {
      App: { addListener: async (e, f) => { if (e === 'appUrlOpen') window.__on.push(f); return {}; }, getLaunchUrl: async () => ({ url: sessionStorage.getItem('last') || '' }) },
      Filesystem: { readFile: async (o) => { window.__read.push(o.path); throw new Error('test'); } } } };
  });
  await page.route(/notam-data\/notam\.json/, (r) => r.fulfill({ json: { generatedAt: '2026-12-27T00:00:00Z', notams: LINK_FEED } }));
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.fileOpen && NavAid.homeWidget);
  await page.evaluate(() => window.__on.forEach((f) => f({ url: 'content://files/1' })));
  expect(await page.evaluate(() => window.__read)).toEqual(['content://files/1']);
  await page.evaluate(() => { window.__on.forEach((f) => f({ url: 'navaid://notams/LLHZ' })); sessionStorage.setItem('last', 'navaid://notams/LLHZ'); });
  await expect(page.locator('.notam-item')).toHaveCount(2);
  expect(await page.evaluate(() => window.__read.length)).toBe(1);
  // iPhone: the last link opened is told as the launch link after a reload; its list was shown.
  await page.reload();
  await page.waitForFunction(() => window.NavAid && NavAid.fileOpen);
  await page.waitForTimeout(1500);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
});
test('the count and the list are about now, wherever the time slider is', async ({ page }) => {
  await linkBoot(page);
  await page.evaluate((feed) => {
    const soon = Object.assign({}, feed[1], { end: new Date(Date.now() + 3 * 3600e3).toISOString() });
    window.loadNotam = async () => { notams = [feed[0], soon]; return []; };
    window.notamViewNow = notamViewNow = () => Date.now() + 12 * 3600e3;
    return NavAid.homeWidget.openLink('navaid://notams/LLHZ');
  }, LINK_FEED);
  expect(await shownIds(page)).toEqual(['A2/26', 'A1/26']);
  expect(await page.evaluate(() => NavAid.homeWidget.snapshot().home.notams)).toBe(1);
});
test('the link that started the app is followed until its list was shown, then not after a reload', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('navaid.notamSeen', JSON.stringify({ x: Date.now() }));
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: async () => ({}), getLaunchUrl: async () => ({ url: 'navaid://notams/LLHZ' }) } } };
  });
  let slow = true;
  await page.route(/notam-data\/notam\.json/, async (r) => { if (slow) await new Promise((f) => setTimeout(f, 2500)); await r.fulfill({ json: { notams: LINK_FEED } }).catch(() => {}); });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.homeWidget);
  expect(await page.evaluate(() => sessionStorage.getItem('navaid.widgetLink'))).toBe(null);
  slow = false;
  await page.reload();                                   // an update installed at start-up, before the list
  await expect(page.locator('.notam-item')).toHaveCount(2);
  await page.evaluate(() => NavAid.homeWidget.openLink('navaid://notams/route'));
  await page.reload();
  await page.waitForFunction(() => window.NavAid && NavAid.homeWidget);
  await page.waitForTimeout(1500);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
});
test('the route line opens them all, new first; other links are left alone', async ({ page }) => {
  await linkBoot(page);
  for (const u of ['content://x/y.gpx', 'navaid://notams/', 'navaid://notams/LLHZ/x', '', null]) expect(await page.evaluate((u) => NavAid.homeWidget.openLink(u), u)).toBe(false);
  await page.evaluate(() => NavAid.homeWidget.openLink('navaid://notams/route'));
  const ids = await shownIds(page);
  expect(ids.slice(0, 2).sort()).toEqual(['A2/26', 'A3/26']);
  expect(ids.length).toBe(4);
});
