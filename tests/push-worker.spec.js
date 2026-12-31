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
  { id: 'A7/26', icao: 'LLLL', start: iso(3), end: iso(9), geom: { type: 'circle', lat: 32.45, lng: 34.90, radiusNm: 5 } },   // not started: told now, with its start
  { id: 'A8/26', icao: 'LLBG', start: iso(-1), end: iso(5) },                                                                  // home base
  { id: 'A9/26', icao: 'LLHA', start: iso(-1), end: iso(5) },                                                                  // destination field
];
const SIGMETS = [
  { raw: 'SIG ONE', hazard: 'TS', qualifier: 'EMBD', validFrom: NOW / 1000 - 600, validTo: NOW / 1000 + 3600, coords: [[32.3, 34.7], [32.6, 34.7], [32.6, 35.2], [32.3, 35.2]] },
  { raw: 'SIG OLD', hazard: 'TURB', validFrom: NOW / 1000 - 9000, validTo: NOW / 1000 - 600, coords: [[32.3, 34.7], [32.6, 34.7], [32.6, 35.2]] },
  { raw: 'SIG FAR', hazard: 'ICE', validFrom: NOW / 1000 - 600, validTo: NOW / 1000 + 3600, coords: [[30, 34], [30.2, 34], [30.2, 34.2]] },
];

const OVER = [[32.3, 34.7], [32.6, 34.7], [32.6, 35.2], [32.3, 35.2]];
const AIRMETS = [
  { id: '1', hazard: 'MT OBSC', validFrom: iso(-1), validTo: iso(3), coords: OVER },
  { id: '2', hazard: 'ICE', validFrom: iso(2), validTo: iso(6), coords: OVER },          // ahead: told now
  { id: '3', hazard: 'TURB', validFrom: iso(-6), validTo: iso(-2), coords: OVER },       // ended
  { id: '4', hazard: 'SFC WIND', validFrom: iso(-1), validTo: iso(3), coords: [[30, 34], [30.2, 34], [30.2, 34.2]] },   // far
];

// The on-device runner in a sandbox: returns the notifications it schedules for one wake.
async function runnerNotifications(watch, notams, sigmets, airmets = []) {
  const kv = {}, scheduled = [], handlers = {};
  const ctx = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    CapacitorKV: { get: (k) => (k in kv ? { value: kv[k] } : null), set: (k, v) => { kv[k] = v; } },
    CapacitorNotifications: { schedule: (list) => scheduled.push(...list) },
    fetch: async (url) => ({ ok: true, json: async () => (String(url).includes('sigmet') ? { sigmets } : String(url).includes('airmet') ? { airmets } : { notams }) }),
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

  // Saved routes the pilot marked (#3225): their NOTAMs, by name; weather is for the loaded route.
  const SAVED = [
    { name: 'North', ends: ['LLHZ', 'LLHA'], route: ROUTE },
    { name: 'South', ends: ['LLBS', 'LLER'], route: [[31.0, 33.9], [31.0, 34.1]] },
  ];
  for (const lang of ['en', 'he']) {
    test(`match: a saved route's NOTAMs are told with its name, as the runner does (${lang})`, async () => {
      const m = await loadMatch();
      const both = { lang, home: '', ends: [], route: [], saved: SAVED };
      for (const device of [both, { ...both, saved: [SAVED[1]] }, { ...both, ends: ['LLHZ', 'LLHA'], route: ROUTE }, { ...both, home: 'LLHA' }]) {
        const out = m.alerts(device, NOTAMS, SIGMETS, NOW, new Set(), AIRMETS);
        expect(out.map(a => ({ title: a.title, body: a.body })))
          .toEqual(await runnerNotifications({ on: true, ...device, known: [] }, NOTAMS, SIGMETS, AIRMETS));
      }
      const out = m.alerts(both, NOTAMS, SIGMETS, NOW, new Set(), AIRMETS);
      expect(out.map(a => a.kind)).toEqual(['saved']);
      expect(out[0].ids).toContain('A2/26');       // over South only
      expect(out[0].body).toContain('North');      // two routes: each line names its own
      const one = m.alerts({ ...both, saved: [SAVED[1]] }, NOTAMS, null, NOW, new Set());
      expect(one[0].ids).toEqual(['A2/26']);
      expect(one[0].title).toContain('South');
      expect(one[0].body).toBe('A2/26 LLLL');
      // The loaded route comes first: a NOTAM on both is told once, as the route's.
      const loaded = m.alerts({ ...both, ends: ['LLHZ', 'LLHA'], route: ROUTE }, NOTAMS, null, NOW, new Set());
      expect(loaded.map(a => a.kind)).toEqual(['route', 'saved']);
      expect(loaded[1].ids).toEqual(['A2/26']);
    });

    test(`match: an AIRMET over the loaded route is told once a day per hazard (${lang})`, async () => {
      const m = await loadMatch();
      const device = { lang, home: '', ends: [], route: ROUTE };
      const out = m.alerts(device, null, null, NOW, new Set(), AIRMETS);
      expect(out.map(a => a.kind)).toEqual(['airmet']);
      expect(out[0].body).toBe('MT OBSC 09:00-13:00Z\nICE 12:00-16:00Z');   // not the far or the ended one
      expect(out.map(a => ({ title: a.title, body: a.body })))
        .toEqual(await runnerNotifications({ on: true, ...device, known: [] }, [], [], AIRMETS));
      // Reissued four hours later under a new id: the same hazard, the same day.
      const again = [{ ...AIRMETS[0], id: '9', validFrom: iso(3), validTo: iso(7) }];
      expect(m.alerts(device, null, null, NOW, new Set(out[0].ids), again)).toEqual([]);
      const tomorrow = [{ ...AIRMETS[0], id: '10', validFrom: iso(24), validTo: iso(28) }];
      expect(m.alerts(device, null, null, NOW, new Set(out[0].ids), tomorrow)).toHaveLength(1);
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

  // Published days ahead (a renewed frequency NOTAM): told now, with the start, not at the start.
  for (const [lang, from] of [['en', 'from 01/01 00:01Z'], ['he', '\u2067מ־\u206601/01 00:01Z\u2069\u2069']]) {
    test(`match: a NOTAM that has not started is announced with its start (${lang})`, async () => {
      const m = await loadMatch();
      const device = { lang, home: 'LLHZ', ends: [], route: [] };
      const list = [
        { id: 'C2761/26', icao: 'LLHZ', start: '2027-01-01T00:01:00Z', end: '2027-03-31T21:59:00Z' },
        { id: 'C1/26', icao: 'LLHZ', start: iso(-9), end: iso(-1) },   // ended
        { id: 'C2/26', icao: 'LLHZ', start: iso(-9), end: 'PERM' },    // in force
      ];
      const out = m.alerts(device, list, null, NOW, new Set());
      expect(out).toHaveLength(1);
      expect(out[0].body).toBe('C2761/26 LLHZ ' + from + '\nC2/26 LLHZ');
      expect(out[0].ids).toEqual(['C2761/26', 'C2/26']);
      expect(out.map(a => ({ title: a.title, body: a.body })))
        .toEqual(await runnerNotifications({ on: true, ...device, known: [] }, list, []));
      expect(m.alerts(device, list, null, Date.parse('2027-01-01T01:00:00Z'), new Set(out[0].ids))).toEqual([]);
    });
  }

  // Told already, it is told again 24 and 12 hours before it starts: by the server and the runner alike.
  const at = (id, h, over = {}) => ({ id, icao: 'LLHZ', start: iso(h), end: 'PERM', ...over });
  for (const [name, dev, list, title] of [
    ['24 h, home', { home: 'LLHZ' }, [at('R1/26', 23.6)], 'NOTAM at your home base starts in 24 hours'],
    ['12 h, route', { ends: ['LLHZ', 'LLHA'], route: ROUTE }, [at('R1/26', 11.4)], 'NOTAM on your route starts in 11 hours'],
    ['1 h, saved', { saved: [{ name: 'Loop', ends: ['LLHZ'], route: ROUTE }] }, [at('R1/26', 0.3)], 'NOTAM on saved route \u2068Loop\u2069 starts in 1 hour'],
    ['several', { home: 'LLHZ' }, [at('R1/26', 23.6), at('R2/26', 11.7)], '2 NOTAMs at your home base start within 24 hours'],
    ['several, route', { ends: ['LLHZ', 'LLHA'], route: ROUTE }, [at('R1/26', 11.4), at('R2/26', 11.4)], '2 NOTAMs on your route start within 11 hours'],
    ['several, one saved route', { saved: [{ name: 'Loop', ends: ['LLHZ'], route: ROUTE }] }, [at('R1/26', 11.4), at('R2/26', 11.4)], '2 NOTAMs on saved route \u2068Loop\u2069 start within 11 hours'],
    ['several, Hebrew', { lang: 'he', home: 'LLHZ' }, [at('R1/26', 11.7), at('R2/26', 11.7)], '2 הודעות NOTAM בשדה הבית שלך מתחילות בתוך 12 שעות'],
    ['Hebrew', { lang: 'he', home: 'LLHZ' }, [at('R1/26', 11.7)], 'NOTAM בשדה הבית שלך מתחיל בעוד 12 שעות'],
    ['Hebrew, two hours', { lang: 'he', home: 'LLHZ' }, [at('R1/26', 2)], 'NOTAM בשדה הבית שלך מתחיל בעוד שעתיים'],
  ]) {
    test(`reminder: ${name}`, async () => {
      const m = await loadMatch();
      const device = { lang: 'en', home: '', ends: [], route: [], ...dev };
      const known = list.map(n => n.id);
      const out = m.alerts(device, list, null, NOW, new Set(known));
      expect(out.map(a => [a.kind, a.title])).toEqual([['start', title]]);
      expect(out[0].body).toContain('R1/26 LLHZ ');
      expect(out.map(a => ({ title: a.title, body: a.body }))).toEqual(await runnerNotifications({ on: true, ...device, known }, list, []));
      // Once, and not at all when switched off.
      expect(m.alerts(device, list, null, NOW, new Set([...known, ...out[0].ids]))).toEqual([]);
      expect(m.alerts({ ...device, remind: false }, list, null, NOW, new Set(known))).toEqual([]);
      expect(await runnerNotifications({ on: true, ...device, known, remind: false }, list, [])).toEqual([]);
    });
  }

  // From more than one place: the title cannot say where, so each line does.
  for (const [lang, title, where] of [
    ['en', '4 NOTAMs start within 11 hours', ['your route', 'home base', 'saved route \u2068North\u2069', 'saved route \u2068South\u2069']],
    ['he', '4 הודעות NOTAM מתחילות בתוך 11 שעות', ['המסלול שלך', 'שדה הבית', 'מסלול שמור \u2068North\u2069', 'מסלול שמור \u2068South\u2069']],
  ]) {
    test(`reminder: from several places, each line says which (${lang})`, async () => {
      const m = await loadMatch();
      const far = [[29.6, 34.9], [29.7, 35.0]];
      const device = { lang, home: 'LLBG', ends: ['LLHZ', 'LLHA'], route: ROUTE,
        saved: [{ name: 'North', ends: ['LLIB'], route: far }, { name: 'South', ends: ['LLER'], route: far }] };
      const list = [at('R1/26', 11), at('R2/26', 11, { icao: 'LLBG' }), at('R3/26', 11, { icao: 'LLIB' }), at('R4/26', 11, { icao: 'LLER' })];
      const known = list.map(n => n.id), out = m.alerts(device, list, null, NOW, new Set(known));
      expect(out.map(a => a.title)).toEqual([title]);
      out[0].body.split('\n').forEach((l, i) => expect(l.endsWith(' (' + where[i] + ')')).toBe(true));
      expect(out.map(a => ({ title: a.title, body: a.body }))).toEqual(await runnerNotifications({ on: true, ...device, known }, list, []));
    });
  }

  // A border strip or GPS trouble is told for the whole FIR with no area: no route or field matched it,
  // so it never alerted.
  for (const [lang, one, many, soon, soonMany, tag] of [
    ['en', 'New country-wide NOTAM', '2 new country-wide NOTAMs', 'Country-wide NOTAM starts in 11 hours', '2 NOTAMs (country-wide) start within 11 hours', ' (country-wide)'],
    ['he', 'NOTAM כלל-ארצי חדש', '2 הודעות NOTAM כלל-ארציות חדשות', 'NOTAM כלל-ארצי מתחיל בעוד 11 שעות', '2 הודעות NOTAM כלל-ארציות מתחילות בתוך 11 שעות', ' (כלל-ארצי)'],
  ]) {
    test(`match: a country-wide NOTAM with no area is told as that (${lang})`, async () => {
      const m = await loadMatch();
      const wide = (id, over = {}) => ({ id, icao: 'LLLL', type: 'AELC', text: 'AN AREA FM LEBANON BOUNDRAY TO 8KM SB CLSD', start: iso(11), end: 'PERM', geom: null, ...over });
      const W1 = wide('W1/26'), W2 = wide('W2/26');
      const skipped = [
        wide('X1/26', { type: 'OATT', text: 'TRIGGER NOTAM - NIL AIRAC AIP AMDT WEF 21 JAN 2027.' }),   // no change
        wide('X2/26', { type: 'KKKK', text: 'CHECKLIST' }),
        wide('X3/26', { geom: { type: 'circle', lat: 29.6, lng: 34.9, radiusNm: 1 } }),                 // an area, elsewhere
        wide('X4/26', { icao: 'LLER' }), wide('X5/26', { start: iso(-9), end: iso(-1) }),
      ];
      const same = async (device, list, known = []) => {
        const out = m.alerts(device, list, null, NOW, new Set(known));
        expect(out.map(a => ({ title: a.title, body: a.body }))).toEqual(await runnerNotifications({ on: true, ...device, known }, list, []));
        return out;
      };
      const none = { lang, home: '', ends: [], route: [], saved: [] };
      for (const device of [{ ...none, home: 'LLHZ' }, { ...none, ends: ['LLHZ', 'LLHA'], route: ROUTE }, { ...none, saved: [{ name: 'L', ends: ['LLHZ'], route: ROUTE }] }]) {
        const [a, ...rest] = await same(device, [W1, ...skipped]);
        expect([rest.length, a.kind, a.title, a.notams]).toEqual([0, 'fir', one, ['W1/26']]);
      }
      const dev = { ...none, home: 'LLHZ' };
      expect((await same(dev, [W1, W2]))[0].title).toBe(many);
      expect(m.alerts(none, [W1], null, NOW, new Set())).toEqual([]);      // watching nothing
      // Its reminder, alone, together and beside one at the home base.
      expect((await same(dev, [W1], ['W1/26'])).map(a => [a.kind, a.title])).toEqual([['start', soon]]);
      expect((await same(dev, [W1, W2], ['W1/26', 'W2/26']))[0].title).toBe(soonMany);
      const [mix] = await same(dev, [W1, at('R1/26', 11)], ['W1/26', 'R1/26']);
      expect(mix.body.split('\n')[1].endsWith(tag)).toBe(true);
    });
  }

  test('reminder: none further ahead, once started, elsewhere, or for the window the first alert came in', async () => {
    const m = await loadMatch();
    const device = { lang: 'en', home: 'LLHZ', ends: [], route: [] };
    const list = [at('R1/26', 24.1), at('R2/26', -0.1), at('R3/26', 20, { icao: 'LLIB' }), at('R4/26', 20, { start: null })];
    const known = list.map(n => n.id);
    expect(m.alerts(device, list, null, NOW, new Set(known))).toEqual([]);
    expect(await runnerNotifications({ on: true, ...device, known }, list, [])).toEqual([]);
    // Published 20 hours ahead: the usual alert now, then only the 12-hour reminder.
    const one = [at('R5/26', 20)], seen = new Set();
    const titles = [0, 1, 8.5, 9.5, 21].map((h) => {
      const out = m.alerts(device, one, null, NOW + h * 3600e3, seen);
      out.forEach(a => a.ids.forEach(id => seen.add(id)));
      return out.map(a => a.title).join();
    });
    expect(titles).toEqual(['New NOTAM at your home base', '', 'NOTAM at your home base starts in 12 hours', '', '']);
    // Published 5 hours ahead: the usual alert, no reminder.
    const late = [at('R6/26', 5)], first = m.alerts(device, late, null, NOW, new Set());
    expect(m.alerts(device, late, null, NOW + 3600e3, new Set(first[0].ids))).toEqual([]);
  });

  // The start is written in the phone's Settings -> Date format, by the server and the runner alike.
  for (const [dateFormat, day] of [[undefined, '31/01'], ['dmy', '31/01'], ['mdy', '01/31'], ['ymd', '01-31']]) {
    test(`match: a start time follows the date format (${dateFormat || 'not told'})`, async () => {
      const m = await loadMatch();
      const device = { lang: 'en', home: 'LLHZ', ends: [], route: [], dateFormat };
      const list = [{ id: 'C5/27', icao: 'LLHZ', start: '2027-01-31T00:01:00Z', end: 'PERM' }];
      const out = m.alerts(device, list, null, NOW, new Set()).map(a => ({ title: a.title, body: a.body }));
      expect(out.map(a => a.body)).toEqual([`C5/27 LLHZ from ${day} 00:01Z`]);
      expect(out).toEqual(await runnerNotifications({ on: true, ...device, known: [] }, list, []));
    });
  }

  // Numbers alone said nothing (reported): each line opens with what the NOTAM says.
  for (const lang of ['en', 'he']) {
    test(`match: each line says what the NOTAM is about, then its number and start (${lang})`, async () => {
      const m = await loadMatch();
      const device = { lang, home: 'LLHZ', ends: ['LLHA', 'LLIB'], route: ROUTE };
      const text = (id, icao, words, h = -1) => ({ id, icao, start: iso(h), end: 'PERM', text: words });
      const long = 'AN AREA N OF ROAD NR 85 AND ROAD NR 91 CLSD TO ALL DOM FLT, '.repeat(9);
      const run = async (list) => {
        const out = m.alerts(device, list, null, NOW, new Set());
        expect(out.map(a => ({ title: a.title, body: a.body }))).toEqual(await runnerNotifications({ on: true, ...device, known: [] }, list, []));
        return out[0].body.split('\n');
      };
      const from = lang === 'he' ? '\u2067מ־\u206622/12 20:00Z\u2069\u2069' : 'from 22/12 20:00Z';
      expect(await run([text('T1/26', 'LLHA', 'RWY 12  CLSD\n FOR TKOF ONLY.', 10)])).toEqual(['LLHA: RWY 12 CLSD FOR TKOF ONLY · T1/26 · ' + from]);
      // FIR-wide: no field to name. Without words, as before.
      const wide = { ...NOTAMS[0], id: 'T2/26', text: 'CVFR RTE AFULA-EITAN CLSD.' };
      expect(await run([wide])).toEqual(['CVFR RTE AFULA-EITAN CLSD · T2/26']);
      expect(await run([text('T3/26', 'LLHA', '')])).toEqual(['T3/26 LLHA']);
      // Cut at a word, and shorter the more there are to list.
      const [alone] = await run([text('T4/26', 'LLHA', long)]);
      expect(alone).toMatch(/\S… · T4\/26$/);
      expect(alone.length).toBeGreaterThan(200);
      expect(alone.length).toBeLessThan(270);
      const five = await run([1, 2, 3, 4, 5].map(i => text('F' + i + '/26', 'LLHA', long)));
      expect(five).toHaveLength(5);
      for (const l of five) expect(l.length).toBeLessThan(80);
    });
  }

  test('match: a NOTAM alert carries the NOTAMs a tap opens, reminders too', async () => {
    const m = await loadMatch();
    const device = { lang: 'en', home: 'LLHZ', ends: [], route: [] };
    const list = [at('R1/26', 11), at('R2/26', 20)];
    expect(m.alerts(device, list, null, NOW, new Set()).map(a => a.notams)).toEqual([['R1/26', 'R2/26']]);
    expect(m.alerts(device, list, null, NOW, new Set(['R1/26', 'R2/26'])).map(a => a.notams)).toEqual([['R1/26', 'R2/26']]);
  });

  // Four NOTAMs with three listed "and 1 more" read as five (reported).
  test('match: up to five are all listed, one a line; of more, four and the total', async () => {
    const m = await loadMatch();
    expect(m.body(['A', 'B', 'C', 'D', 'E'], m.TEXT.en)).toBe('A\nB\nC\nD\nE');
    expect(m.body(['A', 'B', 'C', 'D', 'E', 'F'], m.TEXT.en)).toBe('A\nB\nC\nD\nand 2 more (6 in all)');
    expect(m.body(['A', 'B', 'C', 'D', 'E', 'F', 'G'], m.TEXT.he)).toBe('A\nB\nC\nD\nועוד 3 (סה״כ 7)');
    expect(m.body(['A'], m.TEXT.en)).toBe('A');
  });
});

// --- the Worker over a D1 stand-in (node:sqlite) -----------------------------------------------
const loadWorker = () => import(path.join(ROOT, 'relay', 'push', 'worker.mjs'));
const SCHEMA = path.join(ROOT, 'relay', 'push', 'schema.sql');

// D1's surface as the Worker uses it: prepare().bind().run()/all()/first(), batch().
function d1() {
  const { DatabaseSync } = require('node:sqlite');
  const s = new DatabaseSync(':memory:');
  s.exec(fs.readFileSync(SCHEMA, 'utf8'));
  const wrap = (sql, args = []) => ({
    bind: (...a) => wrap(sql, a),
    run: async () => { s.prepare(sql).run(...args); return { success: true }; },
    all: async () => ({ results: s.prepare(sql).all(...args) }),
    first: async () => s.prepare(sql).get(...args) ?? null,
  });
  const ops = { n: 0, sql: [] };
  const counted = (sql, args = []) => {
    const w = wrap(sql, args);
    return {
      bind: (...a) => counted(sql, a),
      run: async () => { ops.n++; ops.sql.push(sql); return w.run(); },
      all: async () => { ops.n++; ops.sql.push(sql); return w.all(); },
      first: async () => { ops.n++; ops.sql.push(sql); return w.first(); },
      _w: w, _sql: sql,
    };
  };
  return {
    prepare: (sql) => counted(sql),
    batch: async (list) => { ops.n++; for (const st of list) { ops.sql.push(st._sql); await st._w.run(); } },
    raw: s, ops,
  };
}

const TOKEN = 'fcm-token-' + 'x'.repeat(40);
const feeds = ({ notams = NOTAMS, sigmets = SIGMETS, airmets = [], fail = false } = {}) => async (url) => {
  if (fail) return new Response('down', { status: 503 });
  return new Response(JSON.stringify(String(url).includes('sigmet') ? { sigmets } : String(url).includes('airmet') ? { airmets } : { notams }), { status: 200 });
};
function deps(over = {}) {
  const sent = [], logs = [];
  return {
    sent, logs,
    db: over.db || d1(),
    now: over.now ?? NOW,
    fetch: over.fetch || feeds(),
    send: over.send || (async (dev, msg) => { sent.push({ token: dev.token, ...msg }); return 'ok'; }),
    env: { HOOK_SECRET: 'hook-secret', ...(over.env || {}) },
    log: (s) => logs.push(s),
  };
}
const req = (method, p, body, headers = {}) => new Request('https://push.example' + p, {
  method, headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...headers },
  body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
});
const device = (over = {}) => ({ token: TOKEN, platform: 'android', lang: 'en', home: 'llbg', ends: ['llhz', 'llha'], route: ROUTE, etd: NOW + 3600e3, known: [], ...over });
const rows = (d, sql, ...a) => d.db.raw.prepare(sql).all(...a);

test.describe('push worker: devices', () => {
  // A public status page for the owner (curl https://navaid-push…/v1/status): what is set up and
  // how many devices are registered, as yes/no and counts -- never a token, secret or route.
  test('status: version, which platforms can push, device counts; nothing personal', async () => {
    const { handle } = await loadWorker();
    const d = deps({ env: { APNS_KEY: 'k', APNS_KEY_ID: 'UMXCQK63T8', APNS_TEAM_ID: '642Q94A7Y8',
      CF_VERSION_METADATA: { id: 'v-123', timestamp: '2026-12-23T07:00:00Z' } } });
    await handle(req('POST', '/v1/devices', device()), d);
    await handle(req('POST', '/v1/devices', device({ token: 'apns-token-' + 'y'.repeat(40), platform: 'ios' })), d);
    const res = await handle(req('GET', '/v1/status'), d);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toEqual({
      service: 'navaid-push', version: 'v-123', deployedAt: '2026-12-23T07:00:00Z',
      push: { android: false, ios: true }, publishSigned: true,
      devices: { total: 2, android: 1, ios: 1 },
    });
    const text = JSON.stringify(body);
    for (const secret of [TOKEN, 'apns-token', 'hook-secret', 'UMXCQK63T8', '642Q94A7Y8', 'LLBG']) expect(text).not.toContain(secret);
    // Only GET.
    expect((await handle(req('POST', '/v1/status', {}), d)).status).toBe(405);
    // Before any setup: nothing configured, no devices, no version binding.
    const bare = await (await handle(req('GET', '/v1/status'), deps({ env: { HOOK_SECRET: '' } }))).json();
    expect(bare).toEqual({ service: 'navaid-push', version: null, deployedAt: null,
      push: { android: false, ios: false }, publishSigned: false, devices: { total: 0, android: 0, ios: 0 } });
  });

  test('register: stores rounded route, caps 100 points, uppercases ICAOs', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    const long = Array.from({ length: 150 }, (_, i) => [32 + i * 0.001234567, 34.8 + i * 0.0009876]);
    const res = await handle(req('POST', '/v1/devices', device({ route: long })), d);
    expect(res.status).toBe(200);
    const [row] = rows(d, 'SELECT * FROM devices');
    expect(row.home).toBe('LLBG');
    expect(JSON.parse(row.ends)).toEqual(['LLHZ', 'LLHA']);
    const r = JSON.parse(row.route);
    expect(r.length).toBe(100);
    expect(r[0]).toEqual([32, 34.8]);
    expect(r[99]).toEqual([Math.round(long[149][0] * 1000) / 1000, Math.round(long[149][1] * 1000) / 1000]);
    for (const p of r) for (const v of p) expect(Math.round(v * 1000) / 1000).toBe(v);
    expect(row.etd).toBe(NOW + 3600e3);
    expect(row.updated_at).toBe(NOW);
  });

  for (const [name, bad] of [
    ['platform', { platform: 'windows' }],
    ['token', { token: 'short' }],
    ['route point', { route: [[32, 'x'], [33, 34]] }],
  ]) {
    test(`register: rejects a bad ${name} with 400`, async () => {
      const { handle } = await loadWorker();
      const d = deps();
      expect((await handle(req('POST', '/v1/devices', device(bad)), d)).status).toBe(400);
      expect(rows(d, 'SELECT * FROM devices')).toEqual([]);
    });
  }

  test('register: body over 48 KB -> 413', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    const res = await handle(req('POST', '/v1/devices', JSON.stringify(device({ known: ['x'.repeat(50000)] }))), d);
    expect(res.status).toBe(413);
  });

  test('register: saved routes are kept clean, at most 10, and gone when the app stops sending them', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    const post = (saved) => handle(req('POST', '/v1/devices', device({ saved })), d).then(r => r.status);
    const get = () => JSON.parse(rows(d, 'SELECT saved FROM devices')[0].saved);
    expect(await post(undefined)).toBe(200);
    expect(get()).toEqual([]);                    // an app that does not know them
    const route = Array.from({ length: 150 }, (_, i) => [32 + i * 0.0012345, 34.8]);
    expect(await post([{ name: '\u202eA\nB\u2069', ends: ['llhz', 'WP 3'], route }, { name: 'one point', route: [[32, 34]] }, null, { name: 'bad', route: 'x' }])).toBe(200);
    const [r, ...rest] = get();
    expect(rest).toEqual([]);
    expect(r.name).toBe('A B');
    expect(r.ends).toEqual(['LLHZ']);
    expect(r.route).toHaveLength(100);
    expect(r.route[1][0]).toBe(Number(r.route[1][0].toFixed(3)));
    // Ten full routes and 500 known ids fit a registration.
    const known = Array.from({ length: 500 }, (_, i) => 'C' + (1000 + i) + '/26');
    const many = Array.from({ length: 12 }, (_, i) => ({ name: 'R' + i, ends: ['LLHZ'], route: route.slice(0, 100) }));
    expect((await handle(req('POST', '/v1/devices', device({ saved: many, known })), d)).status).toBe(200);
    expect(get()).toHaveLength(10);
    expect(await post([])).toBe(200);
    expect(get()).toEqual([]);
  });

  test('register: 31st in a minute from one IP -> 429', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    for (let i = 0; i < 30; i++) expect((await handle(req('POST', '/v1/devices', device()), d)).status).toBe(200);
    expect((await handle(req('POST', '/v1/devices', device()), d)).status).toBe(429);
    const other = await handle(req('POST', '/v1/devices', device(), { 'CF-Connecting-IP': '198.51.100.1' }), d);
    expect(other.status).toBe(200);
  });

  test('register: known ids and currently matching NOTAMs/SIGMETs are marked announced (no flood)', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await handle(req('POST', '/v1/devices', device({ known: ['Z9/26'] })), d);
    const ids = rows(d, 'SELECT id FROM announced WHERE token = ?', TOKEN).map(r => r.id);
    expect(ids).toEqual(expect.arrayContaining(['Z9/26', 'A1/26', 'A8/26', 'A9/26', 'SIG ONE']));
    expect(ids).not.toContain('A2/26');
  });

  test('register: a feed down at first registration still registers', async () => {
    const { handle } = await loadWorker();
    const d = deps({ fetch: feeds({ fail: true }) });
    expect((await handle(req('POST', '/v1/devices', device()), d)).status).toBe(200);
    expect(rows(d, 'SELECT token FROM devices').length).toBe(1);
  });

  test('unregister: DELETE removes the device and its announced rows', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await handle(req('POST', '/v1/devices', device()), d);
    const res = await handle(req('DELETE', '/v1/devices', { token: TOKEN }), d);
    expect(res.status).toBe(200);
    expect(rows(d, 'SELECT * FROM devices')).toEqual([]);
    expect(rows(d, 'SELECT * FROM announced')).toEqual([]);
  });

  test('cleanup: route cleared at etd+12h, kept when etd is unset, device gone after 30 days', async () => {
    const { handle, cleanup } = await loadWorker();
    const d = deps();
    await handle(req('POST', '/v1/devices', device()), d);
    await handle(req('POST', '/v1/devices', device({ token: TOKEN + 'b', etd: null }), { 'CF-Connecting-IP': '198.51.100.2' }), d);
    await cleanup(d.db, NOW + 13 * 3600e3);
    const byToken = Object.fromEntries(rows(d, 'SELECT * FROM devices').map(r => [r.token, r]));
    expect(JSON.parse(byToken[TOKEN].route)).toEqual([]);
    expect(JSON.parse(byToken[TOKEN].ends)).toEqual([]);
    expect(byToken[TOKEN].etd).toBe(null);
    expect(byToken[TOKEN].home).toBe('LLBG');
    expect(JSON.parse(byToken[TOKEN + 'b'].route).length).toBe(3);
    await cleanup(d.db, NOW + 31 * 24 * 3600e3);
    expect(rows(d, 'SELECT * FROM devices')).toEqual([]);
    expect(rows(d, 'SELECT * FROM announced')).toEqual([]);
    expect(rows(d, 'SELECT * FROM rate')).toEqual([]);
  });

  test('CORS: the app origins only; nothing else answers', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    const ok = await handle(req('OPTIONS', '/v1/devices', undefined, { Origin: 'capacitor://localhost' }), d);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    const bad = await handle(req('OPTIONS', '/v1/devices', undefined, { Origin: 'https://evil.example' }), d);
    expect(bad.headers.get('access-control-allow-origin')).toBe(null);
    expect((await handle(req('GET', '/'), d)).status).toBe(404);
  });
});

test.describe('push worker: publish', () => {
  const crypto = require('crypto');
  const signed = (kind, secret = 'hook-secret') => {
    const body = JSON.stringify({ kind });
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    return req('POST', '/v1/publish', body, { 'X-NavAid-Signature': sig });
  };
  // A device registered while the feeds were empty: everything in the fixture is new to it.
  async function registered(d, over = {}) {
    const { handle } = await loadWorker();
    const empty = d.fetch;
    d.fetch = feeds({ notams: [], sigmets: [] });
    await handle(req('POST', '/v1/devices', device(over), { 'CF-Connecting-IP': '198.51.100.' + Math.floor(Math.random() * 200) }), d);
    d.fetch = empty;
  }

  test('publish: missing or wrong signature -> 401, nothing sent', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await registered(d);
    expect((await handle(req('POST', '/v1/publish', { kind: 'notam' }), d)).status).toBe(401);
    expect((await handle(signed('notam', 'wrong'), d)).status).toBe(401);
    expect(d.sent).toEqual([]);
  });

  test('publish: one push per kind per device, route before home', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await registered(d);
    await registered(d, { token: TOKEN + 'ios', platform: 'ios', route: [], ends: [] });
    const res = await handle(signed('notam'), d);
    expect(res.status).toBe(200);
    const mine = d.sent.filter(s => s.token === TOKEN);
    expect(mine.map(s => s.kind)).toEqual(['route', 'home']);
    expect(mine[0].title).toBe('6 new NOTAMs on your route');
    expect(mine[1].title).toBe('New NOTAM at your home base');
    expect(mine[1].body).toBe('A8/26 LLBG');
    expect(d.sent.filter(s => s.token === TOKEN + 'ios').map(s => s.kind)).toEqual(['home']);
    expect(d.sent.some(s => s.kind === 'sigmet')).toBe(false);   // a NOTAM publish sends no SIGMET
    await handle(signed('sigmet'), d);
    expect(d.sent.filter(s => s.kind === 'sigmet').map(s => s.token)).toEqual([TOKEN]);
  });

  test('publish: a saved route past the loaded one\'s departure still alerts; an AIRMET publish sends AIRMETs', async () => {
    const { handle } = await loadWorker();
    const d = deps({ fetch: feeds({ airmets: AIRMETS }) });
    await registered(d, { home: '', saved: [{ name: 'South', ends: [], route: [[31.0, 33.9], [31.0, 34.1]] }] });
    expect((await handle(signed('airmet'), d)).status).toBe(200);
    expect(d.sent.map(m => m.kind)).toEqual(['airmet']);
    d.now = NOW + 14 * 3600e3;                    // the loaded route is cleared, the saved one stays
    const late = { id: 'S1/26', icao: 'LLLL', start: iso(1), end: 'PERM', geom: { type: 'circle', lat: 31.0, lng: 34.0, radiusNm: 5 } };
    d.fetch = feeds({ notams: [late] });
    expect((await handle(signed('notam'), d)).status).toBe(200);
    expect(d.sent.slice(1).map(m => [m.kind, m.body])).toEqual([['saved', 'S1/26 LLLL']]);
    expect(d.sent[1].title).toContain('South');
  });

  test('publish: reminders 24 and 12 hours before a start, each once; a failed one is retried; off means none', async () => {
    const { handle } = await loadWorker();
    let down = false;
    const d = deps({ fetch: feeds({ notams: [{ id: 'R1/26', icao: 'LLBG', start: iso(48), end: 'PERM' }] }) });
    d.send = async (dev, msg) => { if (down) return 'error'; d.sent.push({ token: dev.token, ...msg }); return 'ok'; };
    await registered(d);
    await registered(d, { token: TOKEN + 'off', remind: false });
    expect(rows(d, 'SELECT remind FROM devices ORDER BY length(token)').map(r => r.remind)).toEqual([1, 0]);
    const run = async (h) => { d.now = NOW + h * 3600e3; d.sent.length = 0; await handle(signed('notam'), d); return d.sent.map(m => [m.token === TOKEN, m.kind]); };
    expect(await run(0)).toEqual([[true, 'home'], [false, 'home']]);
    expect(await run(23)).toEqual([]);
    down = true; expect(await run(24.4)).toEqual([]); down = false;
    expect(await run(25.4)).toEqual([[true, 'start']]);
    expect(d.sent[0].title).toBe('NOTAM at your home base starts in 23 hours');
    expect(await run(26.4)).toEqual([]);
    expect(await run(36.4)).toEqual([[true, 'start']]);
    expect(await run(37.4)).toEqual([]);
    expect(await run(49)).toEqual([]);
  });

  test('publish: the same feed again sends nothing', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await registered(d);
    await handle(signed('notam'), d);
    const n = d.sent.length;
    expect(n).toBeGreaterThan(0);
    await handle(signed('notam'), d);
    expect(d.sent.length).toBe(n);
  });

  test('publish: a Hebrew device gets Hebrew words', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await registered(d, { lang: 'he' });
    await handle(signed('notam'), d);
    expect(d.sent[0].title).toBe('6 הודעות NOTAM חדשות במסלול שלך');
    expect(d.sent[1].title).toBe('NOTAM חדש בשדה הבית שלך');
  });

  test('publish: the date format is kept with the device, and only a known one', async () => {
    const d = deps();
    await registered(d, { dateFormat: 'mdy' });
    expect(rows(d, 'SELECT date_format FROM devices')).toEqual([{ date_format: 'mdy' }]);
    await registered(d, { dateFormat: 'x' });
    expect(rows(d, 'SELECT date_format FROM devices')).toEqual([{ date_format: 'dmy' }]);
    const { getDevice } = await import(require('url').pathToFileURL(path.join(ROOT, 'relay', 'push', 'store.mjs')).href);
    expect((await getDevice(d.db, TOKEN)).dateFormat).toBe('dmy');
  });

  test('publish: a token the push service calls gone deletes the device', async () => {
    const { handle } = await loadWorker();
    const d = deps({ send: async () => 'gone' });
    await registered(d);
    await handle(signed('notam'), d);
    expect(rows(d, 'SELECT * FROM devices')).toEqual([]);
    expect(rows(d, 'SELECT * FROM announced')).toEqual([]);
  });

  test('publish: a failed send is not marked announced, so the next publish retries', async () => {
    const { handle } = await loadWorker();
    let result = 'error';
    const tried = [];
    const d = deps({ send: async (dev, msg) => { tried.push(msg.kind); return result; } });
    await registered(d);
    await handle(signed('notam'), d);
    result = 'ok';
    await handle(signed('notam'), d);
    expect(tried).toEqual(['route', 'home', 'route', 'home']);
  });

  test('publish: feed fetch fails -> 502, nothing announced, no device deleted', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await registered(d);
    d.fetch = feeds({ fail: true });
    const before = rows(d, 'SELECT * FROM announced').length;
    expect((await handle(signed('notam'), d)).status).toBe(502);
    expect(d.sent).toEqual([]);
    expect(rows(d, 'SELECT * FROM announced').length).toBe(before);
    expect(rows(d, 'SELECT * FROM devices').length).toBe(1);
  });

  test('publish: cleans up first, so a route past its departure gets no route alert', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await registered(d, { etd: NOW - 13 * 3600e3 });
    await handle(signed('notam'), d);
    expect(d.sent.map(s => s.kind)).toEqual(['home']);
  });

  test('publish: unknown kind -> 400', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    expect((await handle(signed('metar'), d)).status).toBe(400);
  });
});

test.describe('push worker: delivery', () => {
  const crypto = require('crypto');
  const loadSend = () => import(path.join(ROOT, 'relay', 'push', 'send.mjs'));
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const env = {
    FCM_SERVICE_ACCOUNT: JSON.stringify({
      client_email: 'push@navaid-test.iam.gserviceaccount.com', project_id: 'navaid-test',
      private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
    APNS_KEY: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    APNS_KEY_ID: 'KEY123', APNS_TEAM_ID: 'TEAM456', APNS_TOPIC: 'org.supino.navaid', APNS_HOST: 'api.push.apple.com',
  };
  const b64json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString());
  // Verifies a JWT's signature with the public key; returns [header, claims].
  function verifyJwt(jwt, key, alg) {
    const [h, c, sig] = jwt.split('.');
    const ok = alg === 'RS256'
      ? crypto.verify('sha256', Buffer.from(h + '.' + c), key, Buffer.from(sig, 'base64url'))
      : crypto.verify('sha256', Buffer.from(h + '.' + c), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
    expect(ok).toBe(true);
    return [b64json(h), b64json(c)];
  }
  function services(answer = {}) {
    const calls = [];
    const fetch = async (url, opts = {}) => {
      calls.push({ url, ...opts });
      if (url.startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3599 }), { status: 200 });
      if (url.startsWith('https://fcm.googleapis.com/')) return answer.fcm ? answer.fcm() : new Response('{}', { status: 200 });
      return answer.apns ? answer.apns() : new Response(null, { status: 200 });
    };
    return { calls, ctx: { env, fetch, now: NOW } };
  }
  const msg = { kind: 'route', title: 'New NOTAM on your route', body: 'A1/26 LLLL', notams: ['A1/26', 'A2/26'] };

  test('send: FCM v1 request shape, OAuth assertion signed with the service account', async () => {
    const { send } = await loadSend();
    const { calls, ctx } = services();
    expect(await send({ token: TOKEN, platform: 'android' }, msg, ctx)).toBe('ok');
    const oauth = calls[0];
    const form = new URLSearchParams(String(oauth.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, c] = verifyJwt(form.get('assertion'), rsa.publicKey, 'RS256');
    expect(h.alg).toBe('RS256');
    expect(c).toMatchObject({ iss: 'push@navaid-test.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: NOW / 1000, exp: NOW / 1000 + 3600 });
    const fcm = calls[1];
    expect(fcm.url).toBe('https://fcm.googleapis.com/v1/projects/navaid-test/messages:send');
    expect(fcm.headers.authorization).toBe('Bearer ya29.test');
    const m = JSON.parse(fcm.body).message;
    expect(m.token).toBe(TOKEN);
    expect(m.notification).toEqual({ title: msg.title, body: msg.body });
    expect(m.android).toMatchObject({ priority: 'HIGH', collapse_key: 'notam-route', notification: { tag: 'notam-route' } });
    expect(m.data).toEqual({ kind: 'route', notams: 'A1/26,A2/26' });   // strings only, or FCM refuses it
  });

  test('send: APNs request shape, JWT verifies with the key', async () => {
    const { send } = await loadSend();
    const { calls, ctx } = services();
    expect(await send({ token: 'abc123', platform: 'ios' }, { ...msg, kind: 'sigmet' }, ctx)).toBe('ok');
    const a = calls[0];
    expect(a.url).toBe('https://api.push.apple.com/3/device/abc123');
    expect(a.method).toBe('POST');
    expect(a.headers).toMatchObject({ 'apns-topic': 'org.supino.navaid', 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-collapse-id': 'sigmet' });
    const [h, c] = verifyJwt(a.headers.authorization.replace(/^bearer /, ''), ec.publicKey, 'ES256');
    expect(h).toEqual({ alg: 'ES256', kid: 'KEY123' });
    expect(c).toEqual({ iss: 'TEAM456', iat: NOW / 1000 });
    expect(JSON.parse(a.body)).toEqual({ aps: { alert: { title: msg.title, body: msg.body }, sound: 'default' }, kind: 'sigmet', notams: 'A1/26,A2/26' });
  });

  test('send: a start reminder never replaces another one still unread', async () => {
    const { send } = await loadSend();
    const { calls, ctx } = services();
    await send({ token: TOKEN, platform: 'android' }, { ...msg, kind: 'start' }, ctx);
    await send({ token: 'abc123', platform: 'ios' }, { ...msg, kind: 'start' }, ctx);
    expect(JSON.parse(calls[1].body).message.android).toEqual({ priority: 'HIGH' });
    expect(calls[2].headers).not.toHaveProperty('apns-collapse-id');
  });

  test('send: one OAuth exchange and one APNs JWT per publish, however many devices', async () => {
    const { send } = await loadSend();
    const { calls, ctx } = services();
    for (let i = 0; i < 5; i++) {
      await send({ token: TOKEN + i, platform: 'android' }, msg, ctx);
      await send({ token: 'ios' + i, platform: 'ios' }, msg, ctx);
    }
    expect(calls.filter(c => new URL(c.url).host === 'oauth2.googleapis.com').length).toBe(1);
    const jwts = new Set(calls.filter(c => new URL(c.url).host === 'api.push.apple.com').map(c => c.headers.authorization));
    expect(jwts.size).toBe(1);
  });

  test('send: unregistered / bad tokens map to gone, other failures to error', async () => {
    const { send } = await loadSend();
    const unreg = services({ fcm: () => new Response(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 }) });
    expect(await send({ token: TOKEN, platform: 'android' }, msg, unreg.ctx)).toBe('gone');
    const busy = services({ fcm: () => new Response('{}', { status: 503 }) });
    expect(await send({ token: TOKEN, platform: 'android' }, msg, busy.ctx)).toBe('error');
    const gone = services({ apns: () => new Response(JSON.stringify({ reason: 'Unregistered' }), { status: 410 }) });
    expect(await send({ token: 'x', platform: 'ios' }, msg, gone.ctx)).toBe('gone');
    const bad = services({ apns: () => new Response(JSON.stringify({ reason: 'BadDeviceToken' }), { status: 400 }) });
    expect(await send({ token: 'x', platform: 'ios' }, msg, bad.ctx)).toBe('gone');
    const other = services({ apns: () => new Response(JSON.stringify({ reason: 'TooManyRequests' }), { status: 429 }) });
    expect(await send({ token: 'x', platform: 'ios' }, msg, other.ctx)).toBe('error');
  });

  test('send: no credentials for a platform -> error, nothing fetched', async () => {
    const { send } = await loadSend();
    const calls = [];
    const ctx = { env: {}, fetch: async (u) => { calls.push(u); return new Response('{}'); }, now: NOW };
    expect(await send({ token: TOKEN, platform: 'android' }, msg, ctx)).toBe('error');
    expect(await send({ token: 'x', platform: 'ios' }, msg, ctx)).toBe('error');
    expect(calls).toEqual([]);
  });
});

test.describe('push worker: publish reads the exact commit', () => {
  const crypto = require('crypto');
  const SHA = 'a'.repeat(40);
  const signedBody = (obj) => {
    const body = JSON.stringify(obj);
    return req('POST', '/v1/publish', body, { 'X-NavAid-Signature': 'sha256=' + crypto.createHmac('sha256', 'hook-secret').update(body).digest('hex') });
  };
  test('publish: with sha, the feed is read at that commit; a bad sha is refused', async () => {
    const { handle } = await loadWorker();
    const urls = [];
    const d = deps();
    const f = d.fetch;
    d.fetch = async (u, o) => { urls.push(String(u)); return f(u, o); };
    expect((await handle(signedBody({ kind: 'notam', sha: SHA }), d)).status).toBe(200);
    expect(urls).toEqual(['https://raw.githubusercontent.com/msupino/NavigationApp/' + SHA + '/notam.json']);
    expect((await handle(signedBody({ kind: 'sigmet', sha: 'main/../x' }), d)).status).toBe(400);
  });
});

test.describe('push worker: workflows', () => {
  const { execFileSync } = require('child_process');
  const os = require('os');
  const crypto = require('crypto');
  const SCRIPT = path.join(ROOT, 'scripts', 'push-publish.sh');

  // Runs the script with a fake curl on PATH; returns the POSTs it made.
  function run(kind, now, prev, { url = 'https://push.example', secret = 'hook-secret', answers = ['{"more":false}'] } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-pub-'));
    const log = path.join(dir, 'curl.log');
    fs.writeFileSync(path.join(dir, 'curl'), `#!/usr/bin/env bash
for a in "$@"; do printf '%s\\n' "$a"; done >> "${log}"; echo '---' >> "${log}"
case "$*" in
  *gist*) printf '%s' '${JSON.stringify({ pushWorkerUrl: url })}';;
  *publish*) n=$(cat "${dir}/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${dir}/n"; sed -n "\${n}p" "${dir}/answers";;
esac
exit 0
`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'answers'), answers.concat(Array(20).fill(answers[answers.length - 1])).join('\n') + '\n');
    const cur = path.join(dir, 'now.json'), old = path.join(dir, 'prev.json');
    fs.writeFileSync(cur, JSON.stringify(now));
    if (prev) fs.writeFileSync(old, JSON.stringify(prev));
    const out = execFileSync('bash', [SCRIPT, kind, cur, prev ? old : path.join(dir, 'missing.json'), 'b'.repeat(40)], {
      env: { ...process.env, PATH: dir + ':' + process.env.PATH, PUSH_HOOK_SECRET: secret }, encoding: 'utf8',
    });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('---\n').filter(Boolean).map(c => c.trim().split('\n')) : [];
    return { out, posts: calls.filter(c => c.includes('POST')) };
  }
  const feed = (ids) => ({ generatedAt: String(Math.random()), notams: ids.map(id => ({ id })) });

  test('workflow script: a changed NOTAM list posts a signed publish with the commit', async () => {
    const { posts } = run('notam', feed(['A1', 'A2']), feed(['A1']));
    expect(posts.length).toBe(1);
    const p = posts[0];
    const body = p[p.indexOf('--data') + 1];
    expect(JSON.parse(body)).toEqual({ kind: 'notam', sha: 'b'.repeat(40) });
    const sig = p.find(a => a.startsWith('X-NavAid-Signature: '));
    expect(sig).toBe('X-NavAid-Signature: sha256=' + crypto.createHmac('sha256', 'hook-secret').update(body).digest('hex'));
    expect(p).toContain('https://push.example/v1/publish');
  });

  test('workflow script: calls after every publish, changed or not (a failed send is retried next run)', async () => {
    expect(run('notam', feed(['A2', 'A1']), feed(['A1', 'A2'])).posts.length).toBe(1);
    expect(run('notam', feed(['A1']), null).posts.length).toBe(1);
  });

  test('workflow script: calls again while the worker says there is more, at most 10 rounds', async () => {
    expect(run('notam', feed(['A1']), null, { answers: ['{"more":true}', '{"more":true}', '{"more":false}'] }).posts.length).toBe(3);
    expect(run('notam', feed(['A1']), null, { answers: Array(15).fill('{"more":true}') }).posts.length).toBe(10);
  });

  test('workflow script: no worker URL or no secret -> skips quietly', async () => {
    expect(run('notam', feed(['A1']), null, { url: '' }).posts.length).toBe(0);
    expect(run('notam', feed(['A1']), null, { secret: '' }).posts.length).toBe(0);
  });

  test('workflows: notam.yml and aviation-data.yml run the script after publishing, never failing the job', async () => {
    for (const [file, kind] of [['notam.yml', 'notam'], ['aviation-data.yml', '"$k"']]) {
      const y = fs.readFileSync(path.join(ROOT, '.github', 'workflows', file), 'utf8');
      const step = y.slice(y.indexOf('- name: Tell the push worker'));
      expect(step.length).toBeLessThan(y.length);
      expect(step).toMatch(/continue-on-error: true/);
      expect(step).toMatch(/PUSH_HOOK_SECRET: \$\{\{ secrets\.PUSH_HOOK_SECRET \}\}/);
      expect(step).toContain('scripts/push-publish.sh ' + kind);
    }
    expect(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'notam.yml'), 'utf8')).toMatch(/sparse-checkout: \|[\s\S]*scripts\/push-publish\.sh/);
  });
});

// --- fixes from the final review -------------------------------------------------------------------
test.describe('push worker: review fixes', () => {
  const crypto = require('crypto');
  const CREDS = {
    FCM_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a@b.iam.gserviceaccount.com', private_key: 'k', project_id: 'p' }),
    APNS_KEY: 'k', APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T',
  };
  const signed = (kind) => {
    const body = JSON.stringify({ kind });
    return req('POST', '/v1/publish', body, { 'X-NavAid-Signature': 'sha256=' + crypto.createHmac('sha256', 'hook-secret').update(body).digest('hex') });
  };
  let ipN = 0;
  const fromNewIp = () => ({ 'CF-Connecting-IP': '192.0.2.' + (++ipN % 250) });

  test('register: a 5-letter field, a named waypoint and a free-text home base are dropped, not refused', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    const res = await handle(req('POST', '/v1/devices', device({ ends: ['GVULT', 'WP 3', 'llhz'], home: 'Herzliya' })), d);
    expect(res.status).toBe(200);
    const [row] = rows(d, 'SELECT * FROM devices');
    expect(JSON.parse(row.ends)).toEqual(['GVULT', 'LLHZ']);
    expect(row.home).toBe('');
  });

  test('register: says whether the server can deliver to this phone (credentials, recent failures)', async () => {
    const { handle } = await loadWorker();
    const none = deps();
    expect((await (await handle(req('POST', '/v1/devices', device()), none)).json()).deliverable).toBe(false);
    const ios = deps({ env: { APNS_KEY: 'k', APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' } });
    expect((await (await handle(req('POST', '/v1/devices', device()), ios)).json()).deliverable).toBe(false);   // android, no FCM
    expect((await (await handle(req('POST', '/v1/devices', device({ platform: 'ios' }), fromNewIp()), ios)).json()).deliverable).toBe(true);
    // Three publishes in a row that could not deliver: not deliverable until one gets through.
    let result = 'error';
    const d = deps({ env: CREDS, send: async () => result });
    d.fetch = feeds({ notams: [], sigmets: [] });
    expect((await (await handle(req('POST', '/v1/devices', device()), d)).json()).deliverable).toBe(true);
    d.fetch = feeds();
    for (let i = 0; i < 3; i++) await handle(signed('notam'), d);
    expect((await (await handle(req('POST', '/v1/devices', device(), fromNewIp()), d)).json()).deliverable).toBe(false);
    result = 'ok';
    await handle(signed('notam'), d);
    expect((await (await handle(req('POST', '/v1/devices', device(), fromNewIp()), d)).json()).deliverable).toBe(true);
  });

  test('publish: stays under the Workers Free 50-subrequest limit, 40 sends a call, then says more', async () => {
    const { handle } = await loadWorker();
    const d = deps({ env: CREDS });
    d.fetch = feeds({ notams: [], sigmets: [] });
    // A route alert each (no home base): 45 sends, 40 in the first call.
    for (let i = 0; i < 45; i++) await handle(req('POST', '/v1/devices', device({ token: TOKEN + 'n' + i, home: '' }), fromNewIp()), d);
    d.fetch = feeds();
    let fetches = 0;
    const f = d.fetch;
    d.fetch = async (u, o) => { fetches++; return f(u, o); };
    d.db.ops.n = 0;
    const first = await (await handle(signed('notam'), d)).json();
    const sends = d.sent.length;
    expect(first.more).toBe(true);
    expect(new Set(d.sent.map(s => s.token)).size).toBeLessThanOrEqual(40);
    expect(d.db.ops.n + fetches + sends + 1 /* OAuth */).toBeLessThanOrEqual(50);
    const second = await (await handle(signed('notam'), d)).json();
    expect(second.more).toBe(false);
    expect(new Set(d.sent.map(s => s.token)).size).toBe(45);
  });

  test('register: no more than MAX_DEVICES devices; a known one may still update', async () => {
    const { handle } = await loadWorker();
    const d = deps({ env: { MAX_DEVICES: '2' } });
    for (let i = 0; i < 2; i++) expect((await handle(req('POST', '/v1/devices', device({ token: TOKEN + i }), fromNewIp()), d)).status).toBe(200);
    expect((await handle(req('POST', '/v1/devices', device({ token: TOKEN + 9 }), fromNewIp()), d)).status).toBe(503);
    expect((await handle(req('POST', '/v1/devices', device({ token: TOKEN + 0 }), fromNewIp()), d)).status).toBe(200);
  });

  test('register: the rate counter holds no IP address', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    await handle(req('POST', '/v1/devices', device(), { 'CF-Connecting-IP': '203.0.113.77' }), d);
    const buckets = rows(d, 'SELECT bucket FROM rate').map(r => r.bucket);
    expect(buckets.length).toBe(1);
    expect(buckets[0]).not.toContain('203.0.113.77');
    expect(buckets[0]).toMatch(/^[0-9a-f]{64}\|\d+$/);
  });

  test('register: at most 500 known ids, and an identical re-registration writes no announced rows', async () => {
    const { handle } = await loadWorker();
    const d = deps();
    d.fetch = feeds({ notams: [], sigmets: [] });
    const known = Array.from({ length: 900 }, (_, i) => 'K' + i);
    await handle(req('POST', '/v1/devices', device({ known })), d);
    expect(rows(d, 'SELECT COUNT(*) AS n FROM announced')[0].n).toBe(500);
    d.db.ops.sql.length = 0;
    await handle(req('POST', '/v1/devices', device({ known }), fromNewIp()), d);
    expect(d.db.ops.sql.filter(q => /INSERT INTO announced/.test(q)).length).toBe(0);
  });

  test('publish: always runs, so a failed send is retried on the next feed run even if nothing changed', async () => {
    // (the workflow script no longer skips unchanged feeds -- see the workflow tests)
    const { handle } = await loadWorker();
    let result = 'error';
    const d = deps({ send: async (dev, msg) => { d.sent.push(msg.kind); return result; } });
    d.fetch = feeds({ notams: [], sigmets: [] });
    await handle(req('POST', '/v1/devices', device()), d);
    d.fetch = feeds();
    await handle(signed('notam'), d);
    result = 'ok';
    await handle(signed('notam'), d);
    expect(d.sent).toEqual(['route', 'home', 'route', 'home']);
  });
});

test.describe('push worker: delivery fixes', () => {
  const crypto = require('crypto');
  const loadSend = () => import(path.join(ROOT, 'relay', 'push', 'send.mjs'));
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const env = { APNS_KEY: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }), APNS_KEY_ID: 'K2', APNS_TEAM_ID: 'T2', APNS_HOST: 'api.push.apple.com' };

  test('send: the APNs JWT is reused across publishes for up to 40 minutes (Apple throttles new ones)', async () => {
    const { send } = await loadSend();
    const auths = [];
    const ctx = (now) => ({ env, now, fetch: async (u, o) => { auths.push(o.headers.authorization); return new Response(null, { status: 200 }); } });
    await send({ token: 'a', platform: 'ios' }, { kind: 'route', title: 't', body: 'b' }, ctx(NOW));
    await send({ token: 'a', platform: 'ios' }, { kind: 'route', title: 't', body: 'b' }, ctx(NOW + 30 * 60e3));
    await send({ token: 'a', platform: 'ios' }, { kind: 'route', title: 't', body: 'b' }, ctx(NOW + 50 * 60e3));
    expect(auths[0]).toBe(auths[1]);
    expect(auths[2]).not.toBe(auths[1]);
  });

  test('send: FCM 400 INVALID_ARGUMENT and 403 SENDER_ID_MISMATCH mean the token is gone', async () => {
    const { send } = await loadSend();
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const fenv = { FCM_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a@b', project_id: 'p', private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) }) };
    for (const [status, code] of [[400, 'INVALID_ARGUMENT'], [403, 'SENDER_ID_MISMATCH']]) {
      const ctx = { env: fenv, now: NOW, fetch: async (u) => new URL(u).host === 'oauth2.googleapis.com'
        ? new Response(JSON.stringify({ access_token: 't' }), { status: 200 })
        : new Response(JSON.stringify({ error: { status: code, message: 'The registration token is not a valid FCM registration token', details: [{ errorCode: code }] } }), { status }) };
      expect(await send({ token: TOKEN, platform: 'android' }, { kind: 'route', title: 't', body: 'b' }, ctx)).toBe('gone');
    }
    // A 400 about our own message (not the token) must not delete every device.
    const ours = { env: fenv, now: NOW, fetch: async (u) => new URL(u).host === 'oauth2.googleapis.com'
      ? new Response(JSON.stringify({ access_token: 't' }), { status: 200 })
      : new Response(JSON.stringify({ error: { status: 'INVALID_ARGUMENT', message: 'Invalid JSON payload received.' } }), { status: 400 }) };
    expect(await send({ token: TOKEN, platform: 'android' }, { kind: 'route', title: 't', body: 'b' }, ours)).toBe('error');
  });
});

test('push worker: no stored request logs (they would keep addresses the privacy page says are not kept)', () => {
  const toml = fs.readFileSync(path.join(ROOT, 'relay', 'push', 'wrangler.toml'), 'utf8');
  expect(toml).toMatch(/\[observability\]\s*\n\s*enabled\s*=\s*false/);
});
