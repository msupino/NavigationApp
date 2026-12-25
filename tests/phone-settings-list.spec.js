// @ts-check
// Settings in the phone's Menu sheet is a list: named groups, one row height, every value, switch
// and chevron on one edge. The desktop menu keeps its own compact rows, with none of the captions.
const { test, expect } = require('./_setup');

for (const lang of ['en', 'he']) {
  test.describe('phone Settings, ' + lang, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test('rows share one height and one edge, in named groups', async ({ page }) => {
      await page.goto('?nogist&lang=' + lang);
      await page.waitForFunction(() => document.querySelector('.deck-btn-menu') && document.querySelector('#storage-manage .mi-icon'));
      await page.locator('.deck-btn-menu').click();
      await page.locator('.tb-section[data-sec="settings"] .tb-section-head').click();
      const r = await page.evaluate(() => {
        const body = document.querySelector('.tb-section[data-sec="settings"] .tb-section-body'), rtl = document.dir === 'rtl' || document.documentElement.dir === 'rtl';
        const shown = (e) => e.getClientRects().length > 0, end = (e) => { const b = e.getBoundingClientRect(); return Math.round(rtl ? b.left : b.right); };
        const rows = [...body.querySelectorAll(':scope > .navtoggle, :scope > button')].filter(shown);
        return {
          groups: [...body.querySelectorAll('.tb-group')].filter(shown).map(g => g.textContent),
          heights: rows.map(e => [Math.round(e.getBoundingClientRect().height), e.id || e.textContent.trim().slice(0, 20)]),
          selects: [...new Set(rows.filter(e => e.matches('#lang-toggle, #theme-row, #date-format-row')).map(e => end(e.querySelector('select'))))],
          switches: [...body.querySelectorAll(':scope > .navtoggle > input[type="checkbox"]')].filter(shown).map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height), end(e)]; }),
          overflow: body.scrollWidth - body.clientWidth,
          emoji: rows.some(e => /\p{Extended_Pictographic}/u.test(e.textContent)),
        };
      });
      expect(r.groups).toHaveLength(8);
      expect(r.groups.every(g => g.trim())).toBe(true);
      expect(r.heights.filter(([h]) => h < 52 || h > 54)).toEqual([]);
      expect(r.selects).toHaveLength(1);
      expect(r.switches.length).toBeGreaterThan(4);
      for (const [w, h, e] of r.switches) { expect([w, h]).toEqual([46, 28]); expect(e).toBe(r.selects[0]); }
      expect(r.overflow).toBeLessThanOrEqual(0);
      expect(r.emoji).toBe(false);
    });
  });
}

test('the desktop menu has none of the phone captions', async ({ page }) => {
  await page.goto('?nogist&lang=en');
  await page.waitForFunction(() => window.NavAid);
  await page.locator('.tb-section[data-sec="settings"] .tb-section-head').click();
  await expect(page.locator('#theme-row')).toBeVisible();
  for (const g of await page.locator('.tb-group-phone').all()) await expect(g).toBeHidden();
});
