// @ts-check
// Instant alerts in the app (docs/app/push-alerts.js): an opt-in switch under "Notify me of new
// NOTAMs on my route" registers this phone's push token, home base and route with the push
// worker (relay/push). While registered, the on-device runner stays quiet (no double alerts).
const { test, expect } = require('./_setup');

const WORKER = 'https://push.example';

async function boot(page, o = {}) {
  await page.addInitScript((o) => {
    window.__runner = [];
    window.__posts = [];
    window.__pushPerm = 0;
    const listeners = {};
    const Push = {
      requestPermissions: async () => { window.__pushPerm++; return { receive: 'granted' }; },
      register: async () => { setTimeout(() => listeners.registration && listeners.registration({ value: 'tok-' + 'x'.repeat(30) }), 10); },
      addListener: async (name, fn) => { listeners[name] = fn; if (name === 'pushNotificationActionPerformed') window.__tap = fn; return { remove() {} }; },
    };
    window.Capacitor = {
      isNativePlatform: () => !!o.native, getPlatform: () => (o.native ? (o.platform || 'android') : 'web'),
      Plugins: o.native ? {
        CapacitorBackgroundRunner: { dispatchEvent: async (a) => { window.__runner.push(a); return {}; }, requestPermissions: async () => ({}) },
        PushNotifications: Push,
      } : {},
    };
    const realFetch = window.fetch.bind(window);
    window.__deleteGate = null;
    window.__offline = false;
    window.__deliverable = o.deliverable !== false;
    window.fetch = async (url, opts = {}) => {
      if (new URL(String(url), location.href).host === 'push.example') {
        window.__posts.push({ url: String(url), method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
        if (window.__offline) throw new TypeError('Failed to fetch');
        if (opts.method === 'DELETE' && window.__deleteGate) await window.__deleteGate;
        if (opts.method === 'DELETE' && window.__deleteFail) return new Response('busy', { status: 503 });
        return new Response(JSON.stringify({ ok: true, deliverable: window.__deliverable }), { status: 200 });
      }
      return realFetch(url, opts);
    };
    try {
      if (sessionStorage.getItem('__pa') !== '1') {
        for (const k of ['navaid.notamAlerts', 'navaid.pushAlerts', 'navaid.pushAlertsAt', 'navaid.pushToken', 'navaid.pushDelete']) localStorage.removeItem(k);
        if (o.alerts !== false) localStorage.setItem('navaid.notamAlerts', '1');
        if (o.push) localStorage.setItem('navaid.pushAlerts', '1');
        sessionStorage.setItem('__pa', '1');
      }
    } catch (e) { /* */ }
    window.__navaidTune = Object.assign(window.__navaidTune || {}, { pushWorkerUrl: o.url === undefined ? 'https://push.example' : o.url });
  }, o);
  await page.goto('?lang=' + (o.lang || 'en') + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.pushAlerts && NavAid.notamAlerts && typeof persist === 'function');
  await page.evaluate(() => { window.notams = [{ id: 'K1/26', icao: 'LLLL' }, { id: 'K2/26', icao: 'LLLL', start: '2099-01-01T00:00:00Z' }]; });
}
const toggle = (page, on) => page.locator('#push-alerts-cb').evaluate((el, on) => { el.checked = on; el.dispatchEvent(new Event('change')); }, on);
const label = (page) => page.evaluate(() => { const l = document.getElementById('push-alerts-cb').closest('label'); return { title: l.title, dim: l.classList.contains('navtoggle-disabled'), hidden: l.hidden }; });
const registrations = (page) => page.evaluate(() => window.__posts.filter(p => p.method === 'POST'));
async function setRoute(page) {
  await page.evaluate(() => {
    state.waypoints = [{ name: 'LLHZ', lat: 32.18, lng: 34.83 }, { name: 'LLIB', lat: 32.98, lng: 35.57 }];
    syncLegs(); persist();
    localStorage.setItem('navaid.pilot.homeBase', 'LLBG');
    etdWrite('2026-12-22', '10:15');
  });
}

test('push: off by default, and dimmed in a browser with the reason', async ({ page }) => {
  await boot(page, { native: false });
  const cb = page.locator('#push-alerts-cb');
  await expect(cb).toHaveCount(1);
  await expect(cb).toBeDisabled();
  expect(await cb.evaluate(el => el.checked)).toBe(false);
  const l = await label(page);
  expect(l.dim).toBe(true);
  expect(l.hidden).toBe(false);
  expect(l.title).toBe(await page.evaluate(() => S.tbNotamAlertsAppOnly));
});

test('push: dimmed with the reason while the worker address is not set, or NOTAM alerts are off', async ({ page }) => {
  await boot(page, { native: true, url: '' });
  await expect(page.locator('#push-alerts-cb')).toBeDisabled();
  expect((await label(page)).title).toBe(await page.evaluate(() => S.tbPushAlertsUnavailable));
  const p2 = await page.context().newPage();
  await boot(p2, { native: true, alerts: false });
  await expect(p2.locator('#push-alerts-cb')).toBeDisabled();
  expect((await label(p2)).title).toBe(await p2.evaluate(() => S.tbPushAlertsNeedsAlerts));
});

test('push: turned on, it asks permission and registers token, platform, language, home, fields, route, departure', async ({ page }) => {
  await boot(page, { native: true, platform: 'ios' });
  await setRoute(page);
  await expect(page.locator('#push-alerts-cb')).toBeEnabled();
  await toggle(page, true);
  await page.waitForFunction(() => window.__posts.some(p => p.method === 'POST'));
  const [r] = await registrations(page);
  expect(r.url).toBe(WORKER + '/v1/devices');
  expect(r.body).toMatchObject({
    token: 'tok-' + 'x'.repeat(30), platform: 'ios', lang: 'en', dateFormat: 'dmy', home: 'LLBG',
    route: [[32.18, 34.83], [32.98, 35.57]],
    etd: await page.evaluate(() => etdInstant().getTime()),
  });
  expect(r.body.ends).toEqual(expect.arrayContaining(['LLHZ', 'LLIB']));
  expect(r.body.known).toContain('K1/26');
  expect(r.body.known).toContain('K2/26');   // not started, but the app lists it
  expect(await page.evaluate(() => window.__pushPerm)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('navaid.pushAlerts'))).toBe('1');
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
});

test('push: a saved route marked "Notify me" is registered with its name, and leaves when unmarked', async ({ page }) => {
  await boot(page, { native: true, push: true });
  await setRoute(page);
  await page.evaluate(async () => {
    persistRouteLibrary([{ id: 's1', name: 'My loop', savedAt: '2026-12-01T00:00:00Z', data: { waypoints: [{ name: 'LLBS', lat: 31.29, lng: 34.72 }, { name: 'LLER', lat: 29.72, lng: 35.01 }], legs: [{}], notes: [] } }]);
    NavAid.pushAlerts.sync(true);
  });
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  expect((await registrations(page)).at(-1).body.saved).toEqual([]);
  await page.evaluate(() => NavAid.notamAlerts.toggleSaved('s1'));
  await expect.poll(async () => (await registrations(page)).at(-1).body.saved)
    .toEqual([{ name: 'My loop', ends: ['LLBS', 'LLER'], route: [[31.29, 34.72], [29.72, 35.01]] }]);
  await page.evaluate(() => NavAid.notamAlerts.toggleSaved('s1'));
  await expect.poll(async () => (await registrations(page)).at(-1).body.saved).toEqual([]);
});

test('push: while registered the runner is told push:true and goes quiet', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  await page.evaluate(() => NavAid.notamAlerts.sync());
  expect((await page.evaluate(() => window.__runner)).at(-1).details.push).toBe(true);
});

test('push: a route change re-registers once (debounced)', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => window.__posts.filter(p => p.method === 'POST').length === 1);
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) {
      state.waypoints.push({ name: 'P' + i, lat: 33 + i * 0.01, lng: 35.5 });
      syncLegs(); persist(); NavAid.pushAlerts.sync();
    }
  });
  await page.waitForFunction(() => window.__posts.filter(p => p.method === 'POST').length === 2, null, { timeout: 8000 });
  await page.waitForTimeout(2500);
  const regs = await registrations(page);
  expect(regs.length).toBe(2);
  expect(regs[1].body.route.length).toBe(7);
});

test('push: off -> the runner gets push:false before the DELETE finishes, then the DELETE goes', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  await page.evaluate(() => { window.__deleteGate = new Promise(() => {}); });   // the network never answers
  await toggle(page, false);
  await page.waitForFunction(() => window.__posts.some(p => p.method === 'DELETE'));
  expect((await page.evaluate(() => window.__runner)).at(-1).details.push).toBe(false);
  expect(await page.evaluate(() => NavAid.pushAlerts.registered())).toBe(false);
  const del = (await page.evaluate(() => window.__posts)).find(p => p.method === 'DELETE');
  expect(del.body).toEqual({ token: 'tok-' + 'x'.repeat(30) });
});

test('push: registered() lapses after 36 hours without a successful registration', async ({ page }) => {
  await boot(page, { native: true, push: true });
  await page.evaluate(() => localStorage.setItem('navaid.pushAlertsAt', String(Date.now() - 35 * 3600e3)));
  expect(await page.evaluate(() => NavAid.pushAlerts.registered())).toBe(true);
  await page.evaluate(() => localStorage.setItem('navaid.pushAlertsAt', String(Date.now() - 37 * 3600e3)));
  expect(await page.evaluate(() => NavAid.pushAlerts.registered())).toBe(false);
});

test('push: the words exist in English and Hebrew', async ({ page }) => {
  for (const lang of ['en', 'he']) {
    const p = await page.context().newPage();
    await boot(p, { native: true, lang });
    const t = await p.evaluate(() => [S.tbPushAlerts, S.tbPushAlertsTitle, S.tbPushAlertsUnavailable, S.tbPushAlertsNeedsAlerts]);
    for (const s of t) expect(s).toBeTruthy();
    expect(await p.locator('#push-alerts-cb + span').textContent()).toBe(t[0]);
    if (lang === 'he') expect(t[0]).toMatch(/[֐-׿]/);
  }
});

// --- native wiring and the privacy page ---------------------------------------------------------
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('native: the push plugin is installed and linked on both platforms', () => {
  expect(JSON.parse(read('mobile/package.json')).dependencies['@capacitor/push-notifications']).toMatch(/^\^?8\./);
  expect(JSON.parse(read('mobile/capacitor.config.json')).ios.includePlugins).toContain('@capacitor/push-notifications');
  expect(read('mobile/ios/App/CapApp-SPM/Package.swift')).toContain('CapacitorPushNotifications');
  expect(read('mobile/android/capacitor.settings.gradle')).toContain(':capacitor-push-notifications');
  expect(read('mobile/scripts/validate-capacitor.mjs')).toContain("'@capacitor/push-notifications'");
});

test('native: iOS may receive pushes and hands the token to Capacitor', () => {
  expect(read('mobile/ios/App/App/App.entitlements')).toMatch(/<key>aps-environment<\/key>\s*<string>production<\/string>/);
  // ...and the app target signs with it, in Debug and Release.
  expect((read('mobile/ios/App/App.xcodeproj/project.pbxproj').match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g) || []).length).toBe(2);
  const d = read('mobile/ios/App/App/AppDelegate.swift');
  expect(d).toMatch(/didRegisterForRemoteNotificationsWithDeviceToken[\s\S]*capacitorDidRegisterForRemoteNotifications/);
  expect(d).toMatch(/didFailToRegisterForRemoteNotificationsWithError[\s\S]*capacitorDidFailToRegisterForRemoteNotifications/);
});

test('native: google-services.json is never committed, and the Android builds write it from the secret only when set', () => {
  expect(read('.gitignore')).toMatch(/^mobile\/android\/app\/google-services\.json$/m);
  for (const wf of ['ci.yml', 'play-release.yml', 'android-launch.yml']) {
    const y = read('.github/workflows/' + wf);
    expect(y, wf).toContain('GOOGLE_SERVICES_JSON: ${{ secrets.GOOGLE_SERVICES_JSON }}');
    expect(y, wf).toMatch(/if \[ -n "\$GOOGLE_SERVICES_JSON" \]; then[\s\S]*> mobile\/android\/app\/google-services\.json/);
  }
});

test('privacy: the page describes the optional push service and no longer says there is no NavAid server', () => {
  const html = read('docs/privacy.html');
  expect(html).not.toMatch(/There is no NavAid server/);
  for (const s of ['Instant alerts', 'push token', 'home base', 'route', 'departure time', 'saved routes', '12 hours', '30 days', 'Cloudflare', 'Firebase', 'Apple']) {
    expect(html, s).toContain(s);
  }
});

// --- fixes from the final review ----------------------------------------------------------------
test('push: when the server cannot deliver to this phone, it does not count as registered (the runner keeps checking)', async ({ page }) => {
  await boot(page, { native: true, deliverable: false });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => window.__posts.some(p => p.method === 'POST'));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => NavAid.pushAlerts.registered())).toBe(false);
  await page.evaluate(() => NavAid.notamAlerts.sync());
  expect((await page.evaluate(() => window.__runner)).at(-1).details.push).toBe(false);
});

test('push: the runner is given when push was last confirmed, so it can take over by itself', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  await page.evaluate(() => NavAid.notamAlerts.sync());
  const d = (await page.evaluate(() => window.__runner)).at(-1).details;
  expect(d.push).toBe(true);
  expect(Math.abs(d.pushAt - Date.now())).toBeLessThan(60000);
});

test('push: turned off while offline, the delete is retried until the server has it', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  await page.evaluate(() => { window.__offline = true; });
  await toggle(page, false);
  await page.waitForFunction(() => window.__posts.some(p => p.method === 'DELETE'));
  expect(await page.evaluate(() => localStorage.getItem('navaid.pushDelete'))).toBe('tok-' + 'x'.repeat(30));
  await page.evaluate(() => { window.__offline = false; });
  await page.evaluate(() => NavAid.pushAlerts.sync());
  await page.waitForFunction(() => localStorage.getItem('navaid.pushDelete') === null);
  expect((await page.evaluate(() => window.__posts)).filter(p => p.method === 'DELETE').length).toBe(2);
});

test('push: turning NOTAM alerts off also deletes the registration', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  await page.locator('#notam-alerts-cb').evaluate(el => { el.checked = false; el.dispatchEvent(new Event('change')); });
  await page.evaluate(() => NavAid.pushAlerts.sync());
  await page.waitForFunction(() => window.__posts.some(p => p.method === 'DELETE'));
  expect(await page.evaluate(() => NavAid.pushAlerts.registered())).toBe(false);
});

test('push: turned back on before a pending delete got through, the stale delete is dropped', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  await toggle(page, true);
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  await page.evaluate(() => { window.__deleteFail = true; });   // the server keeps refusing it
  await toggle(page, false);
  await page.waitForFunction(() => localStorage.getItem('navaid.pushDelete') !== null);
  await toggle(page, true);
  expect(await page.evaluate(() => localStorage.getItem('navaid.pushDelete'))).toBe(null);
  await page.waitForFunction(() => NavAid.pushAlerts.registered());
  const n = (await page.evaluate(() => window.__posts)).filter(p => p.method === 'DELETE').length;
  await page.evaluate(() => NavAid.pushAlerts.sync());
  await page.waitForTimeout(200);
  expect((await page.evaluate(() => window.__posts)).filter(p => p.method === 'DELETE').length).toBe(n);
});

// --- the one-time offer (notam-alerts.js offer): NOTAM alerts are off by default, and nothing
// else in the app points at the switch ---
const ask = (page) => page.locator('.follow-me-ask-modal');
const tick = (page) => page.evaluate(() => { NavAid.notamAlerts.offerTick(); });
const stored = (page) => page.evaluate(() => ['notamAlerts', 'notamAlertsAsked', 'pushAlerts'].map(k => localStorage.getItem('navaid.' + k)));
const offerBoot = async (page, o = {}) => {
  await boot(page, Object.assign({ native: true, alerts: false }, o));
  await page.evaluate(() => localStorage.removeItem('navaid.notamAlertsAsked'));
};

test('offer: asked once a route has settled, never on the first look', async ({ page }) => {
  await offerBoot(page);
  await tick(page); await tick(page);
  await expect(ask(page)).toHaveCount(0);      // no route, no home base
  await setRoute(page);
  await tick(page);
  await expect(ask(page)).toHaveCount(0);      // the route just changed
  await tick(page);
  await expect(ask(page)).toHaveCount(1);
  await expect(ask(page)).toContainText('even with the app closed');
  expect(await stored(page)).toEqual([null, '1', null]);
});

test('offer: Turn on switches the alerts on, then offers the instant ones with what they send', async ({ page }) => {
  await offerBoot(page);
  await setRoute(page); await tick(page); await tick(page);
  await ask(page).getByRole('button', { name: 'Turn on' }).click();
  await expect(ask(page)).toContainText('NavAid alert server');
  expect((await stored(page))[0]).toBe('1');
  await expect(page.locator('#notam-alerts-cb')).toBeChecked();
  expect(await registrations(page)).toHaveLength(0);          // nothing is sent before the second yes
  await ask(page).getByRole('button', { name: 'Turn on' }).click();
  await expect.poll(async () => (await registrations(page)).length).toBeGreaterThan(0);
  expect(await stored(page)).toEqual(['1', '1', '1']);
});

test('offer: Not now is final -- alerts stay off and it does not ask again, even after a reload', async ({ page }) => {
  await offerBoot(page);
  await setRoute(page); await tick(page); await tick(page);
  await ask(page).getByRole('button', { name: 'Not now' }).click();
  await expect(ask(page)).toHaveCount(0);
  expect(await stored(page)).toEqual([null, '1', null]);
  await tick(page); await tick(page);
  await expect(ask(page)).toHaveCount(0);
  await page.reload();
  await page.waitForFunction(() => window.NavAid && NavAid.notamAlerts && typeof persist === 'function');
  await setRoute(page); await tick(page); await tick(page);
  await expect(ask(page)).toHaveCount(0);
  expect((await registrations(page))).toHaveLength(0);
});

test('offer: Not now to the instant alerts keeps the phone\'s own check', async ({ page }) => {
  await offerBoot(page);
  await setRoute(page); await tick(page); await tick(page);
  await ask(page).getByRole('button', { name: 'Turn on' }).click();
  await expect(ask(page)).toContainText('NavAid alert server');
  await ask(page).getByRole('button', { name: 'Not now' }).click();
  await expect(ask(page)).toHaveCount(0);
  expect(await stored(page)).toEqual(['1', '1', null]);
  expect(await registrations(page)).toHaveLength(0);
});

test('offer: the phone refusing the permission ends it -- no second question', async ({ page }) => {
  await offerBoot(page);
  await page.evaluate(() => { Capacitor.Plugins.CapacitorBackgroundRunner.requestPermissions = async () => ({ notifications: 'denied' }); });
  await setRoute(page); await tick(page); await tick(page);
  await ask(page).getByRole('button', { name: 'Turn on' }).click();
  await page.waitForTimeout(300);
  await expect(ask(page)).toHaveCount(0);
  expect((await stored(page))[2]).toBe(null);
});

test('offer: a home base alone is enough; with no server there is no second question', async ({ page }) => {
  await offerBoot(page, { url: '' });
  await page.evaluate(() => localStorage.setItem('navaid.pilot.homeBase', 'LLHZ'));
  await tick(page); await tick(page);
  await ask(page).getByRole('button', { name: 'Turn on' }).click();
  await expect.poll(async () => (await stored(page))[0]).toBe('1');
  await page.waitForTimeout(300);
  await expect(ask(page)).toHaveCount(0);
});

for (const [why, o, prep] of [
  ['in a browser', { native: false }, () => {}],
  ['when already turned off by hand', {}, () => localStorage.setItem('navaid.notamAlerts', '0')],
  ['when already on', { alerts: true }, () => {}],
  ['with the gist switch off', {}, () => { setTune('featureNotamAlertsOffer', false); }],
  ['while a map tool is on', {}, () => setMode('add')],
  ['in flight (the route locks itself)', {}, () => { window.editLockAutoNow = () => true; }],
  ['during the map tour', {}, () => { const d = document.createElement('div'); d.id = 'map-tour'; document.body.appendChild(d); }],
  ['over another dialog', {}, () => { const d = document.createElement('div'); d.className = 'modal-back'; document.body.appendChild(d); }],
]) {
  test(`offer: not made ${why}`, async ({ page }) => {
    await offerBoot(page, o);
    await setRoute(page);
    await page.evaluate(prep);
    await tick(page); await tick(page); await tick(page);
    await expect(ask(page)).toHaveCount(0);
    expect((await stored(page))[1]).toBe(null);               // not used up: it can still be made later
  });
}

// A tap only opened the app (reported). A tap that starts it is told as soon as it listens.
const FEED = [
  { id: 'C1/26', icao: 'LLLL', type: 'ARLC', text: 'CVFR RTE AFULA-EITAN CLSD.' },
  { id: 'C2/26', icao: 'LLHZ', type: 'CACF', text: 'TWR FREQ CHG', start: '2099-01-01T00:00:00Z' },
  { id: 'C3/26', icao: 'LLBG', type: 'MXLC', text: 'TWY B CLSD' }];
async function tapBoot(page, o = {}) {
  await boot(page, { native: true, push: true, ...o });
  await page.waitForFunction(() => window.__tap && NavAid.homeWidget);
  await page.evaluate((feed) => { notamMeta = { generatedAt: '2026-12-27T00:00:00Z' }; window.loadNotam = async () => { notams = feed; return feed; }; }, FEED);
}
const tap = (page, data) => page.evaluate((d) => window.__tap({ actionId: 'tap', notification: { data: d } }), data);
const listed = (page) => page.evaluate(() => [...document.querySelectorAll('.notam-item .notam-id')].map(e => e.textContent.split(' ')[0]).sort());
const kept = (page) => page.evaluate(() => sessionStorage.getItem('navaid.alertTap'));

test('push: a tap on an alert opens the NOTAMs it told of, and only those', async ({ page }) => {
  await tapBoot(page);
  await tap(page, { kind: 'start', notams: 'C1/26,C2/26' });
  await expect.poll(() => listed(page)).toEqual(['C1/26', 'C2/26']);
  await expect(page.locator('.notam-modal')).toContainText('AFULA-EITAN');
  await expect.poll(() => kept(page)).toBe(null);
});
test('push: a tap waits for a slow feed when the app does not hold that NOTAM yet', async ({ page }) => {
  await tapBoot(page);
  await page.evaluate((feed) => {
    const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 4000 ? 50 : ms, ...a);
    notams = [feed[2]]; window.loadNotam = () => new Promise((r) => { window.__feed = () => { notams = feed; r(feed); }; });
  }, FEED);
  await tap(page, { kind: 'home', notams: 'C1/26' });
  await page.waitForTimeout(400);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
  await page.evaluate(() => window.__feed());
  await expect.poll(() => listed(page)).toEqual(['C1/26']);
});
test('push: a tap on an alert whose NOTAMs are gone, or an older one without numbers, opens the list', async ({ page }) => {
  await tapBoot(page);
  for (const data of [{ kind: 'route', notams: 'Z9/26' }, { kind: 'route' }]) {
    await tap(page, data);
    await expect.poll(() => listed(page)).toEqual(['C1/26', 'C2/26', 'C3/26']);
    await page.locator('.notam-modal .modal-close-x').click();
  }
  await tap(page, {});       // not one of ours
  await page.waitForTimeout(300);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
});
for (const kind of ['sigmet', 'airmet']) {
  test(`push: a tap on a ${kind.toUpperCase()} alert opens that list, from a fresh feed`, async ({ page }) => {
    await tapBoot(page);
    await page.evaluate((k) => {
      window.__got = [];
      window.loadSigmets = async (f) => { window.__got.push(['load sigmet', f]); return []; };
      window.loadAirmets = async (f) => { window.__got.push(['load airmet', f]); return []; };
      document.getElementById(k + '-btn').onclick = () => window.__got.push(['open ' + k]);
    }, kind);
    await tap(page, { kind });
    await expect.poll(() => page.evaluate(() => window.__got)).toEqual([['load ' + kind, true], ['open ' + kind]]);
  });
}
test('push: a tap is not lost when an update reloads the page before its list is shown', async ({ page }) => {
  await tapBoot(page);
  await page.evaluate(() => { NavAid.disclaimerDone = false; });
  await tap(page, { kind: 'route', notams: 'C1/26' });
  await page.waitForTimeout(300);
  await expect(page.locator('.notam-modal')).toHaveCount(0);
  expect(await kept(page)).not.toBe(null);
  await page.route('**/notam-data/notam.json*', r => r.fulfill({ json: { generatedAt: '2026-12-27T00:00:00Z', notams: FEED }, headers: { 'access-control-allow-origin': '*' } }));
  await page.reload();
  await expect.poll(() => listed(page), { timeout: 10000 }).toEqual(['C1/26']);
  await expect.poll(() => kept(page)).toBe(null);
});
test('push: taps are heard with Instant alerts off too: an alert can still be in the tray', async ({ page }) => {
  await boot(page, { native: true });
  await page.waitForFunction(() => window.__tap);
});
