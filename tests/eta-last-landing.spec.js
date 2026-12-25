// @ts-check
// #667: a departure time (ETD) on the flight plan, a clock-time ETA per waypoint, and the
// destination's last landing (its published hours) -- said for an arrival near sunset, with an
// arrival close to it flagged. Last light is not said anywhere. The ETD is the one the filing
// dialog uses too.
const { test, expect } = require('./_setup');
const { pairLLHZ_LLHA } = require('./_airfieldArp');

// ETD is typed in local time, so the zone is pinned (Israel: UTC+3 in June, +2 in December).
test.use({ timezoneId: 'Asia/Jerusalem' });

const TWO_WP = pairLLHZ_LLHA();

async function boot(page, etd) {
  await page.addInitScript((e) => {
    try {
      if (sessionStorage.getItem('__eta_init') !== '1') {
        for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
        if (e) localStorage.setItem('navaid.etd', JSON.stringify(e));
        sessionStorage.setItem('__eta_init', '1');
      }
    } catch (err) { /* storage blocked */ }
  }, etd || null);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof syncLegs === 'function'
    && typeof lastLandingAt === 'function');
  await page.evaluate(wps => {
    state.waypoints = wps.map(w => ({ lat: w.lat, lng: w.lng, name: w.name }));
    syncLegs();
    draw();
  }, TWO_WP);
}

async function openFlightPlan(page) {
  await page.evaluate(() => showFlightPlan());
  await page.locator('.modal-back.flight-plan').waitFor({ timeout: 5000 });
  // Every column on, whatever the default for this width.
  await page.evaluate(() => {
    const all = document.querySelector('.fp-columns-all');
    if (all) all.click();
  });
}

async function openWhen(page) {
  const d = page.locator('details.fp-when');
  if (!(await d.evaluate(el => el.open))) await d.locator('summary').click();
}

async function setEtd(page, date, time) {
  await openWhen(page);
  await page.locator('#fp-etd-date').fill(date);
  await page.locator('#fp-etd-date').dispatchEvent('change');
  const [h, m] = time.split(':');
  await page.locator('details.fp-when .qtime-h').selectOption(h);
  await page.locator('details.fp-when .qtime-m').selectOption(m);
}

const etaCell = page => page.locator('.flight-table tbody tr').first().locator('td.fp-col-eta');
const cumTimeCell = page => page.locator('.flight-table tbody tr').first().locator('td.fp-col-cumTime');

test('sunset comes from the sun, in UTC', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    // Haifa, the longest day and the shortest.
    const mins = d => d.getUTCHours() * 60 + d.getUTCMinutes();
    return { june: mins(sunsetAt(32.81, 35.04, '2026-06-21')), dec: mins(sunsetAt(32.81, 35.04, '2026-12-21')) };
  });
  // Published: 19:51 IDT (16:51Z) and 16:41 IST (14:41Z). NOAA is good to a couple of minutes.
  expect(Math.abs(r.june - (16 * 60 + 51))).toBeLessThanOrEqual(3);
  expect(Math.abs(r.dec - (14 * 60 + 41))).toBeLessThanOrEqual(3);
});

test('no departure: the ETA column says so, and the destination\'s last landing of the day is shown', async ({ page }) => {
  await boot(page);
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  await page.evaluate(() => showFlightPlan());
  await expect(etaCell(page)).toHaveText('--');
  await expect(page.locator('details.fp-when summary')).toHaveText('ETD --:--', { useInnerText: true });
  await expect(page.locator('#fp-last-landing')).toContainText('Last landing at LLHA');
  await expect(page.locator('#fp-last-landing-short')).toHaveText(/^Last landing ~?\d\d:\d\d$/, { useInnerText: true });
  // Last light is said nowhere.
  await expect(page.locator('.modal-back.flight-plan')).not.toContainText(/last light|sunset/i);
});

test('ETA is the departure plus the cumulative time, and is remembered', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  await openFlightPlan(page);
  await setEtd(page, '2026-06-21', '10:00');
  const cum = await cumTimeCell(page).textContent();
  // m:ss or h:mm:ss -> minutes.
  const parts = String(cum).split(':').map(Number);
  const cumMin = parts.length === 3 ? parts[0] * 60 + parts[1] + parts[2] / 60 : parts[0] + parts[1] / 60;
  const eta = String(await etaCell(page).textContent());
  expect(eta).toMatch(/^10:\d\d$/);
  expect(Math.abs(Number(eta.slice(3)) - cumMin)).toBeLessThanOrEqual(1);
  // The departure's UTC is shown beside it (IDT is UTC+3).
  await expect(page.locator('.fp-etd-utc')).toHaveText('07:00Z');
  // A midday arrival: the last landing is not relevant, so nothing is said.
  await expect(page.locator('#fp-last-landing')).toHaveText('');
  await expect(page.locator('#fp-last-landing-short')).toHaveText('');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('navaid.etd'))))
    .toEqual({ date: '2026-06-21', time: '10:00' });
  // Reopened, the departure is still there.
  await page.evaluate(() => closeFlightPlan());
  await openFlightPlan(page);
  await expect(page.locator('#fp-etd-time')).toHaveValue('10:00');
  await expect(etaCell(page)).toHaveText(eta);
});

test('an arrival close to the last landing is flagged, one earlier is not', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  // From a plain point beside Herzliya (no hours of its own: Herzliya itself is shut by then).
  await page.evaluate(() => { state.waypoints[0] = { lat: state.waypoints[0].lat + 0.02, lng: state.waypoints[0].lng, name: 'POINT' };
    syncLegs(); draw(); });
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  // Sunday 21 June 2026: Haifa is open until 22:00, its last landing; sunset about 19:50.
  await setEtd(page, '2026-06-21', '10:00');
  await expect(etaCell(page)).not.toHaveClass(/fp-eta-late/);
  await expect(page.locator('#fp-dest-closed')).not.toHaveClass(/fp-finding-late/);
  // The quarter whose arrival lands in the 15 minutes before 22:00.
  const cum = String(await cumTimeCell(page).textContent()).split(':').map(Number);
  const cumMin = cum.length === 3 ? cum[0] * 60 + cum[1] + cum[2] / 60 : cum[0] + cum[1] / 60;
  const q = Math.ceil((22 * 60 - 15 - cumMin) / 15) * 15;
  test.skip(q + cumMin >= 22 * 60, 'no quarter lands inside the margin for this leg time');
  const hhmm = String(Math.floor(q / 60)).padStart(2, '0') + ':' + String(q % 60).padStart(2, '0');
  await setEtd(page, '2026-06-21', hhmm);
  await expect(etaCell(page)).toHaveClass(/fp-eta-late/);
  await expect(etaCell(page)).toHaveAttribute('title', 'Close to the last landing (22:00)');
  // Said once, in the findings line beside the departure; the popover gives the times.
  await expect(page.locator('#fp-dest-closed')).toHaveClass(/fp-finding-late/);
  await expect(page.locator('#fp-dest-closed')).toHaveText('Arrival close to the last landing at LLHA (22:00)');
  await expect(page.locator('#fp-last-landing')).toContainText('Last landing at LLHA: 22:00');
  await expect(page.locator('#fp-last-landing-short')).toHaveText('Last landing 22:00', { useInnerText: true });
  await expect(page.locator('.flight-table tfoot td.fp-col-eta')).not.toHaveClass(/fp-eta-closed/);
});

test('the last landing is said for an arrival near sunset, not at midday', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  await setEtd(page, '2026-06-21', '15:00');
  await expect(page.locator('#fp-last-landing-short')).toHaveText('');
  // Sunset at Haifa is about 19:50: an arrival from 18:50 on hears it.
  await setEtd(page, '2026-06-21', '19:00');
  await expect(page.locator('#fp-last-landing-short')).toHaveText('Last landing 22:00', { useInnerText: true });
  await expect(page.locator('#fp-last-landing')).toContainText(/^Arrival 19:\d\d · Last landing at LLHA: 22:00/);
  // Not close to it: no caution.
  await expect(page.locator('#fp-dest-closed')).toHaveText('');
});

test('UTC toggle writes every clock with a Z', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  await setEtd(page, '2026-06-21', '19:00');
  await openWhen(page);
  await page.locator('#fp-eta-zulu').check();
  await expect(etaCell(page)).toHaveText(/^16:\d\dZ$/);
  // Haifa's last landing, 22:00 local, is 19:00Z.
  await expect(page.locator('#fp-last-landing')).toContainText('19:00Z');
  expect(await page.evaluate(() => localStorage.getItem('navaid.etaZulu'))).toBe('1');
});

test('the filing dialog shows the planned departure, read-only, and says where to change it', async ({ page }) => {
  const tomorrow = new Date(Date.now() + 36 * 3600000);
  const iso = tomorrow.getFullYear() + '-' + String(tomorrow.getMonth() + 1).padStart(2, '0') + '-' +
    String(tomorrow.getDate()).padStart(2, '0');
  await boot(page, { date: iso, time: '09:45' });
  await page.evaluate(() => showFplDialog());
  await expect(page.locator('#fpl-time')).toHaveValue('09:45');
  await expect(page.locator('#fpl-date')).toHaveValue(iso);
  await expect(page.locator('#fpl-date')).toBeDisabled();
  await expect(page.locator('.fpl-time-box .qtime-h')).toBeDisabled();
  await expect(page.locator('.fpl-time-box .qtime-m')).toBeDisabled();
  await expect(page.locator('#fpl-etd-from-plan')).toContainText('change it there');
  await expect(page.locator('.fpl-time-box')).toHaveAttribute('aria-describedby', /fpl-etd-from-plan/);
});

// The plan's Submit button: the filing dialog opens only with a departure still ahead.
test('Submit with no departure set opens the departure, not the filing dialog', async ({ page }) => {
  await boot(page, null);
  await openFlightPlan(page);
  await page.locator('#fpl-open').click();
  await expect(page.locator('#fpl-date')).toHaveCount(0);           // no filing dialog
  await expect(page.locator('details.fp-when')).toHaveJSProperty('open', true);
  await expect(page.locator('details.fp-when .qtime-h')).toBeFocused();
  await expect(page.locator('body')).toContainText('Set the departure time first');
});

test('Submit with a passed departure asks: set a new time (the default) ...', async ({ page }) => {
  // A date stored before start-up is rolled to today (etdRollStaleDate), keeping the time, so the
  // time must be one that has passed at any hour the suite runs: 09:00 failed every run before 09:00.
  await boot(page, { date: '2020-01-01', time: '00:01' });
  await openFlightPlan(page);
  await page.locator('#fpl-open').click();
  const ask = page.locator('.fpl-etd-ask');
  await expect(ask).toContainText('has passed');
  await expect(ask.locator('.fpl-etd-set')).toBeFocused();
  await ask.locator('.fpl-etd-set').click();
  await expect(page.locator('#fpl-date')).toHaveCount(0);
  await expect(page.locator('details.fp-when')).toHaveJSProperty('open', true);
  await expect(page.locator('details.fp-when .qtime-h')).toBeFocused();
});

test('... or open anyway: the time as set, and Continue is not refused for it', async ({ page }) => {
  // Picked during the session: a departure stored before start-up is rolled to today (etdRollStaleDate).
  await boot(page);
  await page.evaluate(() => etdWrite('2020-01-01', '09:00'));
  await openFlightPlan(page);
  await page.locator('#fpl-open').click();
  await page.locator('.fpl-etd-ask .fpl-etd-force').click();
  await expect(page.locator('#fpl-time')).toHaveValue('09:00');
  await expect(page.locator('#fpl-date')).toHaveValue('2020-01-01');
  await expect(page.locator('#fpl-etd-from-plan')).toContainText('sent as you asked');
  await expect(page.locator('#fpl-time-past')).toBeHidden();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.fpl-errs')).not.toContainText('already passed');
});

test('the "already passed" refusal has a checkbox to send it anyway', async ({ page }) => {
  // The date picker starts at today, so a passed departure is an earlier hour today.
  await page.clock.setFixedTime(new Date('2026-11-29T15:00:00'));
  await boot(page);
  await page.evaluate(() => showFplDialog());                          // no plan departure: editable
  await page.locator('#fpl-time').locator('..').locator('.qtime-h').selectOption('09');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.fpl-errs')).toContainText('already passed');
  await page.locator('#fpl-allow-past').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.fpl-errs')).not.toContainText('already passed');
});

test('Submit with a departure still ahead opens the filing dialog with it', async ({ page }) => {
  const tomorrow = new Date(Date.now() + 36 * 3600000);
  const iso = tomorrow.getFullYear() + '-' + String(tomorrow.getMonth() + 1).padStart(2, '0') + '-' +
    String(tomorrow.getDate()).padStart(2, '0');
  await boot(page, { date: iso, time: '11:30' });
  await openFlightPlan(page);
  await page.locator('#fpl-open').click();
  await expect(page.locator('#fpl-time')).toHaveValue('11:30');
});

test('a departure in the past is not offered for filing, and the dialog says why', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => etdWrite('2020-01-01', '09:00'));   // picked during the session
  await page.evaluate(() => showFplDialog());
  await expect(page.locator('#fpl-date')).not.toHaveValue('2020-01-01');
  const note = page.locator('#fpl-etd-passed');
  await expect(note).toContainText('01/01 09:00');
  await expect(note).toContainText('has passed');
  await expect(page.locator('.fpl-time-box')).toHaveAttribute('aria-describedby', 'fpl-etd-passed');
  // Choosing a time here answers it.
  await page.locator('#fpl-time').locator('..').locator('.qtime-m').selectOption('45');
  await expect(note).toHaveCount(0);
});

test('a departure still ahead is the one offered, even inside the filing hour', async ({ page }) => {
  await boot(page);
  // 40 minutes ahead, in the page's own (Israel) time, rounded up to the quarter.
  const etd = await page.evaluate(() => {
    const soon = new Date(Date.now() + 40 * 60000);
    const q = Math.ceil((soon.getHours() * 60 + soon.getMinutes()) / 15) * 15;
    if (q >= 24 * 60) return null;
    const p2 = n => String(n).padStart(2, '0');
    const e = { date: soon.getFullYear() + '-' + p2(soon.getMonth() + 1) + '-' + p2(soon.getDate()), time: p2(Math.floor(q / 60)) + ':' + p2(q % 60) };
    localStorage.setItem('navaid.etd', JSON.stringify(e));
    return e;
  });
  test.skip(!etd, 'too close to midnight for a same-day quarter');
  await page.evaluate(() => showFplDialog());
  await expect(page.locator('#fpl-time')).toHaveValue(etd.time);
  await expect(page.locator('#fpl-etd-passed')).toHaveCount(0);
});

test('Hebrew: the last landing reads with its times isolated', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof showFlightPlan === 'function' && typeof syncLegs === 'function');
  await page.evaluate(wps => {
    state.waypoints = wps.map(w => ({ lat: w.lat, lng: w.lng, name: w.name }));
    syncLegs();
    draw();
  }, TWO_WP);
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  await setEtd(page, '2026-06-21', '19:00');
  const text = String(await page.locator('#fp-last-landing').textContent());
  expect(text).toContain('נחיתה אחרונה');
  expect(text).not.toContain('אור אחרון');
  expect(text).toMatch(/\u2066\d\d:\d\d\u2069/);
});

test('departure times are quarter hours: the minute list is 00/15/30/45, an odd stored time snaps', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page, { date: '2026-06-21', time: '10:08' });
  expect(await page.evaluate(() => [etdQuarter('10:07'), etdQuarter('10:08'), etdQuarter('23:53'), etdQuarter('00:00')]))
    .toEqual(['10:00', '10:15', '23:45', '00:00']);
  await openFlightPlan(page);
  await openWhen(page);
  expect(await page.locator('details.fp-when .qtime-m option').allTextContents()).toEqual(['--', '00', '15', '30', '45']);
  await expect(page.locator('#fp-etd-time')).toHaveValue('10:15');
  await setEtd(page, '2026-06-21', '10:45');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('navaid.etd')).time)).toBe('10:45');
});

test('with Times in UTC on, the departure is shown and typed in UTC', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  await openFlightPlan(page);
  await setEtd(page, '2026-06-21', '10:00');           // local, IDT = UTC+3
  await page.locator('#fp-eta-zulu').check();
  await expect(page.locator('#fp-etd-time')).toHaveValue('07:00');
  await expect(page.locator('.fp-etd-utc')).toHaveText('10:00 local');
  // Typed in UTC, stored local.
  await page.locator('details.fp-when .qtime-h').selectOption('22');
  await page.locator('details.fp-when .qtime-m').selectOption('15');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('navaid.etd'))))
    .toEqual({ date: '2026-06-22', time: '01:15' });   // 22:15Z is 01:15 the next day here
  await expect(page.locator('#fp-etd-date')).toHaveValue('2026-06-21');
  // Off again: the local clock.
  await page.locator('#fp-eta-zulu').uncheck();
  await expect(page.locator('#fp-etd-time')).toHaveValue('01:15');
  await expect(page.locator('#fp-etd-date')).toHaveValue('2026-06-22');
});

// In flight: one warning when the planned arrival is after the destination's last landing, or
// within the margin of it. Planned speed, like every in-flight alert.
async function flyAt(page, localIso, nmOut) {
  return page.evaluate(([iso, out]) => {
    window.__navaidNoDayAlerts = false;     // this spec is about them, at times it sets
    window.__alerts = [];
    window.gpsSendWatchAlert = (title, body, speech) => { window.__alerts.push({ title, body, speech }); };
    const dest = state.waypoints[state.waypoints.length - 1], start = state.waypoints[0];
    state.legs.forEach(l => { l.flightSpeed = 100; });
    const f = 1 - (out / geo(start, dest).dist);
    gpsOwn = { lat: start.lat + (dest.lat - start.lat) * f, lng: start.lng + (dest.lng - start.lng) * f,
      hdg: 0, t: new Date(iso).getTime() };
    gpsResetLegAlerts();
    _gpsAlertConfirmed = true;
    gpsCheckLegAlerts();
    gpsCheckLegAlerts();                              // still inbound: must not repeat
    return window.__alerts.filter(a => a.title === 'Last landing');
  }, [localIso, nmOut]);
}

test('in flight: an arrival near or after the last landing is warned once', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => NavAid.airfieldHours.load());
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  // Haifa's last landing on Sunday 21 June is 22:00; 10 NM at 100 kt is 6 minutes.
  const late = await flyAt(page, '2026-06-21T21:45:00', 10);
  expect(late).toHaveLength(1);
  expect(late[0].body).toMatch(/last landing 22:00 · ETA 21:5\d/);
  expect(late[0].speech).toMatch(/^Last landing at .+, 22:00\. Planned arrival 21:5\d\.$/);
  // An evening arrival well before it says nothing: last light is not a warning any more.
  expect(await flyAt(page, '2026-06-21T20:15:00', 10)).toHaveLength(0);
});

test('in flight: a daytime arrival says nothing', async ({ page }) => {
  await boot(page);
  expect(await flyAt(page, '2026-06-21T12:00:00', 10)).toHaveLength(0);
});

test('an arrival outside the destination\'s published hours is the red finding', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  // Sunday 21 June 2026: Haifa is open 08:00-22:00. Off at 22:00, landing about 22:2x.
  await setEtd(page, '2026-06-21', '22:00');
  await expect(page.locator('#fp-dest-closed')).toContainText('outside its published hours');
  await expect(page.locator('.flight-table tfoot td.fp-col-eta')).toHaveClass(/fp-eta-closed/);
  // Said once: not repeated in the popover, and no last-landing caution at a shut field; the last
  // leg's ETA carries the same mark as the total.
  await expect(page.locator('#fp-last-landing')).not.toContainText('outside its published hours');
  await expect(page.locator('#fp-dest-closed')).not.toContainText('close to the last landing');
  await expect(page.locator('.flight-table tbody tr').last().locator('td.fp-col-eta')).toHaveClass(/fp-eta-closed/);
  // The morning: open, and in daylight -- nothing to say.
  await setEtd(page, '2026-06-21', '10:00');
  await expect(page.locator('#fp-dest-closed')).toHaveText('');
});

test('in flight: a destination closed at the arrival is its own alert', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => NavAid.airfieldHours.load());
  const alerts = await page.evaluate(() => {
    window.__navaidNoDayAlerts = false;
    window.__alerts = [];
    window.gpsSendWatchAlert = (title, body, speech) => { window.__alerts.push({ title, body, speech }); };
    const dest = state.waypoints[state.waypoints.length - 1], start = state.waypoints[0];
    state.legs.forEach(l => { l.flightSpeed = 100; });
    const f = 1 - (10 / geo(start, dest).dist);
    gpsOwn = { lat: start.lat + (dest.lat - start.lat) * f, lng: start.lng + (dest.lng - start.lng) * f,
      hdg: 0, t: new Date('2026-06-21T21:58:00').getTime() };
    gpsResetLegAlerts();
    _gpsAlertConfirmed = true;
    gpsCheckLegAlerts();
    gpsCheckLegAlerts();
    return window.__alerts.map(a => a.title);
  });
  expect(alerts.filter(t => t === 'Destination hours')).toHaveLength(1);
  expect(alerts.filter(t => t === 'Last landing')).toHaveLength(1);
});

test('the departure field at the departure time: Herzliya is shut to fixed wing 14:00-16:00', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHZ'));
  await setEtd(page, '2026-06-21', '14:30');
  await expect(page.locator('#fp-dest-closed')).toContainText('at the departure');
  await setEtd(page, '2026-06-21', '16:00');
  await expect(page.locator('#fp-dest-closed')).not.toContainText('at the departure');
});

test('legs inside the departure CTR count towards the clock time', async ({ page }) => {
  // The plan's date picker starts at today: a summer date is today's here.
  await page.clock.setFixedTime(new Date('2026-06-21T06:00:00'));
  await boot(page);
  const ctr = await page.evaluate(() => {
    const hz = airfields.find(a => a.name === 'LLHZ'), ha = airfields.find(a => a.name === 'LLHA');
    state.waypoints = [{ lat: hz.lat, lng: hz.lng, name: 'LLHZ' },
      { lat: hz.lat + 0.03, lng: hz.lng + 0.01, name: 'BAZRA' }, { lat: ha.lat, lng: ha.lng, name: 'LLHA' }];
    syncLegs(); draw();
    return typeof legInsideCtr === 'function' && legInsideCtr(0);
  });
  test.skip(!ctr, 'no CTR leg in this dataset');
  await openFlightPlan(page);
  await setEtd(page, '2026-06-21', '10:00');
  const first = page.locator('.flight-table tbody tr').first().locator('td.fp-col-eta');
  // The cumulative column says "---" for it; the clock does not stop.
  await expect(first).toHaveText(/^10:0\d$/);
  const total = String(await page.locator('.flight-table tfoot td.fp-col-eta').first().textContent());
  const cum = String(await page.locator('.flight-table tfoot td.fp-col-cumTime').first().textContent());
  const [m, s] = cum.split(':').map(Number);
  // Arrival is later than departure + the boundary-started cumulative time.
  expect(Number(total.slice(3))).toBeGreaterThan(m + s / 60);
});

test('an odd stored departure is the quarter it shows, for the filing dialog too', async ({ page }) => {
  const tomorrow = new Date(Date.now() + 36 * 3600000);
  const iso = tomorrow.getFullYear() + '-' + String(tomorrow.getMonth() + 1).padStart(2, '0') + '-' +
    String(tomorrow.getDate()).padStart(2, '0');
  await boot(page, { date: iso, time: '09:47' });
  expect(await page.evaluate(() => etdRead().time)).toBe('09:45');
  await page.evaluate(() => showFplDialog());
  await expect(page.locator('#fpl-time')).toHaveValue('09:45');
  // What the dialog would file: the time it shows -- in Zulu by Israel's offset ON THAT DATE.
  // A fixed 0645Z assumed summer time and failed the day the clocks went back (25 Oct).
  const offH = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' })
    .format(new Date(iso + 'T12:00:00Z'))) - 12;
  await expect(page.locator('#fpl-utc-hint')).toHaveText(String(9 - offH).padStart(2, '0') + '45Z');
});

test('a departure in the past is refused, and said as it is chosen', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-29T15:00:00'));
  await boot(page);
  // The dialog: choosing a time that has gone shows the line under it at once.
  await page.evaluate(() => showFplDialog());
  await expect(page.locator('#fpl-time-past')).toBeHidden();
  await page.locator('#fpl-time').locator('..').locator('.qtime-h').selectOption('09');
  await expect(page.locator('#fpl-time-past')).toBeVisible();
  await expect(page.locator('#fpl-time-past')).toContainText('already passed');
  await expect(page.locator('.fpl-time-box')).toHaveAttribute('aria-describedby', /fpl-time-past/);
  // Continue refuses it, with the same words, instead of only warning "less than 60 minutes".
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.fpl-errs')).toContainText('already passed');
  // Back to a later day: gone.
  const tomorrow = await page.evaluate(() => { const d = new Date(Date.now() + 36 * 3600000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  await page.locator('#fpl-date').fill(tomorrow);
  await page.locator('#fpl-date').dispatchEvent('change');
  await expect(page.locator('#fpl-time-past')).toBeHidden();
});

test('Now + 60 min sets the soonest filable departure', async ({ page }) => {
  await boot(page);
  await openFlightPlan(page);
  await openWhen(page);
  await page.locator('#fp-etd-soon').click();
  const r = await page.evaluate(() => ({ etd: etdRead(), want: fplDefaultWhen() }));
  expect(r.etd).toEqual({ date: r.want.date, time: r.want.time });
  await expect(page.locator('#fp-etd-time')).toHaveValue(r.want.time);
});

test('Submit with no departure: the departure pulses red to show what was missed', async ({ page }) => {
  await boot(page, null);
  await openFlightPlan(page);
  await page.locator('#fpl-open').click();
  await expect(page.locator('details.fp-when summary')).toHaveClass(/fp-attn/);
  await expect(page.locator('details.fp-when .qtime')).toHaveClass(/fp-attn/);
});

test('Submit with a field outside its published hours asks the same question', async ({ page }) => {
  // Tomorrow 14:30 from Herzliya: shut to fixed wing 14:00-16:00 every day of the week.
  await boot(page);
  const etd = await page.evaluate(() => { const d = new Date(Date.now() + 24 * 3600000); const p2 = n => String(n).padStart(2, '0');
    const e = { date: d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()), time: '14:30' }; localStorage.setItem('navaid.etd', JSON.stringify(e)); return e; });
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHZ'));
  await page.locator('#fpl-open').click();
  const ask = page.locator('.fpl-etd-ask');
  await expect(ask).toContainText('outside its published hours at the departure');
  await ask.locator('.fpl-etd-force').click();
  await expect(page.locator('#fpl-time')).toHaveValue(etd.time);
});

test('Hebrew mail names an airfield as one: "משדה תימן", never "מתימן" (Yemen)', async ({ page }) => {
  await boot(page);
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof fplMailPreamble === 'function' && typeof airfieldByIcao === 'function' && airfieldByIcao('LLBS'));
  const text = await page.evaluate(() => fplMailPreamble({ dep: 'LLBS', dest: 'LLHZ', eetMinutes: 45 }, { depTimeLocal: '10:00' }));
  expect(text).toContain('המראה משדה תימן');
  expect(text).toContain('נחיתה בשדה');
  expect(text).not.toContain('מתימן');
});

test('the departure popover closes by its X, by Escape and by a tap outside', async ({ page }) => {
  await boot(page);
  await openFlightPlan(page);
  const when = page.locator('details.fp-when');
  await openWhen(page);
  await page.locator('.fp-when-close').click();
  await expect(when).toHaveJSProperty('open', false);
  await openWhen(page);
  await page.keyboard.press('Escape');
  await expect(when).toHaveJSProperty('open', false);
  await expect(page.locator('.modal-back.flight-plan')).toBeVisible();     // Escape closed only the popover
  await openWhen(page);
  const tb = await page.locator('.modal-back.flight-plan .modal-title').boundingBox();
  await page.mouse.click(tb.x + 10, tb.y + tb.height / 2);           // a tap on the panel, outside the popover
  await expect(when).toHaveJSProperty('open', false);
});

// Times in UTC adds a Z to every clock; the room for it is kept in local time, so the switch
// changes the text and moves nothing (it re-flowed the table and the row above it).
for (const [lang, vp] of [['he',{width:1280,height:900}],['en',{width:390,height:844}]])
test('the UTC switch moves nothing (' + lang + ')', async ({ page }) => {
  await page.setViewportSize(vp);
  await page.addInitScript(() => localStorage.setItem('navaid.etd', JSON.stringify({ date: '2026-06-21', time: '10:00' })));
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof showFlightPlan === 'function' && Array.isArray(airfields) && airfields.length);
  await page.evaluate(() => { const a=airfields.find(x=>x.name==='LLHZ'), b=airfields.find(x=>x.name==='LLHA');
    state.waypoints=[{lat:a.lat,lng:a.lng,name:'LLHZ'},{lat:32.5,lng:35.0,name:'MID'},{lat:b.lat,lng:b.lng,name:'LLHA'}]; syncLegs(); draw(); showFlightPlan();
    const all = document.querySelector('.fp-columns-all'); if (all) all.click(); });
  // The destination's hours arrive asynchronously and add its last landing to the row: measure
  // once they are in, or the row moves for that reason and not the switch's.
  await page.waitForFunction(() => window.NavAid && NavAid.airfieldHours && NavAid.airfieldHours.entryFor('LLHA'));
  await page.waitForTimeout(500);
  // Positions within the panel's content: opening the departure popover scrolls the panel to
  // bring it into view, which moves everything on screen and is not the switch's doing.
  const geo = () => page.evaluate(() => { const box = document.querySelector('.modal-back.flight-plan .modal'); const st = box.scrollTop;
    return [...document.querySelectorAll('.flight-table thead th, details.fp-when summary, #fp-last-landing-short, .fp-tools')].map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top + (r.width || r.height ? st : 0)), Math.round(r.width), Math.round(r.height)]; }); });
  const before = await geo();
  await page.locator('details.fp-when summary').click();
  await page.locator('#fp-eta-zulu').check();
  await page.locator('.fp-when-close').click();
  await page.waitForTimeout(300);
  const after = await geo();
  expect(after).toEqual(before);
});

test('closing the plan with the departure popover open leaves Escape working', async ({ page }) => {
  await boot(page);
  await openFlightPlan(page);
  await openWhen(page);
  await page.evaluate(() => closeFlightPlan());
  // Escape still reaches the app: a modal opened now closes with it.
  await page.evaluate(() => showFlightPlan());
  await page.locator('.modal-back.flight-plan').waitFor();
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal-back.flight-plan')).toHaveCount(0);
});

// Local and Zulu agree everywhere: the plan's UTC hint, its ETAs in UTC mode, the filing dialog
// and the filed EOBT. Israel is UTC+3 in summer and UTC+2 in winter.
for (const [season, date, local, zulu] of [['summer', '2027-06-21', '10:00', '07:00'], ['winter', '2027-01-12', '10:00', '08:00']]) {
  test('local and Zulu agree (' + season + ')', async ({ page }) => {
    await boot(page, { date, time: local });
    await openFlightPlan(page);
    await openWhen(page);
    await expect(page.locator('.fp-etd-utc')).toHaveText(zulu + 'Z');
    // ETAs: the same instant, in either clock.
    const localEta = String(await etaCell(page).textContent());
    await page.locator('#fp-eta-zulu').check();
    const zuluEta = String(await etaCell(page).textContent());
    const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const diff = (mins(localEta) - mins(zuluEta) + 1440) % 1440;
    expect(diff).toBe(season === 'summer' ? 180 : 120);
    expect(zuluEta.endsWith('Z')).toBe(true);
    // The departure shown in UTC mode is the Zulu time, the hint beside it the local one.
    await expect(page.locator('#fp-etd-time')).toHaveValue(zulu);
    await expect(page.locator('.fp-etd-utc')).toHaveText(local + ' local');
    await page.locator('#fp-eta-zulu').uncheck();
    await page.locator('.fp-when-close').click();
    // Filed: the dialog shows the local time and the UTC it will carry, and the message has it.
    await page.locator('#fpl-open').click();
    await expect(page.locator('#fpl-time')).toHaveValue(local);
    await expect(page.locator('#fpl-utc-hint')).toHaveText(zulu.replace(':', '') + 'Z');
    const eobt = await page.evaluate(([d, t]) => fplUtcFromLocal(d, t).eobt, [date, local]);
    expect(eobt).toBe(zulu.replace(':', ''));
  });
}

// Asked: "where can I see LLHZ's last landing today (16:53 local)?". An arrival near sunset says
// the destination's last landing -- Herzliya on Sunday 29 Nov 2026: twilight end minus 10 min,
// about 16:53.
test('an arrival near sunset says the destination\'s last landing', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-29T10:00:00'));    // else a departure in the past is judged as today's
  await boot(page);
  await page.evaluate(() => { state.waypoints.reverse(); syncLegs(); draw(); });   // LLHA -> LLHZ
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHZ'));
  await setEtd(page, '2026-11-29', '16:00');
  const short = page.locator('#fp-last-landing-short');
  await expect(short).toHaveText(/^Last landing ~?16:5\d$/, { useInnerText: true });
  await expect(page.locator('#fp-last-landing')).toContainText(/Last landing at LLHZ: ~?16:5\d/);
  // Outside its hours it is the red finding.
  await setEtd(page, '2026-11-29', '17:30');
  await expect(page.locator('#fp-dest-closed')).toContainText('outside its published hours');
});

// With no departure time there is no arrival to judge, and the plan said nothing about the
// destination's hours (asked: "I don't see the last landing time in the flight plan, dest is
// LLHZ"). It now gives the day's last published landing: Herzliya on 29 Nov 2026, about 16:53.
test('no departure time: the destination\'s last landing of the day', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-29T10:00:00'));    // the date below is "today"
  await boot(page);
  await page.evaluate(() => { state.waypoints.reverse(); syncLegs(); draw(); });   // LLHA -> LLHZ
  await openFlightPlan(page);
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHZ'));
  await openWhen(page);
  await page.locator('#fp-etd-date').fill('2026-11-29');
  await page.locator('#fp-etd-date').dispatchEvent('change');
  const short = page.locator('#fp-last-landing-short');
  await expect(short).toHaveText(/^Last landing ~?16:5\d$/, { useInnerText: true });
  await expect(page.locator('#fp-last-landing')).toContainText(/Last landing at LLHZ: ~?16:5\d/);
  // An H24 destination has no last landing to give.
  await page.evaluate(() => { const b = airfields.find(a => a.name === 'LLBG'); const w = state.waypoints;
    w[w.length - 1] = { lat: b.lat, lng: b.lng, name: 'LLBG' }; syncLegs(); draw(); });
  await page.evaluate(() => showFlightPlan());
  await expect(page.locator('#fp-last-landing-short')).toHaveText('');
});

// Asked: "date in form had 11/11/26, not sure why". An ETD saved on an earlier day kept its old
// date; the plan shows only the time, and the filing dialog took it (DOF 261111). At start-up a
// departure from an earlier day is today's, same clock time.
test('an ETD left from an earlier day is today\'s at start-up, same time', async ({ page }) => {
  await page.addInitScript(() => {
    try { if (!sessionStorage.getItem('__roll')) { localStorage.setItem('navaid.etd', JSON.stringify({ date: '2026-11-11', time: '08:30' })); sessionStorage.setItem('__roll', '1'); } } catch (e) { /* */ }
  });
  await page.clock.setFixedTime(new Date('2026-11-29T10:00:00+02:00'));
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof etdRead === 'function');
  expect(await page.evaluate(() => etdRead())).toEqual({ date: '2026-11-29', time: '08:30' });
  // A date picked while working is left as picked, even an earlier one.
  await page.evaluate(() => etdWrite('2026-11-20', '09:00'));
  expect(await page.evaluate(() => etdRead())).toEqual({ date: '2026-11-20', time: '09:00' });
});

// Asked: "can the date selector only allow today and forward?" Both date pickers start at
// today: the picker offers nothing earlier, and a date typed below it (the keyboard ignores
// min) becomes today.
test('the departure date pickers allow today and forward only', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-29T10:00:00'));
  await boot(page);
  await openFlightPlan(page);
  await openWhen(page);
  const etd = page.locator('#fp-etd-date');
  await expect(etd).toHaveAttribute('min', '2026-11-29');
  await etd.fill('2026-11-11');
  await etd.dispatchEvent('change');
  await expect(etd).toHaveValue('2026-11-29');
  await etd.fill('2026-12-03');
  await etd.dispatchEvent('change');
  await expect(etd).toHaveValue('2026-12-03');                    // forward is free
  await page.keyboard.press('Escape');
  await page.evaluate(() => { etdWrite('', ''); showFplDialog(); });
  const d = page.locator('#fpl-date');
  await expect(d).toHaveAttribute('min', '2026-11-29');
  await d.fill('2026-11-11');
  await d.dispatchEvent('change');
  await expect(d).toHaveValue('2026-11-29');
});
