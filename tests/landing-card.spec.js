// @ts-check
// The landing card (landing-card.js): in flight, near the destination, a line and then a card with
// the runway for landing -- judged for the arrival time, never one that is closed then.
const { test, expect } = require('./_setup');

// Monday 28 Dec 2026, 10:00 in Israel: every field here is inside its hours.
const T0 = Date.UTC(2026, 11, 28, 8, 0, 0);

async function boot(page, lang = 'en', tune = {}) {
  await page.addInitScript((t) => { window.__navaidTune = Object.assign(window.__navaidTune || {}, t); }, tune);
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.landingCard && NavAid.wear && NavAid.divert && typeof loadAirfields === 'function');
  await page.evaluate(async () => { await loadAirfields(); await NavAid.airfieldHours.load(); notams = []; NavAid.landingCard._reset(); });
}
// A flight to `icao`, `nm` short of it on a straight leg from the south-west, at `t`.
function fly(page, icao, o = {}) {
  return page.evaluate(({ icao, o, T0 }) => {
    const af = airfields.find(a => a.name === icao), t = o.t || T0;
    const at = (nm) => ({ lat: af.lat - nm / 60 * 0.8, lng: af.lng - nm / 60 * 0.6 / Math.cos(af.lat * Math.PI / 180) });
    if (o.route !== false) { state.waypoints = [Object.assign(at(o.from || 40), { name: 'START' }), { lat: af.lat, lng: af.lng, name: icao }]; syncLegs(); }
    else { state.waypoints = []; state.legs = []; }
    if (o.wx !== undefined) {
      const m = o.wx && { wdir: o.wx[0], wspd: o.wx[1], wgst: o.wx[2], altim: 1015, visib: '10', clouds: [], obsTime: T0 / 1000 - 600, created: new Date(T0 - 600e3).toISOString() };
      NavAid.landingCard._setWx({ stations: m ? { [icao]: { metar: m } } : {} });
    }
    NavAid.landingCard._clock(t);
    gpsLiveOn = true; gpsRouteUnknown = false; gpsAlertLegIndex = 0; gpsLastGS = o.gs === undefined ? 90 : o.gs; gpsLastAlt = o.alt || 1500;
    gpsOwn = Object.assign(at(o.nm === undefined ? 6 : o.nm), { hdg: 37, t });
    return NavAid.landingCard.tick(t);
  }, { icao, o, T0 });
}
const line = (page) => page.locator('#landing-card .lc-strip');
const card = (page) => page.locator('#landing-card.lc-open');
const notam = (page, n) => page.evaluate((n) => { notams = [Object.assign({ id: 'A1/26', type: '', start: '2026-12-28T07:00:00Z', end: '2026-12-28T12:00:00Z' }, n)]; }, n);

test('near the destination it shows by itself, not before, not on the ground', async ({ page }) => {
  await boot(page);
  expect(await fly(page, 'LLHZ', { nm: 30, wx: [285, 12] })).toBeNull();
  expect(await fly(page, 'LLHZ', { nm: 9 })).toBe('LLHZ');
  await expect(line(page)).toContainText('Landing: 28');
  // Landed: slow for half a minute.
  await fly(page, 'LLHZ', { nm: 0.1, gs: 10, t: T0 + 60e3 });
  await expect(page.locator('#landing-card')).toHaveCount(1);
  expect(await fly(page, 'LLHZ', { nm: 0.1, gs: 10, t: T0 + 95e3 })).toBeNull();
  await expect(page.locator('#landing-card')).toHaveCount(0);
  // Never in the air: taxiing at the destination shows nothing.
  await page.evaluate(() => NavAid.landingCard._reset());
  expect(await fly(page, 'LLHZ', { nm: 0.1, gs: 10 })).toBeNull();
});

test('fast enough, minutes to go bring it up beyond the distance', async ({ page }) => {
  await boot(page);
  expect(await fly(page, 'LLHZ', { nm: 14, gs: 90, wx: null })).toBeNull();
  expect(await fly(page, 'LLHZ', { nm: 14, gs: 180 })).toBe('LLHZ');
});

test('the card: runway, crosswind side, size, elevation, and the runway the tower gave', async ({ page }) => {
  await boot(page);
  await fly(page, 'LLHZ', { wx: [355, 14, 19] });
  await line(page).click();
  const c = card(page);
  await expect(c.locator('.lc-cap')).toHaveText('Landing: wind favours 28');
  await expect(c.locator('.lc-num')).toHaveText('28');
  await expect(c.locator('.lc-info')).toContainText(/903\s×\s18\sm/);
  await expect(c.locator('.lc-info')).toContainText(/121\sft/);
  await expect(c.locator('.lc-info')).toContainText(/QNH\s29\.97/);
  await expect(c.locator('.lc-xw')).toHaveClass(/lc-strong/);         // over 15 kt on the gust
  await expect(c.locator('.lc-sr')).toContainText('from the right');
  await c.getByRole('button', { name: '10', exact: true }).click();
  await expect(c.locator('.lc-cap')).toContainText('Landing: 10');
  await expect(c.locator('.lc-sr')).toContainText('from the left');
  // Kept with the next fix; By wind goes back.
  await fly(page, 'LLHZ', { nm: 4, t: T0 + 30e3 });
  await expect(c.locator('.lc-num')).toHaveText('10');
  await c.getByRole('button', { name: 'By wind' }).click();
  await expect(c.locator('.lc-num')).toHaveText('28');
});

test('shrink goes back to the line, hide lasts for this landing only', async ({ page }) => {
  await boot(page);
  await fly(page, 'LLHZ', { wx: [285, 12] });
  await line(page).click();
  await page.getByRole('button', { name: 'Shrink to a line' }).click();
  await expect(line(page)).toBeVisible();
  await page.getByRole('button', { name: 'Hide for this landing' }).click();
  await fly(page, 'LLHZ', { nm: 3 });
  await expect(page.locator('#landing-card')).toHaveCount(0);
  await fly(page, 'LLHZ', { nm: 30 });
  await fly(page, 'LLHZ', { nm: 5 });
  await expect(line(page)).toBeVisible();
});

test('closed at the arrival time, not now: by hours and by NOTAM', async ({ page }) => {
  await boot(page);
  // 13:58 in Israel, 6 NM out: Herzliya's midday break starts at 14:00.
  const t = Date.UTC(2026, 11, 28, 11, 58, 0);
  await fly(page, 'LLHZ', { t, wx: [285, 12] });
  await expect(line(page)).toContainText('Closed when you arrive');
  await line(page).click();
  await expect(card(page).locator('.lc-info')).toContainText('16:00');
  await expect(card(page).locator('.lc-num')).toHaveCount(0);
  await notam(page, { icao: 'LLHA', type: 'FALC', text: 'AD CLSD TO ALL FLT INCLUDING HEL, DUE WIP.', start: '2026-12-28T08:02:00Z' });
  await fly(page, 'LLHA', { nm: 6, wx: [135, 14] });
  await expect(line(page)).toContainText('Closed when you arrive');
});

test('closed for take-off only still lands; for landing does not', async ({ page }) => {
  await boot(page);
  await notam(page, { icao: 'LLBG', text: 'RWY 12 CLSD FOR TKOF ONLY.' });
  await fly(page, 'LLBG', { wx: [125, 11] });
  await expect(line(page)).toContainText('12');
  await notam(page, { icao: 'LLBG', text: 'RWY 12 CLSD FOR LDG.' });
  await fly(page, 'LLBG');
  await expect(line(page)).toContainText('08');                        // the next into the wind
  // The watch's destination runway follows the same rule.
  const rwy = await page.evaluate((T0) => { const af = airfields.find(a => a.name === 'LLBG');
    NavAid.watchExtras._setWx({ stations: { LLBG: { metar: { wdir: 125, wspd: 11, obsTime: T0 / 1000 - 600 } } } });
    return NavAid.wear._navMessage(state.waypoints, T0).wx.rwy; }, T0);
  expect(rwy).toBe('08');
});

test('landing by prior permission only, and a field that always asks', async ({ page }) => {
  await boot(page);
  const text = 'CIRCUIT EXER PROHIBITED, EXC ACFT ATR C/S HFA. LDG PROHIBITED EXC PPR FLT FM AD MANAGEMENT OR FM ATC. EXP DLA FOR DEP FLT.';
  await notam(page, { icao: 'LLHA', type: 'ACLP', text });
  await fly(page, 'LLHA', { wx: [135, 14] });
  await expect(line(page)).toContainText('Landing by prior permission only');
  const bans = await page.evaluate((text) => ['LDG PROHIBITED.', 'LDG PROHIBITED FOR ACFT ABV 5700KG.', 'NIGHT LDG PROHIBITED.', text]
    .map(t => NavAid.runwayRules.landingBan({ icao: 'LLHA', text: t }, 'LLHA')), text);
  expect(bans).toEqual(['no', null, null, 'ppr']);
  await fly(page, 'LLBS', { wx: [114, 9] });
  await line(page).click();
  await expect(card(page).locator('.lc-info')).toContainText('Prior approval required');
  await expect(card(page).locator('.lc-num')).toHaveText('14');
});

test('Masada has a runway from its dimensions, Rosh Pina a length for each direction', async ({ page }) => {
  await boot(page);
  await fly(page, 'LLMZ', { wx: [200, 10] });
  await line(page).click();
  await expect(card(page).locator('.lc-num')).toHaveText('19');
  await expect(card(page).locator('.lc-info')).toContainText(/1200\s×\s30\sm/);
  await fly(page, 'LLIB', { wx: [160, 10] });
  await line(page).click();
  await expect(card(page).locator('.lc-info')).toContainText(/1105\s×\s30\sm/);
  await card(page).getByRole('button', { name: '33', exact: true }).click();
  await expect(card(page).locator('.lc-info')).toContainText(/1008\s×\s30\sm/);
});

test('no route: only a field it is descending to', async ({ page }) => {
  await boot(page);
  const step = (nm, alt, s) => fly(page, 'LLHZ', { route: false, nm, alt, t: T0 + s * 1000, wx: [285, 12] });
  await step(6, 2000, 0); await step(5, 2000, 30);
  expect(await step(4, 2000, 60)).toBeNull();                          // passing by, level
  await step(3.5, 1700, 90);
  expect(await step(3, 1400, 120)).toBe('LLHZ');
  expect(await step(8, 1500, 300)).toBeNull();
});

test('no wind, calm wind, and the switch', async ({ page }) => {
  await boot(page);
  await fly(page, 'LLHZ', { wx: null });
  await expect(line(page)).toContainText('No wind report');
  await fly(page, 'LLHZ', { wx: [0, 1] });
  await expect(line(page)).toContainText('Calm wind');
  await page.evaluate(() => setTune('featureLandingCard', false));
  await fly(page, 'LLHZ');
  await expect(page.locator('#landing-card')).toHaveCount(0);
});

test('Hebrew: right to left, the figures kept in order', async ({ page }) => {
  await boot(page, 'he');
  await fly(page, 'LLHZ', { wx: [305, 10] });
  await expect(page.locator('#landing-card')).toHaveAttribute('dir', 'rtl');
  await expect(line(page)).toContainText('נחיתה: ⁦28⁩');
  await expect(line(page)).toContainText('רוח צד');
});

test('every fix brings it up to date, and an error in it never stops the watch feed', async ({ page }) => {
  await boot(page);
  await fly(page, 'LLHZ', { nm: 30, wx: [285, 12] });
  const ok = await page.evaluate(async (T0) => {
    const af = airfields.find(a => a.name === 'LLHZ');
    gpsOwn = { lat: af.lat - 0.05, lng: af.lng - 0.04, hdg: 37, t: T0 };
    await NavAid.wear.publish(false, T0);
    const shown = !!document.getElementById('landing-card');
    NavAid.landingCard.tick = () => { throw new Error('x'); };
    return shown && await NavAid.wear.publish(true, T0).then(() => true, () => false);
  }, T0);
  expect(ok).toBe(true);
});
