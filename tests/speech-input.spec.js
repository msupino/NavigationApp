// @ts-check
// #3228: speak the route into the waypoint search; what was heard is shown, never applied unseen.
const { test, expect } = require('./_setup');

async function boot(page, { native = null, web = false, lang = 'en', tune = {} } = {}) {
  await page.addInitScript(({ native, web, tune }) => {
    window.__sr = [];
    if (native !== null) {
      const SpeechRecognition = {
        async available() { return { available: true }; },
        async requestPermissions() { window.__sr.push('perm'); return { speechRecognition: native.perm || 'granted' }; },
        async start(o) { window.__sr.push('start ' + o.language); return { matches: native.heard ? [native.heard] : [] }; },
      };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { SpeechRecognition } };
    }
    if (!web) { try { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; } catch (e) { /* */ }
      window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined; }
    window.__navaidTune = Object.assign(window.__navaidTune || {}, tune);
  }, { native, web, tune });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.speechInput && typeof draw === 'function');
}

test('spoken words become the codes and numbers the search understands', async ({ page }) => {
  await boot(page);
  const q = (s) => page.evaluate((s) => NavAid.speechInput.spokenToQuery(s), s);
  expect(await q('lima lima hotel zulu bazra deror')).toBe('LLHZ BAZRA DEROR');
  expect(await q('one two two decimal eight')).toBe('122.8');
  expect(await q('One Two Niner point Four')).toBe('129.4');
  expect(await q('LLHZ 122.8')).toBe('LLHZ 122.8');
  expect(await q('lima lima bravo golf, one one eight')).toBe('LLBG 118');
  expect(await q('אחת שתיים שתיים נקודה שמונה')).toBe('122.8');
  expect(await q('הרצליה')).toBe('הרצליה');
});

test('in the app: the phone listens in the page language, and the words land in the box', async ({ page }) => {
  await boot(page, { native: { heard: 'lima lima hotel zulu bazra' }, lang: 'he' });
  await page.evaluate(() => NavAid.speechInput.listen());
  await expect(page.locator('#wp-search')).toHaveValue('LLHZ BAZRA');
  expect(await page.evaluate(() => window.__sr)).toEqual(['perm', 'start he-IL']);
  await expect(page.locator('#search-mic')).toHaveAttribute('aria-pressed', 'false');
});

test('nothing heard, or the permission refused: the box is untouched and the pilot is told', async ({ page }) => {
  await boot(page, { native: { heard: '', perm: 'denied' } });
  await page.evaluate(() => { document.getElementById('wp-search').value = 'keep'; window.__t = []; window.showToast = (m) => window.__t.push(m); });
  expect(await page.evaluate(() => NavAid.speechInput.listen())).toBeNull();
  await expect(page.locator('#wp-search')).toHaveValue('keep');
  expect(await page.evaluate(() => window.__t)).toEqual(['Nothing heard. Try again, or type.']);
  expect(await page.evaluate(() => window.__sr)).toEqual(['perm']);
});

test('no recogniser at all: the mic is dimmed with the reason, never hidden', async ({ page }) => {
  await boot(page);
  const mic = page.locator('#search-mic');
  expect(await mic.evaluate(b => b.hidden)).toBe(false);
  await expect(mic).toHaveClass(/search-mic-dimmed/);
  await expect(mic).toHaveAttribute('aria-disabled', 'true');
  await expect(mic).toHaveAttribute('title', 'Speech input is not available on this device');
  expect(await mic.evaluate(b => !!b.querySelector('svg'))).toBe(true);
});

test('the gist switch removes the mic', async ({ page }) => {
  await boot(page, { native: { heard: 'x' }, tune: { featureSpeechInput: false } });
  expect(await page.locator('#search-mic').evaluate(b => b.hidden)).toBe(true);
});

test('tapping the mic again while it listens stops it, quietly (app)', async ({ page }) => {
  await page.addInitScript(() => {
    window.__sr = [];
    let release = null;
    const SpeechRecognition = {
      async available() { return { available: true }; },
      async requestPermissions() { return { speechRecognition: 'granted' }; },
      start() { window.__sr.push('start'); return new Promise((r) => { release = r; }); },
      async stop() { window.__sr.push('stop'); if (release) release({ matches: [] }); },
    };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { SpeechRecognition } };
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.speechInput && typeof draw === 'function');
  await page.evaluate(() => { window.__t = []; window.showToast = (m) => window.__t.push(m); });
  const mic = page.locator('#search-mic');
  await mic.evaluate(b => b.click());
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await expect(mic).toHaveAttribute('aria-label', 'Listening. Tap again to stop');
  await mic.evaluate(b => b.click());
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  await expect(mic).not.toHaveClass(/listening/);
  await expect(mic).toHaveAttribute('aria-label', /^Speak the route/);
  expect(await page.evaluate(() => window.__sr)).toEqual(['start', 'stop']);
  expect(await page.evaluate(() => window.__t)).toEqual([]);
});

test('tapping the mic again while it listens stops it, even if the phone never answers', async ({ page }) => {
  await page.addInitScript(() => {
    const SpeechRecognition = {
      async available() { return { available: true }; },
      async requestPermissions() { return { speechRecognition: 'granted' }; },
      start() { return new Promise(() => {}); },
      stop() { return new Promise(() => {}); },
    };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { SpeechRecognition } };
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.speechInput && typeof draw === 'function');
  const mic = page.locator('#search-mic');
  await mic.evaluate(b => b.click());
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await mic.evaluate(b => b.click());
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
});

test('tapping the mic again while the browser listens aborts it', async ({ page }) => {
  await page.addInitScript(() => {
    window.__sr = [];
    window.SpeechRecognition = class {
      start() { window.__sr.push('start'); }
      abort() { window.__sr.push('abort'); if (this.onend) this.onend(); }
      stop() { window.__sr.push('stop'); if (this.onend) this.onend(); }
    };
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.speechInput && typeof draw === 'function');
  await page.evaluate(() => { window.__t = []; window.showToast = (m) => window.__t.push(m); });
  const mic = page.locator('#search-mic');
  await mic.evaluate(b => b.click());
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await mic.evaluate(b => b.click());
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.__sr)).toEqual(['start', 'abort']);
  expect(await page.evaluate(() => window.__t)).toEqual([]);
});
