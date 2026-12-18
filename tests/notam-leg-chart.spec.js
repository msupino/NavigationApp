// @ts-check
// Asked: "why cvfr layer and route shows ultralight notams?" -- a CVFR leg's panel listed
// "ULTRALIGHT RTE CLSD" and "HEL RTE CLSD" beside the CVFR closure. The leg panel took the raw
// feed: no chart filter (the map's NOTAM layer already keeps ultralight NOTAMs to the LSA
// chart) and no in-force check. Now it lists what the map shows: in force at the look-ahead
// time, on this chart. Asked next: "and ultralight layer shows ATC notams? why" -- CVFR and
// helicopter route closures counted for every chart, and the feed spells one "ULRALIGHT".
// A route closure now belongs to the charts whose routes it names.
const { test, expect } = require('./_setup');

const NOW = Date.now();

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof showInspector === 'function' && typeof notamAffectsPlannedRoute === 'function'
    && typeof layerDataPrefix === 'function' && document.getElementById('layer-select'));
}

async function legIds(page) {
  return page.evaluate(([now]) => {
    const on = { start: new Date(now - 3600e3).toISOString(), end: new Date(now + 3600e3).toISOString() };
    const geom = { type: 'circle', lat: 32.0, lng: 34.9, radiusNm: 2 };
    state.waypoints = [{ lat: 32.0, lng: 34.8, name: 'A' }, { lat: 32.0, lng: 35.0, name: 'B' }];
    syncLegs();
    notams = [
      Object.assign({ id: 'C2625/26', text: 'CVFR RTE CLSD: A-B.', geom }, on),
      Object.assign({ id: 'C2627/26', text: 'ULRALIGHT RTE CLSD: A-B.', geom }, on),
      Object.assign({ id: 'C2626/26', text: 'HEL RTE CLSD: A-B.', geom }, on),
      Object.assign({ id: 'C3000/26', text: 'ATS RTE L53 CLSD BTN A AND B.', geom }, on),
      { id: 'C1000/26', text: 'UAV ACT', geom, start: new Date(now - 86400e3 * 3).toISOString(),
        end: new Date(now - 86400e3).toISOString() },
    ];
    state.selected = { type: 'leg', index: 0 }; showInspector();
    return [...document.querySelectorAll('#insp-body .insp-notam-id')].map(e => e.textContent).sort();
  }, [NOW]);
}

async function chart(page, layer, prefix) {
  await page.evaluate((l) => {
    const s = document.getElementById('layer-select');
    s.value = l; s.dispatchEvent(new Event('change', { bubbles: true }));
  }, layer);
  await page.waitForFunction((p) => layerDataPrefix() === p, prefix);
}

test('a CVFR leg lists only CVFR NOTAMs in force: no ultralight, no helicopter route, no ended one', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => layerDataPrefix())).toBe('cvfr');
  expect(await legIds(page)).toEqual(['C2625/26']);
});

// Asked: "check ATC layer also, or ATS notams". The ATS (airways) chart gets the airway
// closure and none of the VFR route closures.
test('an ATS leg lists the airway closure and no VFR route closure', async ({ page }) => {
  await boot(page);
  await chart(page, 'ATS', 'ats');
  expect(await legIds(page)).toEqual(['C3000/26']);
});

test('a route closure belongs to the charts whose routes it names', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => [
    'HEL RTE CLSD: CLORE-TYONA.',
    'HELICOPTER ROUTE CLSD: X-Y.',
    'CVFR RTE CLSD: TYONA-NMASD-NITZA.',
    // Both route networks closed at once: on both charts.
    'CVFR AND HEL RTE CLSD AT 1,200FT.',
    // The live feed's own spelling (C2627/26): still ultralight.
    'ULRALIGHT RTE CLSD: TYONA-SHEFC-SOREK.',
    'ULTRALIGHT BUBBLE NITZANIM (BNZNI) CLSD.',
    // General closures that merely name a kind of flight stay on every chart.
    'AD CLSD TO ALL FLT, DUE DRILL. OPS OF HEL AVBL.',
    'TEL AVIV CTL FLW FREQ TEMPO NOT AVBL: 123.050.',
    // Closed to every flight, an ultralight exception or not: every chart.
    'AN AREA N OF ROAD NR 85 AND ROAD NR 91 CLSD TO ALL DOM FLT, EXC: ULTRALIGHT BUBBLE BZVUE, EMERG.',
    // Airways and instrument procedures: the ATS chart's business.
    'ATS RTE L53 CLSD BTN PURLA AND LOTEM.',
    'AWY G27 SEGMENT CLSD.',
    'ILS RWY 12 U/S.',
    'RNP APCH RWY 26 NOT AVBL.',
    'SID LOTEM 1A NOT AVBL.',
    // A VOR outage matters to every chart (VFR pilots fly radials too).
    'VOR ZFR 115.600MHZ WITHDRAWN FOR MAINT.',
  ].map(text => { const c = notamCharts({ text }); return c ? c.slice().sort().join('+') : 'all'; }));
  expect(r).toEqual(['heli', 'heli', 'cvfr', 'cvfr+heli', 'lsa', 'lsa', 'all', 'all', 'all',
    'ats', 'ats', 'ats', 'ats', 'ats', 'all']);
});

test('an LSA leg lists no CVFR or helicopter route closure', async ({ page }) => {
  await boot(page);
  await chart(page, 'Low Alt', 'lsa');
  expect(await legIds(page)).toEqual(['C2627/26']);
});
