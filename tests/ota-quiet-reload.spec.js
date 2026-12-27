// @ts-check
// Asked: "can the app on mobiles load new code without restart?". A downloaded web update goes in,
// without a question, when the pilot comes back to the app after being away a while -- never while
// a position is live, a window is open, or the return itself brought something to do.
const { test, expect } = require('./_setup');

const MIN = 60000;
async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.ota && typeof undoStack !== 'undefined' && typeof persist === 'function');
  await page.evaluate(() => {
    window.__ota = { current: { id: 'running', version: '1.0-old' }, pending: { id: 'b2', version: '1.0-new' }, reloads: 0 };
    window.__navaidEmbedded = true;
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { CapacitorUpdater: {
      current: async () => ({ bundle: window.__ota.current }), getNextBundle: async () => window.__ota.pending,
      cancelDelay: async () => {}, set: async () => {},
      reload: async () => { window.__ota.reloads++; const q = window.__ota.pending; if (q) { window.__ota.current = q; window.__ota.pending = null; } },
    } } };
    localStorage.removeItem('navaid.otaInstalling');
  });
}
const back = (page, ms) => page.evaluate((m) => NavAid.ota.reloadOnReturn(m, { settleMs: 50 }), ms);
const reloads = (page) => page.evaluate(() => window.__ota.reloads);

test('back after ten minutes: the update goes in, with no question', async ({ page }) => {
  await boot(page);
  expect((await back(page, 9 * MIN)).reason).toBe('not away long enough');
  expect(await reloads(page)).toBe(0);
  expect((await back(page, 10 * MIN)).installed).toBe(true);
  expect(await reloads(page)).toBe(1);
  await expect(page.locator('.follow-me-ask-modal')).toHaveCount(0);
});

for (const [name, setup, reason] of /** @type {Array<[string, string, string]>} */ ([
  ['the position is live', 'gpsLiveOn = true', 'position live'],
  ['a recording runs', 'gpsRecording = true', 'position live'],
  ['a window is open', "const d = document.createElement('div'); d.className = 'modal-back'; document.body.append(d)", 'a window is open'],
  ['the flight plan is open', 'fpOpen = true', 'a window is open'],
  ['an export runs', 'NavAid.exporting = true', 'exporting'],
  ['someone is being followed', "document.body.classList.add('follow-me-viewing')", 'following an aircraft'],
  ['a field is being typed in', "const i = document.createElement('input'); document.body.append(i); i.focus()", 'typing'],
])) {
  test(`not while ${name}`, async ({ page }) => {
    await boot(page);
    await page.evaluate((s) => { new Function(s)(); }, setup);
    expect((await back(page, 60 * MIN)).reason).toBe(reason);
    expect(await reloads(page)).toBe(0);
  });
}

test('switched off in the gist: it does not', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => setTune('featureOtaQuietReload', false));
  expect((await back(page, 60 * MIN)).reason).toBe('off');
  expect(await reloads(page)).toBe(0);
});

test('a downloaded update asks nothing by itself; switched off, it asks as before', async ({ page }) => {
  await boot(page);
  const auto = () => page.evaluate(() => NavAid.ota.autoCheck({ plugin: Object.assign({}, window.Capacitor.Plugins.CapacitorUpdater), installer: '', pollMs: 50 }));
  await page.evaluate(() => {
    const P = window.Capacitor.Plugins;
    P.Network = { getStatus: async () => ({ connected: true, connectionType: 'wifi' }) };
    P.CapacitorHttp = { get: async () => ({ status: 200, data: { version: '1.0-new', url: 'https://navaid.supino.org/ota/x.zip', checksum: 'c' } }) };
    localStorage.removeItem('navaid.otaAskedVersion');
  });
  const r = await auto();
  expect(r.web.pending || r.web.updated).toBeTruthy();
  await expect(page.locator('.follow-me-ask-modal')).toHaveCount(0);
  await page.evaluate(() => setTune('featureOtaQuietReload', false));
  const p = auto();
  await expect(page.locator('.follow-me-ask-modal')).toBeVisible();
  await page.locator('.follow-me-ask-cancel').click();
  await p;
});

// The real wiring: the app's own listeners, a hidden page, and a real reload.
async function wired(page) {
  await page.addInitScript(() => {
    let hidden = false; window.__open = [];
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
    const real = Date.now.bind(Date); let skew = 0; Date.now = () => real() + skew;
    window.__away = (min) => { hidden = true; document.dispatchEvent(new Event('visibilitychange')); skew += min * 60000; hidden = false; document.dispatchEvent(new Event('visibilitychange')); };
    window.__navaidEmbedded = true;
    const done = () => sessionStorage.getItem('t.done') === '1';
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {
      App: { addListener: (k, f) => { if (k === 'appUrlOpen') window.__open.push(f); return Promise.resolve({ remove() {} }); }, getLaunchUrl: async () => null },
      CapacitorUpdater: {
        current: async () => ({ bundle: done() ? { id: 'b2', version: '1.0-new' } : { id: 'running', version: '1.0-old' } }),
        getNextBundle: async () => (window.__pending && !done() ? { id: 'b2', version: '1.0-new' } : null),
        notifyAppReady: async () => ({}), cancelDelay: async () => {}, set: async () => {},
        reload: async () => { sessionStorage.setItem('t.done', '1'); location.reload(); },
      } } };
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.ota && typeof undoStack !== 'undefined' && window.map);
  await page.waitForFunction(() => !document.getElementById('boot-loading'));
  await page.waitForTimeout(400);
  if (await page.locator('.disclaimer-accept').count()) await page.locator('.disclaimer-accept').click();
  await page.waitForFunction(() => NavAid.disclaimerDone);
  await page.evaluate(() => { window.__pending = true; });
}
const done = (page) => page.evaluate(() => sessionStorage.getItem('t.done'));

test('the route, the view and the undo steps are there after it', async ({ page }) => {
  await wired(page);
  await page.evaluate(() => {
    const put = (list) => { state.waypoints = list; syncLegs(); draw(); persist(); };
    const A = { lat: 32.18, lng: 34.83, name: 'LLHZ' }, B = { lat: 32.78, lng: 35.02, name: 'LLHA' }, C = { lat: 32.5, lng: 34.95, name: 'MID' };
    put([A, B]); put([A, C, B]);
    map.setView([32.41, 34.97], 12, { animate: false });
  });
  await page.waitForTimeout(900);
  const read = () => page.evaluate(() => ({ names: state.waypoints.map((w) => w.name), lat: +map.getCenter().lat.toFixed(2), lng: +map.getCenter().lng.toFixed(2), zoom: map.getZoom() }));
  const before = await read();
  const steps = await page.evaluate(() => undoStack.length);
  expect(steps).toBeGreaterThan(0);
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => { window.__away(11); })]);
  await page.waitForFunction(() => typeof undoStack !== 'undefined' && state.waypoints.length === 3 && window.map);
  await page.waitForTimeout(1500);
  expect(await done(page)).toBe('1');
  expect(await read()).toEqual(before);
  expect(await page.evaluate(() => sessionStorage.getItem('navaid.quietReload'))).toBeNull();
  // Opening a route can add a step or two of its own (the point snapped to its place, the legs' altitudes,
  // together or apart as the data files arrive; it does at any start), so: at least those, and
  // going back reaches the route as it was before the last edit.
  expect(await page.evaluate(() => undoStack.length)).toBeGreaterThanOrEqual(steps);
  await page.evaluate((own) => { while (undoStack.length >= own && state.waypoints.length === 3) undo(); }, steps);
  expect((await read()).names).toEqual(['LLHZ', 'LLHA']);
});

test('a tap, or a file opened from another app, on the way back: not then', async ({ page }) => {
  await wired(page);
  await page.evaluate(() => { window.__away(11); document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  await page.waitForTimeout(1500);
  expect(await done(page)).toBeNull();
  await page.evaluate(() => { window.__away(11); window.__open.forEach((f) => f({ url: '' })); });
  await page.waitForTimeout(1500);
  expect(await done(page)).toBeNull();
});

test('the safety notice is not shown again by it; at a real start it is', async ({ page }) => {
  await page.addInitScript(() => { window.__navaidNoDisclaimer = false; });
  await wired(page);
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => { window.__away(11); })]);
  await page.waitForFunction(() => window.NavAid && NavAid.disclaimerDone);
  expect(await done(page)).toBe('1');
  await expect(page.locator('.disclaimer-back')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.disclaimer-back')).toBeVisible({ timeout: 12000 });
});
