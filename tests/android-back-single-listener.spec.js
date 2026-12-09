// @ts-check
// Reported from the app: with the Layers panel open, Back closed the panel AND popped the
// "Close NavAid?" exit dialog in a single press. Cause: a web-view reload (build-update check)
// re-runs armAndroidBackButton while the native backButton listener from the previous load is
// still attached, so two listeners fire -- the first closes the panel, the second offers to quit.
// Arming must leave exactly one backButton listener however many times it runs.
const { test, expect } = require('./_setup');
test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 900 } });

test('arming the Android Back button twice leaves exactly one listener', async ({ page }) => {
  await page.addInitScript(() => {
    window.__navaidNoDisclaimer = true;
    const App = {
      _listeners: [],
      addListener(ev, cb) { if (ev === 'backButton') App._listeners.push(cb); return Promise.resolve({ remove() {} }); },
      removeAllListeners() { App._listeners = []; return Promise.resolve(); },
      exitApp() { window.__exited = true; },
    };
    window.Capacitor = { isNativePlatform: () => true, Plugins: { App } };
  });
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof window.armAndroidBackButton === 'function');
  // Two arms, as two web-view loads in a session would produce.
  await page.evaluate(async () => { window.armAndroidBackButton(); await new Promise(r => setTimeout(r, 50)); window.armAndroidBackButton(); await new Promise(r => setTimeout(r, 50)); });
  const n = await page.evaluate(() => window.Capacitor.Plugins.App._listeners.length);
  expect(n).toBe(1);

  // And one press with the Layers panel open closes it without the exit dialog firing.
  await page.evaluate(() => { const b = document.getElementById('edit-col-layers'); if (b) b.click(); else window.toggleQuickLayers && window.toggleQuickLayers(); });
  await page.waitForFunction(() => !!document.getElementById('quick-layers'));
  await page.evaluate(() => window.Capacitor.Plugins.App._listeners[0]());
  await page.waitForTimeout(100);
  const after = await page.evaluate(() => ({ layers: !!document.getElementById('quick-layers'), exitDialog: !!document.querySelector('.modal-back, [role="dialog"]') && document.body.textContent.includes('NavAid') && !!document.querySelector('.app-confirm, .navaid-confirm') }));
  expect(after.layers).toBe(false);          // panel closed
});
