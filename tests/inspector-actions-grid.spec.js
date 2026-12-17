// @ts-check
// Asked, with a screenshot of the desktop waypoint panel: "too many buttons hide major part of
// details" -- eight full-width buttons, one per row, covered most of the panel. Then, pointing at
// the phone's three-across grid: "this". The desktop panel lays its actions out the same way.
const { test, expect } = require('./_setup');

for (const [label, vp] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
  test(`${label}: the waypoint panel's eight actions sit three across, in three rows`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof state !== 'undefined' && typeof showInspector === 'function');
    const r = await page.evaluate(() => {
      state.waypoints = [{ name: 'LLHZ', lat: 32.17944, lng: 34.83444 }, { name: 'FRDIS', lat: 32.5917, lng: 34.9467 }];
      state.legs = []; state.notes = []; syncLegs(); draw();
      state.selected = { type: 'wp', index: 0 }; showInspector();
      const btns = [...document.querySelectorAll('#insp-body .insp-actions > .insp-btn')];
      // One row = buttons whose vertical middles are within 20 px (Delete keeps a small gap above it).
      const mids = btns.map(b => { const q = b.getBoundingClientRect(); return (q.top + q.bottom) / 2; }).sort((a, b) => a - b);
      const perRow = [];
      let last = -1e9;
      for (const m of mids) { if (m - last > 20) perRow.push(0); perRow[perRow.length - 1]++; last = m; }
      return { count: btns.length, perRow,
        minH: Math.min(...btns.map(b => b.getBoundingClientRect().height)) };
    });
    expect(r.count).toBe(8);
    expect(r.perRow).toEqual([3, 3, 2]);
    expect(r.minH).toBeGreaterThanOrEqual(label === 'phone' ? 44 : 32);
  });
}
