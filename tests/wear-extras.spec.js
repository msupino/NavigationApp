// @ts-check
// The watch's extra pages and alerts (watch-extras.js), worked out on the phone and sent with each
// nav message: course needle, frequencies, destination weather, nearest fields, flight times and
// log, fuel check, airspace ahead, and the alert events that buzz the wrist. Plus the watch's one
// command back: "go direct" to a field from its Nearest page.
const { test, expect } = require('./_setup');

async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    window.__wear = { nav: [], route: [], listeners: {} };
    const W = {
      publishNav: async (a) => { window.__wear.nav.push(JSON.parse(a.json)); return { ok: true }; },
      publishRoute: async (a) => { window.__wear.route.push(JSON.parse(a.json)); return { ok: true }; },
      nodes: async () => ({ count: 1 }),
      addListener: (name, fn) => { window.__wear.listeners[name] = fn; return { remove() {} }; },
    };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { NavAidWear: W } };
    if (o.tune) window.__navaidTune = Object.assign(window.__navaidTune || {}, o.tune);
  }, opts);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.wear && NavAid.watchExtras && NavAid.divert &&
    typeof airfields !== 'undefined' && Array.isArray(airfields) && airfields.length > 0);
  await page.evaluate(() => NavAid.watchExtras._reset());
}

// LLHZ -> MID -> LLBG, the aircraft on the first leg (eastbound along 32.18N).
async function route(page) {
  await page.evaluate(() => {
    state.waypoints = [
      { lat: 32.18, lng: 34.83, name: 'LLHZ' },
      { lat: 32.18, lng: 35.00, name: 'MID' },
      { lat: 32.0114, lng: 34.8867, name: 'LLBG' },
    ];
    if (typeof syncLegs === 'function') syncLegs();
    if (typeof recalc === 'function') recalc();
  });
}
// One nav message at `now`, the aircraft at `at` with this GS / altitude / track / leg.
function nav(page, o) {
  return page.evaluate((o) => {
    new Function('o', `gpsAlertLegIndex = o.leg || 0; gpsLastGS = o.gs; gpsLastAlt = o.alt; gpsLiveOn = true;
      gpsRouteUnknown = !!o.off; gpsOwn = { lat: o.lat, lng: o.lng, hdg: o.hdg, t: o.now };`)(o);
    return NavAid.wear._navMessage(state.waypoints, o.now);
  }, o);
}
const T0 = Date.UTC(2026, 11, 21, 8, 0, 0);
const onLeg = (over = {}) => Object.assign({ lat: 32.18, lng: 34.90, gs: 100, alt: 2500, hdg: 90, now: T0 }, over);

test('the course needle: the leg\'s track, and how far right (+) or left (-) of it', async ({ page }) => {
  await boot(page);
  await route(page);
  const on = await nav(page, onLeg());
  expect(Math.abs(on.cdi.xteNm)).toBeLessThan(0.05);
  expect(Math.abs(on.cdi.crsTrue - 90)).toBeLessThan(1);
  expect(Number.isInteger(on.cdi.crsMag)).toBe(true);
  // 0.01 deg north of an eastbound leg = 0.6 NM LEFT of it.
  const left = await nav(page, onLeg({ lat: 32.19 }));
  expect(left.cdi.xteNm).toBeLessThan(-0.55);
  expect(left.cdi.xteNm).toBeGreaterThan(-0.65);
  const right = await nav(page, onLeg({ lat: 32.17 }));
  expect(right.cdi.xteNm).toBeGreaterThan(0.55);
  // Off route there is no leg to be off: no needle.
  const off = await nav(page, onLeg({ off: true }));
  expect(off.cdi).toBeUndefined();
});

test('the leg\'s frequency and the next change, from the route\'s own frequency plan', async ({ page }) => {
  await boot(page);
  await route(page);
  await page.evaluate(() => {
    window.routeFreqSources = () => [{ wpi: 0, freq: '122.20' }, { wpi: 1, freq: '120.50' }];
  });
  const m = await nav(page, onLeg());
  expect(m.freq).toEqual({ now: '122.20', next: '120.50', nextAt: 'MID' });
  const leg2 = await nav(page, onLeg({ leg: 1, lat: 32.1, lng: 34.95 }));
  expect(leg2.freq).toEqual({ now: '120.50', next: '', nextAt: '' });
});

test('destination weather: magnetic wind, ceiling, the favoured runway\'s crosswind, and below minimums', async ({ page }) => {
  await boot(page, { tune: { watchMinCeilingFt: 1500, watchMinVisKm: 5, watchMaxCrosswindKt: 15 } });
  await route(page);
  const good = await page.evaluate(() => NavAid.watchExtras._wxOf(
    { wdir: 270, wspd: 10, visib: '10+', clouds: [{ cover: 'SCT', base: 3000 }] },
    { name: 'LLXX', runways: ['09/27'] }, Date.now()));
  expect(good.kt).toBe(10);
  expect(good.visKm).toBe(10);
  expect(good.ceilFt).toBeNull();               // scattered is not a ceiling
  expect(good.rwy).toBe('27');
  expect(good.xwKt).toBeLessThanOrEqual(2);
  expect(good.below).toBe(false);
  const low = await page.evaluate(() => NavAid.watchExtras._wxOf(
    { wdir: 270, wspd: 12, visib: '8', clouds: [{ cover: 'FEW', base: 800 }, { cover: 'BKN', base: 1200 }] },
    { name: 'LLXX', runways: ['09/27'] }, Date.now()));
  expect(low.ceilFt).toBe(1200);
  expect(low.below).toBe(true);
  const windy = await page.evaluate(() => NavAid.watchExtras._wxOf(
    { wdir: 180, wspd: 20, visib: '10+', clouds: [] }, { name: 'LLXX', runways: ['09/27'] }, Date.now()));
  expect(windy.xwKt).toBeGreaterThan(15);
  expect(windy.below).toBe(true);
  // In the message: the destination airfield's report, from the weather file.
  await page.evaluate(() => NavAid.watchExtras._setWx({ stations: { LLBG: { metar: { wdir: 300, wspd: 8, visib: '10+', clouds: [] } } } }));
  const m = await nav(page, onLeg());
  expect(m.wx).toBeTruthy();
  expect(m.wx.kt).toBe(8);
});

test('the three nearest airfields, nearest first, with bearing, distance and time at this GS', async ({ page }) => {
  await boot(page);
  await route(page);
  const m = await nav(page, onLeg({ lat: 32.18, lng: 34.84 }));
  expect(m.nearest.length).toBe(3);
  expect(m.nearest[0].icao).toBe('LLHZ');
  expect(m.nearest[0].distNm).toBeLessThan(m.nearest[1].distNm);
  expect(m.nearest[1].eteSec).toBeGreaterThan(0);
  expect(Number.isInteger(m.nearest[0].brgMag)).toBe(true);
});

test('the flight timer starts at takeoff speed, stops after a while slow, and logs the flight', async ({ page }) => {
  await boot(page);
  await route(page);
  await page.evaluate(() => localStorage.removeItem('navaid.flightLog'));
  const taxi = await nav(page, onLeg({ lat: 32.18, lng: 34.836, gs: 12 }));
  expect(taxi.flight).toBeNull();
  const off = await nav(page, onLeg({ lat: 32.18, lng: 34.836, gs: 60, now: T0 + 60e3 }));
  expect(off.flight).toEqual({ offAt: T0 + 60e3, onAt: null });
  // The fuel check is due one interval after takeoff.
  expect(off.fuel.nextAt).toBe(T0 + 60e3 + 30 * 60e3);
  // Slow for less than the landing time: still flying.
  await nav(page, onLeg({ lat: 32.0114, lng: 34.8867, gs: 10, leg: 1, now: T0 + 3600e3 }));
  const brief = await nav(page, onLeg({ lat: 32.0114, lng: 34.8867, gs: 10, leg: 1, now: T0 + 3610e3 }));
  expect(brief.flight.onAt).toBeNull();
  const landed = await nav(page, onLeg({ lat: 32.0114, lng: 34.8867, gs: 5, leg: 1, now: T0 + 3631e3 }));
  expect(landed.flight.onAt).toBe(T0 + 3600e3);
  expect(landed.fuel).toBeNull();
  expect(landed.log[0]).toEqual({ offAt: T0 + 60e3, onAt: T0 + 3600e3, from: 'LLHZ', to: 'LLBG' });
  // Kept on the phone: a reload keeps the log.
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('navaid.flightLog')).log.length);
  expect(kept).toBe(1);
});

test('alerts: before a waypoint, at the next one, off the planned altitude, and the fuel check', async ({ page }) => {
  await boot(page, { tune: { watchAlertWpAheadSec: 60, watchAlertAltDevFt: 200, watchAlertAltDevSec: 15, watchFuelReminderMin: 30 } });
  await route(page);
  // The test route crosses a prohibited area (LLP172): no airspace here, so only these alerts fire.
  await page.evaluate(() => { localStorage.removeItem('navaid.flightLog'); window.airspace = []; });
  const first = await nav(page, onLeg());
  expect(first.alert).toBeNull();
  // ~1 NM from MID at 100 kt: 36 s to go.
  const soon = await nav(page, onLeg({ lng: 34.98, now: T0 + 5e3 }));
  expect(soon.alert).toMatchObject({ kind: 'wpSoon', name: 'MID' });
  const again = await nav(page, onLeg({ lng: 34.985, now: T0 + 6e3 }));
  expect(again.alert).toEqual(soon.alert);            // once per waypoint
  const next = await nav(page, onLeg({ leg: 1, lat: 32.17, lng: 34.99, hdg: 210, now: T0 + 40e3 }));
  expect(next.alert).toMatchObject({ kind: 'wpNext', name: 'LLBG' });
  // The planned altitude for the leg, and 400 ft above it for 20 s.
  await page.evaluate(() => { state.legs[1].inboundAltitude = 2500; });
  const high = { leg: 1, lat: 32.16, lng: 34.98, hdg: 210, alt: 2900 };
  await nav(page, onLeg(Object.assign({}, high, { now: T0 + 50e3 })));
  const stillShort = await nav(page, onLeg(Object.assign({}, high, { now: T0 + 60e3 })));
  expect(stillShort.alert.kind).toBe('wpNext');
  const dev = await nav(page, onLeg(Object.assign({}, high, { now: T0 + 70e3 })));
  expect(dev.alert).toMatchObject({ kind: 'altDev', ft: 400 });
  // Thirty minutes into the flight (it took off at the first fix, at 100 kt).
  const fuel = await nav(page, onLeg({ leg: 1, lat: 32.1, lng: 34.95, hdg: 210, now: T0 + 30 * 60e3 + 1e3 }));
  expect(fuel.alert).toMatchObject({ kind: 'fuel', min: 30 });
  expect(fuel.alert.id).toBeGreaterThan(dev.alert.id);
});

test('airspace: inside a prohibited area at its altitude, and one ahead on the track', async ({ page }) => {
  await boot(page);
  await route(page);
  await page.evaluate(() => loadAirspace());
  // LLP03 (GND-3000), near 32.875N 35.078E.
  const inside = await nav(page, onLeg({ lat: 32.875, lng: 35.078, alt: 2000, hdg: 0 }));
  expect(inside.airspace).toMatchObject({ name: 'LLP03', kind: 'prohibited', inSec: 0 });
  expect(inside.alert).toMatchObject({ kind: 'airspace', name: 'LLP03' });
  // Above it: no warning.
  await page.evaluate(() => NavAid.watchExtras._reset());
  await page.evaluate(() => loadAirspace());
  const above = await nav(page, onLeg({ lat: 32.875, lng: 35.078, alt: 4500, hdg: 0 }));
  expect(above.airspace).toBeNull();
  // 1.5 NM south of it, flying north at 90 kt: inside within the two-minute look-ahead.
  const ahead = await nav(page, onLeg({ lat: 32.835, lng: 35.078, alt: 2000, hdg: 0, gs: 90 }));
  expect(ahead.airspace && ahead.airspace.name).toBe('LLP03');
  expect(ahead.airspace.inSec).toBeGreaterThan(0);
  expect(ahead.airspace.inSec).toBeLessThanOrEqual(120);
});

test('A-17 on the watch: codes for names, no alarm for the balloon area, and no area dropped on a long route', async ({ page }) => {
  await boot(page);
  await route(page);
  await page.evaluate(() => loadAirspace());
  // Inside LLR31 (closed to balloon flights only), east of LLP33's circle.
  const east = await nav(page, onLeg({ lat: 32.6258, lng: 35.4239, alt: 3000, hdg: 90, gs: 60 }));
  expect(east.airspace && east.airspace.name).not.toBe('LLR31');
  const r = await page.evaluate(() => {
    const e = NavAid.watchExtras.routeExtras([[32.8, 35.04], [32.18, 34.83], [31.29, 34.72], [30.6, 34.8], [29.72, 35.01]].map((c, i) => ({ lat: c[0], lng: c[1], name: 'P' + i })));
    return { names: e.areas.map((a) => a.name), bytes: JSON.stringify(e).length };
  });
  expect(r.names.length).toBeGreaterThan(40);
  for (const id of ['LLP08', 'LLR801', 'LLR804']) expect(r.names).toContain(id);
  expect(r.names).not.toContain('LLR31');
  expect(r.names.every((n) => n.length <= 8)).toBe(true);
  expect(r.bytes).toBeLessThan(45000);          // well inside what one message to a watch may carry
});

test('"go direct" from the watch re-routes from the live position to the field', async ({ page }) => {
  await boot(page);
  await route(page);
  await nav(page, onLeg());
  const done = await page.evaluate(() => {
    const before = state.waypoints.length;
    // Queued on the iPhone while it was out of reach and delivered late, or from no clock: nothing.
    window.__wear.listeners.command({ json: JSON.stringify({ cmd: 'direct', icao: 'LLHZ', at: Date.now() - 5 * 60e3 }) });
    window.__wear.listeners.command({ json: JSON.stringify({ cmd: 'direct', icao: 'LLHZ' }) });
    if (state.waypoints.length !== before) return ['stale command re-routed'];
    window.__wear.listeners.command({ json: JSON.stringify({ cmd: 'direct', icao: 'LLHZ', at: Date.now() - 2000 }) });
    return state.waypoints.map(w => w.name);
  });
  expect(done.length).toBe(2);
  expect(done[1]).toBe('LLHZ');
  // Unknown field or command: nothing changes.
  const same = await page.evaluate(() => [NavAid.watchExtras.handle({ cmd: 'direct', icao: 'XXXX', at: Date.now() }),
    NavAid.watchExtras.handle({ cmd: 'reboot' }), state.waypoints.length]);
  expect(same).toEqual([false, false, 2]);
});

test('a reload mid-flight does not fire an overdue fuel check, and a re-route warns of its first waypoint again', async ({ page }) => {
  await boot(page, { tune: { watchFuelReminderMin: 30, watchAlertWpAheadSec: 60 } });
  await route(page);
  // A flight that took off 70 min ago, kept on the phone; the page reloaded since.
  await page.evaluate((t) => {
    localStorage.setItem('navaid.flightLog', JSON.stringify({ cur: { offAt: t - 70 * 60e3, onAt: null, from: 'LLHZ', to: '' }, log: [] }));
    window.airspace = [];
    NavAid.watchExtras._reset();
  }, T0);
  const first = await nav(page, onLeg());
  expect(first.alert).toBeNull();
  // ...and the next interval still fires.
  const due = await nav(page, onLeg({ now: T0 + 21 * 60e3 }));
  expect(due.alert).toMatchObject({ kind: 'fuel', min: 90 });
  // Close to MID: warned once.
  const soon = await nav(page, onLeg({ lng: 34.98, now: T0 + 22 * 60e3 }));
  expect(soon.alert).toMatchObject({ kind: 'wpSoon', name: 'MID' });
  // Diverted: a new route whose first waypoint has the same index -- it is warned of again.
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.18, lng: 34.98, name: 'NOW' }, { lat: 32.18, lng: 35.0, name: 'LLXX' }];
    syncLegs();
  });
  const again = await nav(page, onLeg({ lng: 34.985, now: T0 + 23 * 60e3 }));
  expect(again.alert).toMatchObject({ kind: 'wpSoon', name: 'LLXX' });
});

test('a flight left open (the app closed in the air) is dropped after 12 h, not landed days later', async ({ page }) => {
  await boot(page, { tune: { watchAlertAltDevFt: 200, watchAlertAltDevSec: 15 } });
  await route(page);
  await page.evaluate((t) => {
    localStorage.setItem('navaid.flightLog', JSON.stringify({ cur: { offAt: t - 3 * 86400e3, onAt: null, from: 'LLHZ', to: '' }, log: [] }));
    window.airspace = [];
    NavAid.watchExtras._reset();
  }, T0);
  // On the ground, far below the leg's altitude, for a minute.
  let m;
  for (let s = 0; s <= 60; s += 5) m = await nav(page, onLeg({ gs: 0, alt: 100, now: T0 + s * 1000 }));
  expect(m.flight).toBeNull();
  expect(m.log).toEqual([]);
  expect(m.alert).toBeNull();
});

test('the route carries what the watch needs to navigate on its own GPS', async ({ page }) => {
  await boot(page, { tune: { watchFuelReminderMin: 25 } });
  await route(page);
  const r = await page.evaluate(() => {
    state.legs.forEach((l, i) => { l.inboundAltitude = [1500, 2500][i]; });
    // An area the route crosses, and one far away.
    window.airspace = [
      { name: 'NEAR', kind: 'prohibited', lowerFt: 0, upperFt: 5000, hours: ['H24'],
        ring: Array.from({ length: 120 }, (_, k) => [32.18 + 0.02 * Math.cos(k / 19.1), 34.95 + 0.02 * Math.sin(k / 19.1)]) },
      { name: 'FAR', kind: 'restricted', lowerFt: 0, upperFt: 5000, ring: [[29.5, 34.9], [29.5, 35.0], [29.6, 35.0]] },
      { name: 'TMA', kind: 'tma', lowerFt: 0, upperFt: 5000, ring: [[32.1, 34.9], [32.1, 35.0], [32.2, 35.0]] },
    ];
    return NavAid.wear._routeMessage(state.waypoints);
  });
  expect(r.pts.length).toBe(3);
  expect(r.legs).toHaveLength(2);
  expect(r.legs.map(l => l.alt)).toEqual([1500, 2500]);
  expect(typeof r.magVar).toBe('number');
  expect(r.tune.fuelMin).toBe(25);
  expect(r.tune.wpAheadSec).toBe(60);
  // Only warning areas near the route; outlines thinned to at most 48 points.
  expect(r.areas.map(a => a.name)).toEqual(['NEAR']);
  expect(r.areas[0].ring.length).toBeLessThanOrEqual(48);
  expect(r.areas[0]).toMatchObject({ kind: 'prohibited', lo: 0, hi: 5000, h24: true });
  // Fields along the route (Herzliya, Ben Gurion are on it), none far away (Eilat).
  const icaos = r.fields.map(f => f.icao);
  expect(icaos).toEqual(expect.arrayContaining(['LLHZ', 'LLBG']));
  expect(icaos).not.toContain('LLER');
  expect(r.fields.length).toBeLessThanOrEqual(40);
  // An empty route sends none of it.
  const empty = await page.evaluate(() => NavAid.wear._routeMessage([]));
  expect(empty.legs).toBeUndefined();
});
