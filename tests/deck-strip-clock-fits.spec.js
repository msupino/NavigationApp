// @ts-check
// Reported from a phone in Hebrew: the hour in the top strip -- the button that opens the time
// slider -- was cut to ":00Z", half off the strip, because "English" beside the globe took the
// line's room. The switch is now the other language's name OR the globe, never both, and the same
// in English and Hebrew: the name when the line fits beside it in both, else the globe.
const { test, expect } = require('./_setup');

// At 390 px Chromium's monospace fits with no pixel to spare; the phone's own monospace is wider.
// 375 px (an iPhone mini or SE) is short by a few pixels here too.
for (const [lang, w] of [['he', 375], ['en', 375], ['he', 390]]) {
  test('the strip hour fits whole on a ' + w + ' px phone (' + lang + ')', async ({ page }) => {
    await page.setViewportSize({ width: w, height: 844 });
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => document.querySelector('.deck-strip-clock'));
    const r = await page.evaluate(() => {
      const line = document.querySelector('.deck-strip-sub');
      const sub = line.getBoundingClientRect();
      const btn = document.querySelector('.deck-strip-clock').getBoundingClientRect();
      const lang = document.querySelector('.deck-strip-lang');
      return { over: line.scrollWidth - line.clientWidth, sub: [sub.left, sub.right], btn: [btn.left, btn.right], label: lang.getAttribute('aria-label') };
    });
    expect(r.over, 'the line overflows its column: ' + JSON.stringify(r)).toBeLessThanOrEqual(1);
    expect(r.btn[0], JSON.stringify(r)).toBeGreaterThanOrEqual(r.sub[0] - 0.5);
    expect(r.btn[1], JSON.stringify(r)).toBeLessThanOrEqual(r.sub[1] + 0.5);
    // Globe alone or not, the switch still says what it does.
    expect(r.label).toBeTruthy();
  });
}

const look = (page) => page.evaluate(() => {
  const b = document.querySelector('.deck-strip-lang');
  const vis = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
  return { name: vis(b.querySelector('.lang-quick-label')), globe: vis(b.querySelector('svg')) };
});

for (const w of [340, 375, 390, 430, 600]) {
  test('name or globe, never both, the same in both languages at ' + w + ' px', async ({ page }) => {
    await page.setViewportSize({ width: w, height: 844 });
    const seen = [];
    for (const lang of ['he', 'en']) {
      await page.goto('?lang=' + lang + '&nogist');
      await page.waitForFunction(() => document.querySelector('.deck-strip-clock'));
      const l = await look(page);
      expect(l.name !== l.globe, lang + ' ' + JSON.stringify(l)).toBe(true);
      seen.push(l.name);
    }
    expect(seen[0], 'Hebrew and English show the same kind of switch').toBe(seen[1]);
  });
}

test('a wide phone shows the language name', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => document.querySelector('.deck-strip-clock'));
  if (!(await page.evaluate(() => document.body.classList.contains('deck-on')))) test.skip();
  expect(await page.evaluate(() => document.querySelector('.deck-strip').classList.contains('deck-strip-tight'))).toBe(false);
  await expect(page.locator('.deck-strip-lang .lang-quick-label')).toBeVisible();
  await expect(page.locator('.deck-strip-lang svg')).toBeHidden();
});

// Reported again from a phone in Hebrew, with the globe already alone: "12-14 05:00Z" came out
// as ".14 05:00Z" -- the date half cut -- with the record button live beside it. When even the
// globe leaves too little, the Zulu clock gives up its seconds first, then the look-ahead its
// date when that date is today; the hour itself is never cut.
// Past 22:00Z the look-ahead is tomorrow, and a date that is not today has to stay: the CI run
// at 22:01Z overflowed by 29 px. Both hours are pinned with a fixed clock, so the result no longer
// depends on when the suite runs.
for (const lang of ['he', 'en']) for (const [when, at] of [['morning', '2026-12-14T10:01:00Z'], ['past 22:00Z', '2026-12-14T22:01:00Z']]) {
  test('a strip too narrow even for the globe still shows the whole hour (' + lang + ', ' + when + ')', async ({ page }) => {
    await page.clock.install({ time: new Date(at) });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => document.querySelector('.deck-strip-clock'));
    // Look two hours ahead, so the button carries a date and a time, as on the phone.
    await page.evaluate(() => {
      const r = document.querySelector('#map-time input[type="range"]');
      if (r) { r.value = String(Math.min(Number(r.max) || 2, 2)); r.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    await page.clock.runFor(1500);
    const r = await page.evaluate(() => {
      const line = document.querySelector('.deck-strip-sub');
      const sub = line.getBoundingClientRect();
      const btn = document.querySelector('.deck-strip-clock').getBoundingClientRect();
      return { over: line.scrollWidth - line.clientWidth, sub: [sub.left, sub.right], btn: [btn.left, btn.right], text: line.textContent };
    });
    expect(r.over, 'the line overflows its column: ' + JSON.stringify(r)).toBeLessThanOrEqual(1);
    expect(r.btn[0], JSON.stringify(r)).toBeGreaterThanOrEqual(r.sub[0] - 0.5);
    expect(r.btn[1], JSON.stringify(r)).toBeLessThanOrEqual(r.sub[1] + 0.5);
    expect(r.text, 'the look-ahead hour is there').toMatch(/\d\d:\d\dZ/);
    // Tomorrow's date stays on the button: 00:00Z alone would read as this morning.
    if (when !== 'morning') await expect(page.locator('.deck-strip-clock')).toContainText('12-15 00:00Z');
  });
}
