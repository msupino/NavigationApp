// @ts-check
// Reported with a screenshot of the View menu: "VOR 1" sat above its picker and "VOR 2" beside
// its own. VOR 2's row was added later without VOR 1's layout rules. Both rows share one
// layout: on the desktop the name at the start and the picker at the end of one line, like every row.
const { test, expect } = require('./_setup');

for (const [name, size] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
  for (const lang of ['he', 'en']) {
    test(`${name} (${lang}): VOR 1 and VOR 2 pickers share one layout`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.addInitScript(() => { try { localStorage.setItem('navaid.sec.view', '1'); } catch (e) {} });
      await page.goto('?lang=' + lang + '&nogist');
      await page.waitForFunction(() => typeof vors !== 'undefined' && vors && vors.length
        && document.querySelectorAll('#vor-ref-select-2 option').length > 1);
      // Measured with the View section showing, however this layout hosts it.
      const rows = await page.evaluate(() => {
        const sec = document.querySelector('.tb-section[data-sec="view"]');
        sec.classList.add('open');
        for (const el of [sec, ...sec.querySelectorAll('*')]) {
          if (getComputedStyle(el).display === 'none' && el.contains(document.getElementById('vor-ref-row'))) el.style.display = 'block';
        }
        return ['#vor-ref-row', '#vor-ref-row-2'].map(id => {
          const row = document.querySelector(id);
          const lbl = row.querySelector('span').getBoundingClientRect();
          const sel = row.querySelector('select').getBoundingClientRect();
          const box = row.getBoundingClientRect();
          return { id, labelAbove: lbl.bottom <= sel.top + 1, selW: Math.round(sel.width), rowW: Math.round(box.width) };
        });
      });
      for (const r of rows) {
        expect(r.labelAbove, JSON.stringify(rows)).toBe(name === 'phone');
      }
      expect(Math.abs(rows[0].selW - rows[1].selW), JSON.stringify(rows)).toBeLessThanOrEqual(1);
    });
  }
}
