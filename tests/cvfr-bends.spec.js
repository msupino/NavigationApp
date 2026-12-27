// @ts-check
// CVFR legs whose published route bends while NavAid draws them straight. Found by laying the CAA's
// corridor layer (data.gov.il) over chart 2/25: Almog-Naama went straight over Jericho, prohibited area
// LLP18, which the route goes round. A leg added now follows the route through its turning points; one
// already drawn straight is marked wherever it is read, with a button to put it on the route.
const { test, expect } = require('./_setup');
const { readFileSync } = require('fs');
const { join } = require('path');
const g = JSON.parse(readFileSync(join(__dirname, '../docs/data/cvfr-route-graph.json'), 'utf8'));
const areas = Object.fromEntries(JSON.parse(readFileSync(join(__dirname, '../docs/data/airspace.json'), 'utf8')).areas.map((a) => [a.id, a]));
const bent = Object.entries(g.edges).flatMap(([from, es]) => es.filter((e) => e.bend).map((e) => ({ from, ...e })));

const inside = (p, ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]];
    if ((a[0] > p[0]) !== (b[0] > p[0]) && p[1] < (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]) + a[1]) c = !c;
  }
  return c;
};

test('the marks: both ways alike, no shorter than the straight line, and the areas really are on it', () => {
  expect(bent.length).toBe(32);
  for (const e of bent) {
    const back = g.edges[e.to].find((x) => x.to === e.from);
    expect(back && back.bend, e.from + '-' + e.to).toEqual({ ...e.bend, via: [...e.bend.via].reverse() });
    expect(e.bend.nm, e.from + '-' + e.to).toBeGreaterThanOrEqual(Math.floor(e.distanceNm * 10) / 10);
    const [a, b] = [g.nodes[e.from], g.nodes[e.to]];
    for (const id of e.bend.clears || []) {
      const hit = Array.from({ length: 101 }, (_, i) => [a.lat + (b.lat - a.lat) * i / 100, a.lng + (b.lng - a.lng) * i / 100]).some((p) => inside(p, areas[id].ring));
      expect(hit, e.from + '-' + e.to + ' ' + id).toBe(true);
    }
  }
});

test('Hahotrim to Habonim, straight through Atlit (LLP05), is no longer a leg; Habonim is still reached', () => {
  expect(g.edges.HOTRM.map((e) => e.to)).not.toContain('LLBO');
  expect(g.edges.LLBO.map((e) => e.to).sort()).toEqual(['BOREN', 'FRDIS']);
});

async function leg(page, a, b, lang = 'en') {
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => window.legBend && window.NavAid && NavAid.routeCheck && typeof showInspector === 'function');
  await page.evaluate(async (w) => {
    state.waypoints = w; syncLegs(); state.legs[0].inboundAltitude = 3500;
    await routeGraphData('cvfr'); draw();
  }, [a, b].map((c) => ({ lat: g.nodes[c].lat, lng: g.nodes[c].lng, name: c })));
}

test('the leg panel says the chart distance and what the line enters', async ({ page }) => {
  await leg(page, 'ALMOG', 'NAAMA');
  await page.evaluate(() => { state.selected = { type: 'leg', index: 0 }; showInspector(); });
  await expect(page.locator('#inspector')).toContainText('On the chart this leg is 11.3 NM and is not straight; the line here enters LLP18');
  await leg(page, 'YRIHO', 'ALMOG');
  await page.evaluate(() => { state.selected = { type: 'leg', index: 0 }; showInspector(); });
  await expect(page.locator('#inspector')).not.toContainText('not straight');
});

test('the route check stops at a prohibited area and warns elsewhere', async ({ page }) => {
  const found = () => page.evaluate(async () => (await NavAid.routeCheck.run()).findings.filter((f) => f.kind === 'bend').map((f) => [f.severity, NavAid.routeCheck.lineFor(f).detail]));
  await leg(page, 'ALMOG', 'NAAMA');
  const a = await found();
  expect(a.length).toBe(1);
  expect(a[0][0]).toBe('stop');
  expect(a[0][1]).toContain('LLP18');
  await leg(page, 'KTORA', 'YOTVT');
  expect((await found()).map((f) => f[0])).toEqual(['warn']);
});

test('into a prohibited area it is painted as closed; elsewhere it is not', async ({ page }) => {
  const painted = () => page.evaluate(() => { let n = 0; const real = octx.setLineDash;
    octx.setLineDash = function (d) { if (d && d.length === 2 && d[0] === tune('closedLegDashOnPx')) n++; return real.call(this, d); };
    drawClosedLegs(); octx.setLineDash = real; return n; });
  await leg(page, 'ALMOG', 'NAAMA');
  expect(await painted()).toBe(1);
  await leg(page, 'KTORA', 'YOTVT');
  expect(await painted()).toBe(0);
});

const nm = (p, q) => Math.hypot((p[0] - q[0]) * 60, (p[1] - q[1]) * 60 * Math.cos((p[0] + q[0]) / 2 * Math.PI / 180));

test('the turning points give the chart distance and keep out of every area the route goes round', () => {
  for (const e of bent) {
    const [a, b] = [g.nodes[e.from], g.nodes[e.to]], way = [[a.lat, a.lng], ...e.bend.via, [b.lat, b.lng]];
    const len = way.slice(1).reduce((s, p, i) => s + nm(way[i], p), 0);
    expect(Math.abs(len - e.bend.nm), e.from + '-' + e.to + ' ' + len.toFixed(2)).toBeLessThanOrEqual(Math.max(0.3, e.bend.nm * 0.03) + 0.05);
    for (const id of e.bend.clears || []) {
      const hit = way.slice(1).some((p, k) => Array.from({ length: 101 }, (_, i) => [way[k][0] + (p[0] - way[k][0]) * i / 100, way[k][1] + (p[1] - way[k][1]) * i / 100]).some((q) => inside(q, areas[id].ring)));
      expect(hit, e.from + '-' + e.to + ' ' + id).toBe(false);
    }
  }
});

test('adding a point puts the leg on its published route, an arrow for each straight part, and clears the warnings', async ({ page }) => {
  await leg(page, 'YRIHO', 'ALMOG');
  await page.evaluate((w) => { window.autoRouteCorridors = true; addRoutePoint(w); }, { ...g.nodes.NAAMA, name: 'NAAMA' });
  await expect.poll(() => page.evaluate(() => state.waypoints.length)).toBe(6);
  const r = await page.evaluate(async () => ({
    labels: state.waypoints.map((w, i) => waypointDisplayLabel(w, i)), legs: state.legs.length,
    alts: state.legs.slice(1).map((l) => l.inboundAltitude), charted: legAltitudeOriginForLeg(3),
    nm: state.legs.slice(1).reduce((s, _, k) => s + geo(state.waypoints[k + 1], state.waypoints[k + 2]).dist, 0),
    bends: (await NavAid.routeCheck.run()).findings.filter((f) => f.kind === 'bend').length,
  }));
  expect(r.labels).toEqual([expect.any(String), expect.any(String), 'Turn 1', 'Turn 2', 'Turn 3', expect.any(String)]);
  expect(r.legs).toBe(5);
  expect(r.charted).not.toBeNull();
  expect(new Set(r.alts).size).toBe(1);
  expect(r.nm).toBeGreaterThan(11);
  expect(r.bends).toBe(0);
});

test('the turning points survive saving, are not filed, and go with the point they lead to', async ({ page }) => {
  await leg(page, 'ALMOG', 'NAAMA');
  await page.evaluate(() => { state.selected = { type: 'leg', index: 0 }; showInspector(); });
  await page.locator('.leg-bend-follow').click();
  const r = await page.evaluate(() => {
    const n = state.waypoints.length, saved = JSON.parse(JSON.stringify(serializeRoute()));
    applyRouteData(saved);
    const back = state.waypoints.filter(isBend).length;
    state.waypoints.forEach((w) => delete w._bend);              // as off a share link: by position
    const shared = state.waypoints.filter(isBend).length;
    const f = buildIcaoFpl({}, { routeGraph: routeGraphDataSync('cvfr') });
    const bad = JSON.stringify(f.errs || []).includes('errFplBadPoints');
    deleteWaypoint(state.waypoints.length - 1);
    return { n, back, shared, bad, left: state.waypoints.map((w) => w.name), legs: state.legs.length };
  });
  expect(r).toEqual({ n: 5, back: 3, shared: 3, bad: false, left: ['ALMOG'], legs: 0 });
});

test('the warning stands under its label with room between, in a narrow panel too', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await leg(page, 'ALMOG', 'NAAMA');
  await page.evaluate(() => { state.selected = { type: 'leg', index: 0 }; showInspector(); });
  const gap = await page.locator('.insp-row-stack').evaluate((r) => r.querySelector('.val').getBoundingClientRect().top - r.querySelector('label').getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(2);
});

test('the running total is flagged at published points only, not round the bend', async ({ page }) => {
  await leg(page, 'ALMOG', 'NAAMA');
  const n = await page.evaluate(() => { insertLegBend(0); showCumTime = true; const real = window.queueCumTimeArrow; let c = 0;
    window.queueCumTimeArrow = (...a) => { c++; return real(...a); }; draw(); window.queueCumTimeArrow = real; return c; });
  expect(n).toBe(1);
});
