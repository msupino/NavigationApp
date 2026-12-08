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

test('a control-zone field uses the AIP 1,500 ft ceiling gate; others keep the 1,000 ft band', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => loadAirfields());
  await page.waitForFunction(() => Array.isArray(window.airfields) && airfields.length > 0);
  await page.evaluate(async () => { if (typeof loadCtrBoundaries === 'function') await loadCtrBoundaries(); });
  const r = await page.evaluate(() => {
    const ac = NavAid.afCeiling;
    const af = (n) => airfields.find(a => a.name === n);
    const ceil = (c) => ({ ceilingFtAgl: c, observed: false, estimated: true, noCeiling: false });
    const hz = af('LLHZ');   // in a CTR
    const rs = af('LLRS');   // not in a CTR
    return {
      hzHasCtr: ac.fieldHasCtr(hz), rsHasCtr: ac.fieldHasCtr(rs),
      hz1200: ac.look(ceil(1200), hz),  // < 1500 -> below
      hz1600: ac.look(ceil(1600), hz),  // 1500..1700 -> marginal
      hz1800: ac.look(ceil(1800), hz),  // >= 1700 -> ok
      rs1200: ac.look(ceil(1200), rs),  // non-CTR, >= 1000 -> marginal
      rs900: ac.look(ceil(900), rs),    // non-CTR, < 1000 -> below
      hzClear: ac.look({ noCeiling: true }, hz),  // no lid -> ok even in a CTR
    };
  });
  expect(r.hzHasCtr).toBe(true);
  expect(r.rsHasCtr).toBe(false);
  expect(r.hz1200).toBe('below');
  expect(r.hz1600).toBe('marginal');
  expect(r.hz1800).toBe('ok');
  expect(r.rs1200).toBe('marginal');
  expect(r.rs900).toBe('below');
  expect(r.hzClear).toBe('ok');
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

// A fake fetch (model: low broken cloud everywhere) and a fake METAR file (one field reporting a
// high ceiling) -- so we can prove the reported value beats the model at live time, with no network.
async function seed(page) {
  await page.evaluate(() => loadAirfields());
  await page.waitForFunction(() => Array.isArray(window.airfields) && airfields.length > 0);
  await page.evaluate(async () => {
    const now = new Date();
    const hr = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours()));
    const iso = hr.toISOString().slice(0, 16);                 // YYYY-MM-DDTHH:00
    const fakeFetch = async () => ({
      ok: true,
      json: async () => airfields.map(() => ({
        elevation: 50,
        hourly: { time: [iso], temperature_2m: [20], dew_point_2m: [19], cloud_cover_low: [80] },
      })),
    });
    const fakeWx = async () => ({ stations: { LLHZ: { metar: { clouds: [{ cover: 'BKN', base: 3000 }], obsTime: Math.floor(Date.now() / 1000) } } } });
    await NavAid.afCeiling.fetchCeilings(airfields, { fetch: fakeFetch });
    await NavAid.afCeiling.loadObserved({ loadWxFile: fakeWx });
  });
}

test('reported ceiling beats the model at live; model estimate elsewhere', async ({ page }) => {
  await boot(page);
  await seed(page);
  const r = await page.evaluate(() => {
    const af = (name) => airfields.find(a => a.name === name);
    const ac = NavAid.afCeiling;
    // LLHZ reports BKN030 -> observed ceiling 3000 AGL -> OK, beating the model's low broken.
    const hz = ac.resolvedFor(af('LLHZ'), 0);
    // A field with no METAR falls to the model: ~400 ft broken -> below CVFR minima, estimated.
    const other = airfields.find(a => a.name !== 'LLHZ');
    const est = ac.resolvedFor(other, 0);
    return {
      hz: { observed: hz && hz.observed, c: hz && hz.ceilingFtAgl, look: ac.look(hz) },
      est: { observed: est && est.observed, estimated: est && est.estimated, look: ac.look(est) },
    };
  });
  expect(r.hz).toEqual({ observed: true, c: 3000, look: 'ok' });
  expect(r.est.observed).toBe(false);
  expect(r.est.estimated).toBe(true);
  expect(r.est.look).toBe('below');
});

test('the airfield inspector shows the ceiling, source and VFR look', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => typeof showInspector === 'function');
  await seed(page);
  await page.evaluate(() => {
    state.selected = { type: 'airfield', index: airfields.findIndex(a => a.name === 'LLHZ') };
    showInspector();
  });
  await expect(page.locator('#inspector')).toBeVisible();
  const txt = await page.locator('.airfield-ceiling-val').first().innerText();
  expect(txt).toMatch(/3,000 ft AGL/);
  expect(txt.toLowerCase()).toContain('reported');
  expect(txt).toMatch(/likely OK/);
});

test('flight plan flags a route airfield that may be below CVFR minima', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => typeof showFlightPlan === 'function' && typeof loadAirfields === 'function');
  await page.evaluate(() => loadAirfields());
  await page.waitForFunction(() => Array.isArray(window.airfields) && airfields.length > 0);
  await page.evaluate(async () => {
    const now = new Date();
    const times = [];
    for (let h = 0; h < 8; h++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours() + h));
      times.push(d.toISOString().slice(0, 16));
    }
    const fakeFetch = async () => ({
      ok: true,
      json: async () => airfields.map(() => ({
        elevation: 50,
        hourly: {
          time: times.slice(),
          temperature_2m: times.map(() => 20),
          dew_point_2m: times.map(() => 19),      // spread 1 -> ~400 ft
          cloud_cover_low: times.map(() => 80),   // broken -> a lid
        },
      })),
    });
    await NavAid.afCeiling.fetchCeilings(airfields, { fetch: fakeFetch });
    // Two fields with no METAR (not LLHZ) as departure + destination, so both use the estimate.
    const pick = airfields.filter(a => a.name !== 'LLHZ').slice(0, 2);
    state.waypoints = pick.map(a => ({ lat: a.lat, lng: a.lng, name: a.name }));
    syncLegs(); draw();
    showFlightPlan();
  });
  await expect(page.locator('#fp-ceiling-finding')).toBeVisible();
  const txt = await page.locator('#fp-ceiling-finding').innerText();
  expect(txt).toContain('may be below CVFR minima');
  expect(txt.toLowerCase()).toContain('est.');
});
