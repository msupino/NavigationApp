// @ts-check
// The valid-time dropdowns (#ims-pwx-time, #sigwx-time; one shared #wx-time until Dec 1) are
// filled by feeds fetched independently and, for PWX, by every flight level. It used to seed its default off whichever answered FIRST and
// never reconsider, so response order decided which chart a pilot saw — and a level change
// could leave a time selected that the new level does not publish, which removed the overlay
// entirely rather than showing one of that level's valid charts.
const { test, expect } = require('./_setup');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMCAYAAAB7P3qAAAAAAElFTkSuQmCC',
  'base64');
const BOUNDS = { s: 29.88, n: 33.82, w: 33.31, e: 36.69 };

// Freeze the clock at 23:45Z on 21/06/2026, where "nearest to now" spans the day boundary.
async function freezeNearMidnight(page) {
  await page.addInitScript(() => {
    const fixed = Date.UTC(2026, 5, 21, 23, 45);
    const RealDate = Date;
    // eslint-disable-next-line no-global-assign
    Date = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [fixed])); }
      static now() { return fixed; }
    };
  });
}

async function serve(page, { pwx, sigwx, sigwxDelayMs = 0, pwxDelayMs = 0, lang = 'en' }) {
  await page.route(/ims-data\/ims\/.*\.png/, r =>
    r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route(/ims-data\/ims\/pwx\.json/, async r => {
    if (pwxDelayMs) await new Promise(res => setTimeout(res, pwxDelayMs));
    if (!pwx) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pwx) });
  });
  await page.route(/ims-data\/ims\/sigwx\.json/, async r => {
    if (sigwxDelayMs) await new Promise(res => setTimeout(res, sigwxDelayMs));
    if (!sigwx) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sigwx) });
  });
  await page.addInitScript(() => {
    for (const s of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings'])
      try { localStorage.setItem('navaid.sec.' + s, '1'); } catch (e) {}
  });
  await page.goto('?lang=' + lang + '&nogist');
}

const labels = (page, id = 'ims-pwx-time') => page.evaluate(id =>
  Array.from(document.querySelectorAll('#' + id + ' option'), o => o.textContent), id);
const selected = (page, id = 'ims-pwx-time') => page.evaluate(id => {
  const s = document.getElementById(id);
  return s.options.length ? s.options[s.selectedIndex].textContent : null;
}, id);
const bothFilled = page => page.waitForFunction(() =>
  document.querySelectorAll('#ims-pwx-time option').length > 0
  && document.querySelectorAll('#sigwx-time option').length > 0);

test('a feed that answers second can still supply the closer time', async ({ page }) => {
  await freezeNearMidnight(page);
  // Exactly the review's reproduction: PWX answers at once with only yesterday's 18:00,
  // SIGWX answers 500 ms later with today's 00:00 — fifteen minutes away instead of six
  // hours stale. The old code set seeded=true on the first feed and never looked again.
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T18:00:00Z', bounds: BOUNDS,
      levels: [{ level: '90', label: 'FL030', times: [
        { valid: '18:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T18:00:00Z', times: [
      { valid: '00:00', day: '22/06/2026', png: 'ims/sigwx/b.png' }] },
    sigwxDelayMs: 500,
  });
  await bothFilled(page);
  // Each chart seeds within its own sheets: the feed that answers second does not move the
  // first one's dropdown, and supplies its own closer time to its own.
  expect(await labels(page)).toEqual(['21/06/2026 18:00Z']);
  expect(await selected(page)).toBe('21/06/2026 18:00Z');
  expect(await selected(page, 'sigwx-time')).toBe('22/06/2026 00:00Z');
});

test('the reverse arrival order reaches the same selection', async ({ page }) => {
  await freezeNearMidnight(page);
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T18:00:00Z', bounds: BOUNDS,
      levels: [{ level: '90', label: 'FL030', times: [
        { valid: '18:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T18:00:00Z', times: [
      { valid: '00:00', day: '22/06/2026', png: 'ims/sigwx/b.png' }] },
    pwxDelayMs: 500,
  });
  await bothFilled(page);
  // The default must not depend on which fetch wins — that is the whole defect.
  expect(await selected(page)).toBe('21/06/2026 18:00Z');
  expect(await selected(page, 'sigwx-time')).toBe('22/06/2026 00:00Z');
});

test("a pilot's own choice is not overridden by a later feed", async ({ page }) => {
  await freezeNearMidnight(page);
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T18:00:00Z', bounds: BOUNDS,
      levels: [{ level: '90', label: 'FL030', times: [
        { valid: '18:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' },
        { valid: '00:00', day: '22/06/2026', png: 'ims/pwx/90/b.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T18:00:00Z', times: [
      { valid: '00:00', day: '22/06/2026', png: 'ims/sigwx/b.png' },
      { valid: '03:00', day: '22/06/2026', png: 'ims/sigwx/c.png' }] },
    sigwxDelayMs: 900,
  });
  await page.waitForFunction(() => document.querySelectorAll('#ims-pwx-time option').length === 2);
  // Choose the stale one deliberately, before the second feed lands, then re-poll both.
  await page.evaluate(() => {
    const s = document.getElementById('ims-pwx-time');
    s.value = '21/06/2026|18:00';
    s.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => document.querySelectorAll('#sigwx-time option').length === 2);
  await page.evaluate(() => NavWxTime.poll());
  // Re-seeding must never move a selection the pilot made: they may be studying that chart.
  expect(await selected(page)).toBe('21/06/2026 18:00Z');
});

test('a stored day-qualified choice wins over "nearest now"', async ({ page }) => {
  await freezeNearMidnight(page);
  await page.addInitScript(() => {
    try { localStorage.setItem('navaid.wxTime.pwx', '21/06/2026|18:00'); } catch (e) {}
  });
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T18:00:00Z', bounds: BOUNDS,
      levels: [{ level: '90', label: 'FL030', times: [
        { valid: '18:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' },
        { valid: '00:00', day: '22/06/2026', png: 'ims/pwx/90/b.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T18:00:00Z', times: [
      { valid: '00:00', day: '22/06/2026', png: 'ims/sigwx/b.png' }] },
    sigwxDelayMs: 400,
  });
  await page.waitForFunction(() => document.querySelectorAll('#ims-pwx-time option').length === 2);
  // It carries a day, so it is a real earlier decision rather than a guess — it stands even
  // though 00:00 is closer to the frozen clock.
  expect(await selected(page)).toBe('21/06/2026 18:00Z');
});

test('a legacy time-only stored value keeps its hour but not an assumed day', async ({ page }) => {
  await freezeNearMidnight(page);
  await page.addInitScript(() => {
    // Written by a build that keyed on the valid time alone, under the shared dropdown's key:
    // the day it meant is unknown. It is handed to both charts' dropdowns on load.
    try { localStorage.setItem('navaid.wxTime', '18:00'); } catch (e) {}
  });
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T18:00:00Z', bounds: BOUNDS,
      levels: [{ level: '90', label: 'FL030', times: [
        { valid: '18:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T18:00:00Z', times: [
      // The same hour on an OLDER day sorts first, so a plain first-match lands on a chart
      // more than a day stale.
      { valid: '18:00', day: '20/06/2026', png: 'ims/sigwx/b.png' },
      { valid: '00:00', day: '22/06/2026', png: 'ims/sigwx/c.png' }] },
    sigwxDelayMs: 400,
  });
  await page.waitForFunction(() => document.querySelectorAll('#sigwx-time option').length === 2
    && document.querySelectorAll('#ims-pwx-time option').length === 1);
  // The hour is a real preference and is kept — but which DAY of it was never recorded, so
  // it is resolved to the nearest rather than to whichever option happens to come first.
  expect(await labels(page, 'sigwx-time')).toEqual(['20/06/2026 18:00Z', '22/06/2026 00:00Z']);
  expect(await selected(page, 'sigwx-time')).toBe('20/06/2026 18:00Z');
  expect(await selected(page)).toBe('21/06/2026 18:00Z');
  expect(await page.evaluate(() => localStorage.getItem('navaid.wxTime'))).toBeNull();
});

test('changing PWX level lands on a time that level publishes', async ({ page }) => {
  // Disjoint times per level, which build-ims-chart-jobs.mjs can legitimately produce when
  // upstream availability is partial.
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T09:00:00Z', bounds: BOUNDS, levels: [
      { level: '90', label: 'FL030', times: [
        { valid: '12:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] },
      { level: '80', label: 'FL050', times: [
        { valid: '18:00', day: '21/06/2026', png: 'ims/pwx/80/b.png' }] },
    ] },
    sigwx: null,
  });
  await page.waitForFunction(() => document.querySelectorAll('#ims-pwx-level option').length === 2);
  const r = await page.evaluate(async () => {
    const cb = document.getElementById('ims-pwx-cb');
    const lvl = document.getElementById('ims-pwx-level');
    const time = document.getElementById('ims-pwx-time');
    cb.checked = true; cb.dispatchEvent(new Event('change'));
    lvl.value = '90'; lvl.dispatchEvent(new Event('change'));      // FL030, offers 12:00 only
    const onA = { level: lvl.value, time: time.value,
      layers: Array.from(document.querySelectorAll('.leaflet-image-layer')).length };
    lvl.value = '80'; lvl.dispatchEvent(new Event('change'));      // FL050, offers 18:00 only
    await new Promise(res => setTimeout(res, 50));
    return { onA, onB: { level: lvl.value, time: time.value,
      layers: Array.from(document.querySelectorAll('.leaflet-image-layer')).length } };
  });
  expect(r.onA.time).toBe('21/06/2026|12:00');
  expect(r.onA.layers).toBeGreaterThan(0);
  // The selector only ever accumulated options, so 12:00 stayed selected, currentTime()
  // returned undefined at FL050, and updateLayer() REMOVED the overlay — changing altitude
  // made the weather disappear despite a valid chart existing at that level.
  expect(r.onB.time).toBe('21/06/2026|18:00');
  expect(r.onB.layers).toBeGreaterThan(0);
});

test('a level change overrides even a pinned time, since it cannot be rendered', async ({ page }) => {
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T09:00:00Z', bounds: BOUNDS, levels: [
      { level: '90', label: 'FL030', times: [
        { valid: '12:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] },
      { level: '80', label: 'FL050', times: [
        { valid: '18:00', day: '21/06/2026', png: 'ims/pwx/80/b.png' }] },
    ] },
    sigwx: null,
  });
  await page.waitForFunction(() => document.querySelectorAll('#ims-pwx-level option').length === 2);
  const r = await page.evaluate(async () => {
    const cb = document.getElementById('ims-pwx-cb');
    const lvl = document.getElementById('ims-pwx-level');
    const time = document.getElementById('ims-pwx-time');
    cb.checked = true; cb.dispatchEvent(new Event('change'));
    lvl.value = '90'; lvl.dispatchEvent(new Event('change'));
    time.value = '21/06/2026|12:00'; time.dispatchEvent(new Event('change'));   // pinned
    lvl.value = '80'; lvl.dispatchEvent(new Event('change'));
    await new Promise(res => setTimeout(res, 50));
    return { time: time.value,
      layers: Array.from(document.querySelectorAll('.leaflet-image-layer')).length };
  });
  // Asking for a level is asking to see that level; a blank overlay is not an honest answer.
  expect(r.time).toBe('21/06/2026|18:00');
  expect(r.layers).toBeGreaterThan(0);
});

test('a pinned SIGWX-only time is not dragged away by PWX on load', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('navaid.wxTime.sigwx', '22/06/2026|03:00'); } catch (e) {}
  });
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T09:00:00Z', bounds: BOUNDS, levels: [
      { level: '90', label: 'FL030', times: [
        { valid: '12:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T09:00:00Z', times: [
      { valid: '03:00', day: '22/06/2026', png: 'ims/sigwx/c.png' }] },
    pwxDelayMs: 400,
  });
  await bothFilled(page);
  // PWX does not publish 03:00, and it has its own dropdown: it cannot move SIGWX's.
  expect(await page.evaluate(() => document.getElementById('sigwx-time').value))
    .toBe('22/06/2026|03:00');
});

// Each chart picks from its own sheets now, so the stamp is rare: a time selected that the
// chart has no sheet for. Put one in the dropdown by hand to see it.
const addOption = (page, id, value) => page.evaluate(([id, value]) => {
  const sel = document.getElementById(id);
  const o = document.createElement('option');
  o.value = value; o.textContent = value.split('|').join(' ') + 'Z';
  sel.appendChild(o);
  sel.value = value; sel.dispatchEvent(new Event('change'));
}, [id, value]);

test('both charts on with no hour in common: both draw, no stamp', async ({ page }) => {
  await serve(page, {
    pwx: { generatedAt: '2026-06-21T09:00:00Z', bounds: BOUNDS, levels: [
      { level: '90', label: 'FL030', times: [
        { valid: '12:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T09:00:00Z', times: [
      { valid: '18:00', day: '21/06/2026', png: 'ims/sigwx/b.png' }] },
  });
  await bothFilled(page);
  await page.evaluate(() => {
    for (const id of ['ims-pwx-cb', 'sigwx-ov-cb']) {
      const cb = document.getElementById(id);
      cb.checked = true;
      cb.dispatchEvent(new Event('change'));
    }
  });
  expect(await selected(page)).toBe('21/06/2026 12:00Z');
  expect(await selected(page, 'sigwx-time')).toBe('21/06/2026 18:00Z');
  await expect(page.locator('#weather-unavailable-watermark')).toBeHidden();

  // A time the chart has no sheet for still says so, naming the chart and the hour.
  await addOption(page, 'ims-pwx-time', '21/06/2026|15:00');
  const mark = page.locator('#weather-unavailable-watermark');
  await expect(mark.locator('[data-layer="pwx"]'))
    .toHaveText('Wind/temp — Unavailable · 21/06/2026 15:00Z');
  await expect(mark.locator('[data-layer="sigwx"]')).toHaveCount(0);
  await expect(mark).toHaveCSS('pointer-events', 'none');
  await page.evaluate(() => {
    const cb = document.getElementById('ims-pwx-cb');
    cb.checked = false;
    cb.dispatchEvent(new Event('change'));
  });
  await expect(mark).toBeHidden();
});

test('weather-unavailable watermark is localized in Hebrew', async ({ page }) => {
  await serve(page, {
    lang: 'he',
    pwx: { generatedAt: '2026-06-21T09:00:00Z', bounds: BOUNDS, levels: [
      { level: '90', label: 'FL030', times: [
        { valid: '12:00', day: '21/06/2026', png: 'ims/pwx/90/a.png' }] }] },
    sigwx: { generatedAt: '2026-06-21T09:00:00Z', times: [
      { valid: '18:00', day: '21/06/2026', png: 'ims/sigwx/b.png' }] },
  });
  await bothFilled(page);
  await page.evaluate(() => {
    const cb = document.getElementById('ims-pwx-cb');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  });
  await addOption(page, 'ims-pwx-time', '21/06/2026|18:00');
  await expect(page.locator('#weather-unavailable-watermark [data-layer="pwx"]'))
    .toHaveText('רוח/טמפרטורה — לא זמין · 21/06/2026 18:00Z');
});
