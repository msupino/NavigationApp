// @ts-check
// Reported from the cockpit, with a screenshot: starting a follow-me share pushed the
// rotation dial up a row.
//
// The bottom-right column sorts itself by a list of class names, and anything not on that
// list ranks last -- which is right for Leaflet's own zoom and scale, and wrong for ours.
// follow-me was never added, so its icon landed BELOW the dial the moment sharing began, and
// every control above it moved. It belongs in the in-flight group it was built for, beside
// the follow lock.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && typeof orderMapControls === 'function'
    && document.querySelector('.rotate-ctrl'));
}

// The column, top to bottom, by the class that names each control. Hidden rows are left out:
// what matters is the order of what is actually on screen.
const column = (page) => page.evaluate(() => {
  const corner = document.querySelector('.rotate-ctrl').parentNode;
  return Array.prototype.slice.call(corner.children)
    .filter(el => el.getClientRects().length)
    .map(el => (el.className || '').toString().split(/\s+/).find(c => c.endsWith('-ctrl')
      || c === 'leaflet-control-zoom' || c === 'assistant-fab-control') || el.className);
});

// Everything in that column appears on a rule of its own; force the in-flight ones on.
const goLive = (page) => page.evaluate(() => {
  NavAid.tuningDefaults.featureFollowMe.value = true;
  window.gpsLiveOn = true;
  if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
  if (typeof refreshGpsFollowControl === 'function') refreshGpsFollowControl();
  if (typeof refreshFollowMeMapControl === 'function') refreshFollowMeMapControl();
  if (typeof refreshOrientControl === 'function') refreshOrientControl();
});

test('follow-me joins the in-flight icons instead of landing under the dial', async ({ page }) => {
  await boot(page);
  await goLive(page);
  const seen = await column(page);
  expect(seen, 'follow-me is not in the column').toContain('follow-me-ctrl');
  // Beside the follow lock, which is the control it was built next to...
  expect(seen.indexOf('follow-me-ctrl')).toBe(seen.indexOf('follow-ctrl') + 1);
  // ...and above the dial, which is what moved.
  expect(seen.indexOf('follow-me-ctrl')).toBeLessThan(seen.indexOf('rotate-ctrl'));
});

test('the dial keeps its place when sharing starts', async ({ page }) => {
  await boot(page);
  await goLive(page);
  const before = await page.evaluate(() =>
    Math.round(document.querySelector('.rotate-ctrl').getBoundingClientRect().bottom));
  await page.evaluate(() => {
    // What starting a share does to this column: the icon stops being display:none.
    const wrap = document.querySelector('.follow-me-ctrl');
    wrap.style.display = '';
    orderMapControls(wrap.parentNode);
  });
  const after = await page.evaluate(() =>
    Math.round(document.querySelector('.rotate-ctrl').getBoundingClientRect().bottom));
  // The column is anchored at the bottom corner, so a row added ABOVE the dial leaves the
  // dial exactly where the pilot last saw it. A row added below it moves everything.
  expect(after).toBe(before);
});

test('Leaflet’s own controls still rank below ours', async ({ page }) => {
  await boot(page);
  await goLive(page);
  const seen = await column(page);
  const zoom = seen.indexOf('leaflet-control-zoom');
  if (zoom < 0) return;                        // not in this corner on every layout
  // Unranked is still last among the controls this app places: the zoom keys and the credits
  // sit under the whole in-flight group, which is what the fallback rank is for.
  expect(zoom).toBeGreaterThan(seen.indexOf('rotate-ctrl'));
});

// Reported next: the follow-me icon is smaller than the other icons. It was -- 34px with a
// radius of 8 and a dark ground of its own, in a column of 44px white squares with a radius
// of 4. A control that looks like it came from somewhere else reads as something else.
test('every icon in the column is the same square', async ({ page }) => {
  await boot(page);
  await goLive(page);
  const got = await page.evaluate(() => {
    const sels = ['.voice-ctrl button', '.orient-ctrl button', '.follow-ctrl button',
      '.follow-me-ctrl button', '.editlock-ctrl button'];
    return sels.map(sel => {
      const el = document.querySelector(sel);
      if (!el) return { sel, missing: true };
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { sel, w: Math.round(r.width), h: Math.round(r.height),
               radius: cs.borderTopLeftRadius, font: cs.fontSize };
    });
  });
  expect(got.filter(g => g.missing)).toEqual([]);
  for (const key of ['w', 'h', 'radius', 'font']) {
    const values = new Set(got.map(g => g[key]));
    expect([...values], key + ' disagrees: ' + JSON.stringify(got)).toHaveLength(1);
  }
});

test('sharing lights the square, not only the glyph', async ({ page }) => {
  await boot(page);
  await goLive(page);
  const got = await page.evaluate(() => {
    const btn = document.querySelector('.follow-me-ctrl button');
    const off = getComputedStyle(btn).backgroundColor;
    btn.classList.add('follow-me-on');
    return { off, on: getComputedStyle(btn).backgroundColor };
  });
  // The rest of the column shows an engaged state with a tinted ground; a coloured glyph
  // alone is what a pilot misses, and the cost of missing this one is a link still
  // broadcasting after the flight.
  expect(got.on).not.toBe(got.off);
});

// Reported, with a phone screenshot: "right side icons can be moved to the edge of the screen".
// The column is as wide as its widest control (the dial), and the 44 px buttons sat on its LEFT
// side -- wrap-reverse swaps the cross axis, so align-items: flex-end meant left -- 22 px off the
// screen edge against the left column's 10. Every control now meets the same right edge, in both
// languages, as the left column meets the left.
for (const lang of ['en', 'he']) {
  test(`the right-hand controls sit on the screen edge, as far in as the left-hand ones (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => document.body.classList.contains('deck-on') && document.querySelector('.rotate-ctrl'));
    await goLive(page);
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const W = document.documentElement.clientWidth;
      const left = document.querySelector('.edit-col-ctrl').getBoundingClientRect().left;
      const right = [...document.querySelector('.rotate-ctrl').parentNode.children]
        .filter(el => el.getClientRects().length && el.classList.contains('leaflet-control') && !el.classList.contains('leaflet-control-attribution') && !el.classList.contains('coord-readout') && !el.classList.contains('pos-card'))
        .map(el => ({ c: el.className.split(' ').find(c => c.endsWith('-ctrl') || c === 'leaflet-control-zoom') || el.className, r: Math.round(W - el.getBoundingClientRect().right) }));
      return { left: Math.round(left), right };
    });
    for (const x of m.right) expect(x.r, x.c).toBe(m.left);
    // Both gaps are the gist's (mapCtrlLeftEdgePx / mapCtrlRightEdgePx).
    await page.evaluate(() => { setTune('mapCtrlLeftEdgePx', 4); setTune('mapCtrlRightEdgePx', 2); applyTuningCssVars(); });
    await page.waitForTimeout(200);
    const g = await page.evaluate(() => ({ left: Math.round(document.querySelector('.edit-col-ctrl').getBoundingClientRect().left),
      right: Math.round(document.documentElement.clientWidth - document.querySelector('.leaflet-control-zoom').getBoundingClientRect().right) }));
    expect(g).toEqual({ left: 4, right: 2 });
  });
}
