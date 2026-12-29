#!/usr/bin/env node
// Package the web app INSIDE the native app, instead of loading it from the site.
//
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const mobileRoot = path.resolve(scriptDir, '..');
export const repoRoot = path.resolve(mobileRoot, '..');
export const docsDir = path.join(repoRoot, 'docs');
// NAVAID_WWW lets a test build somewhere else instead of over a developer's APK build.
export const wwwDir = process.env.NAVAID_WWW ? path.resolve(process.env.NAVAID_WWW) : path.join(mobileRoot, 'www');
export const configPath = path.join(mobileRoot, 'capacitor.config.json');

export const REMOTE_URL = 'https://navaid.supino.org';

// Directories the bundle deliberately leaves on the server. Every one of them is DATA the
// app fetches when a pilot asks for it, not part of the app: bundling them would add
// hundreds of megabytes to a download for imagery most flights never open, and they would
// be stale the moment a chart cycle changes. The app already fetches them over the network
// and caches what it is told to.
export const LEAVE_ON_THE_SERVER = [
  'byop',          // bring-your-own-plates uploads: the largest directory by far
  'legacy',        // the pre-rewrite app, kept for links
  'tiles',         // offline tile packs are downloaded on request, by the pilot
  'ota',           // the update manifest describes a bundle; it is not part of one
  // When the bundle is built from the ASSEMBLED site (the deploy does, see build-ota.mjs),
  // these sit beside production: the dev build and the PR previews. Never ship them.
  'staging',
  'pr',
  'branch',
];

// A file the app cannot start without. If the bundle is missing one of these it is not a
// bundle, it is a broken app that would pass review and fail on a phone.
export const MUST_BUNDLE = [
  'index.html',
  'data/gist-snapshot.js',
  'manifest.json',
  'app/core.js',
  'app/native-tiles.js',
  'app/ota.js',
  'app/ui.js',
  'app/io.js',
  'app/draw.js',
  'app/disclaimer.js',
  'app/leaflet/leaflet.css',
  'app/leaflet/leaflet-1.9.4.js',
  'app/leaflet/leaflet-rotate-0.2.8.js',
  'app/leaflet/leaflet-imageoverlay-rotated-0.2.1.js',
  'i18n/he/strings.js',
  'terms.html',
  'privacy.html',
];

const skip = (rel) => LEAVE_ON_THE_SERVER.some(
  (dir) => rel === dir || rel.startsWith(dir + path.sep) || rel.startsWith(dir + '/'));

export function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full);
    if (skip(rel)) continue;
    if (entry.isDirectory()) walk(full, base, out);
    else if (entry.isFile()) out.push({ rel, size: fs.statSync(full).size });
  }
  return out;
}

export function remoteConfig() {
  return {
    appId: 'org.supino.navaid',
    appName: 'NavAid',
    webDir: 'shell',
    ios: {
      limitsNavigationsToAppBoundDomains: true,
      includePlugins: [
        '@capacitor-community/text-to-speech',
        '@capacitor/filesystem',
        '@capacitor/share',
        '@capacitor/local-notifications',
        '@capgo/capacitor-social-login',
        // No @capgo/capacitor-updater on iOS: the App Store build runs only the code Apple
        // reviewed (App Review 2.5.2, rejection of 1.36). docs/app/ota.js finds no plugin
        // there and does nothing; Android keeps over-the-air updates.
        '@capacitor/network',
        '@capacitor/preferences',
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
        '@capacitor/inappbrowser',
        // NOTAM alerts with the app closed (#3225): shell/runners/notam-alerts.js.
        '@capacitor/background-runner',
        // Instant alerts from the push worker (relay/push): push-alerts.js.
        '@capacitor/push-notifications',
      ],
    },
    // The updater is installed in both modes -- one plugin graph, one thing to get wrong --
    // but it acts only where there is something to update. The remote shell IS the live
    // site, so nothing here may run on its own: every decision is made in docs/app/ota.js.
    //
    // statsUrl: '' is not a formality. Left unset it defaults to Capgo's own server, and the
    // NATIVE lifecycle reports to it -- a device id, the app and OS version, every time the
    // app is backgrounded -- with autoUpdate off and this app never having talked to Capgo.
    // The plugin skips the report when the URL is empty, which is the only way to say no.
    plugins: {
      CapacitorUpdater: { autoUpdate: false, resetWhenUpdate: true, statsUrl: '' },
      SocialLogin: SOCIAL_LOGIN,
      Keyboard: KEYBOARD,
      BackgroundRunner: NOTAM_RUNNER,
    },
    server: { url: REMOTE_URL, androidScheme: 'https' },
  };
}

// Sign-in is Google only (docs/app/gdrive.js). The social-login plugin bundles Facebook's SDK
// unless told otherwise, and that SDK declares the advertising ID -- Play then asks why the app
// uses it. The plugin's sync hook reads these providers and writes its own gradle.properties
// (a property in the app's gradle.properties is overridden by it), so this is the switch.
// Apple and X stay as they were: they bring no SDK of their own.
const SOCIAL_LOGIN = { providers: { google: true, facebook: false, apple: true, twitter: true } };

// The keyboard slides over the page instead of shrinking it (the map would redraw on every
// keystroke); docs/app/orientation-keyboard.js scrolls the field being typed in above it.
const KEYBOARD = { resize: 'none', resizeOnFullScreen: true };

// NOTAM alerts with the app closed (#3225, docs/app/notam-alerts.js). The runner is a file
// INSIDE the app (copied into www/ for an embedded build), so a change to it needs a store
// build. The label is the iOS task id: Info.plist's BGTaskSchedulerPermittedIdentifiers must
// name it. Asked for every 30 min; iOS and Android decide when, and may wait longer.
const NOTAM_RUNNER = {
  label: 'org.supino.navaid.notamcheck',
  src: 'runners/notam-alerts.js',
  event: 'checkNotams',
  repeat: true,
  interval: 30,
  autoStart: true,
};

export function embeddedConfig() {
  const config = remoteConfig();
  config.webDir = 'www';
  // Local assets are app-bound; keep bridge injection restricted in both modes.
  config.ios.limitsNavigationsToAppBoundDomains = true;
  // A bundle that never says it started is rolled back to the one before it. Ten seconds is
  // the plugin's own default and is the number docs/app/ota.js is written against: it calls
  // notifyAppReady() before anything else, so a bundle that cannot boot cannot strand a
  // pilot -- the previous one, or the one Apple reviewed, comes back on the next launch.
  config.plugins = {
    SocialLogin: SOCIAL_LOGIN,
    CapacitorUpdater: {
      autoUpdate: false,
      // The rollback window docs/app/ota.js is written against: it waits for the app to
      // actually be up -- chart, state, strings, boot overlay gone -- before reporting
      // health, and that has to fit inside this with room to spare on a cold device.
      appReadyTimeout: 20000,
      // Seconds. The plugin's default is 20, and on iOS that bounds the WHOLE download, not
      // just an idle gap: the ~40 MB update bundle needed over 16 Mbit/s to finish in time, so
      // the iPad failed every update with "timeout" while Android (idle timeouts only) was
      // fine (reported). Ten minutes covers a slow hangar Wi-Fi.
      responseTimeout: 600,
      resetWhenUpdate: true,
      statsUrl: '',
    },
    Keyboard: KEYBOARD,
    BackgroundRunner: NOTAM_RUNNER,
  };
  delete config.server.url;
  return config;
}

// The APK is served at the live site's own address, not Capacitor's default https://localhost.
// The APK before 1.9 LOADED the live site, so every saved route, recording and setting a pilot
// has is stored under https://navaid.supino.org -- and a WebView keeps each address's storage
// apart. Served anywhere else, the update opens on an empty app (1.9.0 did).
//
// Android only, which is why it is written into the synced Android config rather than into
// capacitor.config.json: iOS trusts capacitor://localhost (AppDelegate.isTrustedAppURL) and has
// no older data to keep. The cost, handled where it matters: at this address every request is
// answered from the package, so what the site serves that the package does not -- the update
// manifest (docs/app/ota.js, native HTTP) and the approach plates (io.js plateBase) -- is
// fetched another way.
export const ANDROID_HOSTNAME = 'navaid.supino.org';
export const androidConfigPath = path.join(mobileRoot, 'android/app/src/main/assets/capacitor.config.json');
export function patchAndroidHostname(file = androidConfigPath) {
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (config.server && config.server.url) throw new Error('remote config: nothing to serve locally');
  config.server = { ...(config.server || {}), hostname: ANDROID_HOSTNAME, androidScheme: 'https' };
  fs.writeFileSync(file, JSON.stringify(config, null, '\t') + '\n');
  return config;
}

export function writeConfig(config) {
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
}

const vendorDir = path.join(mobileRoot, 'vendor');
const vendorAssets = JSON.parse(fs.readFileSync(path.join(vendorDir, 'manifest.json'), 'utf8'));

export function validateVendorAssets(index = fs.readFileSync(path.join(docsDir, 'index.html'), 'utf8')) {
  for (const asset of vendorAssets) {
    const data = fs.readFileSync(path.join(vendorDir, asset.path));
    const actual = 'sha384-' + createHash('sha384').update(data).digest('base64');
    if (actual !== asset.integrity) throw new Error('Vendor integrity mismatch: ' + asset.path);
    if (index.includes(asset.url) && !index.includes(asset.integrity)) {
      throw new Error('Vendor asset differs from the pinned web dependency: ' + asset.url);
    }
  }
  embeddedIndex(index);
}

export function embeddedIndex(index) {
  for (const asset of vendorAssets) index = index.replaceAll(asset.url, 'vendor/' + asset.path);
  if (['https://unpkg.com/', 'https://cdn.jsdelivr.net/'].some(url => index.includes(url))) {
    throw new Error('Unbundled CDN dependency in index.html');
  }
  // data-refresh.js acts on iOS alone, and before any app script asks for a data file.
  return index.replace('<head>', '<head>\n  <script>window.__navaidEmbedded = true;</script>\n  <script src="data-refresh.js"></script>');
}

// `srcDir` is docs/ for a local build. The deploy passes the assembled production site
// instead, so the bundle carries the same cache-busted build the site serves.
export function copyBundle(srcDir = docsDir) {
  const srcIndex = fs.readFileSync(path.join(srcDir, 'index.html'), 'utf8');
  validateVendorAssets(srcIndex);
  const files = walk(srcDir);
  fs.rmSync(wwwDir, { recursive: true, force: true });
  for (const { rel } of files) {
    const dest = path.join(wwwDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(srcDir, rel), dest);
  }
  const missing = MUST_BUNDLE.filter((rel) => !fs.existsSync(path.join(wwwDir, rel)));
  if (missing.length) {
    throw new Error('bundle is missing files the app cannot start without: ' + missing.join(', '));
  }
  fs.cpSync(vendorDir, path.join(wwwDir, 'vendor'), { recursive: true });
  fs.cpSync(path.join(mobileRoot, 'shell', 'runners'), path.join(wwwDir, 'runners'), { recursive: true });
  fs.copyFileSync(path.join(mobileRoot, 'shell', 'data-refresh.js'), path.join(wwwDir, 'data-refresh.js'));
  fs.writeFileSync(path.join(wwwDir, 'index.html'), embeddedIndex(srcIndex));
  // A local build (from docs/, not the deployed site) still says which commit it is, the way
  // the deploy stamps the site: 'v1.0' alone names nothing.
  if (srcDir === docsDir) stampVersion(path.join(wwwDir, 'app', 'core.js'));
  const bundled = walk(wwwDir);
  const manifest = {
    // SOURCE_DATE_EPOCH (the commit time) when the deploy sets it: every deploy rebuilds the
    // update zip for the same production commit, and a zip that differed by a timestamp would
    // change its checksum under a phone that was halfway through downloading it.
    builtAt: (process.env.SOURCE_DATE_EPOCH
      ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000) : new Date()).toISOString(),
    files: bundled.length,
    bytes: bundled.reduce((sum, f) => sum + f.size, 0),
    // What this bundle holds, by content: docs/app/ota.js weighs a delta update against it, so the
    // update row says what will actually be downloaded rather than the full zip.
    hashes: Object.fromEntries(bundled.map(({ rel }) => [rel.split(path.sep).join('/'),
      createHash('sha256').update(fs.readFileSync(path.join(wwwDir, rel))).digest('hex')])),
    leftOnTheServer: LEAVE_ON_THE_SERVER,
    source: REMOTE_URL,
  };
  fs.writeFileSync(path.join(wwwDir, 'bundle-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

function stampVersion(core) {
  let sha = 'local';
  try {
    sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch (e) { /* not a checkout */ }
  const src = fs.readFileSync(core, 'utf8');
  fs.writeFileSync(core, src.replace(/version: '([0-9]+\.[0-9]+)(-[A-Za-z0-9]+)?'/, "version: '$1-" + sha + "'"));
}

function human(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

async function main(argv) {
  const args = new Set(argv.slice(2));
  if (args.has('--android-hostname')) {
    patchAndroidHostname();
    console.error('Android config -> served at https://%s (keeps the saved data of the APK before 1.9).', ANDROID_HOSTNAME);
    return 0;
  }
  if (args.has('--remote')) {
    writeConfig(remoteConfig());
    console.error('capacitor.config.json -> self-updating remote shell (' + REMOTE_URL + ')');
    console.error('Run `npm run sync` to push it into the native projects.');
    return 0;
  }
  if (args.has('--check')) {
    validateVendorAssets();
    const files = walk(docsDir);
    const bytes = files.reduce((sum, f) => sum + f.size, 0);
    console.error('Would bundle %d files, %s (leaving %s on the server).',
      files.length, human(bytes), LEAVE_ON_THE_SERVER.join(', '));
    const missing = MUST_BUNDLE.filter((rel) => !fs.existsSync(path.join(docsDir, rel)));
    if (missing.length) {
      console.error('MISSING from docs/: ' + missing.join(', '));
      return 1;
    }
    return 0;
  }
  const manifest = copyBundle();
  console.error('Bundled %d files, %s into mobile/www.', manifest.files, human(manifest.bytes));
  if (args.has('--embed')) {
    // The native package only: the update zip is built from copyBundle() alone.
    // The live gist into the package (scripts/write-gist-snapshot.mjs): a fresh APK opened with
    // no network starts with today's settings. Unreachable: the committed snapshot stays.
    const { writeSnapshot } = await import('../../scripts/write-gist-snapshot.mjs');
    const snap = await writeSnapshot(path.join(wwwDir, 'data', 'gist-snapshot.js'));
    console.error(snap.ok ? 'Gist snapshot: %d keys.' : 'Gist snapshot not refreshed (%s); using the committed one.', snap.ok ? snap.keys : snap.reason);
    // NAVAID_CHARTS=0 leaves them out (CI, which checks the app bundle, not the chart).
    if (process.env.NAVAID_CHARTS !== '0') {
      const { bundleCharts } = await import('./bundle-charts.mjs');
      const charts = await bundleCharts(wwwDir);
      console.error('Bundled CVFR z7-z12: %d tiles, %s.', charts.tiles, human(charts.bytes));
    }
    writeConfig(embeddedConfig());
    console.error('capacitor.config.json -> embedded build (no server.url).');
    console.error('Build and test this embedded binary (APK, or App Store candidate) before release.');
  } else {
    console.error('Config untouched: add --embed to point the native app at it.');
  }
  console.error('Run `npm run sync` to push it into the native projects.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv).then((code) => process.exit(code), (e) => { console.error(e.message); process.exit(1); });
}
