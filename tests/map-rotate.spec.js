// @ts-check
// Map rotation is NavAid's own (docs/app/map-rotate.js), on plain Leaflet. Each test builds a small
// map of its own, 800x600 at the top left of the page, with tiles drawn here: no network.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'docs', 'app');

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof map !== 'undefined' && document.documentElement.classList.contains('nav-booted'));
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.mk = (opts) => {
      const el = document.createElement('div');
      el.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:600px;z-index:2147483000;background:#fff';
      document.body.appendChild(el);
      w.m = L.map(el, { center: [32, 35], zoom: 9, zoomSnap: 0.25, rotate: true, zoomAnimation: false,
        fadeAnimation: false, inertia: false, ...opts });
      return w.m;
    };
    w.icon = () => L.divIcon({ className: 't-icon', iconSize: [20, 20], iconAnchor: [10, 10] });
    // Where an element's middle is on the screen, and how far that is from a place on the map.
    w.mid = (e) => { const r = e.getBoundingClientRect(); return L.point(r.left + r.width / 2, r.top + r.height / 2); };
    w.off = (e, ll) => w.mid(e).distanceTo(w.m.latLngToContainerPoint(ll));
  });
});

test('the middle of the screen stays put while the map turns, also after a pan', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = /** @type {any} */ (window).mk();
    let worst = 0, back = 0;
    for (const pan of [[0, 0], [130, -70], [-210, 95]]) {
      m.panBy(pan, { animate: false });
      const was = m.containerPointToLatLng([400, 300]);
      for (const b of [10, 47, 90, 181, 300, 0]) {
        m.setBearing(b);
        worst = Math.max(worst, m.latLngToContainerPoint(was).distanceTo(L.point(400, 300)));
        // There and back again through both conversions.
        for (const p of [[0, 0], [800, 0], [123, 456]]) {
          back = Math.max(back, m.layerPointToContainerPoint(m.containerPointToLayerPoint(p)).distanceTo(L.point(p)));
        }
      }
    }
    return { worst, back };
  });
  expect(r.worst).toBeLessThan(1.6);
  expect(r.back).toBeLessThan(0.001);
});

test('a bearing turns the picture clockwise, comes back as 0-360, and nonsense is ignored', async ({ page }) => {
  const r = await page.evaluate(() => {
    const m = /** @type {any} */ (window).mk();
    const seen = []; m.on('rotate', () => seen.push(m.getBearing()));
    m.setBearing(90);
    const north = m.latLngToContainerPoint([32.3, 35]);
    for (const b of [370, -45, 360, 90, NaN]) m.setBearing(b);
    return { north, seen, now: m.getBearing(), plain: L.map(document.createElement('div')).setBearing(30).getBearing() };
  });
  expect(r.north.x).toBeGreaterThan(500);                       // north is now to the right
  expect(Math.abs(r.north.y - 300)).toBeLessThan(2);
  expect(r.seen).toEqual([90, 10, 315, 0, 90]);
  expect(r.now).toBe(90);
  expect(r.plain).toBe(0);                                      // a map without `rotate` does not turn
});

test('north up again: tiles sit on whole pixels', async ({ page }) => {
  const t = await page.evaluate(() => {
    const m = /** @type {any} */ (window).mk();
    m.setBearing(33); m.panBy([57, 31], { animate: false }); m.setBearing(0);
    return new DOMMatrixReadOnly(getComputedStyle(m.getPane('rotatePane')).transform).toFloat64Array();
  });
  expect(t[0]).toBe(1);
  expect(t[1] === 0).toBe(true);
  expect(Number.isInteger(t[12]) && Number.isInteger(t[13])).toBe(true);
});

test('tiles cover the whole screen at any bearing, also when only the turn moved', async ({ page }) => {
  const bare = await page.evaluate(async () => {
    const m = /** @type {any} */ (window).mk();
    const G = L.GridLayer.extend({ createTile() { const d = document.createElement('div'); d.className = 't-tile'; return d; } });
    new G({ keepBuffer: 0 }).addTo(m);
    const out = [];
    for (const b of [30, 45, 90, 200]) {
      m.setBearing(b);
      await new Promise((r) => setTimeout(r, 500));
      for (const [x, y] of [[3, 3], [797, 3], [3, 597], [797, 597], [400, 300]]) {
        for (const t of m.getPane('tilePane').querySelectorAll('.t-tile')) t.style.pointerEvents = 'auto';
        const hit = document.elementsFromPoint(x, y).some((e) => e.classList.contains('t-tile'));
        if (!hit) out.push([b, x, y]);
      }
    }
    return out;
  });
  expect(bare).toEqual([]);
});

test('markers, tooltips and shapes sit on their places, and markers stay upright', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const w = /** @type {any} */ (window), m = w.mk();
    const at = [32.3, 35.4];
    const mark = L.marker(at, { icon: w.icon() }).addTo(m);
    const tip = L.marker(at, { icon: w.icon() }).addTo(m).bindTooltip('x', { permanent: true, direction: 'center' }).getTooltip();
    const dot = L.circleMarker(at, { renderer: L.svg(), radius: 6 }).addTo(m);
    const out = [];
    const look = () => out.push(w.off(mark.getElement(), at), w.off(tip.getElement(), at), w.off(dot.getElement(), at));
    for (const b of [0, 40, 135, 290]) {
      m.setBearing(b); look();
      m.panBy([60, -40], { animate: false }); look();
      m.setZoom(9.75, { animate: false }); look();
      m.setView([32.1, 35.1], 9, { animate: false }); look();
    }
    const box = mark.getElement().getBoundingClientRect();
    return { worst: Math.max(...out), box: [box.width, box.height] };
  });
  expect(r.worst).toBeLessThan(2);
  expect(r.box).toEqual([20, 20]);                              // a turned 20 px square would be wider
});

test('a marker dragged on a turned map lands under the mouse', async ({ page }) => {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window), m = w.mk();
    m.setBearing(70); m.panBy([40, 25], { animate: false });
    w.mark = L.marker([32.05, 35.05], { icon: w.icon(), draggable: true }).addTo(m);
  });
  const p = await page.evaluate(() => { const w = /** @type {any} */ (window); const q = w.mid(w.mark.getElement()); return { x: q.x, y: q.y }; });
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y + 30, { steps: 5 });
  await page.mouse.move(p.x + 150, p.y - 80, { steps: 5 });
  await page.mouse.up();
  const r = await page.evaluate(() => { const w = /** @type {any} */ (window);
    const q = w.m.latLngToContainerPoint(w.mark.getLatLng()); return { x: q.x, y: q.y, off: w.off(w.mark.getElement(), w.mark.getLatLng()) }; });
  expect(Math.hypot(r.x - p.x - 150, r.y - p.y + 80)).toBeLessThan(3);
  expect(r.off).toBeLessThan(2);
});

test('the map follows a mouse drag on a turned map', async ({ page }) => {
  await page.evaluate(() => { const w = /** @type {any} */ (window); w.mk().setBearing(110); w.held = w.m.containerPointToLatLng([300, 300]); });
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(420, 210, { steps: 8 });
  await page.mouse.up();
  const p = await page.evaluate(() => { const w = /** @type {any} */ (window); const q = w.m.latLngToContainerPoint(w.held); return [q.x, q.y]; });
  expect(Math.hypot(p[0] - 420, p[1] - 210)).toBeLessThan(2);
});

test('a pan of more than a screenful goes the way it was asked', async ({ page }) => {
  // The plugin before this one added a screen offset to a chart position, so a turned map went elsewhere.
  const p = await page.evaluate(() => {
    const m = /** @type {any} */ (window).mk(); m.setBearing(75);
    const was = m.getCenter(); m.panBy([1500, 200], { animate: false });
    const q = m.latLngToContainerPoint(was); return [q.x, q.y];
  });
  expect(Math.hypot(p[0] - (400 - 1500), p[1] - (300 - 200))).toBeLessThan(3);
});

test('fitting shows the whole area, inside the padding, at any bearing', async ({ page }) => {
  const bad = await page.evaluate(() => {
    const m = /** @type {any} */ (window).mk(), out = [];
    const b = L.latLngBounds([31, 34.5], [33, 35.5]);
    for (const deg of [0, 30, 75, 90, 250]) {
      m.setBearing(deg);
      m.fitBounds(b, { animate: false, paddingTopLeft: [200, 20], paddingBottomRight: [10, 90] });
      const pts = [b.getNorthWest(), b.getNorthEast(), b.getSouthEast(), b.getSouthWest()].map((c) => m.latLngToContainerPoint(c));
      const box = L.bounds(pts), mid = box.getCenter();
      if (box.min.x < 199 || box.min.y < 19 || box.max.x > 791 || box.max.y > 511) out.push([deg, 'outside', box.min, box.max]);
      if (Math.abs(mid.x - 495) > 3 || Math.abs(mid.y - 265) > 3) out.push([deg, 'off centre', mid.x, mid.y]);
      // As close in as it can be: one step more would not fit.
      const s = box.getSize().multiplyBy(Math.pow(2, 0.25));
      if (s.x < 589 && s.y < 489) out.push([deg, 'too far out', s.x, s.y]);
    }
    return out;
  });
  expect(bad).toEqual([]);
});

test('an animated zoom ends where it was heading, with no jump', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const w = /** @type {any} */ (window), m = w.mk({ zoomAnimation: true });
    const at = [32.1, 35.1];
    const mark = L.marker(at, { icon: w.icon() }).addTo(m);
    const dot = L.circleMarker(at, { renderer: L.svg(), radius: 6 }).addTo(m);
    m.setBearing(60); m.panBy([90, -50], { animate: false });
    let heading = null, animated = false;
    m.on('zoomanim', () => { animated = true; setTimeout(() => { heading = [L.DomUtil.getPosition(mark.getElement())]; }, 0); });
    const ended = new Promise((res) => m.once('zoomend', res));
    m.setZoom(10, { animate: true });
    await ended;
    return { animated, jump: heading && heading[0].distanceTo(L.DomUtil.getPosition(mark.getElement())),
      mark: w.off(mark.getElement(), at), dot: w.off(dot.getElement(), at) };
  });
  expect(r.animated).toBe(true);
  expect(r.jump).toBeLessThan(2);
  expect(r.mark).toBeLessThan(2);
  expect(r.dot).toBeLessThan(2);
});

for (const touchRotate of [true, false]) {
  test(`two fingers ${touchRotate ? 'turn and zoom' : 'only zoom'}, and the ground stays under them`, async ({ page }) => {
    const r = await page.evaluate(async (tr) => {
      const m = /** @type {any} */ (window).mk({ touchRotate: tr, touchZoom: true });
      m.touchZoom.enable();
      m.setBearing(20);
      const ends = []; m.on('rotateend', () => ends.push(m.getBearing()));
      const h = m.touchZoom;
      const ev = (a, b) => ({ touches: [a, b].map(([x, y]) => ({ clientX: x, clientY: y })), preventDefault() {}, stopPropagation() {} });
      const frame = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const under = m.containerPointToLatLng([300, 200]);        // half way between the fingers
      h._onTouchStart(ev([250, 200], [350, 200]));
      // Twice as far apart, a quarter turn clockwise, and the pair moved to 420,330.
      h._onTouchMove(ev([330, 270], [420, 240])); await frame();
      h._onTouchMove(ev([420, 230], [420, 430]));
      h._onTouchEnd({ touches: [] }); await frame();
      const q = m.latLngToContainerPoint(under);
      return { bearing: m.getBearing(), zoom: m.getZoom(), at: [q.x, q.y], ends };
    }, touchRotate);
    expect(r.bearing).toBeCloseTo(touchRotate ? 110 : 20, 6);
    expect(r.ends.length).toBe(touchRotate ? 1 : 0);
    expect(r.zoom).toBe(10);
    expect(Math.hypot(r.at[0] - 420, r.at[1] - 330)).toBeLessThan(2);
  });
}

test('shift-drag zooms to the box as it was drawn', async ({ page }) => {
  await page.evaluate(() => { const w = /** @type {any} */ (window); w.mk().setBearing(45); w.held = w.m.containerPointToLatLng([300, 225]); });
  await page.keyboard.down('Shift');
  await page.mouse.move(200, 150);
  await page.mouse.down();
  await page.mouse.move(400, 300, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const r = await page.evaluate(() => { const w = /** @type {any} */ (window); const q = w.m.latLngToContainerPoint(w.held); return { zoom: w.m.getZoom(), at: [q.x, q.y] }; });
  expect(r.zoom).toBe(11);                                      // a quarter of the screen each way
  expect(Math.hypot(r.at[0] - 400, r.at[1] - 300)).toBeLessThan(3);
});

test('no GPL rotation plugin is shipped, and nothing needs what map-rotate.js leaves out', () => {
  expect(fs.readdirSync(path.join(APP, 'leaflet')).filter((f) => /leaflet-rotate/i.test(f))).toEqual([]);
  // It does not place popups or keep maxBounds on a turned map. Using one means adding it there first.
  for (const f of fs.readdirSync(APP).filter((n) => n.endsWith('.js') && n !== 'map-rotate.js')) {
    expect(fs.readFileSync(path.join(APP, f), 'utf8'), f).not.toMatch(/\.bindPopup\(|\bL\.popup\(|\.openPopup\(|setMaxBounds\(|\bmaxBounds:|\bautoPan: true/);
  }
});
