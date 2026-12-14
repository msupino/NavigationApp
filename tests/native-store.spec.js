// @ts-check
// native-store.js: the installed app keeps a native copy (Preferences) of every navaid.* key, so
// iOS clearing the web view's storage does not empty the app. A wiped storage is put back once;
// Clear store forgets the copy too. The Preferences plugin here is an in-memory stand-in.
const { test, expect } = require('./_setup');

async function boot(page, { native = true, prefs = {}, local = {} } = {}) {
  await page.addInitScript(({ native, prefs, local }) => {
    // Survives the reload a restore does: the stand-in's store is in sessionStorage.
    if (!sessionStorage.getItem('__prefsInit')) {
      sessionStorage.setItem('__prefsInit', '1');
      sessionStorage.setItem('__prefs', JSON.stringify(prefs));
      for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
    }
    const store = () => JSON.parse(sessionStorage.getItem('__prefs') || '{}');
    const put = (o) => sessionStorage.setItem('__prefs', JSON.stringify(o));
    const Preferences = {
      async get({ key }) { const s = store(); return { value: key in s ? s[key] : null }; },
      async set({ key, value }) { const s = store(); s[key] = value; put(s); },
      async remove({ key }) { const s = store(); delete s[key]; put(s); },
    };
    window.Capacitor = { isNativePlatform: () => native, getPlatform: () => (native ? 'ios' : 'web'), Plugins: native ? { Preferences } : {} };
  }, { native, prefs, local });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAidNativeStore && typeof draw === 'function');
  await page.evaluate(() => NavAidNativeStore.started);
}
const snapshot = (page) => page.evaluate(() => {
  const s = JSON.parse(sessionStorage.getItem('__prefs') || '{}');
  return s['navaid.nativeSnapshot'] ? JSON.parse(s['navaid.nativeSnapshot']) : null;
});

test('the app keeps a native copy of every navaid.* key, and updates it on a change', async ({ page }) => {
  await boot(page, { local: { 'navaid.aircraft': 'C172', 'navaid.theme': 'dark', 'other.key': 'x' } });
  let snap = await snapshot(page);
  expect(snap.v).toBe(1);
  expect(snap.values['navaid.aircraft']).toBe('C172');
  expect(snap.values['navaid.theme']).toBe('dark');
  expect(snap.values['other.key']).toBeUndefined();
  expect(snap.values['navaid.nativeStore']).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem('navaid.nativeStore'))).toBe('1');
  await page.evaluate(async () => { localStorage.setItem('navaid.aircraft', 'PA28'); await NavAidNativeStore.save(); });
  snap = await snapshot(page);
  expect(snap.values['navaid.aircraft']).toBe('PA28');
});

test('a wiped web storage is put back from the native copy, once', async ({ page }) => {
  const values = { 'navaid.aircraft': 'C172', 'navaid.routeLibrary': '[{"name":"North"}]', 'navaid.theme': 'dark' };
  await boot(page, { prefs: { 'navaid.nativeSnapshot': JSON.stringify({ v: 1, at: 1, values }) } });
  // The restore reloads; after it the marker is set and the values are back.
  await page.waitForFunction(() => localStorage.getItem('navaid.nativeStore') === '1' && localStorage.getItem('navaid.aircraft') === 'C172');
  expect(await page.evaluate(() => localStorage.getItem('navaid.routeLibrary'))).toBe('[{"name":"North"}]');
  expect(await page.evaluate(() => document.body.classList.contains('theme-dark'))).toBe(true);
});

test('storage that still has its marker is never overwritten by the copy', async ({ page }) => {
  await boot(page, {
    prefs: { 'navaid.nativeSnapshot': JSON.stringify({ v: 1, at: 1, values: { 'navaid.aircraft': 'OLD' } }) },
    local: { 'navaid.nativeStore': '1', 'navaid.aircraft': 'NEW' },
  });
  expect(await page.evaluate(() => localStorage.getItem('navaid.aircraft'))).toBe('NEW');
  expect((await snapshot(page)).values['navaid.aircraft']).toBe('NEW');
});

test('Clear store forgets the native copy, so the wipe stays', async ({ page }) => {
  await boot(page, { local: { 'navaid.aircraft': 'C172' } });
  expect(await snapshot(page)).not.toBeNull();
  await page.evaluate(() => { window.appConfirm = async () => true; });
  await page.evaluate(() => { navClearLocalStore(); });
  await page.waitForFunction(() => window.NavAidNativeStore && typeof draw === 'function');
  await page.evaluate(() => NavAidNativeStore.started);
  expect(await page.evaluate(() => localStorage.getItem('navaid.aircraft'))).toBeNull();
  const snap = await snapshot(page);
  expect(snap === null || snap.values['navaid.aircraft'] === undefined).toBe(true);
});

test('the web build keeps no copy and never reloads', async ({ page }) => {
  await boot(page, { native: false, local: { 'navaid.aircraft': 'C172' } });
  expect(await page.evaluate(() => NavAidNativeStore.started)).toBe('none');
  expect(await page.evaluate(() => localStorage.getItem('navaid.nativeStore'))).toBeNull();
});
