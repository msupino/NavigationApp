// A kite the pilot moved keeps its place on the MAP: the same at every zoom, and on another
// device with another zoom or arrow size (Route sync). The offset used to be kept in units of the
// kite's drawn size, which stops at both ends of the zoom range and follows "Leg arrow size".
const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  await page.addInitScript(() => {
    window.__navaidNoDisclaimer = window.__navaidNoTour = window.__navaidNoGistSnapshot = true;
    localStorage.setItem('navaid.showReturn', '1');
  });
  await page.goto('?nogist');
  await page.waitForFunction(() => window.NavAid && typeof setLegLabelFromPoint === 'function' && typeof map !== 'undefined');
  await page.evaluate(() => {
    showReturn = true; showCumTime = true; legArrowSize = 1;
    state.waypoints = [{ lat: 32.0, lng: 34.8, name: 'A' }, { lat: 32.3, lng: 34.95, name: 'B' }];
    state.legs = []; syncLegs(); state.legs[0].flightSpeed = 90; state.legs[0].outboundSpeed = 90;
    window.at = (z) => map.setView([32.15, 34.87], z, { animate: false });
    // A kite's offset from its anchor as a share of the leg's length: what "the same place" means.
    window.place = (k) => {
      const f = legFrame(0), ends = legScreenEnds(0);
      const c = k === 'cum' ? cumLabelCenter(0) : k === 'ret' ? cumLabelRetCenter(0) : legLabelCenter(0, k);
      const o = k === 'cum' ? ends.b : k === 'ret' ? ends.a : { x: f.mx, y: f.my };
      return [((c.x - o.x) * f.dx + (c.y - o.y) * f.dy) / f.len, ((c.x - o.x) * f.nx + (c.y - o.y) * f.ny) / f.len];
    };
    window.drop = (k, along, perp) => {
      const f = legFrame(0), ends = legScreenEnds(0);
      const o = k === 'cum' ? ends.b : k === 'ret' ? ends.a : { x: f.mx, y: f.my };
      const x = o.x + (f.dx * along + f.nx * perp) * f.len, y = o.y + (f.dy * along + f.ny * perp) * f.len;
      if (k === 'cum' || k === 'ret') setCumLabelFromPoint(0, k === 'ret', x, y);
      else { _materialiseDefaultLegLabel(0, k); setLegLabelFromPoint({ i: 0, which: k, grabA: 0, grabP: 0 }, x, y); }
    };
  });
});

const near = (a, b) => { expect(a[0]).toBeCloseTo(b[0], 2); expect(a[1]).toBeCloseTo(b[1], 2); };

for (const [k, along, perp] of [['in', 0.1, 0.4], ['out', -0.1, -0.4], ['cum', 0.2, 0.4], ['ret', -0.2, -0.4]]) {
  test(`a moved kite (${k}) keeps its place on the map at every zoom and arrow size`, async ({ page }) => {
    const r = await page.evaluate(([k, along, perp]) => {
      const out = [];
      for (const from of [9, 12, 14]) {
        at(from); drop(k, along, perp);
        for (const z of [9, 10, 12, 13, 14, 15]) for (const size of [1, 1.5]) {
          at(z); legArrowSize = size; out.push({ from, z, size, p: place(k) });
        }
        legArrowSize = 1;
      }
      return out;
    }, [k, along, perp]);
    for (const x of r) { expect(x.p[0], JSON.stringify(x)).toBeCloseTo(along, 2); expect(x.p[1], JSON.stringify(x)).toBeCloseTo(perp, 2); }
  });
}

test('the place survives saving, loading and reversing the route', async ({ page }) => {
  const r = await page.evaluate(() => {
    at(14); drop('in', 0.1, 0.4); drop('cum', 0.2, 0.4);
    const data = JSON.parse(JSON.stringify(serializeRoute()));
    state.legs = []; state.waypoints = [];
    applyRouteData(data, { keepView: true });
    at(10); const loaded = [place('in'), place('cum')];
    document.getElementById('reverse').click(); at(13);
    return { loaded, rev: [place('out'), place('ret')] };
  });
  near(r.loaded[0], [0.1, 0.4]); near(r.loaded[1], [0.2, 0.4]);
  near(r.rev[0], [-0.1, -0.4]); near(r.rev[1], [-0.2, -0.4]);
});

test('zoomed far out, a moved cumulative kite stays off its waypoint', async ({ page }) => {
  const r = await page.evaluate(() => {
    at(13); drop('cum', 0, 0.12);
    at(8);
    const c = cumLabelCenter(0), b = legScreenEnds(0).b;
    return { cum: Math.hypot(c.x - b.x, c.y - b.y), clear: cumKiteMinAnchorDistPx(1) };
  });
  expect(r.cum).toBeGreaterThanOrEqual(r.clear - 0.01);
});

test('a place saved before this is drawn as it was, until it is moved', async ({ page }) => {
  const r = await page.evaluate(() => {
    state.legs[0].inLabel = { a: 0, p: 50, _m: 1 };
    at(14); const f = legFrame(0), before = place('in')[1] * f.len;
    drop('in', 0.1, 0.4);
    return { before, sc: legZoomScale(), label: state.legs[0].inLabel };
  });
  expect(r.before).toBeCloseTo(50 * r.sc, 3);
  expect(r.label._g).toBe(1);
});
