// @ts-check
// "Reset the clock here": any number of waypoints can restart the cumulative count at zero -- a
// landing at a field on the way, then the next part of the flight. Unlike "Start the clock here"
// (one per route, nothing before it), the legs before a reset keep their times. The planning
// form gives no ETA past a reset: the time on the ground there is not planned.
const { test, expect } = require('./_setup');

test.use({ timezoneId: 'Asia/Jerusalem' });

async function boot(page) {
  await page.addInitScript(() => {
    try {
      if (sessionStorage.getItem('__rt_init') !== '1') {
        for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
        localStorage.setItem('navaid.etd', JSON.stringify({ date: '2026-06-15', time: '09:00' }));
        sessionStorage.setItem('__rt_init', '1');
      }
    } catch (e) { /* storage blocked */ }
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => !!(window.NavAid && NavAid.navLog) && typeof draw === 'function'
    && Array.isArray(window.airfields) && window.airfields.length > 0);
  await page.evaluate(() => {
    state.waypoints = [
      { name: 'LLHZ', lat: 32.17944, lng: 34.83444 },
      { name: 'A', lat: 32.45, lng: 35.0 },
      { name: 'B', lat: 32.7, lng: 35.25 },
      { name: 'C', lat: 32.85, lng: 35.4 },
      { name: 'LLIB', lat: 32.98111, lng: 35.57194 },
    ];
    syncLegs();
    for (const leg of state.legs) { leg.inboundAltitude = 3000; leg.flightSpeed = 90; }
    draw();
  });
}

const kiteLabels = (page) => page.evaluate(() => {
  const seen = [];
  const orig = window.drawCumTimeArrow;
  window.drawCumTimeArrow = (cx, cy, ang, cumTime, ...rest) => {
    seen.push(cumTime);
    return orig.call(null, cx, cy, ang, cumTime, ...rest);
  };
  draw();
  window.drawCumTimeArrow = orig;
  return seen;
});

test('any number of waypoints can hold a reset, and pressing again clears one', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => toggleTimerReset(2))).toBe(true);
  expect(await page.evaluate(() => toggleTimerReset(3))).toBe(true);
  expect(await page.evaluate(() => routeTimerResets())).toEqual([2, 3]);
  expect(await page.evaluate(() => toggleTimerReset(2))).toBe(false);
  expect(await page.evaluate(() => routeTimerResets())).toEqual([3]);
});

test('not on the departure or the destination: there is nothing to restart', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => toggleTimerReset(0))).toBe(false);
  expect(await page.evaluate(() => toggleTimerReset(4))).toBe(false);
  expect(await page.evaluate(() => routeTimerResets())).toEqual([]);
});

test('the nav log keeps the times before a reset and counts from zero after it', async ({ page }) => {
  await boot(page);
  const rows = () => page.evaluate(() => NavAid.navLog.rows().map(r =>
    ({ leg: r.legIndex, cum: r.cumTimeH, t: r.timeH, fuel: r.cumFuelGal, mark: !!r.timerResetHere })));
  const before = await rows();
  await page.evaluate(() => { toggleTimerReset(2); draw(); });
  const after = await rows();
  // Before the reset: exactly what they were.
  for (let i = 0; i < after.length; i++) {
    if (after[i].leg < 2) expect(after[i].cum).toBeCloseTo(before[i].cum, 9);
  }
  // The first row after it reads its own time, and the count runs on from there.
  const from = after.filter(r => r.leg >= 2);
  expect(from[0].cum).toBeCloseTo(from[0].t, 9);
  expect(from[0].mark).toBe(true);
  expect(after.filter(r => r.mark)).toHaveLength(1);
  let sum = 0;
  for (const r of from) { sum += r.t; expect(r.cum).toBeCloseTo(sum, 9); }
  // Fuel is burned from the departure field whatever the clock does.
  expect(after.map(r => r.fuel)).toEqual(before.map(r => r.fuel));
});

test('a second reset restarts it again', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { toggleTimerReset(2); toggleTimerReset(3); draw(); });
  const rows = await page.evaluate(() => NavAid.navLog.rows().map(r => ({ leg: r.legIndex, cum: r.cumTimeH, t: r.timeH })));
  const leg3 = rows.filter(r => r.leg === 3);
  expect(leg3[0].cum).toBeCloseTo(leg3[0].t, 9);
});

test('the sheet marks where the count restarts', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { toggleTimerReset(2); draw(); NavAid.navLog.show(); });
  await page.waitForSelector('.navlog-table');
  const col = await page.evaluate(() => {
    const heads = [...document.querySelectorAll('.navlog-table tr')[0].children].map(t => t.textContent);
    const at = heads.indexOf('Cum time');
    return [...document.querySelectorAll('.navlog-table tr.navlog-row')]
      .map(tr => tr.children[at].textContent.trim());
  });
  expect(col.filter(v => v.startsWith('↺'))).toHaveLength(1);
  expect(col[0]).toMatch(/^\d+:\d\d$/);
});

test('the map kites keep the earlier times and restart at the reset', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { showCumTime = true; draw(); });
  const before = await kiteLabels(page);
  expect(before).toHaveLength(4);
  const own = await page.evaluate(() => { toggleTimerReset(2); draw(); return null; });
  void own;
  const after = await kiteLabels(page);
  expect(after).toHaveLength(4);                       // a reset hides no kite
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  expect(after[2]).not.toBe(before[2]);
  // Leg 2's kite is its own leg time; leg 3's is legs 2 + 3.
  const own2 = await page.evaluate(() => toHMS(routeProfile().legs[2].timeH));
  expect(after[2]).toBe(own2);
});

test('the planning form restarts the cumulative column and gives no ETA past a reset', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { toggleTimerReset(2); persist(); draw(); showFlightPlan(); });
  await page.locator('.modal-back.flight-plan').waitFor({ timeout: 5000 });
  await page.evaluate(() => { const all = document.querySelector('.fp-columns-all'); if (all) all.click(); });
  const read = () => page.evaluate(() => [...document.querySelectorAll('.flight-table tbody tr')]
    .filter(tr => tr.querySelector('td.fp-col-cumTime'))
    .map(tr => ({ cum: tr.querySelector('td.fp-col-cumTime').textContent.trim(),
      eta: tr.querySelector('td.fp-col-eta').textContent.trim() })));
  const rows = (await read()).slice(0, 4);
  const own2 = await page.evaluate(() => toHMS(routeProfile().legs[2].timeH));
  expect(rows[2].cum).toBe(own2);
  expect(rows[0].eta).toMatch(/^\d\d:\d\d/);
  expect(rows[1].eta).toMatch(/^\d\d:\d\d/);
  expect(rows[2].eta).toBe('--');
  expect(rows[3].eta).toBe('--');
});

test('the resets survive a save and a reload', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { toggleTimerReset(2); toggleTimerReset(3); persist(); });
  expect(await page.evaluate(() => serializeRoute().waypoints.map(w => !!w.timerReset)))
    .toEqual([false, false, true, true, false]);
  await page.reload();
  await page.waitForFunction(() => typeof routeTimerResets === 'function' && state.waypoints.length === 5);
  expect(await page.evaluate(() => routeTimerResets())).toEqual([2, 3]);
});

test('the inspector offers it on a mid-route point, lights it, and takes it back', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.selected = { type: 'wp', index: 2 }; showInspector(); });
  const btn = page.locator('#insp-timer-reset-btn');
  await expect(btn).toHaveText('Reset the clock here');
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  expect(await page.evaluate(() => routeTimerResets())).toEqual([2]);
  await expect(page.locator('#insp-timer-reset-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#insp-timer-reset-status')).toBeVisible();
  await page.locator('#insp-timer-reset-btn').click();
  expect(await page.evaluate(() => routeTimerResets())).toEqual([]);
  await expect(page.locator('#insp-timer-reset-status')).toHaveCount(0);
});

// Dim, never hide (asked): the button is there, dimmed, so the panel's buttons keep their places.
test('the inspector dims it on the departure and the destination, with the reason', async ({ page }) => {
  await boot(page);
  for (const i of [0, 4]) {
    await page.evaluate((i) => { state.selected = { type: 'wp', index: i }; showInspector(); }, i);
    await expect(page.locator('#insp-timer-reset-btn')).toBeDisabled();
    await expect(page.locator('#insp-timer-reset-btn')).toHaveAttribute('title', /departure or the destination/);
  }
});

// A known airfield in the middle of the route is where a pilot lands on the way: on by default,
// and the inspector can switch it off (and back on).
test('a mid-route airfield resets by default, and the inspector can switch it off', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const mg = airfields.find(a => a.name === 'LLMG');
    state.waypoints.splice(2, 0, { name: 'LLMG', lat: mg.lat, lng: mg.lng });
    syncLegs();
    for (const leg of state.legs) { leg.inboundAltitude = 3000; leg.flightSpeed = 90; }
    draw();
  });
  expect(await page.evaluate(() => routeTimerResets())).toEqual([2]);
  expect(await page.evaluate(() => 'timerReset' in state.waypoints[2])).toBe(false);
  await page.evaluate(() => { state.selected = { type: 'wp', index: 2 }; showInspector(); });
  await expect(page.locator('#insp-timer-reset-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#insp-timer-reset-status')).toContainText('airfield');
  await page.locator('#insp-timer-reset-btn').click();
  expect(await page.evaluate(() => routeTimerResets())).toEqual([]);
  expect(await page.evaluate(() => state.waypoints[2].timerReset)).toBe(0);
  expect(await page.evaluate(() => serializeRoute().waypoints[2].timerReset)).toBe(0);
  await expect(page.locator('#insp-timer-reset-btn')).toHaveAttribute('aria-pressed', 'false');
  // Back on: that is the default, so nothing is stored.
  await page.locator('#insp-timer-reset-btn').click();
  expect(await page.evaluate(() => routeTimerResets())).toEqual([2]);
  expect(await page.evaluate(() => 'timerReset' in state.waypoints[2])).toBe(false);
});

test('an airfield at either end is not a reset', async ({ page }) => {
  await boot(page);
  // LLHZ and LLIB are the ends of the boot route.
  expect(await page.evaluate(() => routeTimerResets())).toEqual([]);
});
