// @ts-check
// Per-airfield cloud ceiling + a plain-language VFR look (likely OK / marginal / below CVFR
// minima), reusing the route-check cloud-base estimate. Weather suitability only -- never the
// field's hours or a NOTAM closure.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.afCeiling && typeof NavAid.afCeiling.look === 'function');
}

test('VFR look bands from ceiling AGL vs the CVFR rule', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const L = (x) => NavAid.afCeiling.look(x);
    return {
      nodata: L(null),
      noCeiling: L({ noCeiling: true }),          // below BKN cover: no lid, VFR fine
      high: L({ ceilingFtAgl: 4000 }),
      okEdge: L({ ceilingFtAgl: 1500 }),
      marginal: L({ ceilingFtAgl: 1200 }),
      marginEdge: L({ ceilingFtAgl: 1000 }),
      below: L({ ceilingFtAgl: 800 }),
    };
  });
  expect(r).toEqual({
    nodata: 'nodata', noCeiling: 'ok', high: 'ok', okEdge: 'ok',
    marginal: 'marginal', marginEdge: 'marginal', below: 'below',
  });
});

test('estimate: broken low cloud is a ceiling, few/scattered is not', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const E = (tempC, dewC, coverPct) => NavAid.afCeiling.estimateFrom({ tempC, dewC, coverPct, t: Date.now() });
    const L = (x) => NavAid.afCeiling.look(x);
    const lowBroken = E(20, 19, 80);     // spread 1 -> ~400 ft, BKN -> a low ceiling
    const highBroken = E(20, 0, 80);     // spread 20 -> ~8000 ft, BKN -> a high ceiling
    const scattered = E(20, 19, 30);     // same low base but < BKN cover -> no lid
    return {
      lowBroken: { c: lowBroken.ceilingFtAgl, noCeiling: lowBroken.noCeiling, look: L(lowBroken) },
      highBroken: { c: highBroken.ceilingFtAgl, look: L(highBroken) },
      scattered: { c: scattered.ceilingFtAgl, noCeiling: scattered.noCeiling, look: L(scattered) },
    };
  });
  expect(r.lowBroken).toEqual({ c: 400, noCeiling: false, look: 'below' });
  expect(r.highBroken.look).toBe('ok');
  expect(r.highBroken.c).toBe(8000);
  expect(r.scattered).toEqual({ c: null, noCeiling: true, look: 'ok' });
});

test('ceiling layer toggle exists, off by default', async ({ page }) => {
  await boot(page);
  const cb = page.locator('#airfield-ceiling-cb');
  await expect(cb).toHaveCount(1);
  await expect(cb).not.toBeChecked();
});
