// @ts-check
// The Apple Watch app's wiring, checked where the main CI runs (Linux, no Xcode): the iPhone
// plugin wear.js talks to, the watch target embedded in the iOS app, and the shared package with
// its tests. The Swift itself is compiled and tested on macOS (.github/workflows/apple-watch.yml).
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('the iPhone answers wear.js as NavAidWear, with the Android plugin\'s three methods', () => {
  const d = read('mobile/ios/App/App/AppDelegate.swift');
  expect(d).toMatch(/jsName = "NavAidWear"/);
  for (const m of ['publishNav', 'publishRoute', 'nodes']) expect(d).toContain(`CAPPluginMethod(name: "${m}"`);
  expect(d).toMatch(/registerPluginInstance\(NavAidWearPlugin\(\)\)/);
  // wear.js finds it by that name.
  expect(read('docs/app/wear.js')).toMatch(/Plugins\.NavAidWear/);
});

test('the watch app is a watchOS target embedded in the iOS app', () => {
  const p = read('mobile/ios/App/App.xcodeproj/project.pbxproj');
  expect(p).toMatch(/name = NavAidWatch;/);
  expect(p).toMatch(/SDKROOT = watchos;/);
  expect(p).toMatch(/PRODUCT_BUNDLE_IDENTIFIER = org\.supino\.navaid\.watchkitapp;/);
  expect(p).toMatch(/INFOPLIST_KEY_WKCompanionAppBundleIdentifier = org\.supino\.navaid;/);
  expect(p).toMatch(/dstPath = "\$\(CONTENTS_FOLDER_PATH\)\/Watch";/);
  expect(p).toMatch(/relativePath = \.\.\/NavAidWatchKit;/);
  // One version for both, as the TestFlight build sets it.
  const v = [...p.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(m => m[1]);
  expect(new Set(v).size).toBe(1);
  const plist = read('mobile/ios/App/NavAidWatch/Info.plist');
  expect(plist).toMatch(/<key>WKApplication<\/key>\s*<true\/>/);
});

test('the shared package has the Pixel Watch app\'s cases', () => {
  const t = read('mobile/ios/NavAidWatchKit/Tests/NavAidWatchKitTests/NavStateTests.swift');
  for (const c of ['testRefusesOtherVersionsAndGarbage', 'testFreshness', 'testRelativeBearing', 'testViewOf', 'testHebrewStrings']) {
    expect(t).toContain(c);
  }
  expect(read('.github/workflows/apple-watch.yml')).toMatch(/swift test/);
});

// Step 2, the map: the Pixel Watch app's map ported -- its maths held to the same test cases, its
// tiles from the same servers, and the watch app showing it as the second page.
test('the Apple Watch map: the Pixel Watch app\'s maths and tiles, as the second page', () => {
  const t = read('mobile/ios/NavAidWatchKit/Tests/NavAidWatchKitTests/MapTests.swift');
  for (const c of ['testTileOfHerzliya', 'testCorridorCoversTheLegs', 'testAncestorAndItsPiece', 'testTrackUpPutsTheTrackAtTheTop',
    'testArrowPointsWhereTheMapDrawsTheWaypoint', 'testCrownZoom', 'testPanIsTheInverse', 'testOwnshipRangeStepsAndFading',
    'testTheWatchsChoiceWinsOverThePhone', 'testRouteParse']) {
    expect(t).toContain(c);
  }
  // Same servers as the Pixel Watch app.
  const kt = read('mobile/android/wear/src/main/java/org/supino/navaid/wear/TileMath.kt');
  const sw = read('mobile/ios/NavAidWatchKit/Sources/NavAidWatchKit/MapMath.swift');
  for (const host of ['navaid-tiles.supino.org', 'services.arcgisonline.com', 'tile.openstreetmap.org']) {
    expect(kt).toContain(host);
    expect(sw).toContain(host);
  }
  const app = read('mobile/ios/App/NavAidWatch/NavAidWatchApp.swift');
  expect(app).toMatch(/MapView\(/);
  expect(app).toMatch(/\.tabViewStyle\(\.page\)/);
  expect(app).toMatch(/tiles\.prefetch/);
  expect(app).toMatch(/digitalCrownRotation/);
  // The iPhone already sends the route (step 1); the watch now reads it.
  expect(read('mobile/ios/App/App/AppDelegate.swift')).toMatch(/send\(\["route": json\]\)/);
  expect(app).toMatch(/d\["route"\]/);
  // The watch's own GPS while the phone sends no position, as the Pixel Watch app.
  expect(t).toContain('testThenTheWatchsOwnGps');
  expect(app).toMatch(/CLLocationManager/);
  expect(app).toMatch(/OwnFix\.usable/);
  expect(read('mobile/ios/App/NavAidWatch/Info.plist')).toMatch(/NSLocationWhenInUseUsageDescription/);
});
