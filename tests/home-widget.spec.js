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
        Plugins: { HomeWidget: { update: async (a) => { window.__widget.push(JSON.parse(a.json)); return {}; } } } };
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
