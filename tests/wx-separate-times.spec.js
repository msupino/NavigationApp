// @ts-check
// Wind/temp (PWX) and SIGWX each have their own valid-time dropdown (#ims-pwx-time,
// #sigwx-time). They shared one #wx-time until Dec 1, and the two feeds do not carry the same
// hours: PWX runs three-hourly off the latest model run, SIGWX publishes the prog charts. The
// shared dropdown kept landing on an hour only one of them had and stamped the other
// "unavailable" -- and once a new PWX run dropped the 06:00Z chart while SIGWX still had it,
// wind/temp went blank at the hour in force (the user: "the time selector should show for
// both charts", then chose separate selectors).
//
// Observed on a PR preview at 09:54Z on 21/09: SIGWX offered 18:00 that day, PWX offered
// 12:00. The fixtures below are that day.
const { test, expect } = require('./_setup');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMCAYAAAB7P3qAAAAAAElFTkSuQmCC',
  'base64');
const BOUNDS = { s: 29.88, n: 33.82, w: 33.31, e: 36.69 };

// 09:54Z on 21/06/2026 — the hour the report came from, moved to a fixed date.
async function freeze(page) {
  await page.addInitScript(() => {
    const fixed = Date.UTC(2026, 5, 21, 9, 54);
    const RealDate = Date;
    // eslint-disable-next-line no-global-assign
    Date = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [fixed])); }
      static now() { return fixed; }
    };
  });
}

const sig = (day, valid) => ({ valid, day, png: 'ims/sigwx/' + day.slice(0, 2) + valid.slice(0, 2) + '.png' });
const pwx = (day, valid) => ({ valid, day, png: 'ims/pwx/' + day.slice(0, 2) + valid.slice(0, 2) + '.png' });

// The real shape of the two manifests that day: SIGWX skips 12:00, PWX has it and it is the
// nearest hour to now.
const SIGWX = { generatedAt: '2026-06-21T09:18:18Z', times: [
  sig('20/06/2026', '06:00'), sig('20/06/2026', '12:00'),
  sig('21/06/2026', '18:00'), sig('22/06/2026', '00:00'), sig('22/06/2026', '03:00')] };
const PWX = { generatedAt: '2026-06-21T09:18:18Z', bounds: BOUNDS, levels: [{
  level: '950', label: 'FL020', times: [
    pwx('21/06/2026', '12:00'), pwx('21/06/2026', '18:00'),
    pwx('22/06/2026', '00:00'), pwx('22/06/2026', '03:00'), pwx('22/06/2026', '06:00')] }] };

async function boot(page, { sigwx = SIGWX, pwxManifest = PWX } = {}, lang = 'en') {
  await freeze(page);
  await page.route(/ims-data\/ims\/(sigwx|pwx)\/.*\.png/, r =>
    r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route(/ims-data\/ims\/sigwx\.json/, r => r.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(sigwx) }));
  await page.route(/ims-data\/ims\/pwx\.json/, r => r.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(pwxManifest) }));
  await page.addInitScript(() => {
    for (const s of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings'])
      try { localStorage.setItem('navaid.sec.' + s, '1'); } catch (e) {}
  });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => document.getElementById('sigwx-ov-cb')
    && document.querySelectorAll('#ims-pwx-time option').length > 0
    && document.querySelectorAll('#sigwx-time option').length > 0);
}

const turnOn = (page, id) => page.evaluate((cbId) => {
  const cb = document.getElementById(cbId);
  cb.checked = true;
  cb.dispatchEvent(new Event('change', { bubbles: true }));
}, id);
const value = (page, id) => page.evaluate(id => document.getElementById(id).value, id);
const watermark = page => page.locator('#weather-unavailable-watermark');
const drawn = page => page.evaluate(() => Array.from(document.querySelectorAll('.leaflet-image-layer'),
  i => i.getAttribute('src') || ''));
// Put a time a chart has no sheet for into its dropdown and select it: the one way left to
// see the "unavailable" stamp, now that each chart lists only its own sheets.
const addOption = (page, id, v) => page.evaluate(([id, v]) => {
  const sel = document.getElementById(id);
  const o = document.createElement('option');
  o.value = v; o.textContent = v.split('|').join(' ') + 'Z';
  sel.appendChild(o);
  sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true }));
}, [id, v]);

test('each chart lists only its own sheets', async ({ page }) => {
  await boot(page);
  const opts = id => page.evaluate(id => Array.from(document.querySelectorAll('#' + id + ' option'), o => o.value), id);
  expect(await opts('ims-pwx-time')).toEqual(PWX.levels[0].times.map(t => t.day + '|' + t.valid));
  expect(await opts('sigwx-time')).toEqual(SIGWX.times.map(t => t.day + '|' + t.valid));
});

test('each seeds to its own nearest sheet, and both draw with both on', async ({ page }) => {
  await boot(page);
  await turnOn(page, 'ims-pwx-cb');
  await turnOn(page, 'sigwx-ov-cb');
  expect(await value(page, 'ims-pwx-time')).toBe('21/06/2026|12:00');
  expect(await value(page, 'sigwx-time')).toBe('21/06/2026|18:00');
  await expect(watermark(page)).toBeHidden();
  await expect.poll(async () => (await drawn(page)).some(s => /ims\/pwx\/2112\.png/.test(s))).toBe(true);
});

for (const [layer, key, id, expected] of [
  ['SIGWX', 'navaid.sigwxOv', 'sigwx-time', '21/06/2026|18:00'],
  ['PWX', 'navaid.imsPwx', 'ims-pwx-time', '21/06/2026|12:00'],
]) {
  test('a reload with ' + layer + ' already on lands on a sheet it can draw', async ({ page }) => {
    await page.addInitScript((k) => {
      try { localStorage.setItem(k, JSON.stringify({ on: true, level: '950', valid: '' })); } catch (e) {}
    }, key);
    await boot(page);
    await expect.poll(() => value(page, id)).toBe(expected);
    await expect(watermark(page)).toBeHidden();
  });
}

test('the re-poll and Now keep each chart on its own sheets', async ({ page }) => {
  await boot(page);
  await turnOn(page, 'ims-pwx-cb');
  await turnOn(page, 'sigwx-ov-cb');
  await page.evaluate(() => NavWxTime.poll());
  expect(await value(page, 'ims-pwx-time')).toBe('21/06/2026|12:00');
  expect(await value(page, 'sigwx-time')).toBe('21/06/2026|18:00');
  await page.evaluate(() => NavWxTime.live());
  expect(await value(page, 'ims-pwx-time')).toBe('21/06/2026|12:00');
  expect(await value(page, 'sigwx-time')).toBe('21/06/2026|18:00');
  await expect(watermark(page)).toBeHidden();
});

test('picking a time for one chart never moves the other', async ({ page }) => {
  await boot(page);
  await turnOn(page, 'ims-pwx-cb');
  await turnOn(page, 'sigwx-ov-cb');
  const pick = (id, v) => page.evaluate(([id, v]) => {
    const sel = document.getElementById(id);
    sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, [id, v]);
  await pick('sigwx-time', '22/06/2026|03:00');
  expect(await value(page, 'ims-pwx-time')).toBe('21/06/2026|12:00');
  await pick('ims-pwx-time', '22/06/2026|06:00');
  expect(await value(page, 'sigwx-time')).toBe('22/06/2026|03:00');
});

// Both watermarks name the chart the same way -- the layer's own name, not an acronym for
// one of them and a name for the other. The acronym belongs beside the name in the viewer's
// title (see ims-sigwx-viewer.spec.js); a stamp across the map is not where a pilot should
// be introduced to it.
for (const [lang, sigwxName, pwxName] of [
  ['en', 'Significant weather — Unavailable', 'Wind/temp — Unavailable'],
  ['he', 'מזג אוויר משמעותי — לא זמין', 'רוח/טמפרטורה — לא זמין'],
]) {
  test('the unavailable stamp names the chart (' + lang + ')', async ({ page }) => {
    await boot(page, {
      sigwx: { generatedAt: 'x', times: [sig('21/06/2026', '18:00')] },
      pwxManifest: { generatedAt: 'x', bounds: BOUNDS,
        levels: [{ level: '950', label: 'FL020', times: [pwx('21/06/2026', '12:00')] }] },
    }, lang);
    await turnOn(page, 'ims-pwx-cb');
    await turnOn(page, 'sigwx-ov-cb');
    await addOption(page, 'ims-pwx-time', '21/06/2026|18:00');
    await expect(watermark(page)).toBeVisible();
    await expect(watermark(page)).toContainText(pwxName);
    // ...and the other one's wording is the same shape, checked directly rather than by
    // arranging a second scenario for it.
    expect(await page.evaluate(() => S.wxSigwxUnavailableWatermark)).toBe(sigwxName);
  });
}

test('the stamp says WHICH valid time has no chart', async ({ page }) => {
  await boot(page, {
    sigwx: { generatedAt: 'x', times: [sig('21/06/2026', '18:00')] },
    pwxManifest: { generatedAt: 'x', bounds: BOUNDS,
      levels: [{ level: '950', label: 'FL020', times: [pwx('21/06/2026', '12:00')] }] },
  });
  await turnOn(page, 'ims-pwx-cb');
  await turnOn(page, 'sigwx-ov-cb');
  // PWX set to an hour it has no sheet for: the stamp names the hour. "Unavailable" on its
  // own reads as "this layer is broken"; the hour is the part a pilot can act on.
  await addOption(page, 'ims-pwx-time', '21/06/2026|18:00');
  await expect(watermark(page)).toContainText('21/06/2026 18:00Z');
  // Each run is isolated, or an RTL paragraph merges the clock into the Hebrew beside it.
  expect(await page.evaluate(() => {
    const line = document.querySelector('#weather-unavailable-watermark span[data-layer]');
    return Array.from(line.querySelectorAll('bdi'), b => b.textContent);
  })).toEqual(['Wind/temp — Unavailable', '21/06/2026 18:00Z']);
});

test('in Hebrew the hour still reads left to right, Z last', async ({ page }) => {
  await boot(page, {
    sigwx: { generatedAt: 'x', times: [sig('21/06/2026', '18:00')] },
    pwxManifest: { generatedAt: 'x', bounds: BOUNDS,
      levels: [{ level: '950', label: 'FL020', times: [pwx('21/06/2026', '12:00')] }] },
  }, 'he');
  await turnOn(page, 'ims-pwx-cb');
  await turnOn(page, 'sigwx-ov-cb');
  await addOption(page, 'ims-pwx-time', '21/06/2026|18:00');
  await expect(watermark(page)).toBeVisible();
  const seen = await page.evaluate(() => {
    const line = document.querySelector('#weather-unavailable-watermark span[data-layer]');
    const bdis = [...line.querySelectorAll('bdi')];
    const box = b => b.getBoundingClientRect();
    // Character by character, in the order they actually appear on screen. The string alone
    // cannot show this bug: the text content is right while the glyphs are not.
    const node = bdis[1].firstChild;
    const chars = [];
    for (let i = 0; i < node.length; i++) {
      const r = document.createRange();
      r.setStart(node, i); r.setEnd(node, i + 1);
      chars.push({ c: node.data[i], x: r.getBoundingClientRect().left });
    }
    return {
      visual: chars.sort((a, b) => a.x - b.x).map(o => o.c).join(''),
      nameIsRightOfTime: box(bdis[0]).left > box(bdis[1]).right,
    };
  });
  // Not "18:00 21/06/2026", and not "00:18" with the Z adrift -- the failure this line has
  // produced three times elsewhere in the app.
  expect(seen.visual).toBe('21/06/2026 18:00Z');
  // And in an RTL line the Hebrew name is read first, so it sits on the right.
  expect(seen.nameIsRightOfTime).toBe(true);
});

test('the named hour follows the dropdown', async ({ page }) => {
  await boot(page, {
    sigwx: { generatedAt: 'x', times: [sig('21/06/2026', '18:00'), sig('22/06/2026', '00:00')] },
    pwxManifest: { generatedAt: 'x', bounds: BOUNDS,
      levels: [{ level: '950', label: 'FL020', times: [pwx('21/06/2026', '12:00')] }] },
  });
  await turnOn(page, 'ims-pwx-cb');
  await turnOn(page, 'sigwx-ov-cb');
  await addOption(page, 'ims-pwx-time', '21/06/2026|18:00');
  await expect(watermark(page)).toContainText('21/06/2026 18:00Z');
  // A stamp that keeps naming the hour the pilot has moved away from is worse than one that
  // names none, so it is rebuilt with the selection rather than written once.
  await page.evaluate(() => {
    const sel = document.getElementById('ims-pwx-time');
    const o = document.createElement('option');
    o.value = '22/06/2026|00:00'; o.textContent = '22/06/2026 00:00Z';
    sel.appendChild(o);
    sel.value = '22/06/2026|00:00';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(watermark(page)).toContainText('22/06/2026 00:00Z');
  await expect(watermark(page)).not.toContainText('18:00Z');
});

// "time selector shouldnt depend on checkbox": each dropdown shows once its feed has loaded,
// with the chart on or off -- the hour is picked first.
test('each Valid time row is there with its chart off', async ({ page }) => {
  await boot(page);
  const hiddenBy = id => page.evaluate(id => {
    for (let el = document.getElementById(id); el; el = el.parentElement)
      if (el.hidden) return el.id || el.className;
    return null;
  }, id);
  expect(await page.evaluate(() => [document.getElementById('ims-pwx-cb').checked,
    document.getElementById('sigwx-ov-cb').checked])).toEqual([false, false]);
  expect(await hiddenBy('ims-pwx-time')).toBeNull();
  expect(await hiddenBy('sigwx-time')).toBeNull();
});
