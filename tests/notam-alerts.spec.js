// @ts-check
// NOTAM alerts with the app closed (#3225, the local-only version): a background runner (the
// installed app's @capacitor/background-runner, mobile/shell/runners/notam-alerts.js) wakes when
// iOS / Android allow (at least every 30 min), downloads the NOTAM feed, and posts one
// notification for NOTAMs in force that it has not seen before and that touch the pilot's route
// (crossing it, or at its departure or destination field). The app hands it the route and the
// NOTAMs already known whenever it runs; opt-in in Settings, off by default.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RUNNER = fs.readFileSync(path.join(__dirname, '..', 'mobile/shell/runners/notam-alerts.js'), 'utf8');

// The runner's world: its event listeners, a key-value store, notifications, fetch.
function runnerWorld(feed, kv = {}) {
  const listeners = {};
  const sent = [];
  const ctx = {
    console,
    Date,
    JSON, Math, Number, String, Array, Object, Set, Promise, isFinite,
    addEventListener: (name, fn) => { listeners[name] = fn; },
    CapacitorKV: {
      get: (k) => (k in kv ? { value: kv[k] } : null),
      set: (k, v) => { kv[k] = v; },
      remove: (k) => { delete kv[k]; },
    },
    CapacitorNotifications: { schedule: (list) => { sent.push(...list); } },
    fetch: async () => ({ ok: true, json: async () => feed, text: async () => JSON.stringify(feed) }),
  };
  vm.createContext(ctx);
  vm.runInContext(RUNNER, ctx);
  const fire = (name, args) => new Promise((resolve, reject) => listeners[name](resolve, reject, args));
  return { listeners, sent, kv, fire };
}

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
// A route LLHZ -> LLIB, roughly north-east.
const ROUTE = [[32.18, 34.83], [32.98, 35.57]];
const watch = (over = {}) => ({ on: true, lang: 'en', route: ROUTE, ends: ['LLHZ', 'LLIB'], known: [], ...over });
const notam = (id, over = {}) => ({ id, icao: 'LLLL', text: 'TEXT ' + id, start: iso(NOW - 3600e3), end: iso(NOW + 3600e3), ...over });
const onRoute = { type: 'circle', lat: 32.58, lng: 35.2, radiusNm: 2 };          // on the line
const offRoute = { type: 'circle', lat: 31.0, lng: 34.8, radiusNm: 2 };          // far south

test('a new NOTAM crossing the route is announced once', async () => {
  const w = runnerWorld({ notams: [notam('A1/26', { geom: onRoute })] });
  await w.fire('setWatch', watch());
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
  expect(w.sent[0].title).toMatch(/NOTAM/);
  expect(w.sent[0].body).toContain('A1/26');
  // iOS refuses a notification without a date, and a zero delay throws: a few seconds ahead.
  expect(w.sent[0].scheduleAt.getTime()).toBeGreaterThan(Date.now());
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);                     // not again
});

test('one at the departure or destination field counts; one elsewhere does not', async () => {
  const w = runnerWorld({ notams: [
    notam('B1/26', { icao: 'LLIB' }),
    notam('B2/26', { geom: offRoute }),
    notam('B3/26', { icao: 'LLER' }),
  ] });
  await w.fire('setWatch', watch());
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
  expect(w.sent[0].body).toContain('B1/26');
  expect(w.sent[0].body).not.toContain('B2/26');
});

test('NOTAMs the app already knew are not announced, nor ones that ended', async () => {
  const w = runnerWorld({ notams: [
    notam('C1/26', { geom: onRoute }),
    notam('C2/26', { geom: onRoute, start: iso(NOW - 7200e3), end: iso(NOW - 3600e3) }),   // over
    notam('C3/26', { geom: onRoute, start: iso(NOW + 30 * 3600e3), end: iso(NOW + 40 * 3600e3) }),   // not yet, but listed in the app
  ] });
  await w.fire('setWatch', watch({ known: ['C1/26'], upcoming: ['C3/26'] }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(0);
});

// A renewal is published days before it starts (C2761/26, the LLHZ frequencies). Waiting for the
// start left time for the app to load it and mark it known, so it was never announced at all.
test('a NOTAM that has not started is announced when published, once, with its start', async () => {
  const start = NOW + 48 * 3600e3;
  const feed = { notams: [notam('C4/26', { icao: 'LLHZ', start: iso(start), end: 'PERM' }), notam('C5/26', { icao: 'LLHZ' })] };
  const w = runnerWorld(feed);
  await w.fire('setWatch', watch({ route: [], ends: [], home: 'LLHZ' }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
  const s = iso(start), stamp = `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}Z`;
  expect(w.sent[0].body).toBe('LLHZ: TEXT C4/26 · C4/26 · from ' + stamp + '\nLLHZ: TEXT C5/26 · C5/26');
  expect(w.sent[0].largeBody).toBe(w.sent[0].body);
  feed.notams[0].start = iso(NOW - 60e3);              // it starts: already announced
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
});

test('several new ones go as one notification with the count', async () => {
  const w = runnerWorld({ notams: [notam('D1/26', { geom: onRoute }), notam('D2/26', { icao: 'LLHZ' })] });
  await w.fire('setWatch', watch());
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
  expect(w.sent[0].title).toMatch(/2/);
});

test('switched off, or no route: nothing is fetched or sent', async () => {
  const w = runnerWorld({ notams: [notam('E1/26', { geom: onRoute })] });
  await w.fire('setWatch', watch({ on: false }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(0);
  await w.fire('setWatch', watch({ route: [] }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(0);
});

test('in Hebrew the notification is in Hebrew', async () => {
  const w = runnerWorld({ notams: [notam('F1/26', { geom: onRoute })] });
  await w.fire('setWatch', watch({ lang: 'he' }));
  await w.fire('checkNotams', {});
  expect(w.sent[0].title).toMatch(/[֐-׿]/);
});

test('a polygon or a line crossing the route counts', async () => {
  const poly = { type: 'polygon', coords: [[32.5, 35.1], [32.7, 35.1], [32.7, 35.3], [32.5, 35.3]] };
  const line = { type: 'line', coords: [[32.6, 34.9], [32.5, 35.5]] };
  const w = runnerWorld({ notams: [notam('G1/26', { geom: poly }), notam('G2/26', { geom: line })] });
  await w.fire('setWatch', watch());
  await w.fire('checkNotams', {});
  expect(w.sent[0].body).toContain('G1/26');
  expect(w.sent[0].body).toContain('G2/26');
});

test('a failed download sends nothing and keeps what it knew', async () => {
  const w = runnerWorld(null);
  w.listeners.__noop = null;
  await w.fire('setWatch', watch({ known: ['X/26'] }));
  await w.fire('checkNotams', {}).catch(() => {});
  expect(w.sent).toHaveLength(0);
  expect(JSON.parse(w.kv.watch).known).toContain('X/26');
});

// #3225 completed: the home base (Pilot info) is watched too -- its NOTAMs (closures, hours
// changes) are announced with or without a route -- and SIGMETs in force over the route.
test('a NOTAM at the home base is announced, even with no route loaded', async () => {
  const w = runnerWorld({ notams: [notam('H1/26', { icao: 'LLHZ' }), notam('X1/26', { icao: 'LLBG' })] });
  await w.fire('setWatch', watch({ route: [], ends: [], home: 'llhz' }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
  expect(w.sent[0].title).toBe('New NOTAM at your home base');
  expect(w.sent[0].body).toContain('H1/26');
  expect(w.sent[0].body).not.toContain('X1/26');
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
});

test('a SIGMET in force over the route is announced once; one elsewhere or expired is not', async () => {
  const s = Math.floor(NOW / 1000);
  const over = { hazard: 'TURB', qualifier: 'SEV', validFrom: s - 600, validTo: s + 3600, raw: 'LLLL SIGMET 2 SEV TURB',
    coords: [[32.4, 35.0], [32.4, 35.4], [32.8, 35.4], [32.8, 35.0]] };
  const away = { ...over, raw: 'LLLL SIGMET 3 FAR', coords: [[30.0, 34.5], [30.0, 34.9], [30.3, 34.9]] };
  const gone = { ...over, raw: 'LLLL SIGMET 1 OLD', validTo: s - 60 };
  const w = runnerWorld({ notams: [], sigmets: [over, away, gone] });
  await w.fire('setWatch', watch());
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
  expect(w.sent[0].title).toBe('SIGMET on your route');
  expect(w.sent[0].body).toContain('SEV TURB');
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
});

test('NOTAMs and a SIGMET in the same wake go as one notification each kind, in Hebrew too', async () => {
  const s = Math.floor(NOW / 1000);
  const w = runnerWorld({ notams: [notam('H2/26', { icao: 'LLHZ' })],
    sigmets: [{ hazard: 'TS', qualifier: 'EMBD', validFrom: s - 60, validTo: s + 3600, raw: 'LLLL SIGMET 4 EMBD TS',
      coords: [[32.4, 35.0], [32.4, 35.4], [32.8, 35.4], [32.8, 35.0]] }] });
  await w.fire('setWatch', watch({ lang: 'he', home: 'LLHZ' }));
  await w.fire('checkNotams', {});
  expect(w.sent.map(n => n.title)).toEqual(['NOTAM חדש במסלול שלך', 'SIGMET במסלול שלך']);
  expect(new Set(w.sent.map(n => n.id)).size).toBe(2);
});

// --- the app's side --------------------------------------------------------------------------

async function boot(page, opts = {}) {
  await page.addInitScript((o) => {
    window.__runner = [];
    window.__perm = [];
    const R = {
      dispatchEvent: async (a) => { window.__runner.push(a); return {}; },
      checkPermissions: async () => ({ notifications: o.perm || 'granted' }),
      requestPermissions: async (a) => { window.__perm.push(a); return { notifications: 'granted' }; },
    };
    window.Capacitor = { isNativePlatform: () => !!o.native, getPlatform: () => (o.native ? 'android' : 'web'),
      Plugins: o.native ? { CapacitorBackgroundRunner: R } : {} };
    try {
      if (sessionStorage.getItem('__na') !== '1') {
        localStorage.removeItem('navaid.notamAlerts');
        if (o.on) localStorage.setItem('navaid.notamAlerts', '1');
        sessionStorage.setItem('__na', '1');
      }
    } catch (e) { /* */ }
    if (o.tune) window.__navaidTune = Object.assign(window.__navaidTune || {}, o.tune);
  }, opts);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.notamAlerts && typeof persist === 'function');
}

async function setRoute(page) {
  await page.evaluate(() => {
    state.waypoints = [{ name: 'LLHZ', lat: 32.18, lng: 34.83 }, { name: 'LLIB', lat: 32.98, lng: 35.57 }];
    syncLegs(); persist();
  });
  await page.evaluate(() => NavAid.notamAlerts.sync());
}

// The runner inside store apps already out there announces a NOTAM only once it is in force, and
// takes `known` as never to be announced: one that has not started goes in `upcoming`, which it
// ignores, so it still speaks up at the start.
test('app: NOTAMs that have not started go apart from the known ones', async ({ page }) => {
  await boot(page, { native: true, on: true });
  const p = await page.evaluate(() => {
    const at = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    notams = [
      { id: 'U1/26', icao: 'LLHZ', text: 'X', start: at(-1), end: at(5) },
      { id: 'U2/26', icao: 'LLHZ', text: 'X', start: at(20), end: at(50) },
      { id: 'U3/26', icao: 'LLHZ', text: 'X', start: '', end: 'PERM' },
    ];
    return NavAid.notamAlerts.payload();
  });
  expect(p.known).toEqual(['U1/26', 'U3/26']);
  expect(p.upcoming).toEqual(['U2/26']);
});

test('app: switched on, the route and the known NOTAMs go to the runner', async ({ page }) => {
  await boot(page, { native: true, on: true });
  await page.evaluate(() => { window.notams = [{ id: 'K1/26', icao: 'LLLL' }]; });
  await setRoute(page);
  const last = (await page.evaluate(() => window.__runner)).at(-1);
  expect(last.event).toBe('setWatch');
  expect(last.label).toBe('org.supino.navaid.notamcheck');
  expect(last.details.on).toBe(true);
  expect(last.details.route).toEqual([[32.18, 34.83], [32.98, 35.57]]);
  expect(last.details.ends).toEqual(expect.arrayContaining(['LLHZ', 'LLIB']));
  expect(last.details.known).toContain('K1/26');
  expect(last.details.lang).toBe('en');
});

test('app: off by default -- the runner is told to stay quiet', async ({ page }) => {
  await boot(page, { native: true });
  await setRoute(page);
  const last = (await page.evaluate(() => window.__runner)).at(-1);
  expect(last.details.on).toBe(false);
});

test('app: the Settings switch is off by default, asks for notifications when turned on, and is remembered', async ({ page }) => {
  await boot(page, { native: true });
  const cb = page.locator('#notam-alerts-cb');
  await expect(cb).toHaveCount(1);
  expect(await cb.evaluate(el => el.checked)).toBe(false);
  await cb.evaluate(el => { el.checked = true; el.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => localStorage.getItem('navaid.notamAlerts') === '1');
  expect((await page.evaluate(() => window.__perm)).length).toBeGreaterThan(0);
  expect(await page.evaluate(() => S.tbNotamAlerts)).toBeTruthy();
});

test('app: in a browser the switch is dimmed with the reason, never hidden', async ({ page }) => {
  await boot(page, { native: false });
  const cb = page.locator('#notam-alerts-cb');
  await expect(cb).toHaveCount(1);
  await expect(cb).toBeDisabled();
  expect(await page.evaluate(() => (document.getElementById('notam-alerts-cb').closest('label') || {}).title || '')).toMatch(/app/i);
});

test('app: the gist switch off removes it, and the runner is told to stay quiet', async ({ page }) => {
  await boot(page, { native: true, on: true, tune: { featureNotamAlerts: false } });
  await expect(page.locator('#notam-alerts-cb').locator('xpath=ancestor::label[1]')).toBeHidden();
  await setRoute(page);
  expect((await page.evaluate(() => window.__runner)).at(-1).details.on).toBe(false);
});

test('app: before the NOTAM list has loaded, the runner stays quiet (it would announce them all)', async ({ page }) => {
  await boot(page, { native: true, on: true });
  await page.evaluate(() => { window.notams = null; });
  await setRoute(page);
  expect((await page.evaluate(() => window.__runner)).at(-1).details.on).toBe(false);
  await page.evaluate(() => { window.notams = [{ id: 'L1/26' }]; });
  await page.evaluate(() => NavAid.notamAlerts.sync());
  expect((await page.evaluate(() => window.__runner)).at(-1).details.on).toBe(true);
});


test('app: the home base goes to the runner, and alone is enough to watch', async ({ page }) => {
  await boot(page, { native: true, on: true });
  await page.evaluate(() => { window.notams = [{ id: 'K1/26', icao: 'LLLL' }]; localStorage.setItem('navaid.pilot.homeBase', 'LLHZ'); });
  await page.evaluate(() => NavAid.notamAlerts.sync());
  const last = (await page.evaluate(() => window.__runner)).at(-1);
  expect(last.details.home).toBe('LLHZ');
  expect(last.details.on).toBe(true);           // no route, but a home base
});
test('the store builds carry the runner too: embedded config, and the AGP 9 gradle patch', async () => {
  const b = await import(path.join(__dirname, '..', 'mobile/scripts/bundle-web.mjs'));
  for (const c of [b.remoteConfig(), b.embeddedConfig()]) {
    expect(c.ios.includePlugins).toContain('@capacitor/background-runner');
    expect(c.plugins.BackgroundRunner).toMatchObject({ label: 'org.supino.navaid.notamcheck', src: 'runners/notam-alerts.js' });
  }
  const p = await import(path.join(__dirname, '..', 'mobile/scripts/patch-android-plugins.mjs'));
  expect(p.PLUGINS).toContain('@capacitor/background-runner');
});

test('runner: while instant alerts are registered (push:true) it checks nothing', async () => {
  const w = runnerWorld({ notams: [notam('A1/26', { geom: onRoute })] });
  await w.fire('setWatch', watch({ push: true, pushAt: Date.now() }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(0);
  await w.fire('setWatch', watch({ push: false }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
});

test('runner: a push confirmation older than 36 hours no longer silences it', async () => {
  const w = runnerWorld({ notams: [notam('A1/26', { geom: onRoute })] });
  await w.fire('setWatch', watch({ push: true, pushAt: Date.now() - 37 * 3600e3 }));
  await w.fire('checkNotams', {});
  expect(w.sent).toHaveLength(1);
  const fresh = runnerWorld({ notams: [notam('A1/26', { geom: onRoute })] });
  await fresh.fire('setWatch', watch({ push: true, pushAt: Date.now() - 3600e3 }));
  await fresh.fire('checkNotams', {});
  expect(fresh.sent).toHaveLength(0);
});

// --- saved routes marked "Notify me" ------------------------------------------------------------
async function savedBoot(page, o = {}) {
  await page.addInitScript((o) => {
    window.__runner = []; window.__perm = 0;
    if (o.native !== false) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {
      App: { getInfo: async () => ({ version: o.version || '1.75' }), addListener: async () => ({ remove() {} }) },
      CapacitorBackgroundRunner: { dispatchEvent: async (a) => { window.__runner.push(a); return {}; },
        requestPermissions: async () => { window.__perm++; return { notifications: o.perm || 'granted' }; } } } };
    const wps = (a, b) => ({ waypoints: [{ name: a, lat: 32.18, lng: 34.83 }, { name: b, lat: 32.98, lng: 35.57 }], legs: [{}], notes: [] });
    if (!localStorage.getItem('navaid.routes')) localStorage.setItem(o.key, JSON.stringify(
      Array.from({ length: o.n || 2 }, (_, i) => ({ id: 'r' + i, name: 'Route ' + i, savedAt: '2026-12-0' + (i % 9 + 1) + 'T00:00:00Z', data: wps('LLHZ', 'LLIB') }))));
  }, { key: LIBRARY_KEY, ...o });
  await page.goto('?lang=' + (o.lang || 'en') + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.notamAlerts && NavAid.pushAlerts && typeof showRouteLibraryModal === 'function');
  if (o.native !== false) await page.waitForFunction(() => NavAid.storeVersion);
  await page.evaluate(() => { window.notams = [{ id: 'K1/26', icao: 'LLLL' }]; showRouteLibraryModal(); });
}
const LIBRARY_KEY = /const ROUTE_LIBRARY_KEY = '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, '..', 'docs/app/io.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'docs/app/core.js'), 'utf8'))[1];
const bells = (page) => page.locator('.route-library-alert');
const lastWatch = (page) => page.evaluate(() => window.__runner.filter(e => e.event === 'setWatch').at(-1).details);

test('saved route: "Notify me" switches the alerts on and hands the route to the runner; again takes it back', async ({ page }) => {
  await savedBoot(page);
  await expect(bells(page)).toHaveCount(2);
  await expect(bells(page).first()).toHaveAttribute('aria-pressed', 'false');
  const name = await page.locator('.route-library-row-name').first().textContent();
  await bells(page).first().click();
  await expect(bells(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(bells(page).nth(1)).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.__perm)).toBe(1);
  await expect.poll(async () => (await lastWatch(page)).saved.length).toBe(1);
  const w = await lastWatch(page);
  expect(w.on).toBe(true);                       // no route loaded, no home base: a saved one is enough
  expect(w.saved).toEqual([{ name, ends: ['LLHZ', 'LLIB'], route: [[32.18, 34.83], [32.98, 35.57]] }]);
  await bells(page).first().click();
  await expect(bells(page).first()).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await lastWatch(page)).saved.length).toBe(0);
});

test('saved route: a deleted one stops by itself, and an eleventh is refused', async ({ page }) => {
  await savedBoot(page, { n: 11 });
  for (let i = 0; i < 10; i++) { await bells(page).nth(i).click(); await expect(bells(page).nth(i)).toHaveAttribute('aria-pressed', 'true'); }
  await bells(page).nth(10).click();
  await expect(bells(page).nth(10)).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => NavAid.notamAlerts.payload().saved.length)).toBe(10);
  expect(await page.evaluate(() => {
    const id = loadRouteLibrary().find(x => x.notify && x.notify.on).id;
    persistRouteLibrary(loadRouteLibrary().map(x => (x.id === id ? { id, name: x.name, savedAt: new Date().toISOString(), deleted: true } : x)));
    return NavAid.notamAlerts.payload().saved.length;
  })).toBe(9);
});

test('saved route: in a store app whose runner does not know them the button is dimmed and a tap says why', async ({ page }) => {
  await savedBoot(page, { version: '1.74' });
  const b = bells(page).first();
  await expect(b).toHaveClass(/is-dim/);
  const reason = await page.evaluate(() => S.savedAlertNeedsApp);
  await expect(b).toHaveAttribute('title', reason);
  await b.click();
  await expect(b).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText(reason).first()).toBeVisible();
});

for (const lang of ['en', 'he']) {
  test(`saved route: marked in a browser, it says to sync on both, and switches nothing on here (${lang})`, async ({ page }) => {
    await savedBoot(page, { native: false, lang });
    const b = bells(page).first();
    await expect(b).not.toHaveClass(/is-dim/);
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(await page.evaluate(() => S.savedAlertSyncBoth)).first()).toBeVisible();
    // The words name the real button.
    expect(await page.evaluate(() => [S.savedAlertSyncBoth, S.savedAlertSyncPhone].every(t =>
      t.replace(/[\u2066-\u2069]/g, '').includes(S.routeLibraryGdriveSync.replace(/[\u2066-\u2069]/g, ''))))).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('navaid.notamAlerts'))).not.toBe('1');
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'false');
  });
}

test('saved route: the mark and the route merge each by its own time', async ({ page }) => {
  await savedBoot(page);
  const r = await page.evaluate(() => {
    const e = (savedAt, name, notify, over) => ({ id: 'x', name, savedAt, data: { waypoints: [] }, ...(notify ? { notify } : {}), ...over });
    const on = { on: true, at: '2026-12-20T00:00:00Z' }, off = { on: false, at: '2026-12-21T00:00:00Z' };
    const m = (a, b) => [mergeRouteLibraries([a], [b])[0], mergeRouteLibraries([b], [a])[0]].map(x => [x.name, x.notify && x.notify.on, !!x.deleted]);
    const marked = e('2026-12-01', 'old', on), edited = e('2026-12-05', 'new');
    return { edit: m(marked, edited), same: m(marked, e('2026-12-01', 'old')), off: m(marked, e('2026-12-01', 'old', off)),
      gone: m(marked, { id: 'x', name: 'old', savedAt: '2026-12-09', deleted: true }), kept: marked.name + !!edited.notify };
  });
  expect(r.edit).toEqual([['new', true, false], ['new', true, false]]);
  expect(r.same).toEqual([['old', true, false], ['old', true, false]]);
  expect(r.off).toEqual([['old', false, false], ['old', false, false]]);
  expect(r.gone).toEqual([['old', undefined, true], ['old', undefined, true]]);
  expect(r.kept).toBe('oldfalse');               // the inputs are left as they were
});

// A mark that came from a computer, on a phone whose alerts are off.
const syncedMark = (page) => page.evaluate(() => persistRouteLibrary(loadRouteLibrary().map((x, i) => (i ? x : { ...x, notify: { on: true, at: '2026-12-20T00:00:00Z' } }))));
test('saved route: a synced mark on a phone with alerts off is dimmed, and a press turns them on', async ({ page }) => {
  await savedBoot(page);
  await syncedMark(page);
  await page.evaluate(() => refreshRouteLibrary());
  const b = bells(page).first();
  await expect(b).toHaveAttribute('aria-pressed', 'true');
  await expect(b).toHaveClass(/is-dim/);
  await b.click();
  await expect(b).not.toHaveClass(/is-dim/);
  await expect(b).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await lastWatch(page)).on).toBe(true);
  expect((await lastWatch(page)).saved).toHaveLength(1);
});

test('saved route: a synced mark offers the alerts once, even where they were declined before', async ({ page }) => {
  await savedBoot(page);
  await syncedMark(page);
  await page.evaluate(() => { localStorage.setItem('navaid.notamAlerts', '0'); window.__asked = [];
    window.askYesNo = async (t, m) => { window.__asked.push(m); return false; };
    document.querySelectorAll('.modal-back').forEach(m => m.remove()); });
  await page.evaluate(async () => { await NavAid.notamAlerts.offerTick(); await NavAid.notamAlerts.offerTick(); });
  expect(await page.evaluate(() => window.__asked)).toEqual([await page.evaluate(() => S.savedAlertOffer)]);
  expect(await page.evaluate(() => localStorage.getItem('navaid.notamAlerts'))).toBe('0');
});

test('saved route: with instant alerts on, an older store app can mark one (the server watches it)', async ({ page }) => {
  await savedBoot(page, { version: '1.74' });
  expect(await page.evaluate(() => { NavAid.pushAlerts.registered = () => true; return NavAid.notamAlerts.savedReason(); })).toBe('');
});

// Changing the language reloads the page and reopens the window before the alerts code has loaded:
// the buttons were missing until it was closed and opened again (reported).
test('saved route: the button is there when a language change reopens the window', async ({ page }) => {
  await savedBoot(page);
  await bells(page).first().click();
  await expect(bells(page).first()).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => { const s = document.getElementById('lang-select'); s.value = 'he'; s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => document.documentElement.lang === 'he' && window.NavAid && NavAid.notamAlerts && NavAid.storeVersion);
  await expect(page.locator('.route-library-row')).toHaveCount(2);
  await expect(bells(page)).toHaveCount(2);
  await expect(bells(page).first()).toHaveText('עדכן אותי');
  await expect(bells(page).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(bells(page).first()).not.toHaveClass(/is-dim/);
});

// --- reminders 24 and 12 hours before a NOTAM starts ---------------------------------------------
const startCb = (page) => page.locator('#notam-start-cb');
const flip = (page, id, on) => page.locator(id).evaluate((el, on) => { el.checked = on; el.dispatchEvent(new Event('change')); }, on);
const startRow = (page) => startCb(page).evaluate(el => { const l = el.closest('label'); return { title: l.title, dim: l.classList.contains('navtoggle-disabled') }; });
test('start reminders: need the alerts on, then on by default; off is told to the runner and the server, and kept', async ({ page }) => {
  await savedBoot(page);
  await expect(startCb(page)).toBeDisabled();
  expect(await startRow(page)).toEqual({ dim: true, title: await page.evaluate(() => S.tbPushAlertsNeedsAlerts) });
  await flip(page, '#notam-alerts-cb', true);
  await expect(startCb(page)).toBeEnabled();
  await expect(startCb(page)).toBeChecked();
  expect(await startRow(page)).toEqual({ dim: false, title: await page.evaluate(() => S.tbNotamStartTitle) });
  await expect.poll(async () => (await lastWatch(page)).remind).toBe(true);
  await flip(page, '#notam-start-cb', false);
  await expect.poll(async () => (await lastWatch(page)).remind).toBe(false);
  expect(await page.evaluate(() => NavAid.pushAlerts.payload().remind)).toBe(false);
  await page.reload();
  await page.waitForFunction(() => window.NavAid && NavAid.notamAlerts && NavAid.storeVersion);
  expect(await page.evaluate(() => NavAid.notamAlerts.payload().remind)).toBe(false);
});

test('start reminders: dimmed with the reason in a browser and in a store app that cannot', async ({ page, browser }) => {
  await savedBoot(page, { version: '1.74' });
  await flip(page, '#notam-alerts-cb', true);
  await expect.poll(() => startRow(page)).toEqual({ dim: true, title: await page.evaluate(() => S.savedAlertNeedsApp) });
  const p2 = await (await browser.newContext()).newPage();
  await savedBoot(p2, { native: false, lang: 'he' });
  expect(await startRow(p2)).toEqual({ dim: true, title: await p2.evaluate(() => S.tbNotamAlertsAppOnly) });
  await expect(p2.locator('#notam-start-cb + span')).toHaveText('תזכורת לפני ש-NOTAM מתחיל');
  await p2.context().close();
});
