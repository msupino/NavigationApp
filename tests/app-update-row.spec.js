// @ts-check
// The installed app's App version row (ui.js appUpdate, ota.js status/downloadNow). Automatic
// updates are Wi-Fi only, so a phone that is never on Wi-Fi never updated; this row takes one
// now, on mobile data too, after asking -- and says "Up to date" when there is nothing to take.
const { test, expect } = require('./_setup');

const MANIFEST = { version: '1.0-abcdef1', url: 'https://navaid.supino.org/ota/navaid-1.0-abcdef1.zip', checksum: 'a'.repeat(64), bytes: 27 * 1048576 };

async function boot(page, o) {
  await page.addInitScript((o) => {
    window.__navaidEmbedded = true;
    window.__ota = { downloads: 0, next: null, asked: 0, listeners: {} };
    const updater = {
      notifyAppReady: async () => {},
      current: async () => ({ bundle: { id: 'builtin', version: 'builtin' } }),
      getNextBundle: async () => window.__ota.next,
      download: async (a) => {
        window.__ota.downloads++;
        // Report progress the way the plugin does, then finish when the test says so.
        for (const p of [10, 45]) (window.__ota.listeners.download || []).forEach(fn => fn({ percent: p }));
        await new Promise(r => { window.__ota.finish = r; });
        return { id: 'dl', version: a.version };
      },
      addListener: async (name, fn) => {
        (window.__ota.listeners[name] = window.__ota.listeners[name] || []).push(fn);
        return { remove: async () => { window.__ota.listeners[name] = (window.__ota.listeners[name] || []).filter(f => f !== fn); } };
      },
      setMultiDelay: async () => {},
      next: async (a) => { window.__ota.next = { id: a.id, version: o.manifest.version }; },
      cancelDelay: async () => {},
      reload: async () => {}, set: async () => {},
    };
    window.Capacitor = {
      isNativePlatform: () => true, getPlatform: () => 'android',
      Plugins: {
        CapacitorUpdater: updater,
        CapacitorHttp: { get: async () => ({ status: 200, data: o.manifest }) },
        Network: { getStatus: async () => ({ connected: true, connectionType: o.network }) },
      },
    };
  }, o);
  // A phone: the row lives in the menu sheet (the desktop menubar has no installed app to update).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.appUpdate && NavAid.ota && NavAid.ota.status);
  await page.evaluate((v) => { if (v) NavAid.version = v; }, o.running);
  await page.getByRole('button', { name: 'Menu', exact: true }).last().click();
  await page.evaluate(() => NavAid.appUpdate.refresh());
  const row = page.locator('#app-update');
  await row.scrollIntoViewIfNeeded();
  return row;
}

// A delta that changes only a script says its own size, in tenths below a megabyte, in the row and
// in the mobile-data question -- not the full 27 MB (reported as 38 MB on every update).
test('a small delta update says its own size, not the full bundle', async ({ page }) => {
  const h = (t) => require('crypto').createHash('sha256').update(t).digest('hex');
  await page.route('**/bundle-manifest.json', r => r.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ hashes: { 'img/chart.png': h('chart'), 'app/ui.js': h('old') } }) }));
  const manifest = Object.assign({}, MANIFEST, { files: [
    { file_name: 'img/chart.png', file_hash: h('chart'), download_url: 'x', size: 26 * 1048576 },
    { file_name: 'app/ui.js', file_hash: h('new'), download_url: 'y', size: 200 * 1024 },
  ] });
  const row = await boot(page, { manifest, network: 'cellular', running: '1.0-0000000' });
  await expect(row).toContainText(/Update available · \u2066?0\.2 MB/);
  await row.locator('.app-update-btn').click();
  await expect(page.locator('.follow-me-ask-modal')).toContainText(/0\.2 MB\u2069? of mobile data/);
});

test('already on the latest build: Up to date, and a check, not a download', async ({ page }) => {
  // The APK's own stamp has 8 characters of the commit, the deploy's 7: the same build.
  const row = await boot(page, { manifest: MANIFEST, network: 'cellular', running: '1.0-abcdef12' });
  await expect(row).toContainText('Up to date');
  await expect(row.locator('.app-update-btn')).toHaveText('Check again');
  expect(await page.evaluate(() => NavAid.ota.checkForUpdate({ force: true }).then(r => r.reason))).toBe('already running it');
  expect(await page.evaluate(() => window.__ota.downloads)).toBe(0);
});

test('an update on mobile data is downloaded now, after asking, and waits for the next start', async ({ page }) => {
  const dialogs = [];
  page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  const row = await boot(page, { manifest: MANIFEST, network: 'cellular', running: '1.0-0000000' });
  await expect(row).toContainText(/Update available · \u2066?27 MB/);
  await row.locator('.app-update-btn').click();
  const ask = page.locator('.follow-me-ask-modal');
  await expect(ask).toContainText(/27 MB\u2069? of mobile data/);
  await ask.getByRole('button', { name: 'Download now' }).click();
  // Progress while it downloads: the plugin's percent, and a bar.
  await expect(row).toContainText('Downloading… 45%');
  // (State, not on-screen visibility: the menu sheet it sits in is not always open in CI.)
  await expect(row.locator('.app-update-progress')).not.toHaveAttribute('hidden', '');
  expect(await row.locator('.app-update-progress').evaluate(b => b.value)).toBe(45);
  await page.evaluate(() => window.__ota.finish());
  await expect(row).toContainText('installs the next time NavAid starts');
  // Asked once, and the menu is still there: its row offers the restart, no second question
  // over the map (reported).
  await expect(page.locator('#deck-sheet')).toBeVisible();
  await expect(row.locator('.app-update-btn')).toHaveText('Restart now');
  await expect(page.locator('.follow-me-ask-modal')).toHaveCount(0);
  await expect(row.locator('.app-update-progress')).toHaveAttribute('hidden', '');
  expect(await page.evaluate(() => (window.__ota.listeners.download || []).length)).toBe(0);   // listener removed
  expect(await page.evaluate(() => window.__ota.downloads)).toBe(1);
  expect(dialogs).toEqual([]);                       // asked in the app, never window.confirm
});

test('declining on mobile data downloads nothing', async ({ page }) => {
  const row = await boot(page, { manifest: MANIFEST, network: 'cellular', running: '1.0-0000000' });
  await row.locator('.app-update-btn').click();
  await page.locator('.follow-me-ask-modal').getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toContainText('Update available');
  expect(await page.evaluate(() => window.__ota.downloads)).toBe(0);
});

test('on Wi-Fi it downloads without asking', async ({ page }) => {
  const row = await boot(page, { manifest: MANIFEST, network: 'wifi', running: '1.0-0000000' });
  await row.locator('.app-update-btn').click();
  await page.waitForFunction(() => typeof window.__ota.finish === 'function');
  await page.evaluate(() => window.__ota.finish());
  await expect(row).toContainText('installs the next time');
  // No question at all: the row the pilot is looking at offers the restart.
  await expect(row.locator('.app-update-btn')).toHaveText('Restart now');
  await expect(page.locator('.follow-me-ask-modal')).toHaveCount(0);
});

// The menu put away while it downloaded: the row is out of sight, so the restart is asked for.
test('a download that finishes with the menu closed offers the restart in a question', async ({ page }) => {
  const row = await boot(page, { manifest: MANIFEST, network: 'cellular', running: '1.0-0000000' });
  await row.locator('.app-update-btn').click();
  await page.locator('.follow-me-ask-modal').getByRole('button', { name: 'Download now' }).click();
  await page.waitForFunction(() => typeof window.__ota.finish === 'function');
  await page.locator('.deck-sheet-close').click();
  await expect(row).not.toBeInViewport();
  await page.evaluate(() => window.__ota.finish());
  const ask = page.locator('.follow-me-ask-modal');
  await expect(ask).toHaveCount(1);
  await expect(ask.locator('.follow-me-ask-ok')).toHaveText('Restart now');
});

// Reported: "when the APK downloads in the background because Wi-Fi is on, it is not shown by
// the download progress, and it still lets me trigger the download". The automatic download
// now shows in the row like one asked for, and a second request joins it instead of
// fetching the same bundle again.
test('the automatic Wi-Fi download shows its progress, and Download does not start another', async ({ page }) => {
  const row = await boot(page, { manifest: MANIFEST, network: 'wifi', running: '1.0-0000000' });
  await expect(row.locator('.app-update-btn')).toHaveText('Download now');
  // What ota.js does by itself on Wi-Fi.
  await page.evaluate(() => { window.__auto = NavAid.ota.checkForUpdate(); });
  await expect(row).toContainText('Downloading… 45%');
  // Nothing to press meanwhile: still there (never hide a button), dimmed with what it is doing.
  await expect(row.locator('.app-update-btn')).toBeVisible();
  await expect(row.locator('.app-update-btn')).toHaveAttribute('aria-disabled', 'true');
  expect(await row.locator('.app-update-progress').evaluate(b => b.value)).toBe(45);
  expect(await page.evaluate(() => NavAid.ota.status().then(s => s.state))).toBe('downloading');
  // Asked for again while it runs (a button press, another automatic look): it joins.
  await page.evaluate(() => { window.__again = NavAid.ota.downloadNow({}); });
  await page.evaluate(() => window.__ota.finish());
  const [a, b] = await page.evaluate(() => Promise.all([window.__auto, window.__again]));
  expect(a.updated).toBe(true);
  expect(b.updated).toBe(true);
  expect(await page.evaluate(() => window.__ota.downloads)).toBe(1);
  await expect(row).toContainText('installs the next time NavAid starts');
  await expect(row.locator('.app-update-progress')).toHaveAttribute('hidden', '');
});

// Review: the one-download guard came after several awaits, so two checks started together
// (the one at start and Wi-Fi coming back) both got past them and both downloaded.
test('two checks started together download once', async ({ page }) => {
  await boot(page, { manifest: MANIFEST, network: 'wifi', running: '1.0-0000000' });
  await page.evaluate(() => { window.__a = NavAid.ota.checkForUpdate(); window.__b = NavAid.ota.checkForUpdate(); });
  await page.waitForFunction(() => typeof window.__ota.finish === 'function');
  await page.evaluate(() => window.__ota.finish());
  const [a, b] = await page.evaluate(() => Promise.all([window.__a, window.__b]));
  expect(a.updated).toBe(true);
  expect(b.updated).toBe(true);
  expect(await page.evaluate(() => window.__ota.downloads)).toBe(1);
});

test('the web app has no such row', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.appUpdate);
  await page.evaluate(() => NavAid.appUpdate.refresh());
  await expect(page.locator('#app-update')).toBeHidden();
});

test('an update already downloaded and waiting is not downloaded again', async ({ page }) => {
  const row = await boot(page, { manifest: MANIFEST, network: 'wifi', running: '1.0-0000000' });
  await page.evaluate((v) => { window.__ota.next = { id: 'dl', version: v }; }, MANIFEST.version);
  const r = await page.evaluate(() => NavAid.ota.downloadNow({}));
  expect(r.reason).toBe('already downloaded');
  expect(await page.evaluate(() => window.__ota.downloads)).toBe(0);
  await page.evaluate(() => NavAid.appUpdate.refresh());
  await expect(row).toContainText('installs the next time');
});

// The row says why the automatic download has not happened, instead of leaving it to silence.
test('says it is waiting for Wi-Fi, and that a downloaded update waits for the position to stop', async ({ page }) => {
  const row = await boot(page, { manifest: MANIFEST, network: 'cellular', running: '1.0-0000000' });
  await expect(row).toContainText('downloads by itself on Wi-Fi');
  await expect(row.locator('.app-update-btn')).toHaveText('Download now');
  // Downloaded, with Location on: the restart question waits, and the row says so.
  await page.evaluate(() => { window.__ota.next = { id: 'dl', version: '1.0-abcdef1', status: 'pending' };
    new Function('gpsLiveOn = true; gpsFollow = false')(); });
  await page.evaluate(() => NavAid.appUpdate.refresh());
  await expect(row).toContainText('waits until your position stops showing');
});

// Reported: "גרסת אפליקציה is wrong, it's build number or something similar". The row called the web
// build's id the app's version; the version is the store's, and an update changes only the build.
test('the row tells the store version and the build apart', async ({ page }) => {
  const row = await boot(page, { manifest: MANIFEST, network: 'wifi', running: '1.0-849107e' });
  const small = async () => (await row.locator('small').textContent() || '').replace(/[⁦-⁩]/g, '');
  expect(await small()).toBe('Build 849107e');              // an app that cannot say its version
  await page.evaluate(async () => {
    window.Capacitor.Plugins.App = Object.assign({ addListener: async () => ({ remove() {} }) }, { getInfo: async () => ({ version: '1.66', build: '66' }) });
    await NavAid.showNativeAppVersion();
    await NavAid.appUpdate.refresh();
  });
  expect(await small()).toBe('Version 1.66 · build 849107e');
  // Once: the old line above it is for where there is no such row.
  await expect(page.locator('#app-version')).toBeHidden();
  await page.evaluate(() => { document.getElementById('app-update').hidden = true; });
  await expect(page.locator('#app-version')).toBeVisible();
});
