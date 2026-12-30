const { test, expect } = require('./_setup');

// The desktop menus are the phone Menu's list: the name at the start, its value, swatch or switch at
// the end, all on one edge, and no row wraps or runs over the next.
for (const lang of ['en', 'he']) {
  test(`desktop menus: one list, one edge, nothing overlaps (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`?nogist&lang=${lang}`);
    await page.waitForFunction(() => document.querySelector('html.menubar #toolbar .tb-section') && window.closeToolbarMenus);
    for (const sec of ['build', 'view', 'display', 'charts', 'weather', 'export', 'print', 'settings']) {
      const bad = await page.evaluate((sec) => {
        closeToolbarMenus();
        const s = document.querySelector(`#toolbar .tb-section[data-sec="${sec}"]`);
        s.querySelector('.tb-section-head').click();
        const body = s.querySelector('.tb-section-body'), out = [], rtl = document.documentElement.dir === 'rtl';
        if (body.scrollWidth > body.clientWidth + 1) out.push('scrolls sideways');
        const rows = [...body.querySelectorAll('.navtoggle, .tb-section-body > button, .offline-tiles-group > button')]
          .filter((r) => r.getClientRects().length && getComputedStyle(r).visibility !== 'hidden');
        if (!rows.length) out.push('no rows');
        const ends = new Set();
        let prev = null;
        for (const r of rows) {
          const b = r.getBoundingClientRect(), name = r.textContent.trim().slice(0, 24);
          if (b.height < 31.5) out.push(`${name}: only ${b.height}px high`);
          if (prev && b.top < prev.bottom - 0.6) out.push(`${name}: over the row above`);
          prev = b;
          const kids = [...r.children].filter((k) => k.getClientRects().length).map((k) => k.getBoundingClientRect())
            .filter((k) => k.width && k.height).sort((x, y) => x.left - y.left);
          for (let i = 1; i < kids.length; i++) if (kids[i].left < kids[i - 1].right - 1) out.push(`${name}: parts overlap`);
          const box = r.querySelector(':scope > input[type="checkbox"]');
          if (box) { const q = box.getBoundingClientRect(); ends.add(Math.round(rtl ? q.left - b.left : b.right - q.right)); }
        }
        if (ends.size > 1) out.push('switches on several edges: ' + [...ends]);
        return out;
      }, sec);
      expect(bad, sec).toEqual([]);
    }
  });
}
