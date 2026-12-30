// @ts-check
// The airfield inspector's Weather box can read the METAR/TAF aloud (a 🔊 button beside
// the refresh ↻). It speaks on demand — independent of the in-flight voice-alerts setting —
// and reads what the panel shows: the decoded plain language, or the raw code when the raw
// toggle is on. Here we stub the native Capacitor TTS plugin to capture what gets spoken.
const { test, expect } = require('./_setup');

const METAR = {
  icaoId: 'LLBG', rawOb: 'LLBG 140650Z 27012G20KT 9999 FEW030 SCT100 24/18 Q1013',
  wdir: 270, wspd: 12, wgst: 20, visib: '10+', temp: 24, dewp: 18, altim: 1013,
  clouds: [{ cover: 'FEW', base: 3000 }, { cover: 'SCT', base: 10000 }],
};
const TAF = {
  icaoId: 'LLBG', rawTAF: 'TAF LLBG 140500Z 1406/1506 28010KT 9999 SCT035',
  fcsts: [{ timeFrom: 1781503200, wdir: 280, wspd: 10, visib: '10+', clouds: [{ cover: 'SCT', base: 3500 }] }],
};

async function mockWx(page) {
  await page.route('**wx-data/wx.json**', r => r.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ generatedAt: '2026-06-14T06:00:00Z', stations: { LLBG: { metar: METAR, taf: TAF } } }),
  }));
}

// Stub the native TTS plugin. speak() records the text and returns a promise that only
// resolves when stop() is called, so the button stays in its "speaking" (⏹) state until stop.
async function stubTts(page) {
  await page.addInitScript(() => {
    window.__spoken = []; window.__spokenLang = []; window.__stopped = 0;
    let resolveSpeak = null;
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        TextToSpeech: {
          speak: (o) => { window.__spoken.push(o.text); window.__spokenLang.push(o.lang); return new Promise(res => { resolveSpeak = res; }); },
          stop: () => { window.__stopped++; if (resolveSpeak) { resolveSpeak(); resolveSpeak = null; } return Promise.resolve(); },
          getSupportedLanguages: () => Promise.resolve({ languages: ['en-US', 'he-IL'] }),
        },
      },
    };
  });
}

async function openLLBG(page, lang = 'en') {
  await page.goto('?lang=' + lang);
  await page.waitForFunction(() => typeof showInspector === 'function' &&
    typeof fetchAirfieldWx === 'function' && typeof window.speakOnDemand === 'function');
  await page.evaluate(async () => {
    if (airfields === null) await loadAirfields();
    const i = airfields.findIndex(a => a.name === 'LLBG');
    if (i < 0) throw new Error('LLBG missing');
    state.selected = { type: 'airfield', index: i };
    showInspector();
  });
  await expect(page.locator('#insp-body .wx-section')).toContainText('METAR');
}

const spoken = page => page.evaluate(() => window.__spoken.slice());
const metarBtn = page => page.locator('.wx-block', { hasText: 'METAR' }).locator('.wx-speak');
const tafBtn = page => page.locator('.wx-block', { hasText: 'TAF' }).locator('.wx-speak');

test('METAR and TAF have separate buttons; each reads only its own section (decoded)', async ({ page }) => {
  await stubTts(page);
  await mockWx(page);
  await openLLBG(page);

  await expect(metarBtn(page)).toBeEnabled();
  await expect(tafBtn(page)).toBeEnabled();

  // METAR button → only the METAR, decoded.
  await metarBtn(page).click();
  let said = (await spoken(page)).join(' ');
  expect(said).toContain('Wind 2 7 0 degrees');         // wind dir spoken as digits
  expect(said).toContain('Temperature 24');             // temp stays a cardinal number
  expect(said).not.toContain('2 8 0');                  // NOT the TAF's 280° wind
  expect(said).not.toContain('27012G20KT');             // decoded, not raw
  await expect(metarBtn(page)).toHaveText('⏹');
  await expect(tafBtn(page)).toHaveText('🔊');           // the other stays idle

  // TAF button → stops the METAR read (one at a time) and reads only the TAF.
  await tafBtn(page).click();
  said = (await spoken(page)).join(' ');
  expect(said).toContain('2 8 0 degrees');               // decoded TAF wind, spoken as digits
  await expect(tafBtn(page)).toHaveText('⏹');
  await expect(metarBtn(page)).toHaveText('🔊');
  expect(await page.evaluate(() => window.__stopped)).toBeGreaterThan(0);

  // Pressing the speaking button again stops it.
  await tafBtn(page).click();
  await expect(tafBtn(page)).toHaveText('🔊');
});

test('QNH is spoken digit-by-digit, but shown as a number', async ({ page }) => {
  await stubTts(page);
  await mockWx(page);
  await openLLBG(page);

  // Panel keeps the human-readable number.
  await expect(page.locator('.wx-block', { hasText: 'METAR' })).toContainText('29.91\u2033');

  await metarBtn(page).click();
  const said = (await spoken(page)).join(' ');
  expect(said).toContain('2 9 9 1 inches');     // 29.91" read as digits + "inches"
  expect(said).not.toContain('1 0 1 3');        // only the chosen unit

  // The other unit, chosen with the panel open: it is written again, and read as digits too.
  await page.evaluate(() => { const el = document.getElementById('pressure-unit'); el.value = 'hPa'; el.dispatchEvent(new Event('change')); });
  await expect(page.locator('.wx-block', { hasText: 'METAR' })).toContainText('1013 hPa');
  await metarBtn(page).click();
  expect((await spoken(page)).join(' ')).toContain('1 0 1 3');
});

test('with the raw toggle on, each button speaks its own raw code', async ({ page }) => {
  await stubTts(page);
  await mockWx(page);
  await openLLBG(page);

  await page.locator('.wx-toggle').click();             // switch to raw
  await expect(page.locator('#insp-body .wx-section')).toContainText('27012G20KT');

  await metarBtn(page).click();
  expect((await spoken(page)).join(' ')).toContain('27012G20KT');   // raw METAR token
  expect((await spoken(page)).join(' ')).not.toContain('1406/1506'); // not the TAF's

  await tafBtn(page).click();
  expect((await spoken(page)).join(' ')).toContain('1406/1506');    // raw TAF token
});

test('the voice is English even in a Hebrew session (decoded METAR/TAF is English)', async ({ page }) => {
  await stubTts(page);
  await mockWx(page);
  await openLLBG(page, 'he');
  await metarBtn(page).click();
  expect(await page.evaluate(() => window.__spokenLang.slice())).toContain('en-US');
  expect((await spoken(page)).join(' ')).toContain('Wind 2 7 0 degrees');   // still the English decode
});

test('the speak buttons are dimmed, not hidden, when no speech engine exists', async ({ page }) => {
  await page.addInitScript(() => {
    try { Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }); } catch (e) {}
    // no window.Capacitor -> _nativeTts() is null, so ttsAvailable() is false
  });
  await mockWx(page);
  await openLLBG(page);
  await expect(metarBtn(page)).toBeVisible();       // present (dim-never-hide)
  await expect(metarBtn(page)).toBeDisabled();      // but dimmed: nothing can speak
  await expect(tafBtn(page)).toBeDisabled();
});

test('closing the inspector stops the read', async ({ page }) => {
  await stubTts(page);
  await mockWx(page);
  await openLLBG(page);
  await metarBtn(page).click();
  await expect(metarBtn(page)).toHaveText('⏹');
  const before = await page.evaluate(() => window.__stopped);

  await page.locator('#insp-close').click();
  await expect(page.locator('#inspector')).toBeHidden();
  // Closing destroys the button the read was tied to, so nothing was left to press: the
  // voice has to be stopped for the pilot rather than by them.
  expect(await page.evaluate(() => window.__stopped)).toBeGreaterThan(before);
});

test('selecting something with no weather box stops the read', async ({ page }) => {
  await stubTts(page);
  await mockWx(page);
  await openLLBG(page);
  await tafBtn(page).click();
  await expect(tafBtn(page)).toHaveText('⏹');
  const before = await page.evaluate(() => window.__stopped);

  // An airfield re-render stops speech on its own (the weather section rebuilds); a
  // waypoint builds no weather box at all, which is the path that used to leave the voice
  // running with its stop button gone.
  await page.evaluate(() => {
    state.route = [{ lat: 32.0, lng: 34.9, name: 'WP 1' }];
    state.selected = { type: 'wp', index: 0 };
    showInspector();
  });
  await expect(page.locator('#insp-body .wx-section')).toHaveCount(0);
  expect(await page.evaluate(() => window.__stopped)).toBeGreaterThan(before);
});
