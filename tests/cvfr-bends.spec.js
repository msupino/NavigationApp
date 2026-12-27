// @ts-check
// CVFR legs whose published route bends while NavAid draws them straight. Found by laying the CAA's
// corridor layer (data.gov.il) over chart 2/25: Almog-Naama went straight over Jericho, prohibited area
// LLP18, which the route goes round. Until legs can bend, the app says so wherever the leg is read.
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
    expect(back && back.bend, e.from + '-' + e.to).toEqual(e.bend);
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
