// @ts-check
// Reported on an iPhone in Hebrew, showing location: the strip read "37 kt · 133 ft · 078° סלול…".
// Two cuts on one line. The flight name was forced left-to-right, so a Hebrew name lost its
// START to the ellipsis ("מסלול" became "סלול…"). And when the name gave way exactly to the
// numbers, the speed sat on the line's clip edge with no pixel to spare, and the device's
// rounding cut the "3" in half.
const { test, expect } = require('./_setup');

async function strip(page, lang, wps) {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => document.body.classList.contains('deck-on') && !!document.querySelector('.deck-strip-vals'));
  return page.evaluate(async (wps) => {
    new Function('gpsLiveOn = true')();
    document.getElementById('gps-readout').textContent = '37 kt · 133 ft · 078°';
    state.waypoints = wps;
    window.dispatchEvent(new Event('resize'));
    await new Promise(res => setTimeout(res, 700));
    const v = document.querySelector('.deck-strip-vals'), line = v.parentElement;
    const leg = document.querySelector('.deck-strip-leg');
    const vr = v.getBoundingClientRect(), lr = line.getBoundingClientRect();
    const cs = getComputedStyle(line);
    // The clip edge is the line's padding box; the numbers need room inside it.
    const clipL = lr.left + parseFloat(cs.borderLeftWidth), clipR = lr.right - parseFloat(cs.borderRightWidth);
    return { legDir: getComputedStyle(leg).direction, leg: leg.textContent, vals: v.textContent,
      spareL: vr.left - clipL, spareR: clipR - vr.right };
  }, wps);
}

test('a Hebrew flight name is cut at its end, not its start', async ({ page }) => {
  const r = await strip(page, 'he', [{ name: 'מסלול לטיסה צפונה', lat: 32, lng: 34.8 }]);
  expect(r.leg).toBe('מסלול לטיסה צפונה');
  expect(r.legDir).toBe('rtl');
});

test('a Latin flight name still reads left to right in Hebrew', async ({ page }) => {
  const r = await strip(page, 'he', [{ name: 'LLHZ', lat: 32, lng: 34.8 }, { name: 'LLEV', lat: 32.1, lng: 34.9 }]);
  expect(r.legDir).toBe('ltr');
});

for (const lang of ['he', 'en']) {
  test(`the speed keeps a margin from the clip edge when the name gives way (${lang})`, async ({ page }) => {
    const r = await strip(page, lang, [{ name: 'מסלול לטיסה צפונה ארוכה מאוד', lat: 32, lng: 34.8 }]);
    expect(r.vals).toBe('37 kt · 133 ft · 078°');
    // Hebrew: the numbers are on the left, so the left edge is where they would be cut.
    expect(lang === 'he' ? r.spareL : r.spareR).toBeGreaterThanOrEqual(2);
  });
}
