// @ts-check
// Asked, with the CAAI drawing: "if nav1 is defined, each waypoint should have a line like this,
// with name/freq, radial and d- for distance" -- then "draggable", and "inspector can override the
// VOR, like today". Each route waypoint gets an arrow from the direction of the reference VOR to
// its disc, labelled D-<dme>, <radial> and IDENT over FREQ. draw.js vorFixLines.
const { test, expect, answerAppDialogs } = require('./_setup');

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
  expect(l[0]).toMatchObject({ i: 0, ident: 'NAT', freq: '112.40', radial: '042', dme: 'D-12.0' });
  expect(l[1].ident).toBe('NAT');
});

test('with the default heading off (-1), the line comes from the station: its far end lies toward the VOR', async ({ page }) => {
  await boot(page, { vorFixDefaultHeadingDeg: -1 });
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
  expect(r.gap).toBe(12);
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
      bad: validateRoute({ ...saved, waypoints: [{ ...saved.waypoints[0], vorTail: { dLat: 'x' } }, saved.waypoints[1]] }),
      badBearing: validateRoute({ ...saved, waypoints: [{ ...saved.waypoints[0], vorTail: { dLat: 0, dLng: 0, legBrg: 360 } }, saved.waypoints[1]] }) };
  });
  expect(r.tail).toBeTruthy();
  expect(r.saved).toEqual(r.tail);
  expect(r.after).toEqual(r.tail);
  expect(String(r.bad)).toMatch(/vorTail/);
  expect(String(r.badBearing)).toMatch(/vorTail\.legBrg/);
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
  expect(texts).toContain('D-12.0');
  expect(texts).toContain('042');
  expect(texts.filter(t => t === 'NAT').length).toBeGreaterThanOrEqual(2);
  expect(texts).toContain('112.40');
});

// The CAAI drawing, sent with the request (and again: "Distance should be above a line, the
// extended line of the right is not like the standard"): from the far end, IDENT over FREQ on their
// own short bar, then the radial on its own, then the arrow -- the only long line -- with D- written
// above it. Nothing is drawn past the station. Dragged longer, only the arrow grows.
async function layout(page, stretch) {
  return page.evaluate((k) => {
    window.vorRef = 'NAT';
    if (k) {
      const g0 = vorFixGeom(vorFixLines()[0]);
      const far = map.containerPointToLatLng([g0.tail.x + (g0.tail.x - g0.tip.x) * k, g0.tail.y + (g0.tail.y - g0.tip.y) * k]);
      setVorFixTail(0, far.lat, far.lng);
    }
    const g = vorFixGeom(vorFixLines()[0]);
    const L = Math.hypot(g.tip.x - g.tail.x, g.tip.y - g.tail.y);
    const ux = (g.tip.x - g.tail.x) / L, uy = (g.tip.y - g.tail.y) / L;
    const along = (p) => (p.x - g.tail.x) * ux + (p.y - g.tail.y) * uy;
    const perp = (p) => (p.x - g.tail.x) * -uy + (p.y - g.tail.y) * ux;
    const pos = {}, segs = [];
    let cur = null;
    const of = octx.fillText, om = octx.moveTo, ol = octx.lineTo;
    const scr = (x, y) => { const m = octx.getTransform(), d = Math.hypot(m.a, m.b); return { x: (m.a * x + m.c * y + m.e) / d, y: (m.b * x + m.d * y + m.f) / d }; };
    octx.fillText = function (t, x, y) { if (!pos[String(t)]) pos[String(t)] = scr(x, y); return of.apply(this, arguments); };
    octx.moveTo = function (x, y) { cur = scr(x, y); return om.apply(this, arguments); };
    octx.lineTo = function (x, y) { const q = scr(x, y); if (cur) segs.push([cur, q]); cur = q; return ol.apply(this, arguments); };
    try { draw(); } finally { octx.fillText = of; octx.moveTo = om; octx.lineTo = ol; }
    // This arrow's own strokes along its axis (the arrowhead's slanted sides excluded).
    const onLine = segs.filter(([A, B]) => Math.abs(perp(A)) < 1 && Math.abs(perp(B)) < 1 && Math.hypot(B.x - A.x, B.y - A.y) > 2)
      .map(([A, B]) => [Math.min(along(A), along(B)), Math.max(along(A), along(B))]);
    const lab = (t) => pos[t] && { s: along(pos[t]), p: perp(pos[t]) };
    const slot = vorFixSlot(g.fontPx);
    return { L, onLine, ident: lab('NAT'), freq: lab('112.40'), radial: lab('042'), dme: lab('D-12.0'),
      side: slot.side, fontPx: g.fontPx,
      arrowStart: Math.max(0, g.len - vorFixArrowLen(slot, g.sc)) };
  }, stretch || 0);
}
const covered = (segs, s) => segs.some(([a, b]) => a - 1 <= s && s <= b + 1);
test('the standard layout: station at the far end, radial on its own, D- above the arrow', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const seen = [];
  for (const k of [0, 2]) {
    const r = await layout(page, k);
    // Station and its frequency first, at the far end, with the bar between them.
    expect(r.ident.s).toBeLessThan(r.side);
    expect(Math.abs(r.ident.s - r.freq.s)).toBeLessThan(1);
    expect(Math.sign(r.ident.p)).toBe(-Math.sign(r.freq.p));
    // Nothing drawn past the station (toward the far end) but its own short bar.
    const bar = r.onLine.filter(([a, b]) => b <= r.radial.s);
    expect(bar.length).toBe(1);
    expect(bar[0][1] - bar[0][0]).toBeLessThan(r.side + 1);
    // The radial next, standing alone: no stroke through it.
    expect(r.radial.s).toBeGreaterThan(r.ident.s);
    expect(covered(r.onLine, r.radial.s)).toBe(false);
    // Then the arrow, the long line, to the waypoint -- D- written ABOVE it, over its middle.
    expect(r.dme.s).toBeGreaterThan(r.radial.s);
    expect(covered(r.onLine, r.dme.s)).toBe(true);
    expect(Math.abs(r.dme.p)).toBeGreaterThan(1);
    const arrow = r.onLine.find(([a, b]) => Math.abs(a - r.arrowStart) < 2 && Math.abs(b - r.L) < 2);
    expect(arrow).toBeTruthy();
    expect(r.L - arrow[1]).toBeLessThan(2);
    expect(Math.abs(r.dme.s - (arrow[0] + arrow[1]) / 2)).toBeLessThan(2);
    seen.push({ k, L: r.L, arrow: arrow[1] - arrow[0], start: arrow[0], radial: r.radial.s, side: r.side });
  }
  // "the line below the distance ... should be a fixed size, to have enough space to cover the top
  // d-XXX, but the space between the elements should grow": dragged longer, the arrow keeps its
  // length; the two gaps (station-radial, radial-arrow) take the extra, evenly.
  const [a, b] = seen;
  expect(b.L).toBeGreaterThan(a.L * 2);
  expect(Math.abs(b.arrow - a.arrow)).toBeLessThan(1);
  for (const x of seen) expect(Math.abs(x.radial - (x.side + x.start) / 2)).toBeLessThan(2);
  expect(b.radial - a.radial).toBeGreaterThan(10);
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

// Asked: "why is the D-3 rounded? it should be R-254° / 3.4 NM in sharon from NAT". The arrow's
// distance is the inspector's, to one decimal -- never rounded to a whole mile.
test('D- reads the distance to one decimal, the same as the inspector', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    window.vorRef = 'NAT';
    const nat = vorByIdent('NAT');
    // A point 3.4 NM out on the 254 radial (259 true: 5 degrees east variation).
    const brg = 259 * Math.PI / 180, d = 3.4 / 60;
    const p = { name: 'SHARON', lat: nat.lat + d * Math.cos(brg), lng: nat.lng + d * Math.sin(brg) / Math.cos(nat.lat * Math.PI / 180) };
    state.waypoints = [p, { name: 'X', lat: 32.1, lng: 34.85 }]; state.legs = []; syncLegs(); draw();
    const rd = vorRadialDme(nat, p.lat, p.lng);
    return { dme: vorFixLines()[0].dme, insp: rd.dme, radial: rd.radial };
  });
  expect(r.insp).toBe('3.4');
  expect(r.dme).toBe('D-3.4');
});

// Asked, with a screenshot of "NAT 112.40 310 —— D-4 →": "the line below D-??? is too long".
// The arrow is sized to its D- label (room for D-88.8), plus a small pad each side and the head --
// not to the widest label column.
test('the arrow under D- is just long enough for its label', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const sc = 1, f = vorFixFontPx(sc);
    const slot = vorFixSlot(f);
    octx.save(); octx.font = `bold ${f}px sans-serif`;
    const dme = octx.measureText('D-88.8').width; octx.restore();
    return { len: vorFixArrowLen(slot, sc), want: dme + 2 * tune('vorFixArrowPadPx') + tune('vorFixArrowPx'), pad: tune('vorFixArrowPadPx') };
  });
  expect(r.pad).toBe(3);
  expect(r.len).toBeCloseTo(r.want, 1);
});

// "and it should not be made smaller than full text visible": a drag toward the waypoint stops
// where every label still fits.
test('the arrow never gets shorter than its full text', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    // Drag the far end almost onto the waypoint.
    const wp = state.waypoints[0], c = proj(wp);
    const near = map.containerPointToLatLng([c.x + 6, c.y - 6]);
    setVorFixTail(0, near.lat, near.lng); draw();
    const g = vorFixGeom(vorFixLines()[0]);
    const min = vorFixTextRun(vorFixLines()[0], g.sc);
    return { len: g.len, min };
  });
  expect(r.len).toBeGreaterThanOrEqual(r.min);
});

// The default VOR arrow points into its route waypoint along the direction of travel, like the
// frequency-change arrow. The tail is 180 degrees behind the flown leg; the arrowhead's direction
// therefore matches the inbound track (or outbound track at the first waypoint).
test('by default the VOR arrow points along each waypoint\'s route direction', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    await loadVors(); window.vorRef = 'NAT';
    const bearingOf = (from, to) => (Math.atan2(to.x - from.x, -(to.y - from.y)) * 180 / Math.PI + 360) % 360;
    const out = {};
    // The reported route direction: LLHA -> DAROM -> DEROR -> LLHZ.
    state.waypoints = [
      { name: 'LLHA', lat: 32.80833, lng: 35.04278 },
      { name: 'DAROM', lat: 32.79611, lng: 34.94333 },
      { name: 'DEROR', lat: 32.25722, lng: 34.89111 },
      { name: 'LLHZ', lat: 32.17944, lng: 34.83444 },
    ];
    state.legs = []; syncLegs(); map.setView([32.49, 34.94], 9, { animate: false }); map.setBearing(0); draw();
    const L = vorFixLines();
    for (const k of [0, 1, 2, 3]) {
      const g = vorFixGeom(L[k]);
      const a = proj(state.waypoints[k === 0 ? 0 : k - 1]);
      const b = proj(state.waypoints[k === 0 ? 1 : k]);
      out[k] = {
        tail: bearingOf(proj(state.waypoints[k]), g.tail),
        arrow: bearingOf(g.tail, g.tip),
        track: k === 0 ? geo(state.waypoints[0], state.waypoints[1]).brg
          : geo(state.waypoints[k - 1], state.waypoints[k]).brg,
        textAxis: g.ang,
        routeAxis: Math.atan2(b.y - a.y, b.x - a.x),
      };
    }
    state.waypoints.reverse(); syncLegs(); draw();
    const R = vorFixLines();
    out.reverse = {};
    for (const k of [0, 1, 2, 3]) {
      const g = vorFixGeom(R[k]);
      const a = proj(state.waypoints[k === 0 ? 0 : k - 1]);
      const b = proj(state.waypoints[k === 0 ? 1 : k]);
      out.reverse[k] = { textAxis: g.ang, routeAxis: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    out.h = tune('vorFixDefaultHeadingDeg');
    return out;
  });
  expect(r.h).toBe(180);
  for (const k of [0, 1, 2, 3]) {
    expect(Math.abs(((r[k].tail - r[k].track - 180 + 540) % 360) - 180)).toBeLessThan(1.5);
    expect(Math.abs(((r[k].arrow - r[k].track + 540) % 360) - 180)).toBeLessThan(1.5);
    // Keep the radial/DME information text aligned with this exact leg, allowing its readable
    // 180-degree flip. This catches using a fixed map angle or the wrong route direction.
    expect(Math.abs(Math.atan2(Math.sin(2 * (r[k].textAxis - r[k].routeAxis)),
      Math.cos(2 * (r[k].textAxis - r[k].routeAxis))) * 90 / Math.PI)).toBeLessThan(1.5);
    expect(Math.abs(Math.atan2(Math.sin(2 * (r.reverse[k].textAxis - r.reverse[k].routeAxis)),
      Math.cos(2 * (r.reverse[k].textAxis - r.reverse[k].routeAxis))) * 90 / Math.PI)).toBeLessThan(1.5);
  }
});

// Dragging the shaft off the flown course must not rotate the station text or its ident/frequency
// bar with it. Keep the canvas north-up; only the label group follows the route leg.
test('dragging a VOR shaft keeps its label divider aligned to the flown leg', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    await loadVors(); window.vorRef = 'NAT';
    state.waypoints = [
      { name: 'LLHA', lat: 32.80833, lng: 35.04278 },
      { name: 'LLHZ', lat: 32.17944, lng: 34.83444 },
    ];
    state.legs = []; syncLegs(); map.setView([32.49, 34.94], 9, { animate: false }); map.setBearing(0); draw();
    const line = vorFixLines().find(x => x.i === 1);
    const g0 = vorFixGeom(line);
    const routeA = proj(state.waypoints[0]), routeB = proj(state.waypoints[1]);
    const rx = routeB.x - routeA.x, ry = routeB.y - routeA.y;
    const rl = Math.hypot(rx, ry), route = { x: rx / rl, y: ry / rl };
    // Move the shaft sideways from the leg, while retaining its waypoint endpoint.
    const shifted = { x: g0.tail.x + route.y * 100, y: g0.tail.y - route.x * 100 };
    const tail = map.containerPointToLatLng([shifted.x, shifted.y]);
    setVorFixTail(line.i, tail.lat, tail.lng); draw();
    const g = vorFixGeom(vorFixLines().find(x => x.i === line.i));
    const slot = vorFixSlot(g.fontPx);
    octx.save(); octx.font = `bold ${g.fontPx}px sans-serif`;
    const barWidth = Math.max(octx.measureText(line.ident).width, octx.measureText(line.freq).width);
    octx.restore();
    const a = vorFixTextPoint(g, slot.side / 2 - barWidth / 2);
    const b = vorFixTextPoint(g, slot.side / 2 + barWidth / 2);
    const bar = { x: b.x - a.x, y: b.y - a.y };
    const bl = Math.hypot(bar.x, bar.y), sl = Math.hypot(g.tip.x - g.tail.x, g.tip.y - g.tail.y);
    const shaft = { x: (g.tip.x - g.tail.x) / sl, y: (g.tip.y - g.tail.y) / sl };
    return { heading: map.getBearing(), routeDot: Math.abs((bar.x / bl) * route.x + (bar.y / bl) * route.y),
      shaftDot: Math.abs((bar.x / bl) * shaft.x + (bar.y / bl) * shaft.y), text: g.ang };
  });
  expect(r.heading).toBe(0);
  expect(r.routeDot).toBeGreaterThan(0.999);
  expect(r.shaftDot).toBeLessThan(0.98);
});

test('a dragged VOR tail pivots around its waypoint with the leg while its text stays readable', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    await loadVors(); window.vorRef = 'NAT';
    const haifa = { name: 'LLHA', lat: 32.80833, lng: 35.04278 };
    const herzliya = { name: 'LLHZ', lat: 32.17944, lng: 34.83444 };
    state.waypoints = [{ ...haifa }, { ...herzliya }];
    state.legs = []; syncLegs(); map.setView([32.49, 34.94], 9, { animate: false }); map.setBearing(0); draw();
    const line = vorFixLines().find(x => x.i === 1);
    const original = vorFixGeom(line);
    const a = proj(state.waypoints[0]), b = proj(state.waypoints[1]);
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    const moved = map.containerPointToLatLng([original.tail.x + dy / length * 100,
      original.tail.y - dx / length * 100]);
    setVorFixTail(line.i, moved.lat, moved.lng); draw();
    // Existing routes only persisted the geographic offset. The first render after this update
    // must adopt a route reference without moving that already-positioned tail.
    delete state.waypoints[1].vorTail.legBrg;
    const expectedLegacyTail = proj({ lat: state.waypoints[1].lat + state.waypoints[1].vorTail.dLat,
      lng: state.waypoints[1].lng + state.waypoints[1].vorTail.dLng });
    const before = vorFixGeom(vorFixLines().find(x => x.i === 1));
    const migrationShiftPx = Math.hypot(before.tail.x - expectedLegacyTail.x, before.tail.y - expectedLegacyTail.y);
    const beforeAnchor = { ...state.waypoints[1] };
    const beforePoint = map.containerPointToLatLng([before.tail.x, before.tail.y]);
    const beforeOffset = geo(beforeAnchor, beforePoint);
    const beforeRoute = vorFixRouteBearing(vorFixLines().find(x => x.i === 1));

    state.waypoints.reverse(); state.legs = []; syncLegs(); draw();
    const reversedLine = vorFixLines().find(x => x.i === 0);
    const after = vorFixGeom(reversedLine);
    const afterAnchor = { ...state.waypoints[0] };
    const afterPoint = map.containerPointToLatLng([after.tail.x, after.tail.y]);
    const afterOffset = geo(afterAnchor, afterPoint);
    const afterRoute = vorFixRouteBearing(reversedLine);
    const relative = (offset, route) => ((offset.brg - route + 540) % 360) - 180;
    const staticTail = { lat: afterAnchor.lat + state.waypoints[0].vorTail.dLat,
      lng: afterAnchor.lng + state.waypoints[0].vorTail.dLng };
    const staticRelative = relative(geo(afterAnchor, staticTail), afterRoute);
    const routeA = proj(state.waypoints[0]), routeB = proj(state.waypoints[1]);
    const routeAxis = Math.atan2(routeB.y - routeA.y, routeB.x - routeA.x);
    const textAxis = Math.atan2(after.textUy, after.textUx);
    return { beforeOffset, afterOffset, beforeRelative: relative(beforeOffset, beforeRoute), staticRelative, migrationShiftPx,
      afterRelative: relative(afterOffset, afterRoute), heading: map.getBearing(),
      textAlignment: Math.abs(Math.cos(textAxis - routeAxis)) };
  });
  expect(r.heading).toBe(0);
  expect(Math.abs(r.afterOffset.dist - r.beforeOffset.dist)).toBeLessThan(0.1);
  expect(Math.abs(r.afterRelative - r.beforeRelative)).toBeLessThan(0.5);
  expect(r.migrationShiftPx).toBeLessThan(0.1);
  expect(Math.abs(r.staticRelative - r.beforeRelative)).toBeGreaterThan(90);
  expect(r.textAlignment).toBeGreaterThan(0.999);
});

test('a dragged VOR arrow remains selectable from its leg-aligned label', async ({ page }) => {
  await boot(page);
  const point = await page.evaluate(async () => {
    await loadVors(); window.vorRef = 'NAT';
    state.waypoints = [
      { name: 'LLHA', lat: 32.80833, lng: 35.04278 },
      { name: 'LLHZ', lat: 32.17944, lng: 34.83444 },
    ];
    state.legs = []; syncLegs(); map.setView([32.49, 34.94], 9, { animate: false }); map.setBearing(0); draw();
    const line = vorFixLines().find(x => x.i === 1), g0 = vorFixGeom(line);
    const a = proj(state.waypoints[0]), b = proj(state.waypoints[1]);
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    const tail = map.containerPointToLatLng([g0.tail.x + dy / d * 100, g0.tail.y - dx / d * 100]);
    setVorFixTail(line.i, tail.lat, tail.lng); draw();
    const g = vorFixGeom(vorFixLines().find(x => x.i === line.i));
    const p = vorFixTextPoint(g, vorFixSlot(g.fontPx).side / 2);
    const box = document.getElementById('map').getBoundingClientRect();
    return { x: box.left + p.x, y: box.top + p.y };
  });
  await page.evaluate(() => { state.selected = null; showInspector(); });
  await page.mouse.click(point.x, point.y);
  expect(await page.evaluate(() => state.selected && { type: state.selected.type, index: state.selected.index }))
    .toEqual({ type: 'wp', index: 1 });
});

// Reported: "on existing waypoints, the checkbox for the vor arrow is checked, but its not shown, i
// need to change VOR to make it appear". A waypoint with no VOR of its own showed the station last
// picked in ANY inspector, while its arrow used its leg's or VOR 1. The dropdown now shows the
// station the arrow is drawn from -- what you see is what is drawn.
test('a waypoint\'s VOR dropdown shows the station its arrow is drawn from', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    await loadVors();
    window.vorRef = null;                       // no VOR 1
    state.waypoints = [{ name: 'P1', lat: 32.0, lng: 34.9 }, { name: 'P2', lat: 32.3, lng: 34.9 }];
    state.legs = []; syncLegs(); draw();
    // Pick NAT on P1.
    state.selected = { type: 'wp', index: 0 }; showInspector();
    const s1 = document.querySelector('#inspector .insp-vor-ref');
    s1.value = 'NAT'; s1.dispatchEvent(new Event('change'));
    // Open P2: it has no VOR of its own, and nothing for its arrow.
    state.selected = { type: 'wp', index: 1 }; showInspector();
    const s2 = document.querySelector('#inspector .insp-vor-ref');
    const drawn = vorFixLines().find(x => x.i === 1);
    return { shown: s2.value, drawn: drawn ? drawn.ident : '' };
  });
  expect(r.shown).toBe(r.drawn);
});

// Asked: "reset all markers position should reset all markers position, vor included". The
// toolbar button cleared the leg kites and the frequency callouts but left every dragged
// radial/DME arrow -- on a waypoint and on an identification point -- where it had been put.
test('"Reset all marker positions" puts every dragged radial/DME arrow back, identification points too', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  await answerAppDialogs(page, true);
  const r = await page.evaluate(async () => {
    const ni = addReportPointToLeg(0);
    const def = (key) => { const g = vorFixGeom(vorFixLines().find(l => (key.ni != null ? l.ni === key.ni : l.i === key.i && l.ni == null))); return { x: Math.round(g.tail.x), y: Math.round(g.tail.y) }; };
    const before = { wp: def({ i: 0 }), rp: def({ ni }) };
    setVorFixTail(0, state.waypoints[0].lat + 0.05, state.waypoints[0].lng + 0.05);
    setVorFixTail(0, state.notes[ni].lat - 0.05, state.notes[ni].lng + 0.05, ni);
    draw();
    const dragged = !!state.waypoints[0].vorTail && !!state.notes[ni].vorTail;
    document.getElementById('tool-reset-all-markers').click();
    await new Promise(res => setTimeout(res, 300));
    return { dragged, before, wpTail: state.waypoints[0].vorTail || null, rpTail: state.notes[ni].vorTail || null,
      after: { wp: def({ i: 0 }), rp: def({ ni }) } };
  });
  expect(r.dragged).toBe(true);
  expect(r.wpTail).toBeNull();
  expect(r.rpTail).toBeNull();
  expect(r.after).toEqual(r.before);
});

// Asked: "selecting a vor arrow should 'select' its waypoint, like freq arrow does". A tap on the
// arrow selects the waypoint it belongs to and opens that waypoint's panel; while the waypoint
// is selected its arrow is drawn in the selection colour.
test('a tap on the radial/DME arrow selects its waypoint and opens its panel', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  await page.evaluate(() => { state.selected = null; showInspector(); });
  const p = await page.evaluate(() => {
    const g = vorFixGeom(vorFixLines().find(l => l.i === 1 && l.ni == null));
    const box = document.getElementById('map').getBoundingClientRect();
    const t = 0.7;   // along the shaft, clear of the disc
    return { x: box.left + g.tip.x + (g.tail.x - g.tip.x) * t, y: box.top + g.tip.y + (g.tail.y - g.tip.y) * t };
  });
  await page.mouse.click(p.x, p.y);
  const r = await page.evaluate(() => ({
    sel: state.selected && { type: state.selected.type, index: state.selected.index },
    open: !document.getElementById('inspector').classList.contains('hidden'),
    tail: state.waypoints[1].vorTail || null,
  }));
  expect(r.sel).toEqual({ type: 'wp', index: 1 });
  expect(r.open).toBe(true);
  expect(r.tail).toBeNull();          // a tap moves nothing
});

test("an identification point's arrow selects the identification point", async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const p = await page.evaluate(() => {
    const ni = addReportPointToLeg(0);
    state.selected = null; showInspector(); draw();
    const g = vorFixGeom(vorFixLines().find(l => l.ni === ni));
    const box = document.getElementById('map').getBoundingClientRect();
    return { ni, x: box.left + g.tip.x + (g.tail.x - g.tip.x) * 0.7, y: box.top + g.tip.y + (g.tail.y - g.tip.y) * 0.7 };
  });
  await page.mouse.click(p.x, p.y);
  const sel = await page.evaluate(() => state.selected && { type: state.selected.type, index: state.selected.index });
  expect(sel).toEqual({ type: 'note', index: p.ni });
});

test('a selected waypoint draws its radial/DME arrow in the selection colour', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    const seen = [];
    const orig = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (txt, ...rest) {
      if (/^D-/.test(String(txt))) seen.push(this.fillStyle);
      return orig.call(this, txt, ...rest);
    };
    state.selected = { type: 'wp', index: 1 }; draw();
    CanvasRenderingContext2D.prototype.fillText = orig;
    const hex = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; return x.fillStyle; };
    return { seen, sel: hex(tune('selectedColor')), ink: hex(tune('inkColor')) };
  });
  expect(r.seen).toContain(r.sel);
  expect(r.seen).toContain(r.ink);    // the other waypoint's arrow stays in ink
});

// Asked: "Add color selector in display for vor arrow". Display -> under "Radial/DME at
// waypoints": a colour for the arrow and its labels, kept on this device and synced; ↻ resets.
test('the Display menu colours the radial/DME arrow', async ({ page }) => {
  await boot(page);
  await setup(page, 'NAT');
  const r = await page.evaluate(() => {
    const el = document.getElementById('vor-fix-color');
    if (!el) return { missing: true };
    const before = el.value;
    el.value = '#cc2244'; el.dispatchEvent(new Event('input', { bubbles: true }));
    const styles = [];
    const keep = drawVorFixLines;
    const proto = CanvasRenderingContext2D.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'strokeStyle');
    Object.defineProperty(octx, 'strokeStyle', { configurable: true,
      get() { return d.get.call(this); }, set(v) { styles.push(String(v)); d.set.call(this, v); } });
    keep();
    delete octx.strokeStyle;
    const row = el.closest('label');
    const reset = row && row.querySelector('.slider-reset');
    const stored = localStorage.getItem('navaid.vorFixColor');
    reset && reset.click();
    return { before, styles, tuned: tune('vorFixColor'), stored, afterReset: el.value,
      synced: typeof DRIVE_SYNC_KEYS !== 'undefined' ? DRIVE_SYNC_KEYS.includes('navaid.vorFixColor') : null };
  });
  expect(r.missing).toBeUndefined();
  expect(r.before).toBe('#161412');
  expect(r.styles).toContain('#cc2244');
  expect(r.stored).toBe('#cc2244');
  expect(r.afterReset).toBe('#161412');
});

test('black-and-white printing draws the radial/DME arrow black whatever its colour', async ({ page }) => {
  await boot(page);
  const v = await page.evaluate(() => PRINT_BW_TUNES.vorFixColor);
  expect(v).toBe('#000000');
});

test('the arrow colour is dimmed, saying why, while the radial/DME arrows are off', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const cb = document.getElementById('vor-fix-cb');
    const row = document.getElementById('vor-fix-color').closest('label');
    const on = row.classList.contains('navtoggle-idle');
    cb.checked = false; cb.dispatchEvent(new Event('change'));
    const off = row.classList.contains('navtoggle-idle');
    cb.checked = true; cb.dispatchEvent(new Event('change'));
    return { on, off, back: row.classList.contains('navtoggle-idle'), hidden: row.hidden };
  });
  expect(r).toEqual({ on: false, off: true, back: false, hidden: false });
});
