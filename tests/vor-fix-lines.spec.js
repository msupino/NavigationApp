// @ts-check
// Asked, with the CAAI drawing: "if nav1 is defined, each waypoint should have a line like this,
// with name/freq, radial and d- for distance" -- then "draggable", and "inspector can override the
// VOR, like today". Each route waypoint gets an arrow from the direction of the reference VOR to
// its disc, labelled D-<dme>, <radial> and IDENT over FREQ. draw.js vorFixLines.
const { test, expect } = require('./_setup');

// ~12 NM out on the 042 magnetic radial (047 true: the variation is 5 degrees east).
const WP = { name: 'P1', lat: 32.33389 + 12 / 60 * Math.cos(47 * Math.PI / 180),
  lng: 34.96889 + 12 / 60 * Math.sin(47 * Math.PI / 180) / Math.cos(32.4 * Math.PI / 180) };
const WP2 = { name: 'P2', lat: 32.1, lng: 34.85 };

async function boot(page, tuneOver) {
  await page.addInitScript((t) => { if (t) window.__navaidTune = Object.assign(window.__navaidTune || {}, t); }, tuneOver || null);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof window.vorFixLines === 'function' && typeof loadVors === 'function');
  await page.evaluate(async () => { await loadVors(); });
}
const setup = (page, vor) => page.evaluate(({ a, b, v }) => {
  window.vorRef = v;
  state.waypoints = [{ ...a }, { ...b }]; state.legs = []; syncLegs();
  map.setView([32.2, 35.0], 10, { animate: false }); draw();
  return vorFixLines();
}, { a: WP, b: WP2, v: vor });

test('no VOR 1, no lines', async ({ page }) => {
  await boot(page);
  expect(await setup(page, null)).toEqual([]);
});

test('with VOR 1 set, every waypoint gets ident/freq, radial and D-', async ({ page }) => {
  await boot(page);
  const l = await setup(page, 'NAT');
  expect(l).toHaveLength(2);
  expect(l[0]).toMatchObject({ i: 0, ident: 'NAT', freq: '112.40', radial: '042', dme: 'D-12' });
  expect(l[1].ident).toBe('NAT');
});

test('by default the line comes from the station: its far end lies toward the VOR', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(({ a, b }) => {
    window.vorRef = 'NAT';
    state.waypoints = [{ ...a }, { ...b }]; state.legs = []; syncLegs();
    map.setView([32.2, 35.0], 10, { animate: false }); draw();
    const g = vorFixGeom(vorFixLines()[0]);
    const c = proj(state.waypoints[0]), v = proj(vorByIdent('NAT'));
    const ang = (x, y) => Math.atan2(y, x);
    return { tail: ang(g.tail.x - c.x, g.tail.y - c.y), vor: ang(v.x - c.x, v.y - c.y),
      tipFromCentre: Math.hypot(g.tip.x - c.x, g.tip.y - c.y),
      r: waypointGeom(0).r + tune('waypointStrokeWidthPx') / 2, gap: tune('vorFixTipGapPx') };
  }, { a: WP, b: WP2 });
  expect(Math.abs(r.tail - r.vor)).toBeLessThan(0.02);
  // The arrowhead stops a little short of the disc ("a bit off"): the gist's vorFixTipGapPx.
  expect(r.gap).toBe(6);
  expect(r.tipFromCentre).toBeCloseTo(r.r + r.gap, 1);
});

test('the far end drags, and is kept with the route', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const p = await page.evaluate(() => {
    const g = vorFixGeom(vorFixLines()[0]);
    const box = document.getElementById('map').getBoundingClientRect();
    return { x: box.left + g.tail.x, y: box.top + g.tail.y };
  });
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 30, p.y - 20, { steps: 4 });
  await page.mouse.move(p.x + 60, p.y - 40, { steps: 4 });
  await page.mouse.up();
  const r = await page.evaluate(() => {
    const tail = JSON.parse(JSON.stringify(state.waypoints[0].vorTail || null));
    const saved = serializeRoute();
    applyRouteData(JSON.parse(JSON.stringify(saved)));
    return { tail, saved: saved.waypoints[0].vorTail, after: state.waypoints[0].vorTail,
      bad: validateRoute({ ...saved, waypoints: [{ ...saved.waypoints[0], vorTail: { dLat: 'x' } }, saved.waypoints[1]] }) };
  });
  expect(r.tail).toBeTruthy();
  expect(r.saved).toEqual(r.tail);
  expect(r.after).toEqual(r.tail);
  expect(String(r.bad)).toMatch(/vorTail/);
});

test('the waypoint inspector picks the station for that waypoint, and it sticks', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    state.selected = { type: 'wp', index: 0 }; showInspector();
    const sel = document.querySelector('#inspector .insp-vor-ref');
    const other = Array.from(sel.options).map(o => o.value).find(v => v && v !== 'NAT');
    sel.value = other; sel.dispatchEvent(new Event('change'));
    const saved = serializeRoute();
    applyRouteData(JSON.parse(JSON.stringify(saved)));
    const l = vorFixLines();
    // "none" for one waypoint drops only its line
    state.selected = { type: 'wp', index: 1 }; showInspector();
    const sel2 = document.querySelector('#inspector .insp-vor-ref');
    sel2.value = ''; sel2.dispatchEvent(new Event('change'));
    return { other, first: l[0].ident, second: l[1].ident, savedRef: saved.waypoints[0].vorRef, after: vorFixLines().map(x => x.i) };
  });
  expect(r.first).toBe(r.other);
  expect(r.savedRef).toBe(r.other);
  expect(r.second).toBe('NAT');
  expect(r.after).toEqual([0]);
});

test('the Chart switch and the gist turn the lines off', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const off = await page.evaluate(() => {
    const cb = document.getElementById('vor-fix-cb');
    cb.checked = false; cb.dispatchEvent(new Event('change'));
    return { n: vorFixLines().length, ls: localStorage.getItem('navaid.vorFixLines') };
  });
  expect(off).toEqual({ n: 0, ls: '0' });
  const page2 = await page.context().newPage();
  await boot(page2, { featureVorFixLines: false });
  expect(await setup(page2, 'NAT')).toEqual([]);
  expect(await page2.evaluate(() => document.getElementById('vor-fix-cb').closest('label').hidden)).toBe(true);
});

test('drawn: three labels and the arrow per waypoint', async ({ page }) => {
  await boot(page);
  const texts = await page.evaluate(({ a, b }) => {
    window.vorRef = 'NAT';
    state.waypoints = [{ ...a }, { ...b }]; state.legs = []; syncLegs();
    map.setView([32.2, 35.0], 10, { animate: false });
    const seen = [];
    const orig = octx.fillText;
    octx.fillText = function (t) { seen.push(String(t)); return orig.apply(this, arguments); };
    try { draw(); } finally { octx.fillText = orig; }
    return seen;
  }, { a: WP, b: WP2 });
  expect(texts).toContain('D-12');
  expect(texts).toContain('042');
  expect(texts.filter(t => t === 'NAT').length).toBeGreaterThanOrEqual(2);
  expect(texts).toContain('112.40');
});

// "the radial should be in the middle, the line should be broken"
test('the radial sits in a break at the middle of the line', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(({ a, b }) => {
    window.vorRef = 'NAT';
    state.waypoints = [{ ...a }, { ...b }]; state.legs = []; syncLegs();
    map.setView([32.2, 35.0], 10, { animate: false });
    let radialAt = null;
    const segs = [];
    let cur = null;
    const of = octx.fillText, om = octx.moveTo, ol = octx.lineTo;
    octx.fillText = function (t, x, y) {
      if (String(t) === '042') { const m = octx.getTransform(), d = Math.hypot(m.a, m.b); radialAt = { x: (m.a * x + m.c * y + m.e) / d, y: (m.b * x + m.d * y + m.f) / d }; }
      return of.apply(this, arguments);
    };
    octx.moveTo = function (x, y) { cur = { x, y }; return om.apply(this, arguments); };
    octx.lineTo = function (x, y) { if (cur) segs.push([cur, { x, y }]); cur = { x, y }; return ol.apply(this, arguments); };
    try { draw(); } finally { octx.fillText = of; octx.moveTo = om; octx.lineTo = ol; }
    const g = vorFixGeom(vorFixLines()[0]);
    const mid = { x: (g.tip.x + g.tail.x) / 2, y: (g.tip.y + g.tail.y) / 2 };
    // Distance from the radial's centre to the nearest drawn segment of this line.
    const dseg = (p, s) => { const [A, B] = s; const vx = B.x - A.x, vy = B.y - A.y; const t = Math.max(0, Math.min(1, ((p.x - A.x) * vx + (p.y - A.y) * vy) / (vx * vx + vy * vy || 1))); return Math.hypot(A.x + vx * t - p.x, A.y + vy * t - p.y); };
    // Only this arrow's own strokes: both ends on the tail->tip line.
    const off = (p) => Math.abs((g.tip.x - g.tail.x) * (p.y - g.tail.y) - (g.tip.y - g.tail.y) * (p.x - g.tail.x)) / (Math.hypot(g.tip.x - g.tail.x, g.tip.y - g.tail.y) || 1);
    const onLine = segs.filter(s => off(s[0]) < 1 && off(s[1]) < 1);
    return { radialAt, mid, nearest: Math.min(...onLine.map(s => dseg(radialAt, s))) };
  }, { a: WP, b: WP2 });
  expect(Math.hypot(r.radialAt.x - r.mid.x, r.radialAt.y - r.mid.y)).toBeLessThan(2);
  // No stroke passes through the radial: the line is broken there.
  expect(r.nearest).toBeGreaterThan(5);
});

// "add sliders for the VOR text size": a Display slider scales the arrow's labels (and the line
// grows with them); kept like the other size sliders and synced.
test('the Radial/DME text size slider scales the labels', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    const el = document.getElementById('vor-text-size');
    const at = (v) => { el.value = String(v); el.dispatchEvent(new Event('input')); return vorFixGeom(vorFixLines()[0]).fontPx; };
    const one = at(1), big = at(1.5);
    const ls = localStorage.getItem('navaid.vorTextScale');
    const val = document.getElementById('vor-text-size-val').textContent;
    el.parentElement.querySelector('.slider-reset').click();   // the ↻ beside it, like the others
    return { one, big, ls, val, reset: vorTextScale };
  });
  expect(r.big / r.one).toBeCloseTo(1.5, 1);
  expect(r.ls).toBe('1.5');
  expect(r.val).toMatch(/1\.5/);
  expect(r.reset).toBe(1);
});

// "dragging it should keep proportion", then "keep the text of the VOR arrow in the middle, even
// when resizing": however long the arrow is dragged, its labels stay one group centred on the
// middle -- the station just before the radial, D- just after it.
test('a dragged (longer) arrow keeps its labels grouped in the middle', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    const wp = state.waypoints[0];
    const g0 = vorFixGeom(vorFixLines()[0]);
    const far = map.containerPointToLatLng([g0.tail.x + (g0.tail.x - g0.tip.x) * 2, g0.tail.y + (g0.tail.y - g0.tip.y) * 2]);
    setVorFixTail(0, far.lat, far.lng);
    const pos = {};
    const of = octx.fillText;
    octx.fillText = function (t, x, y) {
      const m = octx.getTransform(), d = Math.hypot(m.a, m.b);
      pos[String(t)] = pos[String(t)] || { x: (m.a * x + m.c * y + m.e) / d, y: (m.b * x + m.d * y + m.f) / d };
      return of.apply(this, arguments);
    };
    try { draw(); } finally { octx.fillText = of; }
    const g = vorFixGeom(vorFixLines()[0]);
    const along = (p) => ((p.x - g.tail.x) * (g.tip.x - g.tail.x) + (p.y - g.tail.y) * (g.tip.y - g.tail.y)) / Math.hypot(g.tip.x - g.tail.x, g.tip.y - g.tail.y) ** 2;
    const L = Math.hypot(g.tip.x - g.tail.x, g.tip.y - g.tail.y);
    const slot1 = vorFixSlot(g.fontPx).half, slot2 = vorFixSlot(vorFixGeom(vorFixLines()[1]).fontPx).half;
    return { slot1, slot2, ident: along(pos.NAT), radial: along(pos['042']), dme: along(pos['D-12']), grew: g.len / g0.len, L, wp: !!wp };
  });
  expect(r.grew).toBeGreaterThan(2);
  expect(Math.abs(r.radial - 0.5)).toBeLessThan(0.02);
  // Close on either side of the radial, not out at the ends.
  expect(r.ident).toBeLessThan(0.5);
  expect(r.dme).toBeGreaterThan(0.5);
  // The break is one fixed width, the same on every arrow and at any length.
  expect(r.slot1).toBeCloseTo(r.slot2, 5);
  expect((0.5 - r.ident) * r.L).toBeLessThan(80);
  expect((r.dme - 0.5) * r.L).toBeLessThan(80);
});

// "and per wp switch inside inspector": one waypoint's arrow off, kept with the route; dimmed
// (not hidden) while the Chart switch has them all off.
test('a waypoint inspector switch hides that waypoint\'s arrow only', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    state.selected = { type: 'wp', index: 0 }; showInspector();
    const cb = document.querySelector('#inspector .insp-vor-fix-cb');
    const was = cb.checked;
    cb.checked = false; cb.dispatchEvent(new Event('change'));
    const after = vorFixLines().map(x => x.i);
    const saved = serializeRoute();
    applyRouteData(JSON.parse(JSON.stringify(saved)));
    const reloaded = vorFixLines().map(x => x.i);
    const g = document.getElementById('vor-fix-cb');
    g.checked = false; g.dispatchEvent(new Event('change'));
    state.selected = { type: 'wp', index: 1 }; showInspector();
    const cb2 = document.querySelector('#inspector .insp-vor-fix-cb');
    return { was, after, reloaded, savedFlag: saved.waypoints[0].vorFixHide, dimmed: cb2.disabled, shown: !cb2.closest('.row').hidden,
      bad: String(validateRoute({ ...saved, waypoints: [{ ...saved.waypoints[0], vorFixHide: 'yes' }, saved.waypoints[1]] })) };
  });
  expect(r.was).toBe(true);
  expect(r.after).toEqual([1]);
  expect(r.reloaded).toEqual([1]);
  expect(r.savedFlag).toBe(1);
  expect(r.dimmed).toBe(true);
  expect(r.shown).toBe(true);
  expect(r.bad).toMatch(/vorFixHide/);
});

// "adding a second VOR in inspector removes all arrows", then "should not be able to select twice
// the same VOR in inspector": VOR 1's station is greyed out in VOR 2's dropdown (and the other way
// round), so picking it twice -- which emptied VOR 1 and every arrow -- cannot happen.
test('the inspector greys out the station the other slot holds', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    state.selected = { type: 'wp', index: 0 }; showInspector();
    const s1 = document.querySelector('#inspector .insp-vor-ref');
    const s2 = document.querySelector('#inspector .insp-vor-ref-2');
    const opt = (sel, v) => Array.from(sel.options).find(o => o.value === v);
    const natIn2 = opt(s2, 'NAT').disabled;
    s2.value = 'BGN'; s2.dispatchEvent(new Event('change'));
    return { natIn2, bgnIn1: opt(s1, 'BGN').disabled, natIn1: opt(s1, 'NAT').disabled,
      noneIn2: opt(s2, '').disabled, n: vorFixLines().length, v1: vorRef, v2: vorRef2 };
  });
  expect(r).toEqual({ natIn2: true, bgnIn1: true, natIn1: false, noneIn2: false, n: 2, v1: 'NAT', v2: 'BGN' });
});
