import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(mobileRoot, '..');
const configPath = path.join(mobileRoot, 'capacitor.config.json');
const packagePath = path.join(mobileRoot, 'package.json');

function fail(message) {
  throw new Error(`Capacitor validation failed: ${message}`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const config = readJson(configPath);
const pkg = readJson(packagePath);

if (config.appId !== 'org.supino.navaid') fail('unexpected appId');
if (config.appName !== 'NavAid') fail('unexpected appName');
// App Store and its TestFlight candidate use the embedded build.
const embedded = !config.server?.url;
if (embedded) {
  if (config.webDir !== 'www') fail('embedded build must serve mobile/www');
  if (!fs.existsSync(path.join(mobileRoot, 'www', 'index.html'))) {
    fail('embedded build has no mobile/www: run `node scripts/bundle-web.mjs --embed`');
  }
  if (config.ios?.limitsNavigationsToAppBoundDomains !== true) {
    fail('embedded build must preserve app-bound bridge injection');
  }
} else {
  if (config.webDir !== 'shell') fail('webDir must point at the mobile/shell stub');
  if (config.server.url !== 'https://navaid.supino.org') {
    fail('native shell must load the production site (self-updating app)');
  }
  // Info.plist declares WKAppBoundDomains so the remote shell can use service workers.
  // WebKit then permits Capacitor's JavaScript bridge on that domain only when this
  // matching WKWebView option is enabled. Without it the page looks like Safari and
  // native plugins (including the iOS local-HTTP simulator transport) disappear.
  if (config.ios?.limitsNavigationsToAppBoundDomains !== true) {
    fail('iOS remote shell must enable app-bound navigation for the Capacitor bridge');
  }
}
if (config.server?.androidScheme !== 'https') {
  fail('Android must use an https app origin for secure WebView APIs');
}

// The background-geolocation package supplies Android's foreground service. Its current
// Swift package pins Capacitor 7 and cannot coexist with the Capacitor 8 social-login
// package, so iOS has its own plugin of the same name in AppDelegate.swift. Keep the package
// installed for Android but exclude it from the iOS plugin graph explicitly.
const expectedIosPlugins = [
  '@capacitor-community/text-to-speech',
  '@capacitor/filesystem',
  '@capacitor/share',
  '@capacitor/local-notifications',
  '@capgo/capacitor-social-login',
  // Not '@capgo/capacitor-updater': no over-the-air code on iOS (App Review 2.5.2).
  '@capacitor/network',
  '@capacitor/preferences',
  // The rest of the Android app's plugins, so the iOS app does what it does.
  '@capawesome/capacitor-badge',
  '@capacitor-community/bluetooth-le',
  '@capacitor-community/speech-recognition',
  '@capacitor-community/keep-awake',
  '@capacitor-community/screen-brightness',
  '@capacitor/clipboard',
  '@capacitor/screen-orientation',
  '@capacitor/keyboard',
  '@capacitor/app',
  '@capacitor/device',
  '@capacitor/haptics',
  // ATC-IL radio opens as a top-level page in a native WebView (atc-radio.js).
  '@capacitor/inappbrowser',
  // NOTAM alerts with the app closed (#3225).
  '@capacitor/background-runner',
  // Instant alerts from the push worker (relay/push).
  '@capacitor/push-notifications',
];
if (JSON.stringify(config.ios?.includePlugins) !== JSON.stringify(expectedIosPlugins)) {
  fail('iOS plugin allowlist must exclude Android-only background geolocation');
}

const webDir = path.resolve(mobileRoot, config.webDir);
const expectedWebDir = path.join(mobileRoot, embedded ? 'www' : 'shell');
if (webDir !== expectedWebDir) fail('webDir resolved outside mobile/' + (embedded ? 'www' : 'shell'));
if (!fs.existsSync(path.join(webDir, 'index.html'))) {
  fail('missing ' + path.relative(repoRoot, path.join(webDir, 'index.html')));
}
// The real app still ships from docs/ — sanity-check it exists for the web deploy.
for (const file of ['index.html', 'app/core.js', 'app/ui.js', 'manifest.json']) {
  if (!fs.existsSync(path.join(repoRoot, 'docs', file))) fail(`missing docs/${file}`);
}

for (const dep of ['@capacitor/core', '@capacitor/android', '@capacitor/ios']) {
  if (!pkg.dependencies?.[dep]) fail(`missing dependency ${dep}`);
}

// Over-the-air updates carry the web app only, and only into the embedded build. The
// decisions -- when to check, whether to accept, when to swap -- live in docs/app/ota.js,
// which is why the plugin's own automatic updater must stay off: two updaters disagreeing
// about which bundle is current is the failure that strands an app on a broken one.
for (const dep of ['@capgo/capacitor-updater', '@capacitor/network']) {
  if (!pkg.dependencies?.[dep]) fail(`missing dependency ${dep}`);
}
const updater = config.plugins?.CapacitorUpdater;
if (!updater) fail('CapacitorUpdater config is missing');
if (updater.autoUpdate !== false) fail('the plugin must not update on its own -- see docs/app/ota.js');
if (updater.updateUrl || updater.channelUrl) {
  fail('no Capgo endpoints: updates are self-hosted and driven from docs/app/ota.js');
}
// Unset is NOT off. The plugin defaults statsUrl to Capgo's own server and the native
// lifecycle reports there -- device id, app and OS version, on every backgrounding -- with
// autoUpdate off and this app never having talked to Capgo. An empty string is the off
// switch, and it has to be written down in both modes.
if (updater.statsUrl !== '') fail('CapacitorUpdater telemetry must be explicitly disabled (statsUrl: "")');
if (embedded && updater.appReadyTimeout !== 20000) {
  fail('embedded build must keep the rollback window docs/app/ota.js is written against');
}
if (embedded && !(updater.responseTimeout >= 300)) {
  fail('embedded build needs a long CapacitorUpdater responseTimeout: on iOS it caps the whole update download');
}
const spm = fs.readFileSync(path.join(mobileRoot, 'ios/App/CapApp-SPM/Package.swift'), 'utf8');
// The updater must NOT be linked on iOS: App Review 2.5.2 rejects an app that can download code.
if (spm.includes('CapgoCapacitorUpdater')) fail('the iOS app must not link the over-the-air updater (App Review 2.5.2)');
for (const plugin of ['CapacitorNetwork', 'CapacitorFilesystem', 'CapacitorShare', 'CapacitorBackgroundRunner', 'CapacitorPushNotifications']) {
  // An iOS plugin listed in includePlugins but absent from the Swift package is not
  // installed at all: the JavaScript sees no plugin and the feature is quietly dead.
  if (!spm.includes(plugin)) fail(`iOS plugin ${plugin} is not linked in Package.swift`);
}
// NOTAM alerts with the app closed (#3225): iOS runs the runner only under a task id it was
// told about in Info.plist, and the runner file must ship inside the app.
{
  const br = config.plugins?.BackgroundRunner;
  if (!br?.label || !br?.src) fail('BackgroundRunner needs a label and a src');
  const plist = fs.readFileSync(path.join(mobileRoot, 'ios/App/App/Info.plist'), 'utf8');
  if (!plist.includes(`<string>${br.label}</string>`)) fail(`Info.plist BGTaskSchedulerPermittedIdentifiers lacks ${br.label}`);
  if (!fs.existsSync(path.join(mobileRoot, config.webDir, br.src))) fail(`BackgroundRunner src ${br.src} is not in ${config.webDir}/`);
}
if (!pkg.devDependencies?.['@capacitor/cli']) fail('missing @capacitor/cli');

const rootPackage = readJson(path.join(repoRoot, 'package.json'));
const rootDeps = {
  ...rootPackage.dependencies,
  ...rootPackage.devDependencies,
};
for (const dep of ['@capacitor/core', '@capacitor/android', '@capacitor/ios', '@capacitor/cli']) {
  if (rootDeps[dep]) fail(`${dep} must stay isolated in mobile/package.json`);
}

const indexHtml = fs.readFileSync(path.join(repoRoot, 'docs', 'index.html'), 'utf8');
// The shell loads the production URL, so it loads this very file -- what keeps GA out of the
// APK and the IPA is the gate, not the absence of the tag. This is the check that was here
// originally; it was replaced by "GA must not exist" during the six weeks the tag was missing
// from production by accident, which turned that accident into a rule.
const ga = /googletagmanager|google-analytics|\bgtag\s*\(/.test(indexHtml);
if (ga && !/typeof window\.Capacitor === 'undefined'/.test(indexHtml)) {
  fail('docs/index.html loads analytics without the native-shell gate');
}
// ...and the gate has to sit in front of the tag, not merely somewhere in the file.
if (ga && !/typeof window\.Capacitor === 'undefined'[\s\S]{0,400}?googletagmanager/.test(indexHtml)) {
  fail('docs/index.html has the native-shell gate, but not in front of the analytics tag');
}

const uiJs = fs.readFileSync(path.join(repoRoot, 'docs', 'app/ui.js'), 'utf8');
if (!uiJs.includes('isNativeCapacitorShell')) {
  fail('docs/app/ui.js must keep the native-shell detection helper');
}

const androidGradle = path.join(mobileRoot, 'android/app/build.gradle');
if (fs.existsSync(androidGradle)) {
  const text = fs.readFileSync(androidGradle, 'utf8');
  if (!text.includes('namespace = "org.supino.navaid"')) fail('Android namespace drifted');
  if (!text.includes('applicationId "org.supino.navaid"')) fail('Android applicationId drifted');
  // The version moves with every APK release, so check the SHAPE and that the two agree --
  // a literal pinned here fails every release for the one reason that is not a mistake, and
  // the fix is always to edit the literal. What actually breaks an install is a versionCode
  // that does not rise, or a name that does not match it.
  const code = text.match(/versionCode\s+(\d+)/);
  const name = text.match(/versionName\s+"(\d+)\.(\d+)"/);
  if (!code || !name) {
    fail('Android versionCode / versionName must both be declared');
  } else {
    // They are released together (v1.5 shipped as code 5), so a name that has drifted from
    // its code means one of them was bumped and the other forgotten.
    if (Number(code[1]) < 5) fail('Android versionCode must not go backwards');
    if (Number(name[2]) !== Number(code[1])) {
      fail(`Android versionName "${name[1]}.${name[2]}" does not match versionCode ${code[1]}`);
    }
  }
}

const androidStrings = path.join(mobileRoot, 'android/app/src/main/res/values/strings.xml');
if (fs.existsSync(androidStrings)) {
  const text = fs.readFileSync(androidStrings, 'utf8');
  if (!text.includes('<string name="app_name">NavAid</string>')) fail('Android app name drifted');
}

const androidManifest = path.join(mobileRoot, 'android/app/src/main/AndroidManifest.xml');
if (fs.existsSync(androidManifest)) {
  const text = fs.readFileSync(androidManifest, 'utf8');
  if (!text.includes('android:usesCleartextTraffic="true"')) {
    fail('Android must permit the native HTTP simulator transport');
  }
  for (const permission of ['ACCESS_WIFI_STATE', 'CHANGE_WIFI_MULTICAST_STATE']) {
    if (!text.includes(permission)) fail(`Android X-Plane discovery lacks ${permission}`);
  }
}

const androidTest = path.join(mobileRoot, 'android/app/src/androidTest/java/org/supino/navaid/ExampleInstrumentedTest.java');
if (fs.existsSync(androidTest)) {
  const text = fs.readFileSync(androidTest, 'utf8');
  if (text.includes('com.getcapacitor') || !text.includes('org.supino.navaid')) {
    fail('Android test package drifted');
  }
}

const iosProject = path.join(mobileRoot, 'ios/App/App.xcodeproj/project.pbxproj');
if (fs.existsSync(iosProject)) {
  const text = fs.readFileSync(iosProject, 'utf8');
  if (!text.includes('PRODUCT_BUNDLE_IDENTIFIER = org.supino.navaid;')) {
    fail('iOS bundle identifier drifted');
  }
}

const iosInfo = path.join(mobileRoot, 'ios/App/App/Info.plist');
if (fs.existsSync(iosInfo)) {
  const text = fs.readFileSync(iosInfo, 'utf8');
  if (!text.includes('<key>CFBundleDisplayName</key>') || !text.includes('<string>NavAid</string>')) {
    fail('iOS display name drifted');
  }
  if (!/<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/.test(text) ||
      !/<key>NSLocalNetworkUsageDescription<\/key>\s*<string>[^<]+<\/string>/.test(text)) {
    fail('iOS local simulator bridge access is not declared');
  }
  // limitsNavigationsToAppBoundDomains is on, which means WKWebView refuses to navigate
  // anywhere outside WKAppBoundDomains. The APK/IPA loads the whole app from server.url, so
  // a mismatch here is not a degraded feature -- it is a white screen. Everything else in
  // this file is checked; this was the one whose drift breaks the app outright.
  //
  // Both origins retain app-bound bridge injection.
  {
    const host = embedded ? 'localhost' : new URL(config.server.url).host;
    const bound = text.match(/<key>WKAppBoundDomains<\/key>\s*<array>([\s\S]*?)<\/array>/);
    if (!bound) {
      fail('iOS WKAppBoundDomains missing while limitsNavigationsToAppBoundDomains is true');
    } else {
      // Compare the parsed entries rather than building a regex out of the host: escaping
      // only dots leaves backslashes and every other metacharacter unescaped (CodeQL
      // js/incomplete-sanitization), and an exact string match is what is wanted anyway.
      const domains = [...bound[1].matchAll(/<string>([^<]*)<\/string>/g)].map(m => m[1].trim());
      if (!domains.includes(host)) {
        fail('iOS WKAppBoundDomains does not list server.url host ' + host);
      }
    }
  }

  const locationPurpose = text.match(
    /<key>NSLocationWhenInUseUsageDescription<\/key>\s*<string>([^<]*)<\/string>/,
  );
  if (!locationPurpose?.[1].trim()) {
    fail('iOS foreground location purpose must be declared and non-empty');
  }
  if (text.includes('<key>NSAllowsArbitraryLoads</key>')) {
    fail('iOS must not disable App Transport Security globally');
  }
  if (!text.includes('finds X-Plane')) fail('iOS local-network reason must explain discovery');
}

const androidDiscovery = path.join(mobileRoot,
  'android/app/src/main/java/org/supino/navaid/XPlaneDiscoveryPlugin.java');
const androidActivity = path.join(mobileRoot,
  'android/app/src/main/java/org/supino/navaid/MainActivity.java');
const androidDiscoveryText = fs.existsSync(androidDiscovery)
  ? fs.readFileSync(androidDiscovery, 'utf8')
  : '';
if (!androidDiscoveryText.includes('239.255.1.1')) {
  fail('Android X-Plane BECN discovery plugin is missing');
}
if (!androidDiscoveryText.includes('UNTRUSTED_ORIGIN') ||
    !androidDiscoveryText.includes('probeBridge(host)')) {
  fail('Android X-Plane discovery must be production-bound and verify the bridge');
}
if (!fs.readFileSync(androidActivity, 'utf8').includes('registerPlugin(XPlaneDiscoveryPlugin.class)')) {
  fail('Android X-Plane discovery plugin is not registered');
}
const iosDelegate = fs.readFileSync(path.join(mobileRoot, 'ios/App/App/AppDelegate.swift'), 'utf8');
const iosStoryboard = fs.readFileSync(
  path.join(mobileRoot, 'ios/App/App/Base.lproj/Main.storyboard'), 'utf8');
if (!iosDelegate.includes('class XPlaneDiscoveryPlugin: CAPPlugin, CAPBridgedPlugin') ||
    !iosStoryboard.includes('customClass="NavAidBridgeViewController"')) {
  fail('iOS X-Plane bridge discovery plugin is not registered');
}
if (iosDelegate.includes('NWMulticastGroup')) {
  fail('iOS discovery must not require Apple restricted multicast entitlement');
}
if (!iosDelegate.includes('UNTRUSTED_ORIGIN') ||
    !iosDelegate.includes('interface.ifa_netmask') ||
    !iosDelegate.includes('LOCAL_NETWORK_DENIED')) {
  fail('iOS X-Plane discovery must be production-bound and subnet-aware');
}

console.log('Capacitor mobile wrapper ok');
