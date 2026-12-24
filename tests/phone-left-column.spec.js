// @ts-check
// Reported with an iPhone screenshot: the new line tool made the left button column one longer,
// and its last button covered the Legend button. Two causes: the column started a notch's height
// too low (the strip's height already holds the status bar, and .leaflet-top added it again), and
// the Legend button kept 46 px of empty chart under it.
const { test, expect } = require('./_setup');

const PHONES = [
  // An iPhone in the installed app: status bar and home indicator.
  { name: 'iPhone with a notch', w: 402, h: 874, top: 59, bottom: 34 },
  { name: 'iPhone mini', w: 375, h: 812, top: 50, bottom: 34 },
  { name: 'phone', w: 390, h: 844, top: 0, bottom: 0 },
  { name: 'short phone', w: 375, h: 667, top: 20, bottom: 0 },
  { name: 'small phone', w: 360, h: 640, top: 0, bottom: 0 },
];

for (const p of PHONES) for (const lang of ['en', 'he']) {
  test(`${p.name}, ${lang}: the left column, the legend and the totals stay apart`, async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: p.top, bottom: p.bottom } });
    await page.setViewportSize({ width: p.w, height: p.h });
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => window.NavAid && typeof NavAid.refreshMobileDeck === 'function' &&
      typeof draw === 'function' && typeof fitRouteSummary === 'function');
    await page.waitForFunction(() => {
      const b = document.getElementById('boot-loading');
      return !b || b.hidden || getComputedStyle(b).display === 'none';
    });
    // Long totals, as a real route's.
    await page.evaluate((he) => {
      const el = document.getElementById('route-summary');
      el.style.display = '';
      el.textContent = he ? '20 קטעים · 169.9 NM · 1:42:45 · 17.3 גלון' : '20 legs · 169.9 NM · 1:42:45 · 17.3 gal';
      fitRouteSummary(true);
    }, lang === 'he');
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const box = (/** @type {Element} */ e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
      const one = (/** @type {string} */ s) => { const e = document.querySelector(s); return e && e.getClientRects().length ? box(e) : null; };
      const pill = /** @type {HTMLElement} */ (document.getElementById('route-summary'));
      return {
        col: [...document.querySelectorAll('.edit-col-ctrl button')].filter(e => e.getClientRects().length).map(box),
        legend: one('#legend-toggle'), pill: one('#route-summary'), coord: one('#coord-readout'),
        strip: one('.deck-strip'), bar: one('#deck-bar'), zoom: one('.leaflet-control-zoom'), dial: one('#zoom-readout, .zoom-readout'),
        cut: pill.scrollWidth - pill.clientWidth,
      };
    });
    const apart = (/** @type {any} */ a, /** @type {any} */ b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
    expect(m.col.length).toBeGreaterThan(8);
    expect(m.strip && m.legend && m.pill && m.bar && m.coord).toBeTruthy();
    // One notch, not two: the column starts just under the strip.
    expect(m.col[0].t - m.strip.b).toBeLessThanOrEqual(12);
    expect(m.col[0].t).toBeGreaterThanOrEqual(m.strip.b);
    for (const b of m.col) {
      expect(apart(b, m.legend), 'a column button on the legend').toBe(true);
      expect(apart(b, m.pill), 'a column button on the totals').toBe(true);
    }
    for (const k of ['coord', 'zoom', 'dial']) if (m[k]) {
      expect(apart(m[k], m.legend), k + ' on the legend').toBe(true);
      expect(apart(m[k], m.pill), k + ' on the totals').toBe(true);
    }
    // Down at the bottom edge, just above the deck.
    expect(m.legend.b).toBeLessThanOrEqual(m.bar.t);
    expect(m.bar.t - m.legend.b).toBeLessThanOrEqual(14);
    expect(m.cut).toBeLessThanOrEqual(1);
  });
}
