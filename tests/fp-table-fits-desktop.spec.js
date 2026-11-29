// @ts-check
// Seen while fixing the phone VOR row: at 1280 px the flight-plan table, with both VORs on, was
// 1471 px in a 1148 px window -- Radial 1/2, DME 1/2, Freq and the row's delete were past its
// edge. Units now sit under their header, desktop cells pad 6 px, and header names may wrap.
// And the empty Alt field read "Unknow": the number spinner took the room of its placeholder.
const { test, expect } = require('./_setup');

for (const lang of ['en', 'he']) {
  test(`desktop 1280 (${lang}): the whole plan table fits, delete column included`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => typeof showFlightPlan === 'function' && Array.isArray(airfields)
      && airfields.length && typeof vors !== 'undefined' && vors && vors.length);
    await page.evaluate(() => {
      document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting');
      const a = airfields.find(x => x.name === 'LLBS'), b = airfields.find(x => x.name === 'LLHZ');
      state.waypoints = [{ lat: a.lat, lng: a.lng, name: 'LLBS' }, { lat: b.lat, lng: b.lng, name: 'LLHZ' }];
      syncLegs(); draw(); setReferenceVor('ROP'); setReferenceVor2('NAT'); showFlightPlan();
    });
    const sc = page.locator('.modal-back.flight-plan .fp-scroll');
    await expect(sc.locator('.flight-table')).toBeVisible();
    const m = await sc.evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    expect(m.sw, JSON.stringify(m)).toBeLessThanOrEqual(m.cw + 1);
    // The unit is under the name, and the header still reads as before.
    const timeTh = sc.locator('thead th.fp-col-time');
    await expect(timeTh.locator('.fp-th-unit')).toHaveCount(1);
    // The empty Alt field shows its whole placeholder.
    const fit = await sc.locator('tbody td.fp-col-alt input').first().evaluate(inp => {
      const probe = document.createElement('span'); const cs = getComputedStyle(inp);
      const ph = getComputedStyle(inp, '::placeholder');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:' + cs.font + ';font-weight:' + ph.fontWeight;
      probe.textContent = inp.placeholder; document.body.appendChild(probe);
      const need = probe.getBoundingClientRect().width; probe.remove();
      const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      return { need: Math.ceil(need), room: Math.floor(inp.getBoundingClientRect().width - pad), text: inp.placeholder, val: inp.value };
    });
    expect(fit.val).toBe('');
    expect(fit.room, JSON.stringify(fit)).toBeGreaterThanOrEqual(fit.need);
  });
}
