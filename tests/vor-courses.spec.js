// @ts-check
// Asked: "For each VOR, add an option to add a course from it, that will draw a line in that
// direction, until the vor distance circle" -- "Real time display as the user defines it in the
// vor inspector" -- "Length is the vor known length". A course is a magnetic radial out of the
// station, drawn from it to its published coverage (the range ring), live as it is typed. It is
// part of the route (saved, restored, undone, printed). draw.js vorCourseLines / drawVorCourses.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof loadVors === 'function' && typeof octx !== 'undefined');
  await page.evaluate(async () => { await loadVors(); map.setView([32.33, 34.97], 9, { animate: false }); draw(); });
}
const openVor = (page, ident) => page.evaluate((id) => {
  state.selected = { type: 'vor', index: vors.findIndex(v => v.ident === id) }; showInspector(); draw();
}, ident);
const typeCourse = (page, sel, val) => page.evaluate(({ s, v }) => {
  const el = document.querySelector(s); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true }));
}, { s: sel, v: val });

test('a course typed in the VOR inspector draws at once, out to the station\'s range', async ({ page }) => {
  await boot(page);
  await openVor(page, 'NAT');
  await typeCourse(page, '#insp-body .vor-course-new', '042');
  const r = await page.evaluate(() => {
    const v = vors.find(x => x.ident === 'NAT');
    const l = vorCourseLines();
    const end = l[0] && l[0].end;
    const g = end && geo({ lat: v.lat, lng: v.lng }, end);
    return { courses: state.vorCourses, n: l.length, label: l[0] && l[0].label, dist: g && g.dist,
      brgM: g && toMagnetic(g.brg), cov: v.coverageNm };
  });
  expect(r.courses).toEqual([{ vor: 'NAT', crs: 42 }]);
  expect(r.n).toBe(1);
  expect(r.label).toBe('NAT R-042');
  expect(Math.abs(r.dist - r.cov)).toBeLessThan(0.2);
  expect(r.brgM).toBe(42);
});

test('editing a course moves the line as it is typed, and the x removes it', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.vorCourses = [{ vor: 'NAT', crs: 42 }]; });
  await openVor(page, 'NAT');
  await typeCourse(page, '#insp-body .vor-course-input', '270');
  const moved = await page.evaluate(() => ({ c: state.vorCourses.slice(), label: vorCourseLines()[0].label }));
  expect(moved.c).toEqual([{ vor: 'NAT', crs: 270 }]);
  expect(moved.label).toBe('NAT R-270');
  await page.evaluate(() => document.querySelector('#insp-body .vor-course-del').click());
  expect(await page.evaluate(() => [state.vorCourses.length, vorCourseLines().length])).toEqual([0, 0]);
});

// Asked (Ramon, whose AIP ENR 4.1 row gives no coverage): "why ramon radial input is dimed?" --
// a station with no published range now takes a course too, drawn to a default length (the
// vorCourseUnpublishedNm tunable), and its inspector says the length is a default, not the AIP's.
test('a VOR with no published range takes a course, drawn to the default length, and says so', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => map.setView([29.75, 35.02], 9, { animate: false }));
  await openVor(page, 'RAM');
  const add = page.locator('#insp-body .vor-course-new');
  await expect(add).toBeEnabled();
  await typeCourse(page, '#insp-body .vor-course-new', '200');
  const r = await page.evaluate(() => {
    const v = vors.find(x => x.ident === 'RAM');
    const l = vorCourseLines();
    const g = l[0] && geo({ lat: v.lat, lng: v.lng }, l[0].end);
    return { cov: v.coverageNm, n: l.length, label: l[0] && l[0].label, dist: g && g.dist,
      brgM: g && toMagnetic(g.brg), def: Number(tune('vorCourseUnpublishedNm')) };
  });
  expect(r.cov).toBeFalsy();
  expect(r.def).toBe(40);
  expect(r.n).toBe(1);
  expect(r.label).toBe('RAM R-200');
  expect(Math.abs(r.dist - r.def)).toBeLessThan(0.2);
  expect(r.brgM).toBe(200);
  await expect(page.locator('#insp-body .vor-course-default')).toHaveText('Range not published: drawn to 40 NM');
  // A gist override of the default changes the length.
  const d2 = await page.evaluate(() => {
    NavAid.tuningDefaults.vorCourseUnpublishedNm.value = 25; draw();
    const v = vors.find(x => x.ident === 'RAM');
    return geo({ lat: v.lat, lng: v.lng }, vorCourseLines()[0].end).dist;
  });
  expect(Math.abs(d2 - 25)).toBeLessThan(0.2);
});

test('a DME-only station offers no course, and says why', async ({ page }) => {
  await boot(page);
  await openVor(page, 'LOT');
  const r = await page.evaluate(() => {
    const el = document.querySelector('#insp-body .vor-course-new');
    return el ? { disabled: el.disabled, why: el.closest('.vor-course-row').title || el.title } : null;
  });
  expect(r).not.toBeNull();
  expect(r.disabled).toBe(true);
  expect(r.why).toMatch(/DME/);
});

test('courses travel with the route: saved, validated and restored', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.waypoints = [{ lat: 32, lng: 34.8, name: 'A' }, { lat: 32.3, lng: 34.9, name: 'B' }]; syncLegs();
    state.vorCourses = [{ vor: 'NAT', crs: 42 }, { vor: 'BGN', crs: 360 }];
    const snap = routeSnapshotForStorage();
    const file = serializeRoute();
    const bad = validateRoute({ ...file, vorCourses: [{ vor: 'NAT', crs: 'x' }] });
    state.vorCourses = [];
    applyRouteData(JSON.parse(JSON.stringify(file)));
    return { snap: snap.vorCourses, file: file.vorCourses, bad: !!bad, back: state.vorCourses };
  });
  expect(r.snap).toEqual([{ vor: 'NAT', crs: 42 }, { vor: 'BGN', crs: 360 }]);
  expect(r.file).toEqual(r.snap);
  expect(r.bad).toBe(true);
  expect(r.back).toEqual(r.snap);
});

test('clearing the map clears the courses', async ({ page }) => {
  await boot(page);
  const n = await page.evaluate(async () => {
    window.appConfirm = async () => true;
    state.waypoints = [{ lat: 32, lng: 34.8, name: 'A' }]; syncLegs();
    state.vorCourses = [{ vor: 'NAT', crs: 42 }];
    await document.getElementById('clear').onclick();
    return state.vorCourses.length;
  });
  expect(n).toBe(0);
});

test('the printed chart draws the courses', async ({ page }) => {
  test.setTimeout(30000);
  page.on('download', () => {});
  await boot(page);
  const r = await page.evaluate(async () => {
    state.waypoints = [{ lat: 32.2, lng: 34.9, name: 'A' }, { lat: 32.45, lng: 35.0, name: 'B' }]; syncLegs();
    state.vorCourses = [{ vor: 'NAT', crs: 42 }];
    setPage('A4'); draw();
    const screen = octx, rec = [];
    const orig = window.drawVorCourses;
    window.drawVorCourses = function () { rec.push(octx !== screen); return orig.apply(this, arguments); };
    window.fetchTileBitmap = async () => ({ bmp: null, failed: false });
    exportPNG(); rec.length = 0;
    const t0 = Date.now();
    while (!rec.includes(true) && Date.now() - t0 < 6000) await new Promise(res => setTimeout(res, 20));
    window.drawVorCourses = orig;
    return rec.includes(true);
  });
  expect(r).toBe(true);
});
