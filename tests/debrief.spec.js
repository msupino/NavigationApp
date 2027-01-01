// The flight debrief (debrief.js) and the recordings made for it (gps.js thinRecording).
const { test, expect } = require('./_setup');
const { flight } = require('./helpers-flight');

const F = flight();
async function boot(page, lang = 'en') {
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.debrief);
}

// The flight, saved the way a recording is, and its debrief opened from Saved routes.
async function opened(page, extra = {}) {
  await page.evaluate(({ f, extra }) => {
    persistRouteLibrary([Object.assign({ id: 'rec1', name: 'Haifa trip', savedAt: '2027-01-01T09:00:00Z', kind: 'gps',
      detail: 1, plan: f.plan, track: thinRecording(f.fixes) }, extra)]);
    showRouteLibraryModal();
  }, { f: F, extra });
  await page.locator('.route-library-debrief').click();
  await expect(page.locator('#debrief')).toBeVisible();
  await expect(page.locator('.route-library-modal')).toHaveCount(0);
}
const now = (page) => page.evaluate(() => Math.round(NavAid.debrief._cur().at));

test('a recording is thinned but stays true in place, time and height', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate((fixes) => {
    const kept = thinRecording(fixes), worst = { m: 0, alt: 0 };
    let k = 1;
    for (const p of fixes) {
      while (kept[k].t < p.t) k++;
      const a = kept[k - 1], b = kept[k], f = (p.t - a.t) / (b.t - a.t);
      worst.m = Math.max(worst.m, _gpsMetres(p, { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f }));
      worst.alt = Math.max(worst.alt, Math.abs(p.alt - a.alt - (b.alt - a.alt) * f));
    }
    return { n: kept.length, worst };
  }, F.fixes);
  expect(r.worst.m).toBeLessThan(9);
  expect(r.worst.alt).toBeLessThan(6.1);
  expect(r.n).toBeLessThan(F.fixes.length / 10);
});

test('a wait on the ground is kept as a wait, and the route on the map is saved with the flight', async ({ page }) => {
  await boot(page);
  const e = await page.evaluate((f) => {
    state.waypoints = f.plan.waypoints; state.legs = f.plan.legs;
    gpsRecording = true; gpsTrack = []; gpsStartT = f.fixes[0].t;
    for (const p of f.fixes.slice(0, 260)) gpsAppendTrackPoint({ timestamp: p.t, coords: { latitude: p.lat, longitude: p.lng, altitude: p.alt, accuracy: 5 } });
    const e = stopGpsRecordingAndSave();
    return { plan: e.plan, detail: e.detail, phases: NavAid.debrief.analyse(e.track).phases.map(p => [p.phase, p.to - p.from]) };
  }, F);
  expect(e.detail).toBe(1);
  expect(e.plan.waypoints.map(w => w.name)).toEqual(['LLHZ', 'LLHA']);
  expect(await page.evaluate(p => validateRoute(p), e.plan)).toBeFalsy();      // a library file takes it back
  const names = e.phases.map(p => p[0]);
  expect(names.slice(0, 4)).toEqual(['stop', 'taxi', 'stop', 'takeoff']);
  expect(e.phases[2][1]).toBeGreaterThan(45);
});

test('with the storage full, the flown line is saved without the detail', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate((fixes) => {
    gpsRecording = true; gpsTrack = fixes.slice(); gpsStartT = fixes[0].t;
    const set = Storage.prototype.setItem;
    let refused = 0;
    Storage.prototype.setItem = function (k, v) { if (k === ROUTE_LIBRARY_KEY && /"detail"/.test(v)) { refused++; throw new Error('QuotaExceededError'); } return set.call(this, k, v); };
    try { stopGpsRecordingAndSave(); } finally { Storage.prototype.setItem = set; }
    const e = loadRouteLibrary()[0];
    return { refused, detail: e.detail, n: e.track.length };
  }, F.fixes);
  expect(r.refused).toBe(1);
  expect(r.detail).toBeUndefined();
  expect(r.n).toBeGreaterThan(2);
});

test('the phases and figures are those of the flight', async ({ page }) => {
  await boot(page);
  const a = await page.evaluate((f) => {
    const a = NavAid.debrief.analyse(thinRecording(f.fixes), f.plan);
    return { ...a, s: null, plan: { at600: a.plan.alt[600], off600: a.plan.off[600] } };
  }, F);
  expect(a.phases.map(p => p.phase)).toEqual(['stop', 'taxi', 'stop', 'takeoff', 'climb', 'cruise', 'manoeuvre', 'cruise', 'descent', 'landing', 'taxi', 'stop']);
  const from = (n) => a.phases.find(p => p.phase === n).from;
  expect(Math.abs(from('takeoff') - F.at.roll)).toBeLessThan(12);
  expect(Math.abs(from('cruise') - F.at.level)).toBeLessThan(12);
  expect(Math.abs(a.airMs / 1000 - (F.at.touch - F.at.off))).toBeLessThan(20);
  expect(a.maxFt.v).toBeGreaterThan(2490); expect(a.maxFt.v).toBeLessThan(2560);
  expect(Math.abs(a.maxKt.v - 95)).toBeLessThan(3);
  expect(a.plan.at600).toBe(2500); expect(a.plan.off600).toBeLessThan(0.1);
  // The turns drift off the line; that is the furthest.
  expect(a.maxOff.i).toBeGreaterThan(F.at.turns); expect(a.maxOff.i).toBeLessThan(F.at.on);
});

test('a drive to the airfield is not a flight, and a route elsewhere is not compared', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(({ fixes, plan }) => {
    const car = fixes.map(p => ({ ...p, alt: 30 + (p.t % 7000) / 1000 }));
    const far = { waypoints: plan.waypoints.map(w => ({ ...w, lng: w.lng + 2 })), legs: plan.legs };
    return { car: NavAid.debrief.analyse(car).flights.length, far: NavAid.debrief.analyse(fixes, far).plan, untimed: NavAid.debrief.analyse(fixes.map(({ t, ...p }) => p)) };
  }, F);
  expect(r).toEqual({ car: 0, far: null, untimed: null });
});

test('it opens from a recording, plays, and goes to a moment from a figure, a phase or the slider', async ({ page }) => {
  await boot(page);
  await opened(page);
  const box = page.locator('#debrief');
  await expect(box).toContainText('Haifa trip');
  await expect(box.locator('.debrief-cards')).toContainText(/Block time0:34.*In the air0:31.*Highest25\d0 ft.*Furthest off route0\.9 NM/);
  await page.locator('.debrief-play select').selectOption('60');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => now(page)).toBeGreaterThan(60);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const at = await now(page);
  await page.waitForTimeout(300);
  expect(await now(page)).toBe(at);
  await box.locator('[data-phase="climb"]').first().click();
  await expect(box.locator('.debrief-phase')).toHaveText('Climb');
  await expect(box.locator('.debrief-now')).toContainText(/\+[56]\d0 fpm/);
  await box.locator('.debrief-card', { hasText: 'Highest' }).click();
  await expect(box.locator('.debrief-now')).toContainText(/25\d0 ft/);
  await page.locator('.debrief-play input').focus();
  const before = await now(page);
  await page.keyboard.press('ArrowRight');
  expect(await now(page)).toBe(before + 1);
  await box.locator('canvas').scrollIntoViewIfNeeded();
  const chart = await box.locator('canvas').boundingBox();
  await page.mouse.click(chart.x + chart.width - 3, chart.y + 40);
  expect(await now(page)).toBeGreaterThan(2100);
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
});

test('the compare list changes the plan at once; its time follows the clock setting', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => setEtaZulu(true));
  await opened(page);
  await expect(page.locator('.debrief-sub')).toContainText('08:00Z');
  const sel = page.locator('.debrief-plan select');
  await expect(sel).toHaveValue('own');
  await sel.selectOption('');
  await expect(page.locator('.debrief-cards')).not.toContainText('off route');
});

test('never beside a live position: refused while Location is on, closed when it starts', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate((f) => {
    const e = { id: 'x', name: 'x', kind: 'gps', detail: 1, track: f.fixes };
    window.__said = []; window.showToast = (m) => window.__said.push(String(m));
    gpsLiveOn = true;
    const refused = NavAid.debrief.open(e);
    gpsLiveOn = false;
    const ok = NavAid.debrief.open(e);
    gpsLiveOn = true; draw();
    return { refused, ok };
  }, F);
  expect(r).toEqual({ refused: false, ok: true });
  await expect(page.locator('#debrief')).toHaveCount(0);
  await page.evaluate(() => { gpsLiveOn = false; });
});

test('an old recording says it is approximate, and a library file keeps the plan and the detail', async ({ page }) => {
  await boot(page, 'he');
  await opened(page, { detail: undefined });
  await expect(page.locator('#debrief')).toContainText('משוערים');
  const r = await page.evaluate((f) => {
    const mk = (x) => Object.assign({ name: 'a', kind: 'gps', savedAt: '2027-01-01T09:00:00Z', track: f.fixes.slice(0, 50) }, x);
    return importRouteLibraryArray([mk({ detail: 1, plan: f.plan }), mk({ plan: { waypoints: 'x' } })]).merged.slice(0, 2).map(e => [e.detail, !!e.plan]);
  }, F);
  expect(r).toEqual([[undefined, false], [1, true]]);
});

const box = (page) => page.locator('#debrief').boundingBox();
async function drag(page, loc, dx, dy) {
  const b = await loc.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2); await page.mouse.move(x + dx, y + dy); await page.mouse.up();
}

for (const lang of ['en', 'he']) test(`on a computer the window moves, resizes and comes back as it was left (${lang})`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page, lang);
  await opened(page);
  const a = await box(page);
  await drag(page, page.locator('.debrief-edge'), 0, -100);              // the top edge: taller, foot in place
  const b = await box(page);
  expect(b.height).toBeCloseTo(a.height + 100, -0.5);
  expect(b.y + b.height).toBeCloseTo(a.y + a.height, 0);
  await drag(page, page.locator('.debrief-title'), -150, -80);           // the title: moved, same size
  const m = await box(page);
  expect([m.x - b.x, m.y - b.y].map(Math.round)).toEqual([-150, -80]);
  expect(m.height).toBeCloseTo(b.height, 0);
  await drag(page, page.locator('.debrief-grip'), 90, -60);              // the corner: wider and shorter
  const g = await box(page);
  expect([g.x - m.x, g.y - m.y, g.width - m.width, g.height - m.height].map(Math.round)).toEqual([0, 0, 90, -60]);
  await page.locator('.debrief-fold').click();
  expect((await box(page)).height).toBeLessThan(200);
  await page.locator('.debrief-fold').click();
  await page.evaluate(() => { const e = NavAid.debrief._cur().entry; NavAid.debrief.close(); NavAid.debrief.open(e); });
  await expect.poll(async () => Object.values(await box(page)).map(Math.round)).toEqual(Object.values(g).map(Math.round));
  await page.setViewportSize({ width: 1100, height: 620 });
  await expect.poll(async () => { const q = await box(page); return q.y >= 0 && q.y + q.height <= 621 && q.x + q.width <= 1101; }).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.debrief-edge').dblclick();
  const r = await box(page);
  expect([r.x - a.x, r.y - a.y, r.width - a.width].map(Math.round)).toEqual([0, 0, 0]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => /debrief/.test(k)))).toEqual([]);
});

test('at its usual size on a computer nothing is cut off', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  await opened(page);
  expect(await page.locator('.debrief-more').evaluate(m => m.scrollHeight - m.clientHeight)).toBeLessThanOrEqual(1);
  await expect(page.locator('.debrief-more')).not.toHaveClass(/has-more/);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the top edge opens the whole debrief, and the foot fades while there is more', async ({ page }) => {
    await boot(page, 'he');
    await opened(page);
    const more = page.locator('.debrief-more');
    await expect(more).toHaveClass(/has-more/);
    await more.evaluate(m => { m.scrollTop = m.scrollHeight; });
    await expect(more).not.toHaveClass(/has-more/);
    await expect(page.locator('.debrief-phases button').last()).toBeInViewport({ ratio: 0.95 });
    const a = await box(page);
    await drag(page, page.locator('.debrief-edge'), 30, -700);
    const b = await box(page);
    const strip = await page.locator('.deck-strip').boundingBox();
    expect([b.x, b.width]).toEqual([0, 390]);
    expect(b.y + b.height).toBeCloseTo(a.y + a.height, 0);
    expect(b.y).toBeGreaterThan(strip.y + strip.height);
    expect(await more.evaluate(m => m.scrollHeight - m.clientHeight)).toBeLessThanOrEqual(1);
    await page.locator('.debrief-edge').press('ArrowDown');
    expect((await box(page)).height).toBeCloseTo(b.height - 40, 0);
  });
});
