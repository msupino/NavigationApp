// @ts-check
// The push Worker (relay/push/, a Cloudflare Worker with D1): devices register their token, home
// base and route; the data workflows call /v1/publish after a changed feed; the Worker matches
// and pushes through FCM (Android) / APNs (iOS). Run here in Node -- fetch stubbed, D1 backed by
// node:sqlite -- nothing goes to the network.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const RUNNER = path.join(ROOT, 'mobile', 'shell', 'runners', 'notam-alerts.js');
const loadMatch = () => import(path.join(ROOT, 'relay', 'push', 'match.mjs'));

const NOW = Date.parse('2026-12-22T10:00:00Z');
const iso = (h) => new Date(NOW + h * 3600e3).toISOString();
// A route from LLHZ (Herzliya) north to LLHA (Haifa).
const ROUTE = [[32.18, 34.83], [32.45, 34.90], [32.81, 35.04]];
const NOTAMS = [
  { id: 'A1/26', icao: 'LLLL', start: iso(-1), end: iso(5), geom: { type: 'circle', lat: 32.45, lng: 34.95, radiusNm: 5 } },   // near the middle leg
  { id: 'A2/26', icao: 'LLLL', start: iso(-1), end: iso(5), geom: { type: 'circle', lat: 31.0, lng: 34.0, radiusNm: 5 } },     // far away
  { id: 'A3/26', icao: 'LLLL', start: iso(-1), end: iso(5), geom: { type: 'polygon', coords: [[32.4, 34.85], [32.5, 34.85], [32.5, 34.95], [32.4, 34.95]] } }, // holds a waypoint
  { id: 'A4/26', icao: 'LLLL', start: iso(-1), end: iso(5), geom: { type: 'polygon', coords: [[32.6, 34.9], [32.65, 35.1], [32.62, 35.2]] } }, // crosses a leg
  { id: 'A5/26', icao: 'LLLL', start: iso(-1), end: iso(5), geom: { type: 'line', coords: [[32.3, 34.7], [32.3, 35.1]] } },  // crosses
  { id: 'A6/26', icao: 'LLLL', start: iso(-9), end: iso(-1), geom: { type: 'circle', lat: 32.45, lng: 34.90, radiusNm: 5 } }, // expired
  { id: 'A7/26', icao: 'LLLL', start: iso(3), end: iso(9), geom: { type: 'circle', lat: 32.45, lng: 34.90, radiusNm: 5 } },   // not yet
  { id: 'A8/26', icao: 'LLBG', start: iso(-1), end: iso(5) },                                                                  // home base
  { id: 'A9/26', icao: 'LLHA', start: iso(-1), end: iso(5) },                                                                  // destination field
];
const SIGMETS = [
  { raw: 'SIG ONE', hazard: 'TS', qualifier: 'EMBD', validFrom: NOW / 1000 - 600, validTo: NOW / 1000 + 3600, coords: [[32.3, 34.7], [32.6, 34.7], [32.6, 35.2], [32.3, 35.2]] },
  { raw: 'SIG OLD', hazard: 'TURB', validFrom: NOW / 1000 - 9000, validTo: NOW / 1000 - 600, coords: [[32.3, 34.7], [32.6, 34.7], [32.6, 35.2]] },
  { raw: 'SIG FAR', hazard: 'ICE', validFrom: NOW / 1000 - 600, validTo: NOW / 1000 + 3600, coords: [[30, 34], [30.2, 34], [30.2, 34.2]] },
];

// The on-device runner in a sandbox: returns the notifications it schedules for one wake.
async function runnerNotifications(watch, notams, sigmets) {
  const kv = {}, scheduled = [], handlers = {};
  const ctx = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    CapacitorKV: { get: (k) => (k in kv ? { value: kv[k] } : null), set: (k, v) => { kv[k] = v; } },
    CapacitorNotifications: { schedule: (list) => scheduled.push(...list) },
    fetch: async (url) => ({ ok: true, json: async () => (String(url).includes('sigmet') ? { sigmets } : { notams }) }),
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } },
    Promise, JSON, Math, Array, String, Number, Object, isFinite,
  };
  vm.runInNewContext(fs.readFileSync(RUNNER, 'utf8'), ctx);
  await new Promise((res, rej) => handlers.setWatch(res, rej, watch));
  await new Promise((res, rej) => handlers.checkNotams(res, rej));
  return scheduled.map(n => ({ title: n.title, body: n.body }));
}

test.describe('push worker: matching', () => {
  for (const lang of ['en', 'he']) {
    test(`match: parity with the on-device runner (${lang})`, async () => {
      const m = await loadMatch();
      const device = { lang, home: 'LLBG', ends: ['LLHZ', 'LLHA'], route: ROUTE };
      const fromRunner = await runnerNotifications({ on: true, ...device, known: [] }, NOTAMS, SIGMETS);
      const fromPort = m.alerts(device, NOTAMS, SIGMETS, NOW, new Set()).map(a => ({ title: a.title, body: a.body }));
      expect(fromRunner.length).toBe(3);   // route NOTAMs, home NOTAMs, SIGMETs
      expect(fromPort).toEqual(fromRunner);
    });
  }

  test('match: home base alone, no route -> home NOTAMs only, no SIGMETs', async () => {
    const m = await loadMatch();
    const device = { lang: 'en', home: 'LLBG', ends: [], route: [] };
    const fromRunner = await runnerNotifications({ on: true, ...device, known: [] }, NOTAMS, SIGMETS);
    const out = m.alerts(device, NOTAMS, SIGMETS, NOW, new Set());
    expect(out.map(a => ({ title: a.title, body: a.body }))).toEqual(fromRunner);
    expect(out.map(a => a.kind)).toEqual(['home']);
    expect(out[0].ids).toEqual(['A8/26']);
  });

  test('match: announced ids are skipped, and each alert names its ids', async () => {
    const m = await loadMatch();
    const device = { lang: 'en', home: 'LLBG', ends: ['LLHZ', 'LLHA'], route: ROUTE };
    const first = m.alerts(device, NOTAMS, SIGMETS, NOW, new Set());
    const ids = first.flatMap(a => a.ids);
    expect(ids).toEqual(expect.arrayContaining(['A1/26', 'A3/26', 'A4/26', 'A5/26', 'A9/26', 'A8/26', m.sigmetKey(SIGMETS[0])]));
    expect(ids).not.toContain('A2/26');
    expect(m.alerts(device, NOTAMS, SIGMETS, NOW, new Set(ids))).toEqual([]);
  });

  test('match: body caps at three lines', async () => {
    const m = await loadMatch();
    expect(m.body(['A', 'B', 'C', 'D', 'E'], m.TEXT.en)).toBe('A · B · C · and 2 more');
    expect(m.body(['A', 'B', 'C', 'D', 'E'], m.TEXT.he)).toBe('A · B · C · ועוד 2');
    expect(m.body(['A'], m.TEXT.en)).toBe('A');
  });
});
