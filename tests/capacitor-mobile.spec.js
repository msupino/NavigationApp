// @ts-check
// Static checks for the Capacitor native wrapper. CI does not build signed
// iOS/Android binaries, but it should catch accidental drift in the wrapper.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));
}

function readText(rel) {
  return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
}

test.describe('Capacitor mobile wrapper', () => {
  test('is isolated from the root web/test package', () => {
    const rootPackage = readJson('package.json');
    const mobilePackage = readJson('mobile/package.json');
    const rootDeps = {
      ...rootPackage.dependencies,
      ...rootPackage.devDependencies,
    };

    expect(mobilePackage.scripts.validate).toBe('node scripts/validate-capacitor.mjs');
    expect(mobilePackage.scripts.sync).toContain('cap sync');
    for (const dep of ['@capacitor/core', '@capacitor/android', '@capacitor/ios', '@capacitor/cli']) {
      expect(rootDeps[dep], `${dep} should stay out of the root package`).toBeUndefined();
    }
  });

  test('loads the production site (self-updating shell) with a stub webDir', () => {
    const config = readJson('mobile/capacitor.config.json');

    expect(config.appId).toBe('org.supino.navaid');
    expect(config.appName).toBe('NavAid');
    // Remote-URL mode: the WebView loads production, so the installed app
    // updates with every web deploy; webDir is only the packaged stub.
    expect(config.webDir).toBe('shell');
    expect(config.server.url).toBe('https://navaid.supino.org');
    expect(config.server.androidScheme).toBe('https');
    expect(config.ios.limitsNavigationsToAppBoundDomains).toBe(true);
    expect(fs.existsSync(path.join(__dirname, '..', 'mobile', 'shell', 'index.html'))).toBe(true);
    expect(fs.existsSync(path.join(__dirname, '..', 'docs', 'index.html'))).toBe(true);
  });

  test('ships the lock-screen GPS foreground service (Android)', () => {
    const manifest = readText('mobile/android/app/src/main/AndroidManifest.xml');
    const mobilePackage = readJson('mobile/package.json');
    const config = readJson('mobile/capacitor.config.json');
    const androidGradle = readText('mobile/android/app/build.gradle');

    expect(mobilePackage.dependencies['@capacitor-community/background-geolocation']).toBeTruthy();
    // The version moves with every APK release, so pin the SHAPE, not the number: a test that
    // has to be edited for each build is a test nobody reads.
    const code = androidGradle.match(/versionCode\s+(\d+)/);
    const name = androidGradle.match(/versionName\s+"([\d.]+)"/);
    expect(code, 'versionCode must be declared').toBeTruthy();
    expect(name, 'versionName must be declared').toBeTruthy();
    expect(Number(code[1])).toBeGreaterThanOrEqual(5);
    expect(name[1]).toMatch(/^\d+\.\d+$/);
    expect(config.ios.includePlugins).toEqual([
      '@capacitor-community/text-to-speech',
      // Saving a file: iOS has the same hole as Android -- a WKWebView has no download
      // manager, so an export leaves through the share sheet on both.
      '@capacitor/filesystem',
      '@capacitor/share',
      '@capacitor/local-notifications',
      '@capgo/capacitor-social-login',
      // No @capgo/capacitor-updater: the App Store build runs only the code Apple reviewed
      // (App Review 2.5.2). Over-the-air web updates are Android's alone.
      // The connection type, which navigator.connection does not give in WKWebView.
      '@capacitor/network',
      // The installed app's native copy of the pilot's data (native-store.js).
      '@capacitor/preferences',
      // The rest of the Android app's plugins, so the iOS app does what it does.
      // New NOTAMs on the route, as a count on the app icon (notam-badge.js).
      '@capawesome/capacitor-badge',
      '@capacitor-community/bluetooth-le',
      // Speak the route into the waypoint search (speech-input.js).
      '@capacitor-community/speech-recognition',
      '@capacitor-community/keep-awake',
      '@capacitor-community/screen-brightness',
      // the same copy on iOS, Android and the web (clipboard.js)
      '@capacitor/clipboard',
      // the orientation lock (orientation.js)
      '@capacitor/screen-orientation',
      // the keyboard keeps the focused field in view (device-extras.js)
      '@capacitor/keyboard',
      '@capacitor/app',
      '@capacitor/device',
      '@capacitor/haptics',
      // The in-app browser: the ATC radio opens atc-il.live as a genuine top-level
      // navigation in the native WebView (not an iframe the site blocks).
      '@capacitor/inappbrowser',
      // NOTAM alerts with the app closed (notam-alerts.js, shell/runners/notam-alerts.js).
      '@capacitor/background-runner',
      // Instant alerts from the push worker (push-alerts.js, relay/push).
      '@capacitor/push-notifications',
    ]);
    // Its Swift package pins Capacitor 7: iOS has its own plugin of the same name instead.
    expect(config.ios.includePlugins).not.toContain('@capacitor-community/background-geolocation');
    for (const perm of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION',
      'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'POST_NOTIFICATIONS',
      'ACCESS_WIFI_STATE', 'CHANGE_WIFI_MULTICAST_STATE']) {
      expect(manifest, `${perm} must be declared`).toContain(perm);
    }
    expect(manifest).toContain('android:usesCleartextTraffic="true"');
    // iOS: the site's SW (offline + chart packs) only runs for app-bound domains.
    const iosInfo = readText('mobile/ios/App/App/Info.plist');
    expect(iosInfo).toContain('WKAppBoundDomains');
    expect(iosInfo).toContain('navaid.supino.org');
    expect(config.ios.limitsNavigationsToAppBoundDomains).toBe(true);
    expect(iosInfo).toMatch(/<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);
    expect(iosInfo).toMatch(/<key>NSLocalNetworkUsageDescription<\/key>\s*<string>[^<]+<\/string>/);
    expect(iosInfo).not.toContain('NSAllowsArbitraryLoads');
    expect(iosInfo).toContain('finds X-Plane');
  });

  test('declares foreground location access for iOS', () => {
    const iosInfo = readText('mobile/ios/App/App/Info.plist');
    const purpose = iosInfo.match(
      /<key>NSLocationWhenInUseUsageDescription<\/key>\s*<string>([^<]*)<\/string>/,
    );

    expect(purpose, 'iOS foreground location requires a purpose string').toBeTruthy();
    expect(purpose[1].trim(), 'the iOS location purpose string must not be empty').not.toBe('');
  });

  test('keeps the native iOS screen awake only while the app is active', () => {
    const iosDelegate = readText('mobile/ios/App/App/AppDelegate.swift');
    const sceneDelegate = readText('mobile/ios/App/App/SceneDelegate.swift');

    expect(iosDelegate).toMatch(
      /didFinishLaunchingWithOptions[^{]*\{[^}]*application\.isIdleTimerDisabled = true/,
    );
    // With the UIScene life cycle the scene, not the app delegate, hears active / resign-active.
    expect(sceneDelegate).toMatch(
      /sceneWillResignActive[^{]*\{[^}]*UIApplication\.shared\.isIdleTimerDisabled = false/,
    );
    expect(sceneDelegate).toMatch(
      /sceneDidBecomeActive[^{]*\{[^}]*UIApplication\.shared\.isIdleTimerDisabled = true/,
    );
    // App-delegate callbacks UIKit no longer calls would only mislead the next change.
    expect(iosDelegate).not.toMatch(/func applicationDidBecomeActive|func applicationWillResignActive|var window: UIWindow/);
  });

  test('registers native X-Plane discovery without requiring an iOS multicast entitlement', () => {
    const androidPlugin = readText(
      'mobile/android/app/src/main/java/org/supino/navaid/XPlaneDiscoveryPlugin.java');
    const androidActivity = readText(
      'mobile/android/app/src/main/java/org/supino/navaid/MainActivity.java');
    const iosDelegate = readText('mobile/ios/App/App/AppDelegate.swift');
    const iosStoryboard = readText('mobile/ios/App/App/Base.lproj/Main.storyboard');

    expect(androidPlugin).toContain('@CapacitorPlugin(name = "XPlaneDiscovery")');
    expect(androidPlugin).toContain('239.255.1.1');
    expect(androidPlugin).toContain('49707');
    expect(androidPlugin).toContain("data[0] == 'B'");
    expect(androidPlugin).toContain('UNTRUSTED_ORIGIN');
    expect(androidPlugin).toContain('probeBridge(host)');
    // WebView.getUrl() throws off the UI thread, and plugin methods run on a background
    // handler: the origin check has to happen inside runOnUiThread, before the executor.
    expect(androidPlugin).toMatch(
      /public void discover\(PluginCall call\) \{\s*(\/\/[^\n]*\n\s*)*getActivity\(\)\.runOnUiThread\(\(\) -> \{[\s\S]*isTrustedProductionPage\(\)[\s\S]*executor\.execute/);
    expect(androidActivity).toContain('registerPlugin(XPlaneDiscoveryPlugin.class)');
    expect(iosDelegate).toContain('class XPlaneDiscoveryPlugin: CAPPlugin, CAPBridgedPlugin');
    expect(iosDelegate).toContain('source": "local-bridge-scan"');
    expect(iosDelegate).toContain('UNTRUSTED_ORIGIN');
    expect(iosDelegate).toContain('interface.ifa_addr');
    expect(iosDelegate).toContain('interface.ifa_netmask');
    expect(iosDelegate).toContain('LOCAL_NETWORK_DENIED');
    expect(iosDelegate).not.toContain('NWMulticastGroup');
    expect(iosStoryboard).toContain('customClass="NavAidBridgeViewController"');
  });

  test('sets native package identifiers and display names', () => {
    const androidGradle = readText('mobile/android/app/build.gradle');
    const androidStrings = readText('mobile/android/app/src/main/res/values/strings.xml');
    const androidInstrumentedTest = readText(
      'mobile/android/app/src/androidTest/java/org/supino/navaid/ExampleInstrumentedTest.java');
    const iosProject = readText('mobile/ios/App/App.xcodeproj/project.pbxproj');
    const iosInfo = readText('mobile/ios/App/App/Info.plist');

    expect(androidGradle).toContain('namespace = "org.supino.navaid"');
    expect(androidGradle).toContain('applicationId "org.supino.navaid"');
    expect(androidStrings).toContain('<string name="app_name">NavAid</string>');
    expect(androidInstrumentedTest).toContain('package org.supino.navaid;');
    expect(androidInstrumentedTest).toContain('assertEquals("org.supino.navaid"');
    expect(iosProject).toContain('PRODUCT_BUNDLE_IDENTIFIER = org.supino.navaid;');
    expect(iosInfo).toContain('<key>CFBundleDisplayName</key>');
    expect(iosInfo).toContain('<string>NavAid</string>');
  });

  test('keeps analytics out of the native shell and lets the SW run in it', () => {
    const indexHtml = readText('docs/index.html');
    const uiJs = readText('docs/app/ui.js');

    // The shell loads the production URL, so it loads this very file: what keeps GA out of the
    // app is the gate, not the absence of the tag. (This asserted the tag was absent, from the
    // six weeks it was missing from production by accident.)
    const ga = indexHtml.match(/typeof window\.Capacitor === 'undefined'[\s\S]{0,400}?googletagmanager/);
    expect(ga, 'the GA tag must sit behind the Capacitor gate').not.toBeNull();
    expect(uiJs).toContain('function isNativeCapacitorShell()');
    // The SW must register in the remote-URL shell (offline + chart packs
    // depend on it) — only the legacy local-origin shell skips it.
    expect(uiJs).toContain('function isNativeLocalOrigin()');
    expect(uiJs).toContain("'serviceWorker' in navigator && !isNativeLocalOrigin()");
  });
});

// The validator asserts display name, local networking, location purpose and the plugin
// allowlist -- but not the one whose drift breaks the app outright. With
// limitsNavigationsToAppBoundDomains on, WKWebView refuses to navigate anywhere outside
// WKAppBoundDomains, and the whole app is loaded from server.url.
test('the iOS app-bound domain covers the URL the shell actually loads', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mobile', 'capacitor.config.json'), 'utf8'));
  expect(cfg.ios.limitsNavigationsToAppBoundDomains).toBe(true);
  const host = new URL(cfg.server.url).host;
  const plist = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'ios/App/App/Info.plist'), 'utf8');
  const bound = plist.match(/<key>WKAppBoundDomains<\/key>\s*<array>([\s\S]*?)<\/array>/);
  expect(bound).not.toBeNull();
  expect(bound[1]).toContain('<string>' + host + '</string>');
});

test('the offline shell speaks both languages', () => {
  // It loads no strings and no JS, and it is what a pilot sees when the site cannot be
  // reached -- precisely when they cannot switch language.
  const html = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'shell/index.html'), 'utf8');
  expect(html).toMatch(/[\u0590-\u05FF]/);
  expect(html).toContain('dir="rtl"');
  expect(html).toMatch(/needs a network connection/i);
});

// The iOS app does what the Android one does: a Swift plugin for each Android-only native one
// the page calls, registered on the bridge, with the permissions and background mode it needs.
test('iOS has the Android app\'s native plugins and their permissions', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const swift = fs.readFileSync(path.join(root, 'mobile/ios/App/App/AppDelegate.swift'), 'utf8');
  const plist = fs.readFileSync(path.join(root, 'mobile/ios/App/App/Info.plist'), 'utf8');
  for (const [cls, js] of [['BarometerPlugin', 'Barometer'], ['Gdl90Plugin', 'Gdl90'],
    ['NavAidPrintPlugin', 'NavAidPrint'], ['BackgroundGeolocationPlugin', 'BackgroundGeolocation'],
    ['LocationQualityPlugin', 'LocationQuality'], ['XPlaneDiscoveryPlugin', 'XPlaneDiscovery']]) {
    expect(swift, cls).toContain(`public let jsName = "${js}"`);
    expect(swift, cls + ' registered').toContain(`registerPluginInstance(${cls}())`);
  }
  for (const key of ['NSMotionUsageDescription', 'NSBluetoothAlwaysUsageDescription',
    'NSLocationWhenInUseUsageDescription', 'NSLocalNetworkUsageDescription',
    // ITMS-90683 on the upload: @capacitor/background-runner (NOTAM alerts) links a geolocation
    // API that can ask for "Always", so Apple wants its purpose string too -- though the app
    // only ever asks for "While Using".
    'NSLocationAlwaysAndWhenInUseUsageDescription']) {
    expect(plist, key).toMatch(new RegExp(`<key>${key}</key>\\s*<string>[^<]+</string>`));
  }
  expect(plist).toMatch(/<key>UIBackgroundModes<\/key>\s*<array>\s*<string>location<\/string>/);
});

// @capacitor/background-runner (NOTAM alerts) declares background location and exact alarms for
// APIs the NOTAM runner never uses. Play asks for a declaration of each; the app removes them.
test('the Android app asks for no background location and no exact alarms', () => {
  const m = fs.readFileSync(path.join(__dirname, '..', 'mobile/android/app/src/main/AndroidManifest.xml'), 'utf8');
  for (const perm of ['ACCESS_BACKGROUND_LOCATION', 'SCHEDULE_EXACT_ALARM']) {
    expect(m).toMatch(new RegExp(`android\\.permission\\.${perm}"\\s+tools:node="remove"`));
  }
});
