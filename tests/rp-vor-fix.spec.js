// @ts-check
// Asked: "add vor option to leg identification point, like a waypoint has", then "vor1 and vor2,
// like a waypoint". An identification point (the oval on a leg) gets the radial/DME arrow a route
// waypoint has (draw.js vorFixLines), draggable and kept with the route, and its inspector the
// VOR 1 / VOR 2 rows -- VOR 1 its own station, as on a waypoint -- and the arrow's own switch.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof window.vorFixLines === 'function'
    && typeof addReportPointToLeg === 'function' && typeof loadVors === 'function');
  await page.evaluate(async () => {
    await loadVors();
    window.vorRef = 'NAT';
    state.waypoints = [{ name: 'A', lat: 32.0, lng: 34.8 }, { name: 'B', lat: 32.3, lng: 34.95 }];
    state.legs = []; syncLegs(); state.legs[0].flightSpeed = 90;
    map.setView([32.15, 34.88], 11, { animate: false });
    addReportPointToLeg(0);
    state.selected = null; draw();
  });
}
const rpLine = (page) => page.evaluate(() => {
  const ni = state.notes.findIndex(n => n && n.rp);
  return { ni, line: vorFixLines().find(l => l.ni === ni) || null };
});

test('an identification point gets the radial/DME arrow, from its own spot on the leg', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const ni = state.notes.findIndex(n => n && n.rp);
    const l = vorFixLines().find(x => x.ni === ni);
    const g = reportPointGeom(state.notes[ni]);
    const rd = vorRadialDme(vorByIdent('NAT'), g.lat, g.lng);
    return { l, want: { radial: rd.radial, dme: 'D-' + Math.round(Number(rd.dme)) } };
  });
  expect(r.l).toBeTruthy();
  expect(r.l.ident).toBe('NAT');
  expect(r.l.radial).toBe(r.want.radial);
  expect(r.l.dme).toBe(r.want.dme);
});

test('its arrowhead stops short of the oval', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const ni = state.notes.findIndex(n => n && n.rp);
    const l = vorFixLines().find(x => x.ni === ni);
    const g = vorFixGeom(l);
    const rect = noteRect(ni);
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2, ang = noteDrawAngle(state.notes[ni]);
    // The tip in the oval's own frame: outside the ellipse.
    const dx = g.tip.x - cx, dy = g.tip.y - cy;
    const u = dx * Math.cos(ang) + dy * Math.sin(ang), v = -dx * Math.sin(ang) + dy * Math.cos(ang);
    return { e: (u / (rect.w / 2)) ** 2 + (v / (rect.h / 2)) ** 2, d: Math.hypot(dx, dy), half: Math.min(rect.w, rect.h) / 2 };
  });
  expect(r.e).toBeGreaterThan(1.05);
  expect(r.d).toBeLessThan(r.half * 4);
});

test('the far end drags, and is kept with the route', async ({ page }) => {
  await boot(page);
  const { ni } = await rpLine(page);
  const pts = await page.evaluate((k) => {
    const g = vorFixGeom(vorFixLines().find(x => x.ni === k));
    const r = map.getContainer().getBoundingClientRect();
    return { x: r.left + g.tail.x, y: r.top + g.tail.y };
  }, ni);
  await page.mouse.move(pts.x, pts.y);
  await page.mouse.down();
  await page.mouse.move(pts.x + 50, pts.y - 30, { steps: 4 });
  await page.mouse.up();
  const r = await page.evaluate((k) => {
    const tail = state.notes[k].vorTail;
    const saved = JSON.parse(JSON.stringify(serializeRoute()));
    const n = saved.notes.find(x => x.rp);
    const bad = validateRoute({ ...saved, notes: [{ ...n, vorTail: { dLat: 'x' } }] });
    return { tail, savedTail: n.vorTail, bad: bad.length };
  }, ni);
  expect(r.tail).toBeTruthy();
  expect(r.savedTail).toEqual(r.tail);
  expect(r.bad).toBeGreaterThan(0);
});

test('its inspector has VOR 1 and VOR 2; VOR 1 picks its own station, the switch hides its arrow', async ({ page }) => {
  await boot(page);
  const { ni } = await rpLine(page);
  await page.evaluate((k) => { state.selected = { type: 'note', index: k }; showInspector(); }, ni);
  const insp = page.locator('#insp-body');
  await expect(insp.locator('select.insp-vor-ref')).toHaveCount(1);
  await expect(insp.locator('select.insp-vor-ref-2')).toHaveCount(1);
  await insp.locator('select.insp-vor-ref').selectOption('BGN');
  let r = await page.evaluate((k) => ({ own: state.notes[k].vorRef, ident: (vorFixLines().find(x => x.ni === k) || {}).ident, global: vorRef }), ni);
  expect(r).toEqual({ own: 'BGN', ident: 'BGN', global: 'NAT' });
  await insp.locator('.insp-vor-fix-cb').uncheck();
  r = await page.evaluate((k) => ({ hide: state.notes[k].vorFixHide, line: !!vorFixLines().find(x => x.ni === k),
    saved: serializeRoute().notes.find(x => x.rp) }), ni);
  expect(r.hide).toBe(1);
  expect(r.line).toBe(false);
  expect(r.saved.vorFixHide).toBe(1);
  expect(r.saved.vorRef).toBe('BGN');
});
