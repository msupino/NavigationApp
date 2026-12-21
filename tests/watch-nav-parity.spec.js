// @ts-check
// The watch navigating on its own GPS (WatchNav.kt / WatchNav.swift) must show what the phone would
// send for the same fix. This spec runs the phone's own leg tracking (gps.js cones) and nav message
// (wear.js) over a flight along a route, and keeps the result in tests/fixtures/watch-nav-parity.json;
// the Wear OS and Apple Watch unit tests read that file and must match it. UPDATE_PARITY=1 rewrites it.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'fixtures', 'watch-nav-parity.json');

test('the phone\'s figures for a flight, as both watches must reproduce them', async ({ page }) => {
  await page.addInitScript(() => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android',
      Plugins: { NavAidWear: { publishNav: async () => ({}), publishRoute: async () => ({}), nodes: async () => ({ count: 0 }) } } };
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.wear && NavAid.watchExtras &&
    typeof gpsLegByCone === 'function' && typeof airfields !== 'undefined' && airfields.length > 0);
  const out = await page.evaluate(() => {
    // A fixed variation, so the file does not move with the magnetic model's date.
    window.currentMagVar = () => -5;
    state.waypoints = [
      { lat: 32.18, lng: 34.83, name: 'LLHZ' },
      { lat: 32.18, lng: 35.00, name: 'MID' },
      { lat: 32.40, lng: 35.10, name: 'NTH' },
      { lat: 32.5975, lng: 35.2286, name: 'LLMG' },
    ];
    syncLegs(); if (typeof recalc === 'function') recalc();
    state.legs.forEach((l, i) => { l.inboundAltitude = [1500, 2500, 3000][i]; });
    const wps = state.waypoints;
    const r = NavAid.wear._routeMessage(wps);
    const route = { v: 1, pts: r.pts, magVar: r.magVar, legs: r.legs };
    // A flight: along leg 0, past MID, up leg 1, a wide swing off it, on to leg 2.
    const fixes = [
      [32.18, 34.84, 90, 0, 0], [32.18, 34.90, 90, 95, 1400], [32.183, 34.95, 88, 100, 1500],
      [32.178, 34.99, 92, 100, 1520], [32.20, 35.01, 20, 105, 2000], [32.28, 35.05, 25, 100, 2500],
      [32.30, 34.85, 300, 90, 2600], [32.39, 35.10, 30, 100, 2900], [32.45, 35.14, 35, 100, 3000],
      [32.55, 35.20, 35, 95, 3000], [32.59, 35.225, 35, 60, 2200],
    ];
    const cases = [];
    let leg = -1;
    for (const [lat, lng, trk, gs, alt] of fixes) {
      gpsOwn = { lat, lng, hdg: trk, t: 1797840000000 };
      if (leg < 0) { gpsSnapLegAlertsToPosition(); leg = gpsAlertLegIndex; }
      gpsAlertLegIndex = leg;
      const c = gpsLegByCone();
      if (c >= 0) leg = c;
      gpsAlertLegIndex = leg; gpsRouteUnknown = c < 0;
      gpsLastGS = gs; gpsLastAlt = alt;
      const m = NavAid.wear._navMessage(wps, 1797840000000);
      cases.push({ fix: { lat, lng, trkTrue: trk, gs, alt }, inCone: c >= 0, leg,
        expect: { offRoute: !!m.offRoute,
          next: m.next ? { idx: m.next.idx, name: m.next.name, distNm: m.next.distNm, brgMag: m.next.brgMag, eteSec: m.next.eteSec } : null,
          dest: m.dest ? { distNm: m.dest.distNm, eteSec: m.dest.eteSec } : null, altPlan: m.altPlan, trkMag: m.trkMag,
          cdi: m.cdi ? { crsMag: m.cdi.crsMag, xteNm: m.cdi.xteNm } : null, freq: m.freq || null } });
    }
    return { route, cases };
  });
  // The flight must cover what the watch has to get right: every leg, the snap, and a fix outside.
  expect(new Set(out.cases.map(c => c.leg))).toEqual(new Set([0, 1, 2]));
  expect(out.cases.some(c => !c.inCone)).toBe(true);
  const text = JSON.stringify(out, null, 1) + '\n';
  if (process.env.UPDATE_PARITY) fs.writeFileSync(FILE, text);
  expect(JSON.parse(fs.readFileSync(FILE, 'utf8'))).toEqual(out);
});
