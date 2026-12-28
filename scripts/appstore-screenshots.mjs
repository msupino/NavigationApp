#!/usr/bin/env node
// Take the screenshots the App Store and Google Play listings show, from the real app, in
// English and Hebrew.
//
// The stores check sizes to the pixel, and by hand it is a simulator, a route built by hand and
// careful taps per size -- every time the listing changes. So it is a script: the same route, the
// same layers, the same panels, every time. The watches' pictures come from their own tests
// (StoreScreenshotTests.swift, StoreScreenshotTest.kt).
//
//   node scripts/appstore-screenshots.mjs                       # against a local server
//   node scripts/appstore-screenshots.mjs --base https://navaid.supino.org
//   node scripts/appstore-screenshots.mjs --device iphone       # one device only
//   node scripts/appstore-screenshots.mjs --wear mobile/android/wear/build/reports/paparazzi/debug
//                                                               # collect the Wear OS pictures instead
//   node scripts/appstore-screenshots.mjs --out DIR             # default build/store-screenshots
//
// Start a local server first if you are not using --base:
//   cd docs && python3 -m http.server 8000
//
// Written as <out>/<device>/<en|he>/<n>-<name>.png, which mobile/scripts/store-screenshots.mjs
// uploads. Never committed: they show chart tiles.
//
// Real chart imagery comes from OUR mirror (navaid-tiles.supino.org), never from
// flight-maps.com -- whose server it is, is the point. A screenshot with grey squares
// where the chart should be is not a screenshot, so this is the one thing here that does
// hit the network on purpose.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// In CSS pixels at the device's own scale factor, so the PNG comes out at the pixel size the store
// checks. Apple wants one set at the largest iPhone (6.9", 1320x2868) and one at the largest iPad
// (13", 2064x2752) and scales them down for the rest. Google Play wants phone, 7" and 10" tablet
// sets, the long side at most twice the short one.
export const DEVICES = {
  iphone: { width: 440, height: 956, scale: 3, pixels: '1320x2868' },
  ipad: { width: 1032, height: 1376, scale: 2, pixels: '2064x2752' },
  'android-phone': { width: 400, height: 800, scale: 3, pixels: '1200x2400' },
  'android-7': { width: 600, height: 960, scale: 2, pixels: '1200x1920' },
  'android-10': { width: 800, height: 1280, scale: 2, pixels: '1600x2560' },
};
export const LANGS = ['en', 'he'];

// One route, drawn the same way every time: the coastal CVFR flight the wiki shows, by its real
// reporting points.
const ROUTE = [
  { lat: 32.17944, lng: 34.83444, name: 'LLHZ' },
  { lat: 32.21861, lng: 34.88250, name: 'BAZRA' },
  { lat: 32.25722, lng: 34.89111, name: 'DEROR' },
  { lat: 32.32306, lng: 34.90389, name: 'SHARO' },
  { lat: 32.46472, lng: 34.91222, name: 'HADRA' },
  { lat: 32.59194, lng: 34.94639, name: 'FRDIS' },
  { lat: 32.80833, lng: 35.04278, name: 'LLHA' },
];

export const SHOTS = [
  { name: '1-route', what: 'the route on the CVFR chart' },
  { name: '2-plan', what: 'the flight plan and the terrain profile' },
  { name: '3-flight', what: 'in flight: live position and the data strip' },
  { name: '4-inspector', what: 'a waypoint\'s panel' },
  { name: '5-layers', what: 'the charts and layers' },
  { name: '6-weather', what: 'NOTAM and wind on the chart' },
];

function arg(name, fallback) {
  const at = process.argv.indexOf('--' + name);
  return at > -1 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
}

// The next 08:30 UTC: the pictures of a flight are taken in the morning. At night the app warns, rightly,
// that the fields are closed and the last landing has passed.
export function morning(now = new Date()) {
  const t = new Date(now); t.setUTCHours(8, 30, 0, 0);
  return t > now ? t : new Date(t.getTime() + 86400000);
}

// flight: the route, the plan and the flight, by the morning's clock. Otherwise the panels and layers
// that show live data, by the real one.
async function shoot(browser, deviceKey, lang, base, outDir, flight) {
  const device = DEVICES[deviceKey];
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.scale,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
    locale: lang === 'he' ? 'he-IL' : 'en-GB',
    timezoneId: 'Asia/Jerusalem',
  });
  // The safety notice, the tour and the pilot-details hint open on a first launch and would sit
  // over every screenshot. A store listing shows the app, not its front door -- the notice is in
  // the review notes, and a reviewer meets it on the first launch of the build itself.
  await context.addInitScript(() => {
    Object.assign(window, { __navaidNoDisclaimer: true, __navaidNoTour: true, __navaidNoPilotNudge: true });
  });
  const page = await context.newPage();
  if (flight) {
    await page.clock.install({ time: morning() });
    // The weather is now's, not that morning's: without it, so the plan carries no warning from it.
    await page.route(/wx\.json|api\.open-meteo\.com/, (r) => r.abort());
  }
  const dir = path.join(outDir, deviceKey, lang);
  fs.mkdirSync(dir, { recursive: true });
  // Every chart tile in view has arrived, then a moment for the overlays drawn over them.
  const settle = async (ms = 1200) => {
    await page.waitForFunction(() => {
      const t = [...document.querySelectorAll('img.leaflet-tile')];
      return t.length > 0 && t.every((i) => /** @type {HTMLImageElement} */ (i).complete);
    }, null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(ms);
  };
  const save = async (name) => {
    const file = path.join(dir, name + '.png');
    // The pilot button blinks after a start with no pilot details.
    await page.evaluate(() => document.querySelectorAll('.edit-col-blink').forEach((b) => b.classList.remove('edit-col-blink')));
    await page.screenshot({ path: file });
  };

  await page.goto(base + '?lang=' + lang, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof draw === 'function' && typeof syncLegs === 'function'
    && Array.isArray(airfields) && airfields.length && typeof loadCommChange === 'function');
  await page.evaluate(async (route) => {
    const boot = document.getElementById('boot-loading');
    if (boot) boot.remove();
    document.documentElement.classList.remove('app-booting');
    await loadCommChange();
    state.waypoints = route.map((w) => ({ lat: w.lat, lng: w.lng, name: w.name }));
    syncLegs();
    if (typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
    if (typeof fitView === 'function') fitView();
    draw();
  }, ROUTE);
  await settle(2000);
  if (flight) {
    await save('1-route');

    await page.evaluate(() => showFlightPlan());
    await page.waitForTimeout(1500);
    await page.evaluate(() => { const f = /** @type {HTMLElement} */ (document.activeElement); if (f) f.blur(); });
    await save('2-plan');
    await page.evaluate(() => closeFlightPlan());

    // A position, without asking a laptop for one: the same shape a fix has. On the leg from SHARO
    // to HADRA, at 95 kt and 1500 ft.
    await page.evaluate(() => {
      const fix = () => ({ coords: { latitude: 32.385, longitude: 34.9076, accuracy: 6, altitudeAccuracy: 8,
        heading: 3, speed: 48.9, altitude: 457 }, timestamp: Date.now() });
      Object.defineProperty(navigator.geolocation, 'watchPosition', { configurable: true, value: (cb) => {
        cb(fix());
        return setInterval(() => cb(fix()), 1000);
      } });
      Object.defineProperty(navigator.geolocation, 'clearWatch', { configurable: true, value: (id) => clearInterval(id) });
      startLiveLocation();
    });
    await page.waitForTimeout(1500);
    // Free the map from the aircraft, so it is not under the crosshair in the middle.
    await page.locator('#follow-lock').tap();
    await page.evaluate(() => map.setView([32.42, 34.915], 11, { animate: false }));
    await settle(2500);
    await save('3-flight');
  } else {
    await page.evaluate(() => { state.selected = { type: 'wp', index: 3 }; showInspector(); draw(); });
    await settle(2500);
    await save('4-inspector');
    await page.evaluate(() => { state.selected = null; showInspector(); draw(); });

    await page.locator('#edit-col-layers').tap();
    await page.waitForTimeout(800);
    await save('5-layers');
    await page.locator('#edit-col-layers').tap();

    await page.evaluate(() => {
      for (const id of ['notam-cb', 'airfield-wind-cb', 'windfield-cb']) {
        const cb = /** @type {HTMLInputElement} */ (document.getElementById(id));
        if (cb && !cb.checked) cb.click();
      }
    });
    await page.evaluate(() => map.setZoom(map.getZoom() - 1, { animate: false }));
    // The wind is drawn by a library that loads when it is first asked for.
    await page.waitForSelector('canvas.velocity-overlay', { state: 'attached', timeout: 30000 });
    await settle(6000);
    await save('6-weather');
  }
  await context.close();
  return dir;
}

// The Wear OS pictures (StoreScreenshotTest.kt), out of Paparazzi's report: it cuts the round
// screen out of a transparent square, and Google Play takes no transparency, so each is put on black.
export function wearShots(report) {
  const found = new Map();
  const runs = fs.readdirSync(path.join(report, 'runs')).filter((f) => f.endsWith('.js')).sort();
  for (const f of runs) {
    const m = fs.readFileSync(path.join(report, 'runs', f), 'utf8').match(/=\s*(\[[\s\S]*\]);?\s*$/);
    for (const e of m ? JSON.parse(m[1]) : []) {
      const t = e.testName.match(/StoreScreenshotTest#(\w+)_(en|he)$/);
      if (t) found.set(t[1] + '_' + t[2], { name: t[1], lang: t[2], file: path.join(report, e.file) });
    }
  }
  const order = ['map', 'card', 'course', 'info', 'nearest', 'buttons'];
  return [...found.values()].map((x) => ({ ...x, out: `${x.lang}/${order.indexOf(x.name) + 1}-${x.name}.png` }));
}

async function wear(browser, report, outDir) {
  const shots = wearShots(report);
  if (shots.length !== 12) throw new Error('expected 12 Wear pictures in ' + report + ', found ' + shots.length);
  const page = await browser.newPage({ viewport: { width: 384, height: 384 } });
  for (const s of shots) {
    const data = fs.readFileSync(s.file).toString('base64');
    await page.setContent('<body style="margin:0;background:#000"><img style="display:block;width:384px" src="data:image/png;base64,' + data + '">');
    await page.waitForFunction(() => document.images[0].complete);
    fs.mkdirSync(path.join(outDir, 'wear', s.lang), { recursive: true });
    await page.screenshot({ path: path.join(outDir, 'wear', s.out) });
  }
  await page.close();
  console.error('wear (384x384 px): %s', path.join(outDir, 'wear'));
}

async function main() {
  const { chromium } = await import('@playwright/test');
  const base = arg('base', 'http://127.0.0.1:8000/');
  const outDir = path.resolve(arg('out', path.join(repoRoot, 'build', 'store-screenshots')));
  const only = arg('device', null);
  const report = arg('wear', null);
  const keys = report ? [] : only ? only.split(',') : Object.keys(DEVICES);
  for (const key of keys) {
    if (!DEVICES[key]) throw new Error('unknown device: ' + key + ' (have: '
      + Object.keys(DEVICES).join(', ') + ')');
  }
  const browser = await chromium.launch();
  try {
    if (report) await wear(browser, path.resolve(report), outDir);
    for (const key of keys) {
      const dirs = await Promise.all(LANGS.flatMap((lang) => [true, false].map((flight) =>
        shoot(browser, key, lang, base.endsWith('/') ? base : base + '/', outDir, flight))));
      console.error('%s (%s px): %s', key, DEVICES[key].pixels, [...new Set(dirs)].join(', '));
    }
  } finally { await browser.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(String(error && error.message || error)); process.exit(1); });
}
