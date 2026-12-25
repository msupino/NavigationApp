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

for (const lang of ['en', 'he']) {
  test.describe('every phone menu, ' + lang, () => {
    test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    test('is the same list: one edge, no overflow, no keyboard hints', async ({ page }) => {
      await page.goto('?nogist&lang=' + lang);
      await page.waitForFunction(() => document.querySelector('.deck-btn-menu') && document.querySelector('#undo .mi-key'));
      await page.locator('.deck-btn-menu').click();
      for (const sec of ['build', 'view', 'display', 'charts', 'weather', 'export', 'print']) {
        const head = page.locator(`.tb-section[data-sec="${sec}"] .tb-section-head`);
        await head.click();
        const r = await page.evaluate((sec) => {
          const body = document.querySelector(`.tb-section[data-sec="${sec}"] .tb-section-body`), rtl = document.documentElement.dir === 'rtl';
          const B = body.getBoundingClientRect(), shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
          const end = (e) => { const b = e.getBoundingClientRect(); return Math.round(rtl ? b.left - B.left : B.right - b.right); };
          const rows = [...body.querySelectorAll('.navtoggle')].filter(shown);
          return {
            ends: [...new Set(rows.flatMap(e => [...e.querySelectorAll(':scope > input[type="checkbox"], :scope > select, :scope > .slider-reset')]).filter(shown).map(end))],
            out: [...body.querySelectorAll('button, label, select, input')].filter(shown).filter(e => { const b = e.getBoundingClientRect(); return b.left < B.left - 1 || b.right > B.right + 1; }).map(e => e.id),
            low: [...rows, ...[...body.querySelectorAll(':scope > button')].filter(shown)].filter(e => e.getBoundingClientRect().height < 44).map(e => e.id || e.textContent.trim()),
            keys: [...body.querySelectorAll('.mi-key')].filter(shown).length,
          };
        }, sec);
        expect(r.ends.length, sec + ' ends ' + r.ends).toBeLessThanOrEqual(1);
        expect(r.out, sec).toEqual([]);
        expect(r.low, sec).toEqual([]);
        expect(r.keys, sec).toBe(0);
        await head.click();
      }
    });
  });
}

test('the desktop menu has none of the phone captions', async ({ page }) => {
  await page.goto('?nogist&lang=en');
  await page.waitForFunction(() => window.NavAid);
  await page.locator('.tb-section[data-sec="settings"] .tb-section-head').click();
  await expect(page.locator('#theme-row')).toBeVisible();
  for (const g of await page.locator('.tb-group-phone').all()) await expect(g).toBeHidden();
  // ...and keeps its keyboard hints.
  await page.locator('.tb-section[data-sec="build"] .tb-section-head').click();
  await expect(page.locator('#undo .mi-key')).toBeVisible();
  await expect(page.locator('#undo')).toContainText('Undo (Ctrl-Z)');
});
