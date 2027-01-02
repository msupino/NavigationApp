// @ts-check
// On-demand generator for the GitHub wiki screenshots. Not part of the regular
// suite. Run against the wiki clone's img/ dir:
//   WIKI_IMG=/path/to/NavigationApp.wiki/img \
//     npx playwright test tests/wiki-screenshots.spec.js --reporter=line
//
// Mirrors og-preview.spec.js: seed the canonical demo route, drive the real UI
// into each documented state, screenshot at the page's historical dimensions.
const { test, expect } = require('./_setup');
const path = require('path');
const fs = require('fs');
const { LLHZ, LLHA } = require('./_airfieldArp');
const { flight } = require('./helpers-flight');

const OUT = process.env.WIKI_IMG ||
  path.join(__dirname, '..', '..', 'wiki', 'img');

// On-demand only: without WIKI_IMG (set by wiki-screenshots.yml) the whole
// suite skips, so regular CI / local `npm test` runs neither burn ~a minute
// of screenshotting nor write stray JPEGs outside the repo.
test.skip(!process.env.WIKI_IMG,
  'wiki-screenshot generator — set WIKI_IMG to run');

// Same 11-waypoint LLHZ→LLHA coastal demo route as og-preview / share-route,
// so every screenshot shows one consistent flight.
const ROUTE = [
  { lat: LLHZ.lat, lng: LLHZ.lng, name: 'LLHZ' },
  { lat: 32.21861, lng: 34.88250, name: 'BAZRA' },
  { lat: 32.25722, lng: 34.89111, name: 'DEROR' },
  { lat: 32.32306, lng: 34.90389, name: 'SHARO' },
  { lat: 32.46472, lng: 34.91222, name: 'HADRA' },
  { lat: 32.59194, lng: 34.94639, name: 'FRDIS' },
  { lat: 32.71444, lng: 34.97083, name: 'BOREN' },
  { lat: 32.75389, lng: 34.93694, name: 'HOTRM' },
  { lat: 32.79611, lng: 34.94333, name: 'DAROM' },
  { lat: 32.84111, lng: 34.98111, name: 'GALIM' },
  { lat: LLHA.lat, lng: LLHA.lng, name: 'LLHA' },
];

test.describe.configure({ timeout: 60000 });   // tiles + plate loads are slow

async function boot(page, lang, query = '') {
  await page.addInitScript(() => {
    try {
      localStorage.clear(); sessionStorage.clear();
      // toolbar sections closed → clean map (each shot opens only what it needs)
      for (const s of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings'])
        localStorage.setItem('navaid.sec.' + s, '0');
      localStorage.setItem('navaid.layer', 'CVFR');
    } catch (e) {}
  });
  await page.goto('?lang=' + lang + query);
  await page.waitForFunction(() =>
    typeof state !== 'undefined' && typeof draw === 'function' && !!window.airfields);
  // The boot splash sits above everything at a high z-index; element-clipped
  // shots (e.g. the Extra-layers panel body) otherwise capture the splash,
  // not the UI. Drop it once the app is live.
  await page.evaluate(() => {
    const el = document.getElementById('boot-loading');
    if (el) el.remove();
  });
}

async function seedRoute(page) {
  await page.evaluate((route) => {
    state.waypoints = route.map(w => ({ lat: w.lat, lng: w.lng, name: w.name }));
    syncLegs();
    fitView();
    draw();
  }, ROUTE);
  await page.waitForTimeout(2500);   // tiles settle
}

async function save(page, name, clip) {
  await keep(page, name, await page.screenshot({
    type: 'jpeg', quality: 85, fullPage: false, ...(clip ? { clip } : {}),
  }));
}

// Writes the picture only when it differs to the eye from the one the wiki has. Every run encodes
// a slightly different file (a tile a shade off, the build number in the legend), and each one
// pushed stays in the wiki's history for good: a hundred pictures a night would be gigabytes a year.
const CHANGED_SHARE = 0.002;   // of the picture's points
async function keep(page, name, shot) {
  const file = path.join(OUT, name + '.jpg');
  fs.mkdirSync(OUT, { recursive: true });
  let old = null;
  try { old = fs.readFileSync(file); } catch (e) { /* a new picture */ }
  if (old) {
    // On a page of its own: the app's would refuse or restyle what it is given.
    const blank = await page.context().newPage();
    const share = await blank.evaluate(async ([a, b]) => {
      const pixels = async (data) => {
        const img = new Image();
        img.src = 'data:image/jpeg;base64,' + data;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        return { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data };
      };
      const [x, y] = [await pixels(a), await pixels(b)];
      if (x.w !== y.w || x.h !== y.h) return 1;
      let n = 0;
      for (let i = 0; i < x.d.length; i += 4)
        if (Math.abs(x.d[i] - y.d[i]) + Math.abs(x.d[i + 1] - y.d[i + 1]) + Math.abs(x.d[i + 2] - y.d[i + 2]) > 60) n++;
      return n / (x.w * x.h);
    }, [old.toString('base64'), shot.toString('base64')]).catch(() => 1);
    await blank.close();
    if (share < CHANGED_SHARE) return;
  }
  fs.writeFileSync(file, shot);
}

test.describe('wiki screenshots', () => {
  // ── Overview (full map + route) ──────────────────────────────────────────
  for (const [name, lang] of [['01-overview-en', 'en'], ['02-overview-he', 'he']]) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await boot(page, lang);
      await seedRoute(page);
      await save(page, name);
    });
  }

  // ── Flight Plan modal ────────────────────────────────────────────────────
  for (const [name, lang] of [['03-flight-plan', 'en'], ['03-flight-plan-he', 'he']]) {
    test(name, async ({ page }) => {
      // The plan modal (vertical profile + full leg table incl. the Freq
      // column) is wider than 1280 and gets clipped on the right; give it room.
      await page.setViewportSize({ width: 1600, height: 900 });
      await boot(page, lang);
      await seedRoute(page);
      await page.evaluate(() => showFlightPlan());
      await page.waitForTimeout(500);
      await save(page, name);
    });
  }

  // ── Flight planning form ─────────────────────────────────────────────────
  for (const [name, lang] of [['15-planning-form', 'en'], ['15-planning-form-he', 'he']]) {
    test(name, async ({ page }) => {
      // 23 columns plus the two editors beside each other: the widest window the app has.
      await page.setViewportSize({ width: 1700, height: 1000 });
      await boot(page, lang);
      await seedRoute(page);
      await page.evaluate(() => {
        // A met table and a compass card, so the picture shows the sheet doing its arithmetic
        // rather than an empty form: the exercise's own figures.
        const cfg = NavAid.navLog.config();
        cfg.met = [
          { alt: 2000, dir: 315, kt: 17, tempC: 10 },
          { alt: 3000, dir: 290, kt: 17, tempC: 8 },
          { alt: 4000, dir: 300, kt: 20, tempC: 6 },
          { alt: 5000, dir: 300, kt: 22, tempC: 4 },
          { alt: 6000, dir: 320, kt: 25, tempC: 2 },
        ];
        cfg.deviation = [
          { mh: 0, ch: 358 }, { mh: 30, ch: 27 }, { mh: 60, ch: 59 }, { mh: 90, ch: 90 },
          { mh: 120, ch: 122 }, { mh: 150, ch: 152 }, { mh: 180, ch: 180 }, { mh: 210, ch: 209 },
          { mh: 240, ch: 241 }, { mh: 270, ch: 272 }, { mh: 300, ch: 300 }, { mh: 330, ch: 332 },
        ];
        NavAid.navLog.save(cfg);
        // The docked search sits over the form's top-left corner on a wide screen.
        if (typeof hideSearchOverlay === 'function') hideSearchOverlay();
        const overlay = document.getElementById('search-overlay');
        if (overlay) overlay.classList.add('hidden');
        NavAid.navLog.show();
      });
      await page.waitForSelector('.navlog-table tr.navlog-row');
      await page.waitForTimeout(400);
      await save(page, name);
    });
  }

  // ── Floating search overlay (with results) ───────────────────────────────
  for (const [name, lang, q] of [['04-search', 'en', 'her'], ['04-search-he', 'he', 'הרצ']]) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 820 });
      await boot(page, lang);
      await seedRoute(page);
      await page.evaluate(() => showSearchOverlay());
      const input = page.locator('#wp-search');
      await input.fill(q);
      await page.waitForTimeout(600);   // debounced results
      await save(page, name);
    });
  }

  // ── Airfield charts modal ────────────────────────────────────────────────
  for (const [name, lang] of [['05-charts', 'en'], ['05-charts-he', 'he']]) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 820 });
      await boot(page, lang);
      await seedRoute(page);
      await page.evaluate(() => showChartsModal('LLHZ'));
      await page.waitForTimeout(600);
      await save(page, name);
    });
  }

  // ── Inspector (a leg selected) ───────────────────────────────────────────
  for (const [name, lang] of [['06-inspector', 'en'], ['06-inspector-he', 'he']]) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 820 });
      await boot(page, lang);
      await seedRoute(page);
      await page.evaluate(() => {
        state.selected = { type: 'wp', index: 5 };
        showInspector();
        draw();
      });
      await page.waitForTimeout(400);
      await save(page, name);
    });
  }

  // ── Extra-layers menu (just the floating panel) ──────────────────────────
  // The "Extra layers" toolbar section is data-sec="weather"; its body floats.
  test('07-extra-layers', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await boot(page, 'en');
    await page.locator('[data-sec="weather"] .tb-section-head').click();
    const body = page.locator('[data-sec="weather"] .tb-section-body');
    await body.waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
    await keep(page, '07-extra-layers', await body.screenshot({ type: 'jpeg', quality: 90 }));
  });

  // ── Social preview card (wiki copy) ──────────────────────────────────────
  test('og-preview', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 630 });
    await boot(page, 'en');
    await seedRoute(page);
    await save(page, 'og-preview');
  });
});

// ── One picture per window and layer ───────────────────────────────────────
// Each is taken in both languages, as <name>.jpg and <name>-he.jpg. `go` brings the app to the
// state shown; `clip` cuts the picture to an element. The clock is fixed and the feeds are made up
// (SAMPLE / TEST in the text), so a picture changes only when the app does.
// A page shows one as img/<name>.jpg; tests/wiki-patches.spec.js checks that the name is in this list.
const MORNING = new Date('2027-01-03T08:30:00Z');   // a Sunday: the fields are open
const SAMPLE_NOTAM = {
  generatedAt: '2027-01-03T08:00:00Z', source: 'sample', fir: 'LLLL', notams: [
    { id: 'X0001/27', icao: 'LLHZ', start: '2027-01-03T06:00:00Z', end: '2027-01-03T16:00:00Z', geom: null,
      text: 'X0001/27 LLHZ E) SAMPLE: TWY B CLSD DUE WIP.' },
    { id: 'X0002/27', icao: 'LLLL', start: '2027-01-03T06:00:00Z', end: '2027-01-04T16:00:00Z',
      geom: { type: 'circle', lat: 32.40, lng: 34.95, radiusNm: 3 },
      text: 'X0002/27 LLLL E) SAMPLE: AREA CLSD DUE FIREFIGHTING, RADIUS 3NM, SFC-3000FT AMSL.' },
    { id: 'X0003/27', icao: 'LLLL', start: '2027-01-03T06:00:00Z', end: '2027-01-05T16:00:00Z',
      geom: { type: 'polygon', coords: [[32.62, 34.98], [32.70, 35.12], [32.58, 35.20], [32.52, 35.06]] },
      text: 'X0003/27 LLLL E) SAMPLE: PJE WILL TAKE PLACE WI AREA, SFC-FL100.' },
    { id: 'X0004/27', icao: 'LLHA', start: '2027-01-04T06:00:00Z', end: '2027-01-04T12:00:00Z', geom: null,
      text: 'X0004/27 LLHA E) SAMPLE: FUEL NOT AVBL.' },
  ],
};
const SAMPLE_SIGMET = {
  generatedAt: '2027-01-03T08:00:00Z', source: 'sample', sigmets: [{
    id: 'LLLL-1', firId: 'LLLL', firName: 'TEL AVIV', hazard: 'TS', qualifier: 'OBSC', base: 0, top: 30000,
    validFrom: Date.parse('2027-01-03T07:00:00Z') / 1000, validTo: Date.parse('2027-01-03T12:00:00Z') / 1000,
    coords: [[32.95, 34.35], [32.95, 34.85], [32.35, 34.75], [32.35, 34.25]],
    raw: 'LLLL SIGMET 1 VALID 030700/031200 LLBD- SAMPLE OBSC TS FCST TOP FL300',
  }],
};
// A METAR for every field the pages show, and a calm forecast for whatever points are asked.
const SAMPLE_WX = { generatedAt: '2027-01-03T08:20:00Z', source: 'sample', stations: Object.fromEntries(['LLHZ', 'LLHA', 'LLBG'].map((icao) => [icao, {
  metar: { icaoId: icao, obsTime: Date.parse('2027-01-03T08:20:00Z') / 1000, temp: 17, dewp: 9, wdir: 290, wspd: 9, visib: '10', altim: 1018,
    clouds: [{ cover: 'FEW', base: 3500 }], rawOb: icao + ' 030820Z 29009KT 9999 FEW035 17/09 Q1018' } }])) };
function forecast(url) {
  const q = new URL(url).searchParams, val = { temperature_2m: 17, dew_point_2m: 9, pressure_msl: 1018, surface_pressure: 1015,
    wind_speed_10m: 9, windspeed_10m: 9, wind_direction_10m: 290, winddirection_10m: 290, visibility: 20000 };
  const list = (k) => (q.get(k) || '').split(',').filter(Boolean), of = (v) => (v in val ? val[v] : /direction/.test(v) ? 300 : /speed/.test(v) ? 15 : 0);
  const iso = Array.from({ length: 96 }, (_, h) => Date.UTC(2027, 0, 2, h));
  const time = iso.map((t) => (q.get('timeformat') === 'unixtime' ? t / 1000 : new Date(t).toISOString().slice(0, 16)));
  const one = (lat, i) => ({ latitude: +lat, longitude: +(q.get('longitude') || '').split(',')[i], elevation: 0,
    current: { time: time[32], ...Object.fromEntries(list('current').map((v) => [v, of(v)])) },
    hourly: { time, ...Object.fromEntries(list('hourly').map((v) => [v, time.map(() => of(v))])) } });
  const all = (q.get('latitude') || '').split(',').map(one);
  return all.length > 1 ? all : all[0];
}
const press = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const tick = (page, ...ids) => page.evaluate((list) => {
  for (const id of list) { const cb = document.getElementById(id); if (!cb.checked) cb.click(); }
}, ids);
const view = (page, lat, lng, zoom) => page.evaluate((v) => map.setView([v[0], v[1]], v[2], { animate: false }), [lat, lng, zoom]);
const inspect = (page, sel) => page.evaluate((x) => { state.selected = x; showInspector(); draw(); }, sel);
const inspectField = (page, icao) => page.evaluate((i) => {
  state.selected = { type: 'airfield', index: airfields.findIndex(a => a.name === i) }; showInspector(); draw();
}, icao);
const menu = (sec, more) => ({ size: [1280, 1000], clip: `[data-sec="${sec}"] .tb-section-body`,
  go: (page) => page.locator(`[data-sec="${sec}"] .tb-section-head`).click(), ...more });
// A position without asking the machine for one: the same shape a fix has, between SHARO and HADRA.
const fly = (page) => page.evaluate(() => {
  const fix = () => ({ coords: { latitude: 32.385, longitude: 34.9076, accuracy: 6, altitudeAccuracy: 8,
    heading: 3, speed: 48.9, altitude: 457 }, timestamp: Date.now() });
  Object.defineProperty(navigator.geolocation, 'watchPosition', { configurable: true, value: (cb) => {
    cb(fix()); return setInterval(() => cb(fix()), 1000); } });
  Object.defineProperty(navigator.geolocation, 'clearWatch', { configurable: true, value: (id) => clearInterval(id) });
  startLiveLocation();
});
const recording = (page, then) => page.evaluate(([f, what]) => {
  const e = { id: 'rec1', name: 'LLHZ - LLHA', savedAt: '2027-01-01T09:00:00Z', kind: 'gps', detail: 1,
    plan: f.plan, track: thinRecording(f.fixes) };
  persistRouteLibrary([e]);
  if (what === 'debrief') { NavAid.debrief.open(e); NavAid.debrief._seek(1300); }
  if (what === 'saved') showRouteLibraryModal();
}, [flight(), then]);

const PHONE = { phone: true };
const WIN = '.modal:visible, .modal-box:visible, .sim-modal:visible';   // the open window
const SHOTS = {
  'toolbar': { go: async () => {}, clip: '#toolbar' , pad: 0 },
  'menu-edit': menu('build'),
  'menu-map': menu('view'),
  'menu-display': menu('display'),
  'menu-charts': menu('charts'),
  'menu-export': menu('export'),
  'menu-settings': menu('settings', { size: [1280, 1500] }),
  'print-frame': { go: async (p) => { await p.evaluate(() => { map.setZoom(map.getZoom() - 0.75, { animate: false }); }); await press(p, '#page-a4'); await press(p, '#print-fit'); } },
  'phone': { ...PHONE, go: async () => {} },
  'phone-menu': { ...PHONE, go: (p) => p.locator('.deck-btn-menu').tap() },
  'phone-inspector': { ...PHONE, go: (p) => inspect(p, { type: 'leg', index: 3 }) },
  'phone-flight': { ...PHONE, go: async (p) => { await fly(p); } },
  'phone-debrief': { ...PHONE, bare: true, go: (p) => recording(p, 'debrief') },
  'inspector-leg': { go: (p) => inspect(p, { type: 'leg', index: 3 }), clip: '#inspector' },
  'inspector-airfield': { size: [1280, 1000], go: (p) => inspectField(p, 'LLHA'), clip: '#inspector' },
  'right-click': { go: async (p) => { const at = await p.evaluate(() => map.latLngToContainerPoint([32.59194, 34.94639]));
    await p.mouse.click(at.x, at.y, { button: 'right' }); } },
  'rotated': { go: (p) => p.evaluate(() => { map.setBearing(320); refreshDial(); draw(); }) },
  'comm-failure': { go: async (p) => { await p.evaluate(() => { document.getElementById('gps-live').disabled = true; }); await view(p, 32.3, 34.9, 11); await press(p, '#commfail-btn'); await p.locator('.follow-me-ask-ok').click(); await p.waitForTimeout(1500); } },
  'divert': { go: async (p) => { await p.evaluate(() => { document.getElementById('gps-live').disabled = true; }); await view(p, 32.45, 34.95, 10); await press(p, '#divert-btn'); await p.locator('.divert-list').waitFor(); } },
  'route-check': { clip: WIN, go: (p) => press(p, '#route-check-btn') },
  'frequency-map': { go: (p) => view(p, 32.24, 34.89, 12) },
  'frequency-table': { clip: WIN, go: (p) => p.evaluate(() => showFreqTableModal()) },
  'vor': { go: async (p) => { await tick(p, 'vor-cb', 'vor-fix-cb');
    await p.evaluate(() => { const v = document.getElementById('vor-ref-select'); v.value = [...v.options].find((o) => /NAT/.test(o.value + o.text)).value; v.dispatchEvent(new Event('change', { bubbles: true })); });
    await view(p, 32.38, 34.93, 11); } },
  'notam-list': { clip: WIN, go: (p) => press(p, '#notam-list-btn') },
  'notam-map': { go: async (p) => { await tick(p, 'notam-cb'); await view(p, 32.5, 34.98, 11); } },
  'sigmet-map': { go: async (p) => { await tick(p, 'sigmet-cb'); await view(p, 32.6, 34.75, 10); } },
  'airspace': { go: async (p) => { await tick(p, 'airspace-cb'); await view(p, 32.5, 34.95, 10); } },
  'terrain': { go: async (p) => { await tick(p, 'msa-cb'); await view(p, 32.6, 34.95, 11); } },
  'circuits': { bare: true, go: async (p) => { await tick(p, 'circuit-cb'); await view(p, 32.1806, 34.8347, 14); } },
  'training-areas': { bare: true, go: async (p) => { await tick(p, 'training-cb'); await view(p, 32.24, 34.86, 12); } },
  'lsa-bubbles': { bare: true, go: async (p) => { await p.evaluate(() => { const s = document.getElementById('layer-select'); s.value = 'Low Alt'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await view(p, 32.3, 34.95, 11); } },
  'in-flight': { go: async (p) => { await fly(p); await p.waitForTimeout(1500); await p.evaluate(() => map.setZoom(12, { animate: false })); } },
  'saved-routes': { clip: WIN, go: (p) => recording(p, 'saved') },
  'flight-debrief': { bare: true, go: (p) => recording(p, 'debrief') },
  'flight-debrief-window': { bare: true, go: (p) => recording(p, 'debrief'), clip: '#debrief' },
  'follow-me': { clip: WIN, go: async (p) => { await fly(p); await p.waitForTimeout(1500); await press(p, '#follow-me'); await p.waitForTimeout(1500); } },
  'route-sync': { clip: WIN, go: (p) => press(p, '#live-route') },
  'offline-maps': { clip: WIN, go: (p) => press(p, '#offline-tiles-btn') },
  'map-tour': { go: (p) => p.evaluate(() => NavAid.tour.start()) },
  'safety-notice': { clip: WIN, bare: true, go: (p) => p.evaluate(() => { window.__navaidNoDisclaimer = false; NavAid.showDisclaimer(); }) },
  'simulator': { clip: WIN, go: (p) => press(p, '#sim-trigger') },
  'submit-plan': { clip: WIN, size: [1280, 1000], go: (p) => p.evaluate(() => showFplDialog()) },
  'tuning-panel': { query: '&tune=1', go: async () => {} },
  'map-editor': { query: '&editor=1', go: async () => {} },
  'note': { go: async (p) => { await p.evaluate(() => { state.notes = (state.notes || []).concat([{ lat: 32.37, lng: 34.82, text: S.dir === 'rtl' || document.documentElement.lang === 'he' ? 'נקודת צילום' : 'Photo point' }]); draw(); }); await view(p, 32.36, 34.88, 12); } },
  'legs': { go: (p) => view(p, 32.4, 34.92, 12) },
  'return-path': { go: async (p) => { await tick(p, 'ret-cb'); await view(p, 32.4, 34.92, 12); } },
  'assistant': { go: async (p) => { await p.evaluate(() => { setTune('featureAssistant', true); refreshAssistantFeature(); }); await p.locator('.assistant-fab').click(); } },
  'templates': { clip: WIN, go: (p) => p.evaluate(() => showRouteTemplatesModal()) },
  'magnifier': { go: async (p) => { await press(p, '#tool-magnifier');
    await p.evaluate(() => { const z = document.getElementById('mag-zoom'); z.value = '2.5'; z.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.mouse.move(560, 400); await p.mouse.move(600, 420, { steps: 5 }); } },
  'pilot-details': { clip: WIN, go: (p) => p.evaluate(() => openPilotSettings()) },
  'route-profile': { clip: '*:has(> .route-profile-head)', go: async (p) => { await recording(p, 'saved'); await p.locator('.route-library-profile').first().click(); } },
  'quick-layers': { go: (p) => p.locator('#edit-col-layers').click() },
  'compass': { clip: WIN, go: (p) => p.evaluate(() => NavAid.compass.show()) },
  'aircraft': { clip: WIN, go: (p) => press(p, '#aircraft-settings') },
};

for (const [name, shot] of Object.entries(SHOTS)) {
  test.describe('wiki pictures', () => {
    test.use({
      viewport: shot.phone ? { width: 390, height: 844 } : { width: (shot.size || [1280])[0], height: (shot.size || [0, 820])[1] },
      deviceScaleFactor: shot.phone || shot.clip ? 1.5 : 1, isMobile: !!shot.phone, hasTouch: !!shot.phone,
      timezoneId: 'Asia/Jerusalem', useGistSnapshot: true,
    });
    for (const lang of ['en', 'he']) {
      const file = name + (lang === 'he' ? '-he' : '');
      test(file, async ({ page }) => {
        await page.clock.install({ time: MORNING });
        const feed = (re, body) => page.route(re, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }));
        await feed(/\/notam\.json/, SAMPLE_NOTAM);
        await feed(/\/sigmet\.json/, SAMPLE_SIGMET);
        await feed(/\/wx\.json/, SAMPLE_WX);
        await page.route((u) => u.hostname === 'api.open-meteo.com', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(forecast(r.request().url())) }));
        // Nothing here joins or publishes to a live server.
        await page.routeWebSocket(/.*/, () => {});
        await boot(page, lang, shot.query);
        if (!shot.bare) {
          await page.evaluate(() => loadCommChange());
          await seedRoute(page);
          await page.evaluate(() => { seedCommChangeNotes(); draw(); });
        }
        // The docked search lies over the map's corner, which is what most of these show.
        if (!shot.phone) await page.evaluate(() => { const o = document.getElementById('search-overlay'); if (o) o.classList.add('hidden'); });
        await shot.go(page);
        await page.waitForFunction(() => [...document.querySelectorAll('img.leaflet-tile')].every((i) => i.complete),
          null, { timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(1500);
        await page.evaluate(() => {
          document.querySelectorAll('.edit-col-blink').forEach((b) => b.classList.remove('edit-col-blink'));
          if (document.activeElement) document.activeElement.blur();
        });
        let clip;
        if (shot.clip) {
          await expect(page.locator(shot.clip).first()).toBeVisible();
          const b = await page.locator(shot.clip).first().boundingBox(), pad = shot.pad === undefined ? 8 : shot.pad;
          const v = page.viewportSize(), x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
          clip = { x, y, width: Math.min(v.width, b.x + b.width + pad) - x, height: Math.min(v.height, b.y + b.height + pad) - y };
        }
        await save(page, file, clip);
      });
    }
  });
}

// The watch: its pages side by side, out of the store pictures the watch's own tests render
// (StoreScreenshotTest.kt, collected by scripts/appstore-screenshots.mjs --wear).
test.describe('wiki watch pictures', () => {
  test.skip(!process.env.WIKI_WEAR, 'set WIKI_WEAR to the folder of the Wear OS pictures');
  for (const lang of ['en', 'he']) {
    const file = 'watch' + (lang === 'he' ? '-he' : '');
    test(file, async ({ page }) => {
      const dir = path.join(process.env.WIKI_WEAR || '', lang);
      const shots = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
      expect(shots.length).toBe(6);
      await page.setViewportSize({ width: 1216, height: 820 });
      await page.setContent(`<body dir="${lang === 'he' ? 'rtl' : 'ltr'}" style="margin:0;padding:12px;background:#000;display:flex;flex-wrap:wrap;gap:12px 16px">`
        + shots.map((f) => `<img width="384" height="384" src="data:image/png;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}">`).join(''));
      await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
      await save(page, file);
    });
  }
});

// The phone's home-screen widget, drawn by its own test (WidgetPictureTest.java) from the widget's layout.
test.describe('wiki widget pictures', () => {
  test.skip(!process.env.WIKI_WEAR, 'set WIKI_WEAR to the folder of the native pictures');
  for (const lang of ['en', 'he']) {
    const file = 'widget' + (lang === 'he' ? '-he' : '');
    test(file, async ({ page }) => {
      const data = fs.readFileSync(path.join(process.env.WIKI_WEAR || '', 'widget', lang + '.png')).toString('base64');
      await page.setContent(`<body style="margin:0"><img style="display:block" src="data:image/png;base64,${data}">`);
      const size = await page.evaluate(async () => { const i = document.images[0]; await i.decode(); return { width: i.naturalWidth, height: i.naturalHeight }; });
      await page.setViewportSize(size);
      await save(page, file);
    });
  }
});
