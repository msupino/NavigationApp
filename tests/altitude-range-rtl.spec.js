// @ts-check
// A range of altitudes reads low to high, left to right, in Hebrew too. Found taking the store pictures
// (Dec 28): an airspace label read "8000 – 2500" on the Hebrew map, the numbers swapped by the
// right-to-left line they stand on.
const { test, expect } = require('./_setup');

for (const lang of ['en', 'he']) {
  test(`altitude ranges keep their order (${lang})`, async ({ page }) => {
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => typeof airspaceLimitText === 'function' && typeof airwayLimitText === 'function');
    const order = await page.evaluate(() => {
      // Where each number lands on a line of the page's own direction, as in a panel or on the map.
      const at = (text, a, b) => {
        const el = document.createElement('div');
        el.style.cssText = 'position:fixed;top:0;left:0;width:600px;font:16px sans-serif';
        el.textContent = text; document.body.appendChild(el);
        const x = (w) => { const r = document.createRange(), i = text.indexOf(w); r.setStart(el.firstChild, i); r.setEnd(el.firstChild, i + w.length); return r.getBoundingClientRect().left; };
        const ok = x(a) < x(b); el.remove(); return ok;
      };
      return {
        area: at(airspaceLimitText({ lowerFt: 2500, upperFt: 8000 }), '2500', '8000'),
        ground: at(airspaceLimitText({ lowerFt: 0, upperFt: 3000 }), S.airspaceGnd || 'GND', '3000'),
        airway: at(airwayLimitText({ lower: 6000, upper: 'FL370', mea: 7000 }), '6000', 'FL370'),
        run: at(ltrRun('1,500 ft–3,000 ft'), '1,500', '3,000'),
      };
    });
    expect(order).toEqual({ area: true, ground: true, airway: true, run: true });
  });
}
