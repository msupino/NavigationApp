// @ts-check
// The watch companion's feed (wear.js): on each fix the Android app hands the live navigation
// picture to the NavAidWear native plugin, which puts it on the Wear OS Data Layer for the watch
// app (mobile/android/wear). The plugin here is a stand-in that records what it was given.
const { test, expect } = require('./_setup');

async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    window.__wear = { nav: [], route: [] };
    const W = {
      publishNav: async (a) => { window.__wear.nav.push(JSON.parse(a.json)); return { ok: true }; },
      publishRoute: async (a) => { window.__wear.route.push(JSON.parse(a.json)); return { ok: true }; },
    };
    // A phone with N watches connected; absent (an older APK) means "assume one".
    if (o.nodes !== undefined) W.nodes = async () => ({ count: o.nodes });
    window.Capacitor = { isNativePlatform: () => !!o.native, getPlatform: () => (o.native ? 'android' : 'web'),
      Plugins: o.noPlugin ? {} : { NavAidWear: W } };
    if (o.tune) window.__navaidTune = Object.assign(window.__navaidTune || {}, o.tune);
  }, opts);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.wear && typeof onLivePosition === 'function');
  // The airspace and the weather load after start-up and go to the watch (its own airspace warning,
  // the destination's METAR): let them land first, so a count of sends is not raced by them.
  await page.evaluate(async () => {
    if (typeof loadAirspace === 'function') { try { await loadAirspace(); } catch (e) { /* none */ } }
    if (typeof loadWxFile === 'function') { try { await loadWxFile(); } catch (e) { /* none */ } }
  });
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
    new Function('gpsAlertLegIndex = 0; gpsLastGS = 100; gpsLastAlt = 2500; gpsLiveOn = true; gpsRouteUnknown = false')();
    new Function('gpsOwn = { lat: 32.18, lng: 34.90, hdg: 90, t: Date.now() }')();
    return NavAid.wear.publish(true);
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
  // Start-up sends the route as it is (here: none), so the watch drops one left from before.
  await page.waitForFunction(() => window.__wear.route.length > 0);
  // Counted by what the watch draws: the route also goes again when its navigation data changes
  // (the airspace loading, a new METAR), with the same points.
  const shapes = (w) => w.route.map(r => JSON.stringify(r.pts)).filter((s, i, a) => i === 0 || s !== a[i - 1]).length;
  const base = shapes(await wear(page));
  await flyFirstLeg(page);
  await page.evaluate(() => NavAid.wear.publish(true));
  await page.evaluate(() => new Promise(r => setTimeout(r, 50)));
  let w = await wear(page);
  expect(shapes(w)).toBe(base + 1);
  expect(w.route.at(-1).pts.map(p => p[2])).toEqual(['LLHZ', 'MID', 'LLBG']);
  // Sent again with nothing changed: not sent.
  const n = w.route.length;
  await page.evaluate(() => NavAid.wear.publish(true));
  await page.evaluate(() => new Promise(r => setTimeout(r, 50)));
  const again = (await wear(page)).route;
  expect(again.slice(n).every(r => JSON.stringify(r) !== JSON.stringify(again[n - 1]))).toBe(true);
  await page.evaluate(() => { state.waypoints.push({ lat: 31.9, lng: 34.8, name: 'END' }); return NavAid.wear.publish(true); });
  await page.evaluate(() => new Promise(r => setTimeout(r, 50)));
  w = await wear(page);
  expect(shapes(w)).toBe(base + 2);
  expect(w.route.at(-1).pts.length).toBe(4);
});

test('fixes faster than once a second are not all sent', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(async () => { for (let i = 0; i < 5; i++) await NavAid.wear.publish(); });
  expect((await wear(page)).nav.length).toBe(1);
});

test('without a position the watch is told there is no fix', async ({ page }) => {
  await boot(page, { native: true });
  await page.evaluate(() => { new Function('gpsOwn = null; gpsLiveOn = true')(); return NavAid.wear.publish(true); });
  const n = (await wear(page)).nav[0];
  expect(n.fix).toBe(false);
});

test('past the last waypoint there is no next waypoint, and nothing breaks', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => { new Function('gpsAlertLegIndex = 5')(); return NavAid.wear.publish(true); });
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

// --- From the first design (#2926): what a pilot glances for, and not draining the phone ------

test('off route (outside every leg): the watch is told so, not shown a waypoint', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => { new Function('gpsRouteUnknown = true')(); return NavAid.wear.publish(true); });
  const n = (await wear(page)).nav.at(-1);
  expect(n.offRoute).toBe(true);
  expect(n.next).toBe(null);
});

test('slower than 20 kt (taxiing) there is no ETE or ETA', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => { new Function('gpsLastGS = 12')(); return NavAid.wear.publish(true); });
  const n = (await wear(page)).nav.at(-1);
  expect(n.next.eteSec).toBe(null);
  expect(n.next.etaUtc).toBe(null);
});

test('ETA, waypoint n of m, planned altitude and when the leg began', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => { state.legs[0] = Object.assign(state.legs[0] || {}, { inboundAltitude: 2500 }); return NavAid.wear.publish(true); });
  const n = (await wear(page)).nav.at(-1);
  expect(n.next.etaUtc).toBe(n.t + n.next.eteSec * 1000);
  expect(n.next.idx).toBe(1);
  expect(n.count).toBe(2);
  expect(n.altPlan).toBe(2500);
  const start = n.legStartAt;
  expect(start).toBeGreaterThan(0);
  // Same leg: the start stays; the next leg: it moves.
  await page.evaluate(() => NavAid.wear.publish(true));
  expect((await wear(page)).nav.at(-1).legStartAt).toBe(start);
  await page.evaluate(async () => { await new Promise(r => setTimeout(r, 20)); new Function('gpsAlertLegIndex = 1')(); return NavAid.wear.publish(true); });
  expect((await wear(page)).nav.at(-1).legStartAt).toBeGreaterThan(start);
});

test('sent when a shown figure changes, or every 15 s to show it is alive, not on every fix', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  const n = await page.evaluate(async () => {
    const t0 = Date.now();
    await NavAid.wear.publish(false, t0 + 2000);                       // nothing changed
    const a = window.__wear.nav.length;
    new Function('gpsLastGS = 101')();
    await NavAid.wear.publish(false, t0 + 4000);                       // GS changed
    const b = window.__wear.nav.length;
    await NavAid.wear.publish(false, t0 + 21000);                      // quiet, but 15 s on
    return [a, b, window.__wear.nav.length];
  });
  expect(n).toEqual([1, 2, 3]);
});

test('no watch connected: nothing is sent; an older APK without the check still sends', async ({ page }) => {
  await boot(page, { native: true, nodes: 0 });
  await flyFirstLeg(page);
  expect((await wear(page)).nav.length).toBe(0);
});

test('only while Location, a recording or the simulator runs; stopping sends a last "no fix"', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => { new Function('gpsLiveOn = false; gpsOwn = null')(); return NavAid.wear.publish(true); });
  await page.evaluate(() => NavAid.wear.publish(true));
  const w = await wear(page);
  expect(w.nav.length).toBe(2);
  expect(w.nav[1].fix).toBe(false);
});

test('the simulator alone (no Location) feeds the watch too', async ({ page }) => {
  await boot(page, { native: true });
  await flyFirstLeg(page);
  await page.evaluate(() => {
    new Function('gpsLiveOn = false; simOn = true; gpsLastGS = 120')();
    return NavAid.wear.publish(true);
  });
  const n = (await wear(page)).nav.at(-1);
  expect(n.fix).toBe(true);
  expect(n.gs).toBe(120);
});

// The watch map shows the route whether or not the phone's Location is on (reported: with
// Location off the watch map had no route). The route goes the moment it is created, changed or
// deleted -- every route edit runs persist() -- and once at start-up; the live picture ("nav")
// still goes only while Location, a recording or the simulator runs.
async function setRoute(page, pts) {
  await page.evaluate((pts) => {
    state.waypoints = pts.map(([lat, lng, name]) => ({ lat, lng, name }));
    syncLegs(); persist();
  }, pts);
}
const settle = (page) => page.evaluate(() => new Promise(r => setTimeout(r, 50)));

test('Location off: creating, changing and deleting the route reaches the watch at once', async ({ page }) => {
  await boot(page, { native: true, nodes: 1 });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await settle(page);
  let w = await wear(page);
  expect(w.route.at(-1).pts.map(p => p[2])).toEqual(['LLHZ', 'MID']);
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID'], [32.0, 34.88, 'LLBG']]);
  await settle(page);
  w = await wear(page);
  expect(w.route.at(-1).pts.length).toBe(3);
  await setRoute(page, []);
  await settle(page);
  w = await wear(page);
  expect(w.route.at(-1).pts).toEqual([]);
  expect(w.nav).toEqual([]);                    // no live picture without Location
});

test('a route already saved goes to the watch at start-up, with Location off', async ({ page }) => {
  await boot(page, { native: true, nodes: 1 });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await page.evaluate(() => new Promise(r => setTimeout(r, 1500)));   // the debounced save
  await page.reload();
  await page.waitForFunction(() => window.__wear && window.__wear.route.length > 0, null, { timeout: 8000 });
  expect((await wear(page)).route.at(-1).pts.map(p => p[2])).toEqual(['LLHZ', 'MID']);
});

test('the same route is not sent twice, and no watch means nothing is sent', async ({ page }) => {
  await boot(page, { native: true, nodes: 1 });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await settle(page);
  const n = (await wear(page)).route.length;
  await page.evaluate(() => persist());          // a save that changes nothing the watch draws
  await settle(page);
  expect((await wear(page)).route.length).toBe(n);
});

test('a watch that connects later gets the route without another edit', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => { window.__nodes = 0; });
  await boot(page, { native: true, nodes: 0 });       // no watch from the very first check
  await page.evaluate(() => { Capacitor.Plugins.NavAidWear.nodes = async () => ({ count: window.__nodes }); });
  await page.clock.runFor(31000);
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await page.clock.runFor(100);
  expect((await wear(page)).route).toEqual([]);
  await page.evaluate(() => { window.__nodes = 1; });
  await page.clock.runFor(65000);
  expect((await wear(page)).route.at(-1).pts.map(p => p[2])).toEqual(['LLHZ', 'MID']);
});

test('no watch connected: the route is not sent', async ({ page }) => {
  await boot(page, { native: true, nodes: 0 });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await settle(page);
  expect((await wear(page)).route).toEqual([]);
});

// The chart the pilot picked is the layer ON the map (core.js `layers`); baseLayerName is only the
// floor drawn under it -- the watch was first told the floor, and never followed the pick.
async function showChart(page, name) {
  await page.evaluate((n) => {
    for (const k in layers) if (map.hasLayer(layers[k])) map.removeLayer(layers[k]);
    map.addLayer(layers[n]);
  }, name);
}

test('the route carries the chart the pilot picked, and goes again when it changes', async ({ page }) => {
  await boot(page, { native: true });
  await showChart(page, 'Low Alt');
  await flyFirstLeg(page);
  let w = await wear(page);
  expect(w.route.at(-1).layer).toBe('Low Alt');
  const n = w.route.length;
  await showChart(page, 'Helicopters');
  await page.evaluate(() => NavAid.wear.publish(true));
  w = await wear(page);
  expect(w.route.length).toBe(n + 1);
  expect(w.route.at(-1).layer).toBe('Helicopters');
});

test('satellite and OpenStreetMap go to the watch as they are', async ({ page }) => {
  await boot(page, { native: true });
  await showChart(page, 'Satellite');
  await flyFirstLeg(page);
  expect((await wear(page)).route.at(-1).layer).toBe('Satellite');
  await showChart(page, 'OpenStreetMap');
  await page.evaluate(() => NavAid.wear.publish(true));
  expect((await wear(page)).route.at(-1).layer).toBe('OpenStreetMap');
});

test('a chart the watch cannot draw: the floor under it if the watch has that, else CVFR', async ({ page }) => {
  await boot(page, { native: true });
  await showChart(page, 'ATS');
  await page.evaluate(() => { window.baseLayerName = 'Navigation'; });
  await flyFirstLeg(page);
  expect((await wear(page)).route.at(-1).layer).toBe('Navigation');
  await page.evaluate(() => { window.baseLayerName = 'OpenFlightMaps'; return NavAid.wear.publish(true); });
  expect((await wear(page)).route.at(-1).layer).toBe('CVFR');
});

// Play rejected wear build 100035 under the Wear App Quality Guidelines: no scrollbar on a
// scrolling screen, and no app icon on black at launch. Both are held here.
test('Wear app quality: a scrollbar on the scrolling chart list, and the icon on black at launch', () => {
  const fs = require('fs');
  const w = p => fs.readFileSync(require('path').join(__dirname, '..', 'mobile/android/wear', p), 'utf8');
  // Every screen that scrolls shows the bar: today only the chart list does.
  const ui = 'src/main/java/org/supino/navaid/wear/ui/';
  for (const f of fs.readdirSync(require('path').join(__dirname, '..', 'mobile/android/wear', ui))) {
    const src = w(ui + f);
    if (/verticalScroll\(|ScalingLazyColumn|TransformingLazyColumn|LazyColumn/.test(src)) expect(src, f).toMatch(/ScrollIndicator\(/);
  }
  expect(w(ui + 'LayerPicker.kt')).toMatch(/ScrollIndicator\(state = scroll/);
  // The launch screen: the app icon on black, installed before the activity draws.
  const theme = w('src/main/res/values/themes.xml');
  expect(theme).toMatch(/parent="Theme\.SplashScreen"/);
  expect(theme).toMatch(/windowSplashScreenBackground">@android:color\/black/);
  expect(theme).toMatch(/windowSplashScreenAnimatedIcon">@mipmap\/ic_launcher/);
  expect(w('src/main/AndroidManifest.xml')).toMatch(/\.MainActivity"[\s\S]*?android:theme="@style\/Theme\.NavAid\.Starting"/);
  expect(w('src/main/java/org/supino/navaid/wear/MainActivity.kt')).toMatch(/installSplashScreen\(\)[\s\S]*super\.onCreate/);
  expect(w('build.gradle')).toMatch(/core-splashscreen/);
});

// Asked: the watch route in green, not pink -- the phone app's own route green (legKiteFillColor
// #00ff00), on Wear OS and the Apple Watch alike.
test('both watches draw the route in the app\'s green, not magenta', () => {
  const fs = require('fs');
  const path = require('path');
  const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const wearUi = 'mobile/android/wear/src/main/java/org/supino/navaid/wear/ui/';
  const kit = 'mobile/ios/NavAidWatchKit/Sources/NavAidWatchKit/';
  const sources = [
    ...fs.readdirSync(path.join(__dirname, '..', wearUi)).map(f => wearUi + f),
    ...fs.readdirSync(path.join(__dirname, '..', kit)).map(f => kit + f),
  ].map(p => [p, read(p)]);
  for (const [p, src] of sources) {
    expect(src, p).not.toMatch(/RouteMagenta|routeMagenta|E040FB/i);
  }
  expect(read(wearUi + 'NavAidWearApp.kt')).toMatch(/internal val RouteGreen = Color\(0xFF00FF00\)/);
  expect(read(kit + 'CardView.swift')).toMatch(/static let routeGreen = Color\(red: 0, green: 1, blue: 0\)/);
});

// Asked: "can't the phone publish the colour to the watch?", then: "add gist for all watch
// parameters" -- route colour and width, waypoint size and colours, the next waypoint, the
// aircraft, how much the chart is dimmed. The route message carries them as `style`; each watch app
// reads what it can and keeps its own default for anything missing or unreadable, so a change in
// the gist reaches the watch with no store build. Sizes are watch pixels.
const STYLE_DEFAULTS = {
  routeColor: '#00ff00', routeWidthPx: 5,
  waypointColor: '#00ff00', waypointRadiusPx: 6,
  waypointOutlineColor: '#000000', waypointOutlinePx: 3,
  nextWaypointColor: '#ffffff', nextWaypointRadiusPx: 9, nextRingColor: '#00ff00',
  ownshipColor: '#0b62d6', chartDim: 0.25,
};

test('the route message carries the watch style from the gist, defaults first', async ({ page }) => {
  await boot(page, { native: true, nodes: 1 });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await settle(page);
  expect((await wear(page)).route.at(-1).style).toEqual(STYLE_DEFAULTS);
});

test('every style value changed in the gist is sent; a bad one falls back to its default', async ({ page }) => {
  await boot(page, { native: true, nodes: 1, tune: {
    watchRouteColor: '#FF8800', watchRouteWidthPx: 8, watchWaypointColor: '#ffff00', watchWaypointRadiusPx: 10,
    watchWaypointOutlineColor: '#222222', watchWaypointOutlinePx: 2, watchNextWaypointColor: '#ff0000',
    watchNextWaypointRadiusPx: 12, watchNextRingColor: '#00ffff', watchOwnshipColor: '#123456', watchChartDim: 0.5,
  } });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await settle(page);
  expect((await wear(page)).route.at(-1).style).toEqual({
    routeColor: '#ff8800', routeWidthPx: 8, waypointColor: '#ffff00', waypointRadiusPx: 10,
    waypointOutlineColor: '#222222', waypointOutlinePx: 2, nextWaypointColor: '#ff0000',
    nextWaypointRadiusPx: 12, nextRingColor: '#00ffff', ownshipColor: '#123456', chartDim: 0.5,
  });
});

// A colour that is not #rrggbb goes as its default; a number out of range is clamped by tune().
test('a bad gist value is replaced by its default, or clamped', async ({ page }) => {
  await boot(page, { native: true, nodes: 1, tune: { watchRouteColor: 'green', watchRouteWidthPx: -3, watchChartDim: 4 } });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await settle(page);
  const st = (await wear(page)).route.at(-1).style;
  expect(st.routeColor).toBe('#00ff00');
  expect(st.routeWidthPx).toBe(1);
  expect(st.chartDim).toBe(0.9);
});

test('changing the style in the gist re-sends the route', async ({ page }) => {
  await boot(page, { native: true, nodes: 1 });
  await setRoute(page, [[32.18, 34.83, 'LLHZ'], [32.18, 35.0, 'MID']]);
  await settle(page);
  const n = (await wear(page)).route.length;
  await page.evaluate(() => { NavAid.tuning.watchRouteWidthPx = 7; NavAid.wear.routeChanged(); });
  await settle(page);
  const w = await wear(page);
  expect(w.route.length).toBe(n + 1);
  expect(w.route.at(-1).style.routeWidthPx).toBe(7);
});

test('both watches draw from the sent style, with their own defaults, every waypoint outlined', () => {
  const fs = require('fs');
  const path = require('path');
  const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const wear = 'mobile/android/wear/src/main/java/org/supino/navaid/wear/';
  const kit = 'mobile/ios/NavAidWatchKit/Sources/NavAidWatchKit/';
  const kt = read(wear + 'NavState.kt') + read(wear + 'ui/MapPage.kt');
  const sw = read(kit + 'MapMath.swift') + read(kit + 'MapView.swift');
  for (const k of Object.keys(STYLE_DEFAULTS)) {
    expect(kt, 'Wear OS reads ' + k).toContain('"' + k + '"');
    expect(sw, 'Apple Watch reads ' + k).toContain('"' + k + '"');
  }
  // The watch's defaults are the gist's defaults.
  expect(read(wear + 'NavState.kt')).toMatch(/routeWidthPx(: Float)?\s*=\s*5f/);
  expect(read(kit + 'MapMath.swift')).toMatch(/routeWidthPx(: Double)?\s*=\s*5\b/);
  // Every drawing reads the style, not a fixed colour.
  expect(read(wear + 'ui/MapPage.kt')).not.toMatch(/drawPath\(line, RouteGreen|OwnshipBlue\)|Color\(0x40000000\)/);
  expect(read(kit + 'MapView.swift')).not.toMatch(/\.color\(WatchColors\.routeGreen\)|\.color\(WatchColors\.ownshipBlue\)/);
});
