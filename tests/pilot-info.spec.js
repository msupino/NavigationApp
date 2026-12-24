// @ts-check
// Pilot info (asked: "pilot info settings, license number, expiration date, medical certificate
// date etc", checked "when filing a plan", warned "before flight" and "when opening app, notify
// of near expirations or expired already"). Settings -> Pilot holds the dates; the checks
// never block, and a blank date is never checked.
const { test, expect } = require('./_setup');

const iso = (days) => {
  const d = new Date(); d.setDate(d.getDate() + days);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

async function boot(page, { lang = 'en', pilot = {}, keep = false } = {}) {
  await page.addInitScript(({ pilot, keep }) => {
    try {
      if (!keep || !sessionStorage.getItem('booted')) {
        localStorage.clear();
        localStorage.setItem('navaid.tourSeen', '1');
        for (const sec of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings']) localStorage.setItem('navaid.sec.' + sec, '1');
        for (const [k, v] of Object.entries(pilot)) localStorage.setItem(k.startsWith('navaid.') ? k : 'navaid.pilot.' + k, String(v));
        sessionStorage.setItem('booted', '1');
      }
    } catch (e) {}
    window.__navaidNoDisclaimer = true;
    window.__navaidNoPilotNudge = false;   // off for the suite (tests/_setup.js); this file is about it
  }, { pilot, keep });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof window.pilotDocStatus === 'function');
}
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('#toast-stack .toast')].map(t => t.textContent));

test('status: expired, soon (valid through its day), ok, and blanks skipped', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: '2027-03-14', medicalClass: '2', ratingUntil: '2027-04-24', elpUntil: '' } });
  const st = await page.evaluate(() => ({
    after: pilotDocStatus('2027-03-15'),
    same: pilotDocStatus('2027-03-14'),
  }));
  const by = (l, k) => l.find(x => x.item === k);
  expect(by(st.after, 'medical').state).toBe('expired');
  expect(by(st.same, 'medical').state).toBe('soon');
  expect(by(st.same, 'rating').state).toBe('ok');          // 41 days ahead
  expect(by(st.after, 'rating').state).toBe('ok');          // 40 days ahead
  expect(await page.evaluate(() => pilotDocStatus('2027-03-25').find(x => x.item === 'rating').state)).toBe('soon'); // 30 days
  expect(by(st.after, 'elp')).toBeUndefined();
  expect(by(st.after, 'licence')).toBeUndefined();
  expect(by(st.after, 'medical').label).toContain('2');
});

test('the pilot keys sync through Drive; the notice marker stays on the device', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => typeof window.collectSyncableSettings === 'function');
  const got = await page.evaluate(() => {
    for (const f of PILOT_FIELDS) localStorage.setItem('navaid.pilot.' + f, 'x');
    localStorage.setItem('navaid.pilot.notifiedOn', 'x');
    if (typeof setSettingsSyncEnabled === 'function') setSettingsSyncEnabled(true);
    return Object.keys(collectSyncableSettings());
  });
  for (const f of ['licenceType', 'ratingNight', 'ratingIr', 'ratingMe', 'ratingUntil', 'medicalClass', 'medicalUntil', 'elpLevel', 'elpUntil', 'licenceUntil']) {
    expect(got, f).toContain('navaid.pilot.' + f);
  }
  expect(got).not.toContain('navaid.pilot.notifiedOn');
});

test('Settings -> Pilot: shows the flight-plan name, saves a medical date', async ({ page }) => {
  await boot(page, { pilot: { 'navaid.fpl.pic': 'A PILOT', 'navaid.fpl.license': '12345' } });
  await page.evaluate(() => document.getElementById('pilot-settings').click());
  const m = page.locator('.pilot-settings-modal');
  await expect(m).toBeVisible();
  await expect(m.locator('#pilot-pic')).toHaveValue('A PILOT');
  await expect(m.locator('#pilot-license')).toHaveValue('12345');
  await m.locator('#pilot-medicalUntil').fill('2030-01-31');
  await m.locator('#pilot-medicalUntil').dispatchEvent('change');
  expect(await page.evaluate(() => localStorage.getItem('navaid.pilot.medicalUntil'))).toBe('2030-01-31');
  await m.locator('#pilot-pic').fill('B PILOT');
  await m.locator('#pilot-pic').dispatchEvent('change');
  expect(await page.evaluate(() => localStorage.getItem('navaid.fpl.pic'))).toBe('B PILOT');
  // Phone and email are the flight plan's own fields too.
  await m.locator('#pilot-cell').fill('0501234567');
  await m.locator('#pilot-cell').dispatchEvent('change');
  await m.locator('#pilot-replyTo').fill('me@example.com');
  await m.locator('#pilot-replyTo').dispatchEvent('change');
  expect(await page.evaluate(() => [localStorage.getItem('navaid.fpl.cell'), localStorage.getItem('navaid.fpl.replyTo')])).toEqual(['0501234567', 'me@example.com']);
  expect(await page.evaluate(() => { const p = fplProfileRead(); return [p.cell, p.replyTo]; })).toEqual(['0501234567', 'me@example.com']);
});

test('pilot name keeps only Latin letters; license keeps only digits', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => document.getElementById('pilot-settings').click());
  const m = page.locator('.pilot-settings-modal');
  await expect(m).toBeVisible();

  // The flight-plan message cannot carry Hebrew: the name field strips non-Latin as you type.
  const name = m.locator('#pilot-pic');
  await name.fill("דן Cohen");           // "דן Cohen"
  await expect(name).toHaveValue(' Cohen');        // Hebrew removed live; space kept until save
  await name.dispatchEvent('change');
  expect(await page.evaluate(() => localStorage.getItem('navaid.fpl.pic'))).toBe('Cohen');

  // The licence is a number: letters and punctuation are stripped.
  const lic = m.locator('#pilot-license');
  await lic.fill('AB12-34');
  await expect(lic).toHaveValue('1234');
  await lic.dispatchEvent('change');
  expect(await page.evaluate(() => localStorage.getItem('navaid.fpl.license'))).toBe('1234');
});

test('home base: the pilot sheet offers an airfield picker that saves', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => Array.isArray(window.airfields) && airfields.length > 0);
  await page.evaluate(() => document.getElementById('pilot-settings').click());
  const m = page.locator('.pilot-settings-modal');
  await expect(m).toBeVisible();
  await expect(m.locator('#pilot-homeBase')).toHaveCount(1);
  // Options load with the templates (only airfields a template departs from).
  await expect(m.locator('#pilot-homeBase option[value="LLIB"]')).toHaveCount(1);
  // A field with no template starting there is not offered.
  await expect(m.locator('#pilot-homeBase option[value="LLBG"]')).toHaveCount(0);
  await m.locator('#pilot-homeBase').selectOption('LLIB');
  await m.locator('#pilot-homeBase').dispatchEvent('change');
  expect(await page.evaluate(() => localStorage.getItem('navaid.pilot.homeBase'))).toBe('LLIB');
});

test('app open: the pilot map button blinks when the pilot name is missing', async ({ page }) => {
  await boot(page, { pilot: { 'navaid.fpl.license': '48213' } });   // licence set, name missing
  await expect(page.locator('#edit-col-pilot.edit-col-blink')).toHaveCount(1);
});

test('app open: the pilot map button blinks when the licence is missing', async ({ page }) => {
  await boot(page, { pilot: { 'navaid.fpl.pic': 'DANA COHEN' } });  // name set, licence missing
  await expect(page.locator('#edit-col-pilot.edit-col-blink')).toHaveCount(1);
});

test('app open: no blink when both name and licence are set', async ({ page }) => {
  await boot(page, { pilot: { 'navaid.fpl.pic': 'DANA COHEN', 'navaid.fpl.license': '48213' } });
  await page.waitForFunction(() => window.__pilotBlinkChecked === true);
  await expect(page.locator('#edit-col-pilot.edit-col-blink')).toHaveCount(0);
});

test('app open: the pilot button does not blink while the disclaimer is up, only after Accept', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.clear(); localStorage.setItem('navaid.tourSeen', '1');
      for (const s of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings']) localStorage.setItem('navaid.sec.' + s, '1');
    } catch (e) {}
    window.__navaidNoDisclaimer = false;   // let the EULA show (default-suppressed by _setup)
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function');
  await page.evaluate(() => { const b = document.getElementById('boot-loading'); if (b) b.remove(); });
  await expect(page.locator('.disclaimer-back')).toBeVisible();
  // Must not blink behind/under the notice -- wait past any boot-timer so a premature blink shows.
  await page.waitForTimeout(800);
  await expect(page.locator('.disclaimer-back')).toBeVisible();      // still up (not auto-dismissed)
  await expect(page.locator('#edit-col-pilot.edit-col-blink')).toHaveCount(0);
  await page.locator('.disclaimer-accept').click();
  // Now it may draw attention.
  await expect(page.locator('#edit-col-pilot.edit-col-blink')).toHaveCount(1);
});

test('Hebrew: the window speaks Hebrew', async ({ page }) => {
  await boot(page, { lang: 'he' });
  await page.evaluate(() => document.getElementById('pilot-settings').click());
  const title = await page.locator('.pilot-settings-modal').textContent();
  expect(title).toMatch(/[֐-׿]/);
  expect(await page.locator('#pilot-settings').textContent()).toMatch(/[֐-׿]/);
});

test('app open: an expired medical is announced once a day, a new item again', async ({ page }) => {
  await boot(page, { keep: true, pilot: { medicalUntil: iso(-2), medicalClass: '2' } });
  await expect.poll(() => toasts(page)).toEqual(expect.arrayContaining([expect.stringMatching(/Medical.*expired/)]));
  await page.reload();
  await page.waitForFunction(() => typeof window.pilotDocStatus === 'function');
  await page.waitForTimeout(400);
  expect((await toasts(page)).some(t => /Medical/.test(t))).toBe(false);
  await page.evaluate((d) => localStorage.setItem('navaid.pilot.ratingUntil', d), iso(5));
  await page.reload();
  await page.waitForFunction(() => typeof window.pilotDocStatus === 'function');
  await expect.poll(() => toasts(page)).toEqual(expect.arrayContaining([expect.stringMatching(/Rating/)]));
});

test('app open: nothing near expiry, nothing said; a tap on the notice opens Pilot', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: iso(200) } });
  await page.waitForTimeout(400);
  expect((await toasts(page)).some(t => /Medical/.test(t))).toBe(false);
  await boot(page, { pilot: { medicalUntil: iso(3) } });
  const t = page.locator('#toast-stack .toast', { hasText: 'Medical' });
  await expect(t).toBeVisible();
  await t.click();
  await expect(page.locator('.pilot-settings-modal')).toBeVisible();
});

// Asked: "the map V icon should also notify about license issue (night, ... medical or license
// expiration etc)". The route check (the ✓ on the map) carries a Pilot group.
async function withRoute(page) {
  await page.waitForFunction(() => window.NavAid && NavAid.routeCheck && typeof applyRouteTemplate === 'function');
  await page.evaluate(async () => {
    if (typeof clearBootLoading === 'function') clearBootLoading();
    document.getElementById('map-tour')?.remove();
    const list = await (await fetch('data/route-templates.json')).json();
    await applyRouteTemplate((Array.isArray(list) ? list : list.templates).find(x => x.id === 'llmg-llib-north'), 90, false);
  });
}

test('route check: expired documents and an arrival after the last landing without a night rating', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: '2027-06-01', medicalClass: '2', ratingUntil: '2027-06-20', licenceType: 'PPL' } });
  await withRoute(page);
  // The destination: Haifa, whose published hours give a last landing (22:00 on weekdays).
  await page.evaluate(async () => {
    await NavAid.airfieldHours.load();
    const ha = airfields.find(a => a.name === 'LLHA');
    state.waypoints[state.waypoints.length - 1] = { lat: ha.lat, lng: ha.lng, name: 'LLHA' };
  });
  await page.waitForFunction(() => NavAid.airfieldHours.entryFor('LLHA'));
  const after = () => page.evaluate(() => {
    const last = state.waypoints[state.waypoints.length - 1];
    const to = lastLandingAt(last, new Date('2027-06-15T12:00')).at.getTime() + 20 * 60000;
    return pilotRouteFindings(to - 3600000, to);
  });
  const f = await after();
  const kinds = f.map(x => x.item + ':' + x.severity);
  expect(kinds).toContain('medical:stop');
  expect(kinds).toContain('rating:warn');
  expect(kinds).toContain('night:stop');
  expect(f.find(x => x.item === 'night').detail).toMatch(/after the last landing \(\d\d:\d\d/);
  // Before the last landing, nothing -- however late in the evening.
  const before = await page.evaluate(() => {
    const last = state.waypoints[state.waypoints.length - 1];
    const to = lastLandingAt(last, new Date('2027-06-15T12:00')).at.getTime() - 20 * 60000;
    return pilotRouteFindings(to - 3600000, to);
  });
  expect(before.some(x => x.item === 'night')).toBe(false);
  // With the night rating ticked, no night finding.
  await page.evaluate(() => localStorage.setItem('navaid.pilot.ratingNight', '1'));
  expect((await after()).some(x => x.item === 'night')).toBe(false);
});

test('route check: a pilot with nothing filled in gets no Pilot group', async ({ page }) => {
  await boot(page);
  await withRoute(page);
  expect(await page.evaluate(() => pilotRouteFindings(Date.now(), Date.now() + 3.6e6 * 30))).toEqual([]);
});

test('route check panel: a Pilot group, open, with its own banner -- not counted as a blocked leg', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: '2020-01-01' } });
  await withRoute(page);
  await page.evaluate(() => {
    const now = Date.now();
    const findings = pilotRouteFindings(now, now + 3.6e6);
    return NavAid.routeCheck.show({ result: { from: now, to: now + 3.6e6, findings, unchecked: [], partial: [], weatherReports: [], asked: {} } });
  });
  const g = page.locator('.route-check-group[data-type="pilot"]');
  await expect(g).toHaveJSProperty('open', true);
  await expect(g).toContainText('Medical');
  await expect(page.locator('.route-check-verdict-pilot')).toContainText(/Medical/);
  await expect(page.locator('.route-check-verdict-stop')).toHaveCount(0);
});

test('route check run() adds the pilot findings', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: '2020-01-01' } });
  await withRoute(page);
  const r = await page.evaluate(() => NavAid.routeCheck.run());
  expect(r.findings.some(f => f.kind === 'pilot' && f.item === 'medical')).toBe(true);
});

// --- nav log, filing, recording -----------------------------------------------------------
async function icaoRoute(page) {
  await page.waitForFunction(() => typeof buildIcaoFpl === 'function' && typeof airfieldByIcao === 'function'
    && Array.isArray(airfields) && airfields.length > 0 && Array.isArray(window.navWP) && window.navWP.length > 0);
  await page.evaluate(() => {
    if (typeof clearBootLoading === 'function') clearBootLoading();
    state.waypoints = [];
    for (const name of ['LLHZ', 'APOLN', 'ARENA', 'LLES']) {
      const wp = airfieldByIcao(name) || findNavWpToken(name);
      state.waypoints.push({ lat: wp.lat, lng: wp.lng, name });
    }
    syncLegs();
    for (const l of state.legs) { l.flightSpeed = 90; l.outboundSpeed = 90; }
    draw();
  });
}

test('nav log: the Pilot button judges the documents on the departure date', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: iso(10), medicalClass: '2' } });
  await icaoRoute(page);
  await page.evaluate(() => showFlightPlan());
  const btn = page.locator('#fp-pilot-check');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveClass(/fp-pilot-soon/);
  await page.evaluate((d) => { etdWrite(d, '10:00'); closeFlightPlan(); showFlightPlan(); }, iso(20));
  await expect(page.locator('#fp-pilot-check')).toHaveClass(/fp-pilot-expired/);
  await page.evaluate(() => { document.getElementById('fp-pilot-check').open = true; });
  await expect(page.locator('#fp-pilot-check')).toContainText('Medical');
});

test('nav log: no dates, no Pilot button', async ({ page }) => {
  await boot(page);
  await icaoRoute(page);
  await page.evaluate(() => showFlightPlan());
  await expect(page.locator('#fp-pilot-check')).toBeHidden();
});

test('filing: an expired medical is a warning plus a tick; soon is a line; nothing is nothing', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: iso(-1), ratingUntil: iso(5) } });
  await icaoRoute(page);
  const prof = { reg: 'HLH', type: 'C172', wake: 'L', equip: 'S', surv: 'C', pic: 'A PILOT', license: '1', cell: '0500000000', persons: '2', endurance: '0500', kind: 'routes', replyTo: 'pilot@example.com' };
  const codes = await page.evaluate(({ p, d }) => (buildIcaoFpl(p, { dateLocal: d, timeLocal: '10:00' }).warns || []).map(w => (w && w.code) || w), { p: prof, d: iso(1) });
  expect(codes).toContain('warnFplPilotExpired');
  expect(codes).toContain('warnFplPilotSoon');
  await page.evaluate(({ p, d }) => {
    for (const [k, v] of Object.entries(p)) localStorage.setItem('navaid.fpl.' + k, v);
    etdWrite(d, '10:00');
    showFlightPlan();
  }, { p: prof, d: iso(1) });
  await page.evaluate(() => document.getElementById('fpl-open').click());
  await page.evaluate(() => document.getElementById('fpl-next').click());
  await expect(page.locator('.fpl-warn', { hasText: 'expired' })).toBeVisible();
  await expect(page.locator('#fpl-ack-pilot')).toHaveCount(1);
  const none = await page.evaluate(({ p, d }) => {
    localStorage.removeItem('navaid.pilot.medicalUntil'); localStorage.removeItem('navaid.pilot.ratingUntil');
    return (buildIcaoFpl(p, { dateLocal: d, timeLocal: '10:00' }).warns || []).filter(w => w && /Pilot/.test(w.code || ''));
  }, { p: prof, d: iso(1) });
  expect(none).toEqual([]);
});

test('recording: an expired document is said once as the recording starts', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.geolocation.watchPosition = () => 1; navigator.geolocation.clearWatch = () => {};
  });
  await boot(page, { pilot: { medicalUntil: iso(-3), 'navaid.pilot.notifiedOn': 'x' } });
  await page.evaluate(() => { document.querySelectorAll('#toast-stack .toast').forEach(t => t.remove()); startGpsRecording(); });
  await expect(page.locator('#toast-stack .toast', { hasText: 'Recording' })).toBeVisible();
});

test('cross-country form: the expired line is on screen, not on the printed sheet', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: iso(-1) } });
  await icaoRoute(page);
  await page.evaluate((d) => showFplXcForm({ dateLocal: d, timeLocal: '10:00' }), iso(1));
  const w = page.locator('.fpl-xc-modal .xc-pilot-warn');
  await expect(w).toBeVisible();
  await expect(w).toContainText('Medical');
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => document.body.classList.add('printing-xc'));
  await expect(w).toBeHidden();
});

test('a nav log opened before pilot.js loaded fills its Pilot button when it arrives', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: iso(-1) } });
  await icaoRoute(page);
  await page.evaluate(() => {
    const keep = window.pilotDocStatus; window.pilotDocStatus = undefined;
    showFlightPlan();
    window.pilotDocStatus = keep;
    window.dispatchEvent(new Event('navaid:pilot-changed'));
  });
  await expect(page.locator('#fp-pilot-check')).toHaveClass(/fp-pilot-expired/);
});

// Asked: "pilot dates should match date formatter". The window's date fields showed the
// browser's own mm/dd/yyyy while every other date in the app follows navaid.dateFormat.
test('the window\'s dates are written in the app\'s date format, and follow a new pick', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: '2027-03-14', 'navaid.dateFormat': 'dmy' } });
  await page.evaluate(() => openPilotSettings());
  const shown = (f) => page.locator(`#pilot-${f}`).locator('xpath=..').locator('.date-field-shown');
  await expect(shown('medicalUntil')).toHaveText('14/03/2027');
  await expect(shown('licenceUntil')).toHaveText('DD/MM/YYYY');           // empty: the pattern
  await page.locator('#pilot-licenceUntil').fill('2028-01-02');
  await page.locator('#pilot-licenceUntil').dispatchEvent('change');
  await expect(shown('licenceUntil')).toHaveText('02/01/2028');
  expect(await page.evaluate(() => localStorage.getItem('navaid.pilot.licenceUntil'))).toBe('2028-01-02');
});

test('month-first and ISO formats too', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: '2027-03-14', 'navaid.dateFormat': 'mdy' } });
  await page.evaluate(() => openPilotSettings());
  await expect(page.locator('#pilot-medicalUntil').locator('xpath=..').locator('.date-field-shown')).toHaveText('03/14/2027');
  await page.evaluate(() => { localStorage.setItem('navaid.dateFormat', 'ymd'); document.querySelector('.pilot-settings-modal .modal-close, .pilot-settings-modal [aria-label]')?.click(); openPilotSettings(); });
  await expect(page.locator('#pilot-medicalUntil').locator('xpath=..').locator('.date-field-shown')).toHaveText('2027-03-14');
});

// Asked: "if pilot info is not updated, it blinks the icon, not visible enough, add some arrow
// that points to it on boot". A callout beside the button, its arrow at the button.
test('app open: an arrow points at the pilot button and opens Pilot when tapped', async ({ page }) => {
  await boot(page, { pilot: { 'navaid.fpl.license': '48213' } });
  const nudge = page.locator('#pilot-nudge');
  await expect(nudge).toBeVisible();
  await expect(nudge).toContainText('pilot details');
  // Beside the button, at its height, on the side away from the screen's edge.
  const [n, b] = await Promise.all([nudge.boundingBox(), page.locator('#edit-col-pilot').boundingBox()]);
  const bMid = b.y + b.height / 2;
  expect(n.y).toBeLessThan(bMid);
  expect(n.y + n.height).toBeGreaterThan(bMid);
  expect(n.x >= b.x + b.width - 1 || n.x + n.width <= b.x + 1).toBe(true);
  await nudge.click();
  await expect(page.locator('.pilot-settings-modal')).toBeVisible();
  await expect(nudge).toHaveCount(0);
});

test('app open: the pilot arrow goes away on its own, and is not there when the details are set', async ({ page }) => {
  await page.addInitScript(() => { window.__navaidTune = Object.assign(window.__navaidTune || {}, { pilotNudgeMs: 1200 }); });
  await boot(page, { pilot: { 'navaid.fpl.pic': 'DANA COHEN' } });
  await expect(page.locator('#pilot-nudge')).toBeVisible();
  await expect(page.locator('#pilot-nudge')).toHaveCount(0, { timeout: 4000 });
});

test('app open: no pilot arrow when name and licence are set', async ({ page }) => {
  await boot(page, { pilot: { 'navaid.fpl.pic': 'DANA COHEN', 'navaid.fpl.license': '48213' } });
  await page.waitForFunction(() => window.__pilotBlinkChecked === true);
  await expect(page.locator('#pilot-nudge')).toHaveCount(0);
});

test('app open: in Hebrew too, the arrow is on the side facing the button', async ({ page }) => {
  await boot(page, { lang: 'he', pilot: { 'navaid.fpl.license': '48213' } });
  await expect(page.locator('#pilot-nudge')).toBeVisible();
  const r = await page.evaluate(() => {
    const b = document.getElementById('edit-col-pilot').getBoundingClientRect();
    const a = document.querySelector('#pilot-nudge .pilot-nudge-arrow').getBoundingClientRect();
    const t = document.querySelector('#pilot-nudge .pilot-nudge-text').getBoundingClientRect();
    return { arrowToButton: Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2),
      textToButton: Math.abs((t.left + t.right) / 2 - (b.left + b.right) / 2) };
  });
  expect(r.arrowToButton).toBeLessThan(r.textToButton);
});

// Asked: "in the medical class, add 1 (commercial) and 2 (private)" -- the ICAO classes the CAAI
// issues: class 1 for commercial pilots, class 2 for private ones.
test('the medical class says which is which', async ({ page }) => {
  for (const [lang, one, two] of [['en', /commercial/i, /private/i], ['he', /מסחרי/, /פרטי/]]) {
    await boot(page, { lang });
    await page.evaluate(() => window.openPilotSettings());
    const opts = await page.locator('#pilot-medicalClass option').allTextContents();
    expect(opts[1]).toMatch(/1/); expect(opts[1]).toMatch(one);
    expect(opts[2]).toMatch(/2/); expect(opts[2]).toMatch(two);
  }
});

// Asked: "remove the לקבלת תשובה from pilot info window". The filing form keeps it: there the
// address is where the reply goes.
test('the pilot window calls the email just that', async ({ page }) => {
  await boot(page, { lang: 'he' });
  await page.evaluate(() => window.openPilotSettings());
  const label = await page.locator('.pilot-settings-modal').textContent();
  expect(label).toContain('הדואל שלך');
  expect(label).not.toContain('לקבלת');
  expect(await page.evaluate(() => S.fplReplyTo)).toContain('לקבלת');
});

// Asked: "it should show up only after tutorial.. if shown". On a first launch the tour runs
// first; the blink and the arrow wait for it to close.
test('app open: with the tour on, the pilot arrow waits for it to close', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('booted')) {
        localStorage.clear(); localStorage.setItem('navaid.fpl.license', '48213');
        sessionStorage.setItem('booted', '1');
      }
    } catch (e) {}
    window.__navaidNoDisclaimer = true;
    window.__navaidNoTour = false;
    window.__navaidNoPilotNudge = false;
  });
  await page.goto('?lang=en&nogist');
  await expect(page.locator('#map-tour')).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await expect(page.locator('#pilot-nudge')).toHaveCount(0);
  await expect(page.locator('#edit-col-pilot.edit-col-blink')).toHaveCount(0);
  await page.locator('#map-tour .tour-skip').click();
  await expect(page.locator('#pilot-nudge')).toBeVisible();
  await expect(page.locator('#edit-col-pilot.edit-col-blink')).toHaveCount(1);
});

// Asked: "its not clear its only english input". Hebrew typed into the name was dropped without a
// word (the flight-plan message carries only Latin letters). A line under the field says so, and
// stands out when something was just dropped. Under it, not beside it: the window is no wider.
for (const lang of ['en', 'he']) {
  test(`the pilot name says it takes English letters only (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => typeof openPilotSettings === 'function');
    await page.evaluate(() => openPilotSettings());
    const name = page.locator('#pilot-pic'), hint = page.locator('#pilot-pic-hint');
    await expect(hint).toHaveText(lang === 'he' ? 'באותיות אנגליות בלבד' : 'English letters only');
    await expect(name).toHaveAttribute('aria-describedby', 'pilot-pic-hint');
    const [n, h, other] = [await name.boundingBox(), await hint.boundingBox(), await page.locator('#pilot-license').boundingBox()];
    if (!n || !h || !other) throw new Error('not drawn');
    expect(h.y).toBeGreaterThanOrEqual(n.y + n.height);
    expect(Math.abs(n.width - other.width)).toBeLessThanOrEqual(1);
    await expect(hint).not.toHaveClass(/pilot-chip-expired/);
    await name.pressSequentially('ISRAEL');
    await expect(hint).not.toHaveClass(/pilot-chip-expired/);
    await name.pressSequentially('ש');
    await expect(name).toHaveValue('ISRAEL');
    await expect(hint).toHaveClass(/pilot-chip-expired/);
    await name.pressSequentially('I');
    await expect(hint).not.toHaveClass(/pilot-chip-expired/);
  });
}
