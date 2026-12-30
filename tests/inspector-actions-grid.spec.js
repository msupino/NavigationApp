// @ts-check
// Asked, with a screenshot of the desktop waypoint panel: "too many buttons hide major part of
// details" -- eight full-width buttons, one per row, covered most of the panel. Then, pointing at
// the phone's three-across grid: "this". The desktop panel lays its actions out the same way.
const { test, expect } = require('./_setup');

for (const [label, vp] of [['phone', { width: 390, height: 844 }]]) {
  test(`${label}: the waypoint panel's eight actions sit four across, in two rows`, async ({ page }) => {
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
    expect(r.perRow).toEqual([4, 4]);
    expect(r.minH).toBeGreaterThanOrEqual(44);
  });
}

// Asked: "review all inspectors for buttons issues like the vor had" -- on the desktop panel
// (280 px) three across squeezed "Reset waypoint name", "Mark as turning point" and "Add
// identification-point marker" to three lines each, and the leg's five split 3 + 2. Two across,
// as the VOR's four already were: no label over two lines, in either language. The phone keeps
// its own grid (above; four across since Dec 30, icon over label).
for (const lang of ['en', 'he']) {
  test(`desktop (${lang}): every panel's actions sit four a row, no label over three lines`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => typeof state !== 'undefined' && typeof showInspector === 'function' && typeof loadVors === 'function');
    const out = await page.evaluate(async () => {
      await loadVors();
      state.waypoints = [{ name: 'LLHZ', lat: 32.17944, lng: 34.83444 }, { name: 'P1', lat: 32.45, lng: 34.95 }, { name: 'FRDIS', lat: 32.5917, lng: 34.9467 }];
      state.legs = []; state.notes = []; syncLegs(); draw();
      const measure = () => {
        const btns = [...document.querySelectorAll('#insp-body .insp-actions > .insp-btn')].filter(b => b.offsetParent);
        const mids = btns.map(b => { const q = b.getBoundingClientRect(); return (q.top + q.bottom) / 2; }).sort((a, b) => a - b);
        const perRow = [];
        let last = -1e9;
        for (const m of mids) { if (m - last > 20) perRow.push(0); perRow[perRow.length - 1]++; last = m; }
        // Lines of label text: distinct line tops over the button's text nodes (not its icon).
        const lines = (b) => {
          const tops = new Set();
          const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            if (!n.textContent.trim()) continue;
            const r = document.createRange(); r.selectNodeContents(n);
            for (const q of r.getClientRects()) if (q.width > 1) tops.add(Math.round(q.top / 6));
          }
          return tops.size;
        };
        const top = Math.min(...btns.map(b => b.getBoundingClientRect().top));
        const bottom = Math.max(...btns.map(b => b.getBoundingClientRect().bottom));
        return { perRow, maxLines: Math.max(0, ...btns.map(lines)), height: bottom - top,
          wrapped: btns.filter(b => lines(b) > 3).map(b => b.textContent.trim()) };
      };
      const res = {};
      for (const [k, sel] of [['wp', { type: 'wp', index: 1 }], ['leg', { type: 'leg', index: 0 }],
        ['vor', { type: 'vor', index: vors.findIndex(v => v.ident === 'NAT') }]]) {
        state.selected = sel; showInspector();
        res[k] = measure();
      }
      return res;
    });
    expect(out.wp.perRow).toEqual([4, 4]);
    expect(out.leg.perRow).toEqual([4, 1]);
    expect(out.vor.perRow).toEqual([4]);
    for (const k of ['wp', 'leg', 'vor']) expect(out[k].wrapped, k).toEqual([]);
    // Since Dec 30 the tiles of the phone ("match mobile"), in a panel 352 px wide, icon over label.
    // No taller than the three-across block was (152 px for the waypoint's eight): the panel's
    // details are what it is for ("inspector info was too small").
    expect(out.wp.height).toBeLessThanOrEqual(180);
  });
}
