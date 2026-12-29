// @ts-check
// The 44px touch-target rule, applied to the controls the earlier pass missed. An
// earlier round covered the zoom buttons and footer links; the hamburger — the only
// way to reach any menu on a phone — was still 42x21, the smallest target in the app
// sitting on its most-used control, and the coordinate readout (a button in disguise:
// "Click to go to coordinates") was 19px tall.
const { test, expect } = require('./_setup');

test.use({ viewport: { width: 375, height: 812 } });

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof syncLegs === 'function');
}

const box = (page, sel) => page.evaluate(s => {
  const r = document.querySelector(s).getBoundingClientRect();
  return { w: Math.round(r.width), h: Math.round(r.height), right: r.right, left: r.left };
}, sel);

test('the coordinate readout is tall enough to hit', async ({ page }) => {
  await boot(page);
  // The line is low; what takes the tap reaches past it (style.css .pos-card).
  const h = await page.evaluate(() => {
    document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting');
    const el = document.getElementById('coord-readout'), r = el.getBoundingClientRect(), x = r.left + r.width / 2;
    let n = 0;
    for (let y = Math.floor(r.top) - 40; y < r.bottom + 40; y++) if (document.elementFromPoint(x, y) === el) n++;
    return n;
  });
  expect(h).toBeGreaterThanOrEqual(43);
});

test('the go-to editor has hittable fields and still fits the screen', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => document.getElementById('coord-readout').click());
  const r = await page.evaluate(() => {
    const el = document.getElementById('coord-readout');
    const rect = el.getBoundingClientRect();
    const fields = [...el.querySelectorAll('.goto-num')].map(i => Math.round(i.getBoundingClientRect().height));
    return { editing: el.classList.contains('editing'), fields,
      onScreen: rect.right <= window.innerWidth + 1 && rect.left >= -1,
      width: Math.round(rect.width) };
  });
  expect(r.editing).toBe(true);
  expect(r.fields.length).toBe(6);
  expect(Math.min(...r.fields)).toBeGreaterThanOrEqual(30);   // was a 22px row
  expect(r.onScreen).toBe(true);                              // vertical growth only
  expect(r.width).toBeLessThanOrEqual(375);
});

test('desktop is unaffected by the touch sizing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  const r = await page.evaluate(() => {
    const c = document.getElementById('coord-readout').getBoundingClientRect();
    return { coordH: Math.round(c.height) };
  });
  expect(r.coordH).toBeLessThan(44);         // desktop keeps the compact readout
});
