// @ts-check
// Installed from Google Play, a newer build is offered IN THE APP through Play's flexible update
// flow: Play downloads it in the background, then NavAid asks to restart onto it -- once per
// available version, and never while a position is live. Sideloaded APKs keep the GitHub check
// (that is play-inapp-update's sibling, ota-restart-prompt.spec.js).
const { test, expect } = require('./_setup');

const boot = (page) => page.goto('?lang=en&nogist');

// Stub the @capawesome/capacitor-app-update plugin and the install source. `info` is what
// getAppUpdateInfo() returns; `installer` is who installed the app. Records each plugin call.
const stub = (page, info, installer) => page.evaluate(([info, installer]) => {
  window.__play = { calls: [], info, startCode: 0 };
  window.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      InstallSource: { get: async () => ({ installer }) },
      AppUpdate: {
        getAppUpdateInfo: async () => window.__play.info,
        startFlexibleUpdate: async () => { window.__play.calls.push('start'); return { code: window.__play.startCode }; },
        completeFlexibleUpdate: async () => { window.__play.calls.push('complete'); },
      },
    },
  };
  try { localStorage.removeItem('navaid.playUpdateAskedVersion'); } catch (e) {}
}, [info, installer]);

const PLAY = 'com.android.vending';
const question = (page) => page.locator('.follow-me-ask-modal');
const available = { updateAvailability: 2, flexibleUpdateAllowed: true, availableVersionCode: '31' };

test('an available update downloads via Play, then offers a restart that completes it', async ({ page }) => {
  await boot(page);
  await stub(page, available, PLAY);
  const p = page.evaluate(() => NavAid.ota.checkForPlayUpdate());
  // Play's flow runs first (background download); only then the restart prompt.
  await expect(question(page)).toContainText('downloaded');
  expect(await page.evaluate(() => window.__play.calls)).toEqual(['start']);
  await expect(page.locator('.follow-me-ask-cancel')).toHaveText('Later');
  await page.locator('.follow-me-ask-ok').click();
  const r = await p;
  expect(r.accepted).toBe(true);
  expect(await page.evaluate(() => window.__play.calls)).toEqual(['start', 'complete']);
});

test('Later leaves it uninstalled, and the same version is not offered again', async ({ page }) => {
  await boot(page);
  await stub(page, available, PLAY);
  const p = page.evaluate(() => NavAid.ota.checkForPlayUpdate());
  await expect(question(page)).toBeVisible();
  await page.locator('.follow-me-ask-cancel').click();
  const r = await p;
  expect(r.accepted).toBe(false);
  expect(await page.evaluate(() => window.__play.calls)).toEqual(['start']);   // no complete
  // Asked once already: the same version does not download or prompt again.
  const again = await page.evaluate(() => NavAid.ota.checkForPlayUpdate());
  expect(again.reason).toBe('asked already');
  await expect(question(page)).toHaveCount(0);
});

test('sideloaded (not Google Play): the in-app update path does nothing', async ({ page }) => {
  await boot(page);
  await stub(page, available, 'com.google.android.packageinstaller');
  const r = await page.evaluate(() => NavAid.ota.checkForPlayUpdate());
  expect(r.reason).toBe('not Google Play');
  expect(await page.evaluate(() => window.__play.calls)).toEqual([]);
  await expect(question(page)).toHaveCount(0);
});

test('no update available: nothing is offered', async ({ page }) => {
  await boot(page);
  await stub(page, { updateAvailability: 1, flexibleUpdateAllowed: true }, PLAY);
  const r = await page.evaluate(() => NavAid.ota.checkForPlayUpdate());
  expect(r.reason).toBe('up to date');
  expect(await page.evaluate(() => window.__play.calls)).toEqual([]);
});

test('flexible update not allowed: not offered (no download started)', async ({ page }) => {
  await boot(page);
  await stub(page, { updateAvailability: 2, flexibleUpdateAllowed: false, availableVersionCode: '31' }, PLAY);
  const r = await page.evaluate(() => NavAid.ota.checkForPlayUpdate());
  expect(r.reason).toBe('flexible not allowed');
  expect(await page.evaluate(() => window.__play.calls)).toEqual([]);
});

test('turned off by the gist (featurePlayInAppUpdate false): skipped', async ({ page }) => {
  await boot(page);
  await stub(page, available, PLAY);
  const r = await page.evaluate(() => {
    window.tune = (k) => (k === 'featurePlayInAppUpdate' ? false : undefined);
    return NavAid.ota.checkForPlayUpdate();
  });
  expect(r.reason).toBe('disabled');
  expect(await page.evaluate(() => window.__play.calls)).toEqual([]);
});

test('not asked while a position is live; the download waits until it stops', async ({ page }) => {
  await boot(page);
  await stub(page, available, PLAY);
  await page.evaluate(() => { new Function('gpsLiveOn = true')(); window.__p = NavAid.ota.checkForPlayUpdate({ pollMs: 100 }); });
  await page.waitForTimeout(400);
  // In the air: Play's flow must not run and nothing is shown.
  expect(await page.evaluate(() => window.__play.calls)).toEqual([]);
  await expect(question(page)).toHaveCount(0);
  await page.evaluate(() => { new Function('gpsLiveOn = false')(); });
  await expect(question(page)).toHaveCount(1);
  await page.locator('.follow-me-ask-cancel').click();
});

// Reported: "if there is a new play store version, it still downloads and offers to restart app". The
// over-the-air update was looked for first, and Play only when there was none: two downloads and two
// restarts, the first for nothing.
const both = async (page, info, installer) => {
  await stub(page, info, installer);
  await page.evaluate(() => {
    window.__navaidEmbedded = true; window.__ota = [];
    setTune('featureOtaQuietReload', false);   // the question is what these look at (ota-quiet-reload.spec.js has the other way)
    try { localStorage.removeItem('navaid.otaAskedVersion'); } catch (e) { /* */ }
    const P = window.Capacitor.Plugins;
    P.Network = { getStatus: async () => ({ connected: true, connectionType: 'wifi' }) };
    P.CapacitorHttp = { get: async () => ({ status: 200, data: { version: '1.0-abcdef0', url: 'https://navaid.supino.org/ota/x.zip', checksum: 'c' } }) };
    P.CapacitorUpdater = {
      current: async () => ({ bundle: { id: 'builtin', version: 'builtin' } }), getNextBundle: async () => null,
      download: async () => { window.__ota.push('download'); return { id: 'b1', version: '1.0-abcdef0' }; },
      setMultiDelay: async () => {}, next: async () => { window.__ota.push('next'); },
    };
  });
};
const auto = (page) => page.evaluate(() => NavAid.ota.autoCheck({ plugin: window.Capacitor.Plugins.CapacitorUpdater, apkToo: true, pollMs: 100 }));
const ota = (page) => page.evaluate(() => window.__ota);

test('a newer version on Play: only that one is downloaded, and one restart is offered', async ({ page }) => {
  await boot(page);
  await both(page, available, PLAY);
  const p = auto(page);
  await expect(question(page)).toContainText('Google Play');
  await page.locator('.follow-me-ask-ok').click();
  await p;
  expect(await page.evaluate(() => window.__play.calls)).toEqual(['start', 'complete']);
  expect(await ota(page)).toEqual([]);
  await expect(question(page)).toHaveCount(0);
});

test('Play is still fetching it: nothing else is downloaded', async ({ page }) => {
  await boot(page);
  await both(page, { updateAvailability: 3, installStatus: 2, availableVersionCode: '31', flexibleUpdateAllowed: true }, PLAY);
  await auto(page);
  expect(await ota(page)).toEqual([]);
  await expect(question(page)).toHaveCount(0);
});

for (const [name, info, code] of /** @type {Array<[string, any, number]>} */ ([
  ['declined in Play\'s own sheet', available, 1],
  ['fetched before and left for later', { updateAvailability: 3, installStatus: 11, availableVersionCode: '31', flexibleUpdateAllowed: true }, 0],
])) {
  test(`Play's version ${name}: the web app is still updated, for the next start, with no question`, async ({ page }) => {
    await boot(page);
    await both(page, info, PLAY);
    await page.evaluate((c) => { window.__play.startCode = c; }, code);
    await auto(page);
    expect(await ota(page)).toEqual(['download', 'next']);
    await expect(question(page)).toHaveCount(0);
  });
}

test('nothing newer on Play: the over-the-air update is offered as before', async ({ page }) => {
  await boot(page);
  await both(page, { updateAvailability: 1 }, PLAY);
  const p = auto(page);
  await expect(question(page)).toBeVisible();
  await page.locator('.follow-me-ask-cancel').click();
  await p;
  expect(await ota(page)).toEqual(['download', 'next']);
});

test('not from Google Play: Play is not asked, the over-the-air update comes first', async ({ page }) => {
  await boot(page);
  await both(page, available, 'com.google.android.packageinstaller');
  const p = auto(page);
  await expect(question(page)).toBeVisible();
  await page.locator('.follow-me-ask-cancel').click();
  await p;
  expect(await page.evaluate(() => window.__play.calls)).toEqual([]);
  expect(await ota(page)).toEqual(['download', 'next']);
});
