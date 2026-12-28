// @ts-check
// QNH on the watch faces (Pixel Watch complication, Apple Watch complication): the QNH of the
// nearest airfield with a METAR, in inches of mercury, with its ICAO -- the setting ATC gives.
// The phone works it out and hands it to the watches in the home snapshot (home-widget.js), the
// one they already get: `qnh: { icao, inHg, hPa, at }`, or null when no station is current.
// Nearest to the phone's own position while it has a recent fix, to the home base otherwise.
const { test, expect } = require('./_setup');

const MIN = 60;
async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    window.__widget = [];
    window.__watch = [];
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android',
      Plugins: { HomeWidget: { update: async (a) => { window.__widget.push(JSON.parse(a.json)); return {}; } },
        NavAidWear: { publishHome: async (a) => { window.__watch.push(JSON.parse(a.json)); return {}; } } } };
    try {
      localStorage.removeItem('navaid.pilot.homeBase');
      if (o.home) localStorage.setItem('navaid.pilot.homeBase', o.home);
    } catch (e) { /* */ }
  }, opts);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.homeWidget && NavAid.watchExtras &&
    Array.isArray(window.airfields) && window.airfields.length > 0);
  // Three stations: Haifa and Ben Gurion current, Eilat (Ramon) an hour and a half old.
  await page.evaluate((min) => {
    const now = Math.floor(Date.now() / 1000);
    window.__wx = { t: Date.now(), stations: {
      LLHA: { metar: { wdir: 270, wspd: 8, altim: 1013.2, created: new Date((now - 10 * min) * 1000).toISOString() } },
      LLBG: { metar: { wdir: 300, wspd: 10, altim: 1009, created: new Date((now - 20 * min) * 1000).toISOString() } },
      LLER: { metar: { wdir: 10, wspd: 5, altim: 1001, created: new Date((now - 90 * min) * 1000).toISOString() } },
    } };
    window.loadWxFile = async () => window.__wx;
  }, MIN);
}

test('the nearest current METAR, in inches with two decimals', async ({ page }) => {
  await boot(page);
  const q = await page.evaluate(() => {
    const near = NavAid.watchExtras.qnhNear;
    return {
      haifa: near(window.__wx, { lat: 32.9, lng: 35.0 }, Date.now()),
      lod: near(window.__wx, { lat: 31.95, lng: 34.9 }, Date.now()),
      // Down south Ramon is the nearest, but its report is 90 minutes old: Ben Gurion instead.
      south: near(window.__wx, { lat: 29.7, lng: 35.0 }, Date.now()),
      none: near(window.__wx, null, Date.now()),
      empty: near({ stations: {} }, { lat: 32, lng: 35 }, Date.now()),
    };
  });
  expect(q.haifa).toMatchObject({ icao: 'LLHA', inHg: '29.92', hPa: 1013 });
  expect(q.lod).toMatchObject({ icao: 'LLBG', inHg: '29.80', hPa: 1009 });
  expect(q.south.icao).not.toBe('LLER');
  expect(q.none).toBeNull();
  expect(q.empty).toBeNull();
});

test('the watches get it in the home snapshot: nearest to the home base with no fix', async ({ page }) => {
  await boot(page, { home: 'LLHZ' });
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const s = await page.evaluate(() => window.__watch.at(-1));
  // Herzliya has no METAR; Ben Gurion is nearer than Haifa.
  expect(s.qnh).toMatchObject({ icao: 'LLBG', inHg: '29.80' });
});

test('in flight it follows the aircraft', async ({ page }) => {
  await boot(page, { home: 'LLHZ' });
  await page.evaluate(() => {
    gpsOwn = { lat: 32.85, lng: 35.05, t: Date.now() };     // over the Haifa bay
    return NavAid.homeWidget.sync(true);
  });
  const s = await page.evaluate(() => window.__watch.at(-1));
  expect(s.qnh).toMatchObject({ icao: 'LLHA', inHg: '29.92' });
});

test('no home base and no fix: no QNH', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => NavAid.homeWidget.sync(true));
  const s = await page.evaluate(() => window.__watch.at(-1) || null);
  expect(s ? s.qnh : null).toBeNull();
});
