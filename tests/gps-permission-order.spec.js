// @ts-check
// First Location tap in the Android app: the notification permission (for the leg alerts) and
// the location permission (asked by the background-geolocation plugin's addWatcher) used to be
// requested at the same moment. Android shows one permission dialog at a time and drops the
// other request, so the pilot answered the notification dialog, Location failed and switched
// off, and only a SECOND tap asked for location. The location request now waits for the
// notification answer.
const { test, expect } = require('./_setup');

async function bootNative(page) {
  await page.addInitScript(() => {
    window.__log = [];
    let answer;
    window.__answerNotify = () => answer && answer({ display: 'granted' });
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        LocalNotifications: {
          requestPermissions: () => { window.__log.push('notify-ask'); return new Promise(r => { answer = r; }); },
          schedule: () => Promise.resolve(), cancel: () => Promise.resolve(),
        },
        BackgroundGeolocation: {
          addWatcher: (o) => { window.__log.push('location-ask:' + !!o.requestPermissions); return Promise.resolve('w1'); },
          removeWatcher: () => Promise.resolve(),
        },
      },
    };
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof startLiveLocation === 'function');
}

test('the location prompt waits until the notification prompt is answered', async ({ page }) => {
  await bootNative(page);
  await page.evaluate(() => startLiveLocation());
  await page.waitForTimeout(100);
  // The notification dialog is up: no second permission request on top of it.
  expect(await page.evaluate(() => window.__log)).toEqual(['notify-ask']);
  expect(await page.evaluate(() => gpsLiveOn)).toBe(true);
  await page.evaluate(() => window.__answerNotify());
  await expect.poll(() => page.evaluate(() => window.__log)).toEqual(['notify-ask', 'location-ask:true']);
  await expect.poll(() => page.evaluate(() => gpsLiveWatchId && gpsLiveWatchId.native)).toBe('w1');
});

test('Location switched off while the notification prompt is up: no watcher is started later', async ({ page }) => {
  await bootNative(page);
  await page.evaluate(() => startLiveLocation());
  await page.waitForTimeout(50);
  await page.evaluate(() => stopLiveLocation());
  await page.evaluate(() => window.__answerNotify());
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.__log)).toEqual(['notify-ask']);
});

test('notification already answered (a later session): location starts at once', async ({ page }) => {
  await bootNative(page);
  await page.evaluate(() => { startLiveLocation(); window.__answerNotify(); });
  await expect.poll(() => page.evaluate(() => window.__log.length)).toBe(2);
  await page.evaluate(() => { stopLiveLocation(); window.__log.length = 0; startLiveLocation(); });
  expect(await page.evaluate(() => window.__log)).toEqual(['location-ask:true']);
});
