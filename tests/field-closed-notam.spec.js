// @ts-check
// Asked: "the notam of closed aerodromes of airfields is shown somewhere?" It was only one of the
// field's NOTAM count, while the airfield panel said "opens at 09:00" for a field a NOTAM had shut
// all day. Now a closure is said in the panel, on the map, in the plan, the route check and the air.
const { test, expect } = require('./_setup');
const { pairLLHZ_LLHA } = require('./_airfieldArp');
test.use({ timezoneId: 'Asia/Jerusalem' });

const TEXT = 'AD CLSD TO ALL FLT, EXC PPR FLT FM NOTAM OFFICE.';
// Saturday 2 January 2027: Herzliya opens at 09:00 by its published hours.
const NOW = Date.UTC(2027, 0, 2, 5, 50);
const closure = (over) => Object.assign({ id: 'C0006/27', icao: 'LLHZ', type: 'FALT', text: TEXT,
  start: '2027-01-02T00:17:00Z', end: '2027-01-02T23:59:00Z', geom: null }, over);

async function boot(page, list, lang) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto('?lang=' + (lang || 'en') + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.fieldClosed && NavAid.runwayRules && NavAid.airfieldHours
    && NavAid.routeCheck && Array.isArray(airfields) && Array.isArray(notams));
  await page.evaluate(async () => { clearBootLoading(); await NavAid.airfieldHours.load(); });
  await setNotams(page, list);
}
const setNotams = (page, list) => page.evaluate((l) => { new Function('n', 'notams = n;')(l); draw(); }, list);
const open = (page, icao) => page.evaluate((c) => {
  state.selected = { type: 'airfield', index: airfields.findIndex(a => a.name === c) }; showInspector();
}, icao);
const route = (page) => page.evaluate((wps) => {
  state.waypoints = wps.map(w => ({ lat: w.lat, lng: w.lng, name: w.name })); syncLegs(); draw();
}, pairLLHZ_LLHA());
const at = (page, icao, t) => page.evaluate(([c, t2]) => { const x = NavAid.fieldClosed.at(c, t2); return x && x.n.id; }, [icao, t]);

test('the panel says closed by NOTAM first, and promises no opening inside the closure', async ({ page }) => {
  await boot(page, [closure()]);
  await open(page, 'LLHZ');
  const b = page.locator('#insp-body .af-closed-notam');
  await expect(b).toContainText('Closed by NOTAM C0006/27 until 02/01 23:59Z');
  await expect(b).toContainText('except with prior permission');
  await expect(b).toContainText(TEXT);
  expect(await page.evaluate(() => document.getElementById('insp-body').firstElementChild.classList.contains('af-closed-notam'))).toBe(true);
  await expect(page.locator('#insp-body .hours-now')).toHaveText('Closed by NOTAM');
  await expect(page.locator('#insp-body .af-closed-hours')).toBeHidden();
  await expect(page.locator('#insp-body .hours-last')).toBeHidden();
  await expect(page.locator('#insp-body')).not.toContainText(/opens/i);
  await b.click();
  await expect(page.locator('.notam-modal, .modal-back').first()).toContainText('C0006/27');
});

test('a field shut by its hours now, and by a NOTAM at the opening, has no opening time', async ({ page }) => {
  await boot(page, [closure({ start: '2027-01-02T06:30:00Z', end: '2027-01-02T10:00:00Z' })]);
  await open(page, 'LLHZ');
  await expect(page.locator('#insp-body .af-closed-notam')).toBeHidden();
  await expect(page.locator('#insp-body .af-closed-hours')).toContainText('Probably closed now');
  await expect(page.locator('#insp-body .af-closed-hours')).not.toContainText('opens');
  // One that ends before the opening changes nothing.
  await setNotams(page, [closure({ end: '2027-01-02T06:00:00Z' })]);
  await page.evaluate(() => showInspector());
  await expect(page.locator('#insp-body .hours-now')).toHaveText('Closed by NOTAM');
  expect(await at(page, 'LLHZ', Date.UTC(2027, 0, 2, 7))).toBe(null);
});

test('Hebrew, and a closure seen with the time slider ahead of it', async ({ page }) => {
  await boot(page, [closure({ start: '2027-01-02T08:00:00Z', end: '2027-01-02T12:00:00Z' })], 'he');
  await open(page, 'LLHZ');
  await expect(page.locator('#insp-body .af-closed-notam')).toBeHidden();
  await page.evaluate((t) => { window.lookaheadTarget = t; window.notamViewTime = t; showInspector(); }, Date.UTC(2027, 0, 2, 9));
  await expect(page.locator('#insp-body .af-closed-notam')).toContainText('סגור לפי נוטאם');
  await expect(page.locator('#insp-body .af-closed-notam')).toContainText('08:00Z');
});

test('the words that close a field, and the ones that do not', async ({ page }) => {
  await boot(page, []);
  const on = async (over) => { await setNotams(page, [closure(Object.assign({ icao: 'LLMZ' }, over))]); return at(page, 'LLMZ', NOW); };
  for (const text of ['AIRSTRIP CLSD TO ALL FLTS.', 'AD CLSD.', 'AERODROME CLOSED DUE WIP.', 'AIRFIELD IS CLSD.']) expect(await on({ text }), text).toBe('C0006/27');
  expect(await on({ text: 'ATZ CLSD TO ALL FLTS.', type: 'AZLC' })).toBe(null);
  expect(await on({ text: 'AD TWR CLSD.' })).toBe(null);
  expect(await on({ text: 'RWY 10/28 CLSD.', type: 'MRLC' })).toBe(null);
  expect(await on({ end: 'PERM' })).toBe('C0006/27');
});

test('daily hours in the NOTAM (item D) are kept', async ({ page }) => {
  await boot(page, [closure({ sched: '0700-0900 1300-1500', end: '2027-01-05T23:59:00Z' })]);
  expect(await at(page, 'LLHZ', Date.UTC(2027, 0, 3, 8))).toBe('C0006/27');
  expect(await at(page, 'LLHZ', Date.UTC(2027, 0, 3, 11))).toBe(null);
  expect(await at(page, 'LLHZ', Date.UTC(2027, 0, 3, 14))).toBe('C0006/27');
  // One with dates is not worked out: closed throughout, with its hours shown.
  await setNotams(page, [closure({ sched: '02 1000-1400, 03 0700-1000' })]);
  await open(page, 'LLHZ');
  await expect(page.locator('#insp-body .af-closed-notam')).toContainText('02 1000-1400, 03 0700-1000');
});

test('the map crosses a closed field out, with the NOTAM layer off, at the map time', async ({ page }) => {
  await boot(page, [closure()]);
  const drawn = (js) => page.evaluate(js);
  await route(page);
  expect(await drawn(() => { window.showNotam = false; showAirfields = false; draw(); return NavAid.fieldClosed.drawn(); })).toEqual(['LLHZ']);   // on the route
  expect(await drawn(() => { state.waypoints = []; syncLegs(); draw(); return NavAid.fieldClosed.drawn(); })).toEqual([]);
  expect(await drawn(() => { showAirfields = true; map.setZoom(11, { animate: false }); draw(); return NavAid.fieldClosed.drawn(); })).toEqual(['LLHZ']);
  expect(await drawn(() => { window.notamViewTime = Date.UTC(2027, 0, 3, 8); draw(); return NavAid.fieldClosed.drawn(); })).toEqual([]);
});

test('route check: closed at the departure is a stop of its own, not an airspace one', async ({ page }) => {
  await boot(page, [closure()]);
  await route(page);
  const f = await page.evaluate((t) => {
    const r = (dep) => routeCheckFindings({ waypoints: state.waypoints, legs: state.legs, legTimesH: [0.5], departAtMs: dep, notams }).findings.filter(x => x.kind === 'notam');
    return { in: r(t), out: r(t + 24 * 3600e3) };
  }, NOW);
  expect(f.in).toHaveLength(1);
  expect(f.in[0]).toMatchObject({ severity: 'stop', closed: 'dep', icao: 'LLHZ' });
  expect(f.out).toEqual([]);
  await page.evaluate((x) => NavAid.routeCheck.show({ result: { from: Date.now(), to: Date.now() + 18e5, findings: x, unchecked: [], partial: [], weatherReports: [], asked: {} } }), f.in);
  await expect(page.locator('.route-check-verdict-stop')).toHaveText('\u26d4 Closed by NOTAM: LLHZ at departure');
  await expect(page.locator('.route-check-body')).not.toContainText('airspace at its planned altitude');
  await expect(page.locator('.route-check-item.route-check-stop')).toContainText('C0006/27');
});

test('the flight plan names the closed field, before its hours', async ({ page }) => {
  await boot(page, [closure({ icao: 'LLHA' })]);
  await page.evaluate(() => localStorage.setItem('navaid.etd', JSON.stringify({ date: '2027-01-02', time: '11:00' })));
  await route(page);
  await page.evaluate(() => showFlightPlan());
  await expect(page.locator('#fp-dest-closed')).toContainText('closed by NOTAM C0006/27 at the arrival');
});

test('in flight: a destination a NOTAM closes at the arrival is said once', async ({ page }) => {
  await boot(page, [closure({ icao: 'LLHA' })]);
  await route(page);
  const a = await page.evaluate((t) => {
    window.__navaidNoDayAlerts = false; const out = [];
    window.gpsSendWatchAlert = (title, body, speech) => { out.push({ title, body, speech }); };
    const d = state.waypoints[1], s = state.waypoints[0];
    state.legs.forEach(l => { l.flightSpeed = 100; });
    const f = 1 - 10 / geo(s, d).dist;
    gpsOwn = { lat: s.lat + (d.lat - s.lat) * f, lng: s.lng + (d.lng - s.lng) * f, hdg: 0, t };
    gpsResetLegAlerts(); _gpsAlertConfirmed = true; gpsCheckLegAlerts(); gpsCheckLegAlerts();
    return out.filter(x => /closed|hours/i.test(x.title));
  }, Date.UTC(2027, 0, 2, 9));
  expect(a).toHaveLength(1);
  expect(a[0].title).toBe('Destination closed');
  expect(a[0].body).toContain('C0006/27');
  expect(a[0].speech).toMatch(/closed by NOTAM/);
});

test('route check in Hebrew: a validity and the NOTAM text read left to right', async ({ page }) => {
  await boot(page, [closure()], 'he');
  await route(page);
  const f = await page.evaluate((t) => routeCheckFindings({ waypoints: state.waypoints, legs: state.legs, legTimesH: [0.5], departAtMs: t, notams }).findings.filter(x => x.kind === 'notam'), NOW);
  await page.evaluate((x) => NavAid.routeCheck.show({ result: { from: Date.now(), to: Date.now() + 18e5, findings: x, unchecked: [], partial: [], weatherReports: [], asked: {} } }), f);
  const item = page.locator('.route-check-item.route-check-stop');
  await expect(item).toContainText('\u206600:17\u201323:59Z\u2069');
  await expect(item).toContainText('\u2066' + TEXT + '\u2069');
});
