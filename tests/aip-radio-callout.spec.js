// @ts-check
// The radio unit the AIP names at fields without a tower: Teyman's climb-out is with "Kedem",
// Masada's with "Hagav South" (called before takeoff), Kiryat Shmona's with "Pluto East"... A
// route that STARTS at one of them gets a frequency callout -- the same lightning-bolt arrow as
// the CVFR reporting points' -- on its first leg (or, where the AIP wants the call before
// takeoff, at the field); one that ENDS at a field whose AIP names the unit for the descent gets
// one on its last leg. Data: cvfr-route-graph.json `aipRadio`, read from each field's AIP chart.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const GRAPH = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs/data/cvfr-route-graph.json'), 'utf8'));
const LLBS = { name: 'LLBS', lat: 31.28694, lng: 34.72278 };
const LLMZ = { name: 'LLMZ', lat: 31.32917, lng: 35.38833 };
const LLHZ = { name: 'LLHZ', lat: 32.17944, lng: 34.83444 };
const NASIH = { name: 'NASIH', lat: 31.45, lng: 34.75 };

async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    try {
      if (sessionStorage.getItem('__aip') !== '1') {
        localStorage.removeItem('navaid.aipRadio');
        if (o.off) localStorage.setItem('navaid.aipRadio', '0');
        sessionStorage.setItem('__aip', '1');
      }
    } catch (e) { /* */ }
    if (o.tune) window.__navaidTune = Object.assign(window.__navaidTune || {}, o.tune);
  }, opts);
  await page.goto(`?lang=${opts.lang || 'en'}&nogist`);
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof window.aipRadioCallouts === 'function');
  await page.evaluate(() => loadCommChange());
  await page.waitForFunction(() => window.commChangeMap && Object.keys(window.commChangeMap).length > 0);
  await page.evaluate(() => { window.showCommChange = true; });
}
const route = (page, wps) => page.evaluate((w) => {
  state.waypoints = w.map(p => ({ ...p })); syncLegs();
  return aipRadioCallouts();
}, wps);

test('the data: every field names a call sign the dictionary has, and says when', () => {
  const t = GRAPH.aipRadio;
  expect(Object.keys(t).sort()).toEqual(['LLBO', 'LLBS', 'LLES', 'LLEY', 'LLFK', 'LLKS', 'LLMZ']);
  for (const [icao, f] of Object.entries(t)) {
    expect(Number.isFinite(f.lat) && Number.isFinite(f.lng), icao).toBe(true);
    expect(GRAPH.callSigns[f.departure.callSign], icao).toBeTruthy();
    expect(['before', 'after'], icao).toContain(f.departure.when);
    if (f.arrival) expect(GRAPH.callSigns[f.arrival.callSign], icao).toBeTruthy();
    expect(f.source, icao).toMatch(/AIP/);
  }
  expect(t.LLBS.departure).toMatchObject({ callSign: 'KEDEM', when: 'after' });
  expect(t.LLBS.arrival).toMatchObject({ callSign: 'KEDEM' });
  expect(t.LLMZ.departure).toMatchObject({ callSign: 'HAGAV_SOUTH', when: 'before' });
});

// Asked: "we shouldnt have two freq on the same point, check AIP ... if its on ground, keep it,
// if its on departure move it to the next wp". Teyman's AIP (15 ד(3)) has every climb after
// takeoff with Kedem: a departure call, so it marks the next waypoint, not the field -- where
// TEYMAN 122.50, the field's own frequency, already has its callout.
test('leaving Teyman: Kedem 134.70 at the next waypoint', async ({ page }) => {
  await boot(page);
  const c = await route(page, [LLBS, NASIH, LLHZ]);
  expect(c).toHaveLength(1);
  expect(c[0]).toMatchObject({ field: 'LLBS', kind: 'dep', freq: '134.70' });
  expect(c[0].freqName.toUpperCase()).toContain('KEDEM');
  expect(c[0].target.lat).toBeCloseTo(NASIH.lat, 5);
  expect(c[0].target.lng).toBeCloseTo(NASIH.lng, 5);
});

// Still one callout per point: where the next waypoint is a reporting point with its own
// frequency change, Kedem stays on the first leg instead of stacking a second callout on it.
test('a next waypoint with its own freq change keeps Kedem on the first leg', async ({ page }) => {
  await boot(page);
  const SOVAL = { name: 'SOVAL', lat: 31.41139, lng: 34.74639 };
  const r = await page.evaluate(({ a, b, c }) => {
    state.waypoints = [{ ...a }, { ...b }, { ...c }]; state.notes = []; syncLegs();
    seedCommChangeNotes();
    const own = state.notes.filter(n => n && n.cc && commCalloutWaypointIndex(n) === 1).length;
    return { own, aip: aipRadioCallouts() };
  }, { a: LLBS, b: SOVAL, c: LLHZ });
  expect(r.own).toBe(1);
  expect(r.aip).toHaveLength(1);
  expect(r.aip[0].target.lat).toBeCloseTo((LLBS.lat + SOVAL.lat) / 2, 5);
  expect(r.aip[0].target.lng).toBeCloseTo((LLBS.lng + SOVAL.lng) / 2, 5);
});

test('arriving at Teyman: Kedem on the middle of the last leg, for the descent', async ({ page }) => {
  await boot(page);
  const c = await route(page, [LLHZ, NASIH, LLBS]);
  expect(c).toHaveLength(1);
  expect(c[0]).toMatchObject({ field: 'LLBS', kind: 'arr', freq: '134.70' });
  expect(c[0].target.lat).toBeCloseTo((NASIH.lat + LLBS.lat) / 2, 5);
});

// Masada's AIP (13 ד (1)-(3)) has two calls on the ground: Hagav South before takeoff, and a
// blind call on the field's own 122.55. Both are made at the field, so both callouts stay there.
test('Masada wants the call before takeoff: the arrow points at the field and says so', async ({ page }) => {
  await boot(page);
  const c = await route(page, [LLMZ, NASIH]);
  expect(c).toHaveLength(1);
  expect(c[0]).toMatchObject({ field: 'LLMZ', kind: 'dep', when: 'before', freq: '121.15' });
  expect(c[0].target.lat).toBeCloseTo(LLMZ.lat, 5);
  expect(c[0].freqName).toMatch(/before/i);
});

test('a field found by its position, whatever the waypoint is called', async ({ page }) => {
  await boot(page);
  const c = await route(page, [{ ...LLBS, name: 'Teyman' }, NASIH]);
  expect(c.map(x => x.field)).toEqual(['LLBS']);
});

test('a towered field, a one-point route, the setting off, the gist off: nothing', async ({ page }) => {
  await boot(page);
  expect(await route(page, [LLHZ, NASIH])).toHaveLength(0);
  expect(await route(page, [LLBS])).toHaveLength(0);
  await page.evaluate(() => { window.showCommChange = false; });
  expect(await route(page, [LLBS, NASIH])).toHaveLength(0);
});

test('the Map menu switch: on by default, remembered off', async ({ page }) => {
  await boot(page);
  const cb = page.locator('#aip-radio-cb');
  await expect(cb).toHaveCount(1);
  expect(await cb.evaluate(el => el.checked)).toBe(true);
  await cb.evaluate(el => { el.checked = false; el.dispatchEvent(new Event('change')); });
  expect(await page.evaluate(() => localStorage.getItem('navaid.aipRadio'))).toBe('0');
  expect(await route(page, [LLBS, NASIH])).toHaveLength(0);
  expect(await page.evaluate(() => [S.tbAipRadio, S.tbAipRadioTitle].every(Boolean))).toBe(true);
});

test('the gist removes the switch and the callouts', async ({ page }) => {
  await boot(page, { tune: { featureAipRadio: false } });
  await expect(page.locator('#aip-radio-cb').locator('xpath=ancestor::label[1]')).toBeHidden();
  expect(await route(page, [LLBS, NASIH])).toHaveLength(0);
});

test('in Hebrew the station is named in Hebrew', async ({ page }) => {
  await boot(page, { lang: 'he' });
  const c = await route(page, [LLMZ, NASIH]);
  expect(c[0].freqName).toMatch(/[֐-׿]/);
});

test('drawn: the callout paints on the map without throwing', async ({ page }) => {
  await boot(page);
  await page.evaluate((w) => {
    state.waypoints = w.map(p => ({ ...p })); syncLegs();
    map.setView([31.37, 34.74], 11);
  }, [LLBS, NASIH]);
  const n = await page.evaluate(() => { window.__aipDrawn = 0; draw(); return window.__aipDrawn; });
  expect(n).toBe(1);
});

// Asked: "the mid leg arrow cant be selected or moved, from llbs for example". Its end (the text)
// drags like any frequency callout's; where it was put is kept on the leg, in the saved route and
// in an exported file, relative to the point it marks -- so it follows the leg when the route moves.
async function dragTail(page, kind) {
  const pts = await page.evaluate((k) => {
    map.setView([31.37, 34.74], 11, { animate: false }); draw();
    const c = aipRadioCallouts().find(x => x.kind === k);
    const g = commCalloutGeom(c);
    const box = document.getElementById('map').getBoundingClientRect();
    return { x: box.left + g.textX, y: box.top + g.textY };
  }, kind);
  await page.mouse.move(pts.x, pts.y);
  await page.mouse.down();
  await page.mouse.move(pts.x + 30, pts.y + 10, { steps: 4 });
  await page.mouse.move(pts.x + 60, pts.y + 20, { steps: 4 });
  await page.mouse.up();
}

test('the Teyman arrow drags, and stays where it was put', async ({ page }) => {
  await boot(page);
  const before = await route(page, [LLBS, NASIH]);
  await dragTail(page, 'dep');
  const r = await page.evaluate(() => {
    const c = aipRadioCallouts()[0];
    const saved = serializeRoute();
    const tail = JSON.parse(JSON.stringify(state.legs[0].aipTailDep || null));
    applyRouteData(JSON.parse(JSON.stringify(saved)));
    const c2 = aipRadioCallouts()[0];
    return { lat: c.lat, lng: c.lng, tail, savedTail: saved.legs[0].aipTailDep, lat2: c2.lat, lng2: c2.lng };
  });
  expect(r.tail).toBeTruthy();
  expect(Math.abs(r.lng - before[0].lng)).toBeGreaterThan(0.005);
  expect(r.savedTail).toEqual(r.tail);
  expect(r.lat2).toBeCloseTo(r.lat, 4);
  expect(r.lng2).toBeCloseTo(r.lng, 4);
});

test('the arrival arrow drags on its own; a bad offset in a file is refused', async ({ page }) => {
  await boot(page);
  await route(page, [NASIH, LLBS]);
  await dragTail(page, 'arr');
  const r = await page.evaluate(() => ({
    arr: !!state.legs[0].aipTailArr, dep: !!state.legs[0].aipTailDep,
    bad: validateRoute({ ...serializeRoute(), legs: [{ ...serializeRoute().legs[0], aipTailArr: { dLat: 'x', dLng: 0 } }] }),
  }));
  expect(r.arr).toBe(true);
  expect(r.dep).toBe(false);
  expect(JSON.stringify(r.bad)).toMatch(/aipTailArr/);
});

// Asked: "change of freq not reflected in flight plan, and not llbs to llhz, not reflected on
// waypoint". A direct LLBS -> LLHZ put Kedem on LLHZ -- the destination, where nobody calls
// Kedem -- and the AIP's unit appeared only on the map: not in the flight plan's frequencies,
// not on the leg's frequency, not in the waypoint's panel.
test('direct Teyman -> Herzliya: Kedem on the leg, not on the destination', async ({ page }) => {
  await boot(page);
  const c = await route(page, [LLBS, LLHZ]);
  const dep = c.find(x => x.kind === 'dep');
  expect(dep.freq).toBe('134.70');
  expect(dep.atWp).toBe(-1);
  expect(Math.abs(dep.target.lat - (LLBS.lat + LLHZ.lat) / 2)).toBeLessThan(1e-6);
});

test('the AIP unit is the leg frequency and is in the flight plan list', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(([a, b, c]) => {
    state.waypoints = [{ ...a }, { ...b }, { ...c }]; syncLegs();
    const src = routeFreqSources();
    return { leg0: legActiveFreq(0, src), leg1: legActiveFreq(1, src), list: aipRadioRouteFreqs() };
  }, [LLBS, NASIH, LLHZ]);
  // Kedem from NASIH (the next waypoint) on.
  expect(r.leg1).toBe('134.70');
  expect(r.list.map(x => x.freq)).toContain('134.70');
  expect(r.list.find(x => x.freq === '134.70').where).toBe('NASIH');
});

test('the waypoint panel shows the AIP frequency it marks', async ({ page }) => {
  await boot(page);
  const text = await page.evaluate(([a, b, c]) => {
    state.waypoints = [{ ...a }, { ...b }, { ...c }]; syncLegs();
    state.selected = { type: 'wp', index: 1 }; showInspector();
    const row = document.querySelector('#insp-body .aip-radio-row');
    return row ? row.textContent : '';
  }, [LLBS, NASIH, LLHZ]);
  expect(text).toContain('Kedem');
  expect(text).toContain('134.70');
});

test('a mid-leg AIP frequency shows in that leg\'s panel', async ({ page }) => {
  await boot(page);
  const text = await page.evaluate(([a, b]) => {
    state.waypoints = [{ ...a }, { ...b }]; syncLegs();
    state.selected = { type: 'leg', index: 0 }; showInspector();
    const row = document.querySelector('#insp-body .aip-radio-row');
    return row ? row.textContent : '';
  }, [LLBS, LLHZ]);
  expect(text).toContain('Kedem');
});

test('the printed nav log lists the AIP frequency at its place on the route', async ({ page }) => {
  await boot(page);
  const html = await page.evaluate(([a, b, c]) => {
    state.waypoints = [{ ...a }, { ...b }, { ...c }]; syncLegs();
    let out = '';
    const keep = window.printHtmlPage;
    window.printHtmlPage = h => { out = h; };
    try { exportNavLog(document.createElement('div')); } finally { window.printHtmlPage = keep; }
    return out;
  }, [LLBS, NASIH, LLHZ]);
  const list = html.slice(html.indexOf('<ul>'));
  expect(list).toContain('NASIH');
  expect(list).toContain('Kedem');
  expect(list).toContain('134.70 MHz');
});
