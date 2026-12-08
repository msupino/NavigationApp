// NavAid embeds ATC-IL's own radio page where the gist turns it on (featureAtcIlEmbed, off by
// default) -- in the apps only, and without sending a referrer (asked: "show it on app only,
// without http referrer"). Tests stub the remote page and never request audio.
const { test, expect } = require('./_setup');

async function boot(page, lang = 'en', { native = true } = {}) {
  // The app shell: Capacitor says it is native. No plugins, so nothing else changes path.
  if (native) await page.addInitScript(() => { window.Capacitor = { isNativePlatform: () => true, Plugins: {} }; });
  await page.route('https://www.atc-il.live/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body><button>ATC-IL test control</button></body></html>',
  }));
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => !!(window.atcRadio && document.getElementById('tool-atc-radio')));
}

async function enableNativeEmbed(page) {
  await page.evaluate(() => {
    NavAid.tuning.featureAtcIlEmbed = true;
    refreshAtcRadioFeature();
  });
}

test('off by default: nothing offered or loaded until the gist turns it on', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#tool-atc-radio')).toBeHidden();
  await page.evaluate(() => window.atcRadio.open());
  await expect(page.locator('#atc-modal')).toHaveClass(/hidden/);
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('src', 'about:blank');
});

test('with the gist on, the app opens ATC-IL in a visible frame with an external fallback', async ({ page }) => {
  await boot(page);
  await enableNativeEmbed(page);
  await page.locator('#tool-atc-radio').click();
  await expect(page.locator('#atc-modal')).not.toHaveClass(/hidden/);
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('src', 'https://www.atc-il.live/');
  await expect(page.frameLocator('#atc-il-frame').getByRole('button', { name: 'ATC-IL test control' })).toBeVisible();
  await expect(page.locator('.atc-open-provider')).toHaveAttribute('href', 'https://www.atc-il.live/');
  await expect(page.locator('#tool-atc-radio')).toHaveAttribute('aria-expanded', 'true');
});

test('closing the panel keeps the provider page loaded; Stop unloads it', async ({ page }) => {
  await boot(page);
  await enableNativeEmbed(page);
  await page.evaluate(() => window.atcRadio.open());
  await page.locator('#atc-modal-close').click();
  await expect(page.locator('#atc-modal')).toHaveClass(/hidden/);
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('src', 'https://www.atc-il.live/');
  await page.evaluate(() => window.atcRadio.stop());
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('src', 'about:blank');
});

test('the app feature switch hides and unloads the embedded page', async ({ page }) => {
  await boot(page);
  await enableNativeEmbed(page);
  await page.evaluate(() => window.atcRadio.open());
  await page.evaluate(() => {
    NavAid.tuning.featureAtcIlEmbed = false;
    refreshAtcRadioFeature();
  });
  await expect(page.locator('#tool-atc-radio')).toBeHidden();
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('src', 'about:blank');
});

test('the Hebrew note and external fallback are localized', async ({ page }) => {
  await boot(page, 'he');
  await enableNativeEmbed(page);
  await page.evaluate(() => window.atcRadio.open());
  await expect(page.locator('#atc-modal-title')).toHaveText('רדיו בקרה');
  await expect(page.locator('.atc-open-provider')).toHaveText('פתיחת ATC-IL בנפרד');
});

test('the website never offers it, even with the gist on', async ({ page }) => {
  await boot(page, 'en', { native: false });
  await enableNativeEmbed(page);
  await expect(page.locator('#tool-atc-radio')).toBeHidden();
  await page.evaluate(() => window.atcRadio.open());
  await expect(page.locator('#atc-modal')).toHaveClass(/hidden/);
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('src', 'about:blank');
});

test('the provider page gets no referrer', async ({ page }) => {
  let referer = 'unset';
  await boot(page);
  await page.unroute('https://www.atc-il.live/**');
  await page.route('https://www.atc-il.live/**', (route) => {
    referer = route.request().headers()['referer'] || '';
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>ok</p>' });
  });
  await enableNativeEmbed(page);
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('referrerpolicy', 'no-referrer');
  await page.evaluate(() => window.atcRadio.open());
  await expect.poll(() => referer).toBe('');
  await expect(page.locator('.atc-open-provider')).toHaveAttribute('rel', /noreferrer/);
});

// Asked: "should the checkbox show it immediately from the tune?". The ?tune=1 panel's switch
// shows and hides the button at once, like the gist does -- no reload (which resets the panel).
test('the tuning panel\'s switch shows and hides the button at once', async ({ page }) => {
  await page.addInitScript(() => { window.Capacitor = { isNativePlatform: () => true, Plugins: {} }; });
  await page.goto('?lang=en&nogist&tune=1');
  await page.waitForFunction(() => !!(window.atcRadio && document.getElementById('tune-featureAtcIlEmbed-check')));
  const flip = (on) => page.evaluate((on) => {
    const c = document.getElementById('tune-featureAtcIlEmbed-check');
    c.checked = on; c.dispatchEvent(new Event('change', { bubbles: true }));
  }, on);
  await expect(page.locator('#tool-atc-radio')).toBeHidden();
  await flip(true);
  await expect(page.locator('#tool-atc-radio')).toBeVisible();
  await flip(false);
  await expect(page.locator('#tool-atc-radio')).toBeHidden();
});

test('with the InAppBrowser plugin, ATC-IL opens as a top-level native page, not the iframe', async ({ page }) => {
  // A top-level page makes the WebView send Sec-Fetch-Dest: document, not iframe.
  await page.addInitScript(() => {
    window.__iab = { opened: [], closed: 0, listeners: {} };
    window.Capacitor = {
      isNativePlatform: () => true,
      isPluginAvailable: (n) => n === 'InAppBrowser',
      Plugins: {
        InAppBrowser: {
          openInWebView: async (m) => { window.__iab.opened.push(m); },
          close: async () => { window.__iab.closed++; },
          addListener: (ev, fn) => { window.__iab.listeners[ev] = fn; return { remove() {} }; },
        },
      },
    };
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => !!(window.atcRadio && document.getElementById('tool-atc-radio')));
  await enableNativeEmbed(page);
  await page.locator('#tool-atc-radio').click();
  const opened = await page.evaluate(() => window.__iab.opened);
  expect(opened).toHaveLength(1);
  expect(opened[0].url).toBe('https://www.atc-il.live/');
  expect(opened[0].options.android.pauseMedia).toBe(false);
  await expect(page.locator('#atc-modal')).toHaveClass(/hidden/);
  await expect(page.locator('#atc-il-frame')).toHaveAttribute('src', 'about:blank');
  await expect(page.locator('#tool-atc-radio')).toHaveAttribute('aria-pressed', 'true');
  // Closing the native view resets the button.
  await page.evaluate(() => window.__iab.listeners.browserClosed());
  await expect(page.locator('#tool-atc-radio')).toHaveAttribute('aria-pressed', 'false');
  // Turning the feature off closes an open native view.
  await page.locator('#tool-atc-radio').click();
  await page.evaluate(() => { NavAid.tuning.featureAtcIlEmbed = false; refreshAtcRadioFeature(); });
  expect(await page.evaluate(() => window.__iab.closed)).toBe(1);
});
