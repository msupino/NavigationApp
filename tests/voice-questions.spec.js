// @ts-check
// Questions by voice in flight (#3227): "nearest airfield", "next waypoint", "time to destination",
// "frequency for Haifa", in English and Hebrew, whoever asks (Siri, a headset's button, the mic).
const { test, expect } = require('./_setup');
const { readFileSync } = require('fs');
const { join } = require('path');

async function boot(page, lang = 'en', opts = {}) {
  await page.addInitScript((o) => {
    window.__calls = [];
    if (o.native) {
      const L = {};
      window.__fire = (e) => L.ask && L.ask(e);
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {
        NavAidVoice: { addListener: (n, f) => { L[n] = f; }, headsetMic: async (a) => { window.__calls.push('mic ' + a.on); return { headset: true }; },
          headsetButton: async (a) => { if (a.on !== undefined) window.__btn = a.on; return { on: !!window.__btn }; } },
        SpeechRecognition: { available: async () => ({ available: true }), requestPermissions: async () => ({ speechRecognition: 'granted' }),
          start: async () => { window.__calls.push('start'); return { matches: window.__say ? [window.__say] : [] }; }, stop: async () => {} },
        TextToSpeech: { speak: async (a) => { window.__calls.push('say ' + a.text); }, stop: async () => {}, getSupportedLanguages: async () => ({ languages: ['en-US', 'he-IL'] }) } } };
    }
  }, opts);
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => window.NavAid && NavAid.voice && NavAid.wear && NavAid.divert && Array.isArray(window.airfields) && airfields.length > 0);
}
// In the air over the coast, south of Haifa, northbound at 100 kt.
const fly = (page, route = true) => page.evaluate((r) => {
  gpsLiveOn = true; gpsOwn = { lat: 32.6, lng: 34.95, hdg: 0, t: Date.now() }; gpsLastGS = 100; gpsLastAlt = 1200; gpsRouteUnknown = false; gpsAlertLegIndex = 0;
  state.waypoints = r ? [{ lat: 32.5, lng: 34.95, name: 'ALPHA' }, { lat: 32.7, lng: 34.95, name: 'BRAVO' }, { lat: 32.80833, lng: 35.04278, name: 'LLHA' }] : [];
  syncLegs();
}, route);
const plain = (s) => s.replace(/[⁦-⁩]/g, '');

test('what was asked, in both languages; a route is no question', async ({ page }) => {
  await boot(page);
  const cases = {
    'nearest airfield': { kind: 'nearest' }, 'What is the closest field?': { kind: 'nearest' }, 'שדה קרוב': { kind: 'nearest' }, 'מה השדה הקרוב': { kind: 'nearest' },
    'next waypoint': { kind: 'next' }, "what's next": { kind: 'next' }, 'מה הנקודה הבאה': { kind: 'next' },
    'time to destination': { kind: 'destination' }, 'when do we land': { kind: 'destination' }, 'זמן ליעד': { kind: 'destination' }, 'מתי מגיעים': { kind: 'destination' },
    'frequency for Haifa': { kind: 'frequency', place: 'haifa' }, 'what is the Haifa frequency': { kind: 'frequency', place: 'haifa' },
    'תדר של חיפה': { kind: 'frequency', place: 'חיפה' }, 'תדר חיפה': { kind: 'frequency', place: 'חיפה' }, 'frequency for the nearest airfield': { kind: 'nearestFrequency' },
    'lima lima hotel zulu bazra deror': null, 'בצרה דרור': null, 'one two two decimal eight': null,
  };
  const got = await page.evaluate((l) => l.map((t) => NavAid.voice.parse(t)), Object.keys(cases));
  Object.keys(cases).forEach((t, i) => expect(got[i], t).toEqual(cases[t]));
});

test('the airfield meant: by name, code, spelled, misspelled or with a Hebrew prefix', async ({ page }) => {
  await boot(page);
  const cases = { haifa: 'LLHA', 'חיפה': 'LLHA', 'לחיפה': 'LLHA', LLHA: 'LLHA', 'lima lima hotel alpha': 'LLHA', herzliya: 'LLHZ', 'הרצליה': 'LLHZ', 'בהרצליה': 'LLHZ', megido: 'LLMG', 'nowhere at all': null, '': null };
  const got = await page.evaluate((l) => l.map((t) => { const a = NavAid.voice.fieldNamed(t); return a && a.name; }), Object.keys(cases));
  Object.keys(cases).forEach((t, i) => expect(got[i], t).toBe(cases[t]));
});

for (const lang of ['en', 'he']) {
  test(`the answers in flight, ${lang}: the watch's figures, digits said one by one`, async ({ page }) => {
    await boot(page, lang);
    await fly(page);
    const r = await page.evaluate(async () => {
      if (typeof loadCommChange === 'function') await loadCommChange().catch(() => {});
      const m = NavAid.wear._navMessage(state.waypoints, Date.now()), f = airfields.find((a) => a.name === 'LLHA');
      const out = { m, freq: freqClean(airfieldPrimaryText(f)), near: NavAid.divert.nearest(gpsOwn, 1)[0].af.name };
      for (const k of ['nearest', 'next', 'destination']) out[k] = NavAid.voice.answer(k);
      out.f = NavAid.voice.answer('frequency', 'haifa');
      return out;
    });
    for (const k of ['nearest', 'next', 'destination']) expect(r[k].ok, k).toBe(true);
    expect(plain(r.nearest.text)).toContain(r.near);
    expect(plain(r.next.text)).toContain('BRAVO');
    expect(plain(r.next.text)).toContain(String(r.m.next.brgMag).padStart(3, '0') + '°');
    expect(r.next.speech).not.toMatch(/\d{3}/);                    // a heading is never said as a number
    expect(plain(r.destination.text)).toContain(lang === 'he' ? 'דקות' : 'minutes');
    if (r.freq) { expect(plain(r.f.text)).toContain(r.freq); expect(r.f.speech).not.toMatch(/\d/); } else expect(r.f.ok).toBe(false);
  });
}

test('it says why when it cannot answer', async ({ page }) => {
  await boot(page);
  const ask = (k, p) => page.evaluate(([a, b]) => NavAid.voice.answer(a, b), [k, p]);
  expect(await ask('nearest')).toMatchObject({ ok: false, text: 'No position yet. Switch Location on.' });
  await fly(page, false);
  expect(await ask('next')).toMatchObject({ ok: false, text: 'No route is loaded.' });
  expect(await ask('frequency', 'Atlantis')).toMatchObject({ ok: false, text: 'No airfield called Atlantis.' });
  await fly(page);
  await page.evaluate(() => { gpsRouteUnknown = true; });
  expect(await ask('destination')).toMatchObject({ ok: false, text: 'You are off the route.' });
  await page.evaluate(() => { gpsRouteUnknown = false; gpsLastGS = 0; });
  expect((await ask('destination')).text).toContain('No time while standing still');
});

test('the headset button: listens on the headset, answers aloud with the voice alerts off', async ({ page }) => {
  await boot(page, 'en', { native: true });
  await fly(page);
  await page.evaluate(() => { window.voiceAlerts = false; window.__say = 'next waypoint'; window.__calls.length = 0; window.__fire({ q: 'listen' }); });
  await expect.poll(() => page.evaluate(() => window.__calls.length)).toBe(4);
  const c = await page.evaluate(() => window.__calls);
  expect(c.slice(0, 3)).toEqual(['mic true', 'start', 'mic false']);
  expect(c[3]).toMatch(/^say Next: B, R, A, V, O, 6 miles, heading/);
  await expect(page.locator('.toast', { hasText: 'Next: BRAVO' })).toBeVisible();
  // An app shortcut answers at once; anything unknown does nothing.
  await page.evaluate(() => { window.__calls.length = 0; window.__fire({ q: 'nearest' }); window.__fire({ q: 'wipe' }); });
  await expect.poll(() => page.evaluate(() => window.__calls.length)).toBe(1);
});

test('the mic beside the search: a question is answered, a route is typed', async ({ page }) => {
  await boot(page, 'en', { native: true });
  await fly(page);
  await page.evaluate(async () => { window.__say = 'time to destination'; await NavAid.speechInput.listen(); });
  expect(await page.evaluate(() => document.getElementById('wp-search').value)).toBe('');
  await expect(page.locator('.toast', { hasText: 'miles' })).toBeVisible();
  await page.evaluate(async () => { window.__say = 'bazra deror'; await NavAid.speechInput.listen(); });
  expect(await page.evaluate(() => document.getElementById('wp-search').value)).toBe('BAZRA DEROR');
});

test('Settings: the headset button is Android\'s; elsewhere it is dimmed and says why', async ({ page }) => {
  await boot(page, 'en', { native: true });
  expect(await page.locator('#voice-headset').isChecked()).toBe(false);
  await page.evaluate(() => document.getElementById('voice-headset').click());
  await expect.poll(() => page.evaluate(() => window.__btn)).toBe(true);
  await page.evaluate(() => { delete window.Capacitor; });
  const web = await page.context().newPage();
  await web.goto('?lang=he&nogist');
  await web.waitForFunction(() => document.getElementById('voice-headset'));
  await expect(web.locator('#voice-headset')).toHaveAttribute('aria-disabled', 'true');
  await expect(web.locator('label:has(#voice-headset)')).toHaveClass(/navtoggle-disabled/);
  await web.evaluate(() => document.getElementById('voice-headset').click());
  expect(await web.evaluate(() => document.getElementById('voice-headset').checked)).toBe(false);
});

test('the phones ask only what the page answers', () => {
  const read = (f) => readFileSync(join(__dirname, '..', f), 'utf8');
  const js = read('docs/app/voice-questions.js');
  const asked = [...read('mobile/android/app/src/main/res/xml/shortcuts.xml').matchAll(/android:value="([a-z]+)"/g)].map((m) => m[1]);
  expect(asked.sort()).toEqual(['destination', 'listen', 'nearest', 'next']);
  const swift = read('mobile/ios/App/App/VoiceIntents.swift');
  for (const k of ['nearest', 'next', 'destination', 'frequency']) { expect(swift).toContain(`"${k}"`); expect(js).toContain(`kind === '${k}'`); }
  expect(read('mobile/android/app/src/main/AndroidManifest.xml')).toMatch(/\.VoiceButton"[\s\S]*?android:enabled="false"/);
});
