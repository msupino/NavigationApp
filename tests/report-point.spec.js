// @ts-check
// Identification / report points (נקי הזדהות): an oval note anchored to a leg,
// added from the leg inspector. It slides only along its leg, shows the
// still-air (TAS) planned time from the leg start, and persists like a note.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.goto('?lang=en');
  await page.waitForFunction(() => typeof state !== 'undefined' &&
    typeof addReportPointToLeg === 'function' && typeof reportPointTime === 'function' &&
    typeof syncLegs === 'function' && typeof geo === 'function');
}

// A single 19 NM leg at 90 kt → 12.67 min total (mid-leg = 6:20).
async function oneLeg(page) {
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.0 + 19 / 60, lng: 35.0, name: 'B' }];
    state.legs = []; syncLegs();
    state.legs[0].flightSpeed = 90;
    state.wind = { dir: 0, speed: 40 };   // wind present — planning time must ignore it
    draw();
  });
}

test('inspector button adds a leg-anchored oval showing time from leg start', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const r = await page.evaluate(() => {
    state.selected = { type: 'leg', index: 0 };
    const idx = addReportPointToLeg(0);
    const n = state.notes[idx];
    return {
      isOval: n.shape === 'oval',
      anchored: !!n.rp && n.rp.leg === 0,
      midTime: reportPointTime(n),               // default t = 0.5 → half of 12:40
      selected: state.selected.type === 'note' && state.selected.index === idx,
      lines: noteLines(n),
    };
  });
  expect(r.isOval).toBe(true);
  expect(r.anchored).toBe(true);
  expect(r.midTime).toBe('6:20');
  expect(r.selected).toBe(true);
  expect(r.lines).toEqual(['6:20']);
});

test('planning time is TAS-based (ignores the forecast wind)', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const t = await page.evaluate(() => {
    const idx = addReportPointToLeg(0);
    const n = state.notes[idx];
    // Place exactly on the 6-minute tick → must read 6:00 despite the 40 kt wind.
    const g = geo(state.waypoints[0], state.waypoints[1]);
    n.rp.t = 6 / (g.dist / 90 * 60);
    return reportPointTime(n);
  });
  expect(t).toBe('6:00');
});

test('the oval is fixed-size and its lat/lng follows the leg on draw', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const r = await page.evaluate(() => {
    const idx = addReportPointToLeg(0);
    const n = state.notes[idx];
    n.lat = 0; n.lng = 0;                 // clobber; draw() must resync from the anchor
    draw();
    const A = state.waypoints[0], B = state.waypoints[1];
    const onLeg = Math.abs(n.lat - (A.lat + (B.lat - A.lat) * 0.5)) < 1e-6;
    return { onLeg, fixed: !!noteRect(idx).fixed };
  });
  expect(r.onLeg).toBe(true);
  expect(r.fixed).toBe(true);
});

test('an optional label shows under the time', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const lines = await page.evaluate(() => {
    const idx = addReportPointToLeg(0);
    const n = state.notes[idx];
    n.text = 'GATE';
    return noteLines(n);
  });
  expect(lines).toEqual(['6:20', 'GATE']);
});

test('reversing the route keeps the report point on the same geographic spot', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.1, lng: 35.0, name: 'A' }, { lat: 32.4, lng: 35.0, name: 'B' }, { lat: 32.7, lng: 35.0, name: 'C' }];
    state.legs = []; syncLegs();
  });
  const r = await page.evaluate(() => {
    const idx = addReportPointToLeg(0);
    const n = state.notes[idx];
    n.rp.t = 0.3;
    const g0 = reportPointGeom(n);
    document.getElementById('reverse').click();
    const n2 = state.notes.find(x => x && x.rp);
    const g1 = reportPointGeom(n2);
    return { before: g0.lat, after: g1.lat, leg: n2.rp.leg, t: n2.rp.t, count: state.notes.filter(x => x && x.rp).length };
  });
  expect(r.count).toBe(1);              // not dropped
  expect(r.after).toBeCloseTo(r.before, 6);   // same point
  expect(r.leg).toBe(1);                // anchor remapped to the mirrored leg
  expect(r.t).toBeCloseTo(0.7, 6);
});

test('the oval is clickable where it is drawn, not 90° off', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    // Due-EAST leg → the oval is drawn rotated 90° (long axis across the track),
    // so it paints NARROW horizontally and TALL vertically.
    state.waypoints = [{ lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.0, lng: 35.4, name: 'B' }];
    state.legs = []; syncLegs();
    state.legs[0].flightSpeed = 90;
    map.setView([32.0, 35.2], 11, { animate: false });
    addReportPointToLeg(0);
    draw();
  });
  const r = await page.evaluate(() => {
    const idx = state.notes.findIndex(n => n && n.rp);
    const rc = noteRect(idx);
    const cx = rc.x + rc.w / 2, cy = rc.y + rc.h / 2;
    const halfLong = rc.w / 2, halfShort = rc.h / 2;   // w is the LONG axis, drawn vertical
    return {
      ang: Math.round(noteDrawAngle(state.notes[idx]) * 180 / Math.PI),
      centre: hitNote(cx, cy) === idx,
      // Along the drawn long axis (vertical here) — inside the painted oval.
      alongDrawn: hitNote(cx, cy + halfLong * 0.8) === idx,
      // Along the drawn short axis (horizontal) at the same distance — OUTSIDE.
      offDrawn: hitNote(cx + halfLong * 0.8, cy) === idx,
      inShort: hitNote(cx + halfShort * 0.8, cy) === idx,
    };
  });
  expect(Math.abs(r.ang)).toBe(90);      // drawn across the track
  expect(r.centre).toBe(true);
  expect(r.alongDrawn).toBe(true);       // tall direction is grabbable (was a miss)
  expect(r.offDrawn).toBe(false);        // empty map beside it is not (was a false grab)
  expect(r.inShort).toBe(true);
});

test('deleting a mid-route waypoint keeps a marker whose segment still exists', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.waypoints = [
      { lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.2, lng: 35.0, name: 'B' },
      { lat: 32.4, lng: 35.0, name: 'C' }, { lat: 32.6, lng: 35.0, name: 'D' },
    ];
    state.legs = []; syncLegs();
    const idx = addReportPointToLeg(2);            // on C–D
    state.notes[idx].rp.t = 0.5;
    const before = reportPointGeom(state.notes[idx]).lat;
    deleteWaypoint(1);                              // delete B; C–D still exists (now leg 1)
    const n = state.notes.find(x => x && x.rp);
    return n ? { kept: true, leg: n.rp.leg, lat: reportPointGeom(n).lat, before }
             : { kept: false, before };
  });
  expect(r.kept).toBe(true);             // was silently deleted by the index prune
  expect(r.leg).toBe(1);                 // anchor renumbered onto the same segment
  expect(r.lat).toBeCloseTo(r.before, 6);   // and it did not move on the map
});

test('deleting a waypoint does not move the marker to the next leg', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    // User-reported: the marker jumped one leg forward on delete, because the
    // anchor on the removed leg kept its index and that index is the NEXT leg
    // after the splice.
    state.waypoints = [
      { lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.2, lng: 35.0, name: 'B' },
      { lat: 32.4, lng: 35.0, name: 'C' }, { lat: 32.6, lng: 35.0, name: 'D' },
    ];
    state.legs = []; syncLegs();
    const idx = addReportPointToLeg(1);            // on B-C, the leg that vanishes
    state.notes[idx].rp.t = 0.5;
    const before = reportPointGeom(state.notes[idx]).lat;   // 32.3
    deleteWaypoint(1);                              // B goes; A-C merges
    const n = state.notes.find(x => x && x.rp);
    return n ? { kept: true, lat: reportPointGeom(n).lat, leg: n.rp.leg, before } : { kept: false, before };
  });
  expect(r.kept).toBe(true);
  expect(r.before).toBeCloseTo(32.3, 5);
  // It must stay on the same GROUND point (now partway along the merged A-C leg),
  // not jump onto C-D (which would read 32.5).
  expect(r.lat).toBeCloseTo(32.3, 4);
  expect(r.leg).toBe(0);
});

test('the flight-plan modal delete-leg button keeps report points too', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.waypoints = [
      { lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.2, lng: 35.0, name: 'B' },
      { lat: 32.4, lng: 35.0, name: 'C' }, { lat: 32.6, lng: 35.0, name: 'D' },
    ];
    state.legs = []; syncLegs();
    const idx = addReportPointToLeg(2);            // on C-D
    state.notes[idx].rp.t = 0.5;
    const before = reportPointGeom(state.notes[idx]).lat;
    // Same raw splice the flight-plan modal's delete button performs.
    const rpGeo = captureReportPointGeo();
    state.waypoints.splice(1, 1);
    state.legs.splice(0, 1);
    reanchorReportPoints(rpGeo);
    syncLegs();
    const n = state.notes.find(x => x && x.rp);
    return n ? { kept: true, lat: reportPointGeom(n).lat, before } : { kept: false, before };
  });
  expect(r.kept).toBe(true);                 // the index prune used to delete it
  expect(r.lat).toBeCloseTo(r.before, 4);
});

test('splitting an earlier leg does not slide a marker onto the wrong leg', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.waypoints = [
      { lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.2, lng: 35.0, name: 'B' },
      { lat: 32.4, lng: 35.0, name: 'C' }, { lat: 32.6, lng: 35.0, name: 'D' },
    ];
    state.legs = []; syncLegs();
    const idx = addReportPointToLeg(2);            // on C–D
    state.notes[idx].rp.t = 0.5;
    const before = reportPointGeom(state.notes[idx]).lat;
    splitLegAt(0, { lat: 32.1, lng: 35.0 });        // insert X inside A–B
    const n = state.notes.find(x => x && x.rp);
    return { leg: n.rp.leg, lat: reportPointGeom(n).lat, before };
  });
  expect(r.leg).toBe(3);                 // shifted up: C–D is now leg 3 (stayed 2 before)
  expect(r.lat).toBeCloseTo(r.before, 6);   // marker stayed on the same ground point
});

test('splitting the marker\'s own leg keeps it on the correct half', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.waypoints = [{ lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.4, lng: 35.0, name: 'B' }];
    state.legs = []; syncLegs();
    const idx = addReportPointToLeg(0);
    state.notes[idx].rp.t = 0.75;                   // in the far quarter
    const before = reportPointGeom(state.notes[idx]).lat;
    splitLegAt(0, { lat: 32.2, lng: 35.0 });        // split at the midpoint
    const n = state.notes.find(x => x && x.rp);
    return { leg: n.rp.leg, t: n.rp.t, lat: reportPointGeom(n).lat, before };
  });
  expect(r.leg).toBe(1);                 // moved to the second half
  expect(r.t).toBeCloseTo(0.5, 2);       // t rescaled within that half
  expect(r.lat).toBeCloseTo(r.before, 6);   // same ground point
});

test('a marker parked on a shared waypoint stays on its own leg', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.waypoints = [
      { lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.2, lng: 35.0, name: 'B' },
      { lat: 32.4, lng: 35.0, name: 'C' }, { lat: 32.6, lng: 35.0, name: 'D' },
    ];
    state.legs = []; syncLegs();
    const idx = addReportPointToLeg(2);
    state.notes[idx].rp.t = 0;                 // exactly on waypoint C
    // Both leg 1 (B-C, t=1) and leg 2 (C-D, t=0) are distance 0 from this point.
    const rpGeo = captureReportPointGeo();
    reanchorReportPoints(rpGeo);
    const n = state.notes.find(x => x && x.rp);
    return { leg: n.rp.leg, t: n.rp.t };
  });
  expect(r.leg).toBe(2);                 // ties resolve toward its own leg, not the lowest
  expect(r.t).toBeCloseTo(0, 6);
});

test('a marker whose segment is gone survives on the nearest leg', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    // Dogleg: deleting the apex leaves only the far chord, so nothing is near where
    // the markers sat. They must still SURVIVE — silently deleting a named
    // reporting point is worse than landing it somewhere the pilot can drag.
    state.waypoints = [
      { lat: 31.8, lng: 34.7, name: 'A' }, { lat: 32.0, lng: 35.3, name: 'B' },
      { lat: 32.4, lng: 34.8, name: 'C' },
    ];
    state.legs = []; syncLegs();
    const i1 = addReportPointToLeg(0); state.notes[i1].rp.t = 0.5;
    const i2 = addReportPointToLeg(1); state.notes[i2].rp.t = 0.5;
    deleteWaypoint(1);                          // apex B goes; only A-C survives
    const kept = state.notes.filter(x => x && x.rp);
    return { left: kept.length, legs: kept.map(n => n.rp.leg) };
  });
  expect(r.left).toBe(2);                // both kept, not dropped
  expect(r.legs).toEqual([0, 0]);        // re-anchored onto the surviving chord
});

test('an unrelated delete keeps a marker on its own segment, exactly', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    // C-D is untouched by deleting A, so identity matching must keep t EXACTLY —
    // no nearest-leg re-projection, no drift.
    state.waypoints = [
      { lat: 32.0, lng: 35.0, name: 'A' }, { lat: 32.2, lng: 35.2, name: 'B' },
      { lat: 32.4, lng: 34.9, name: 'C' }, { lat: 32.6, lng: 35.4, name: 'D' },
    ];
    state.legs = []; syncLegs();
    const idx = addReportPointToLeg(2);
    state.notes[idx].rp.t = 0.37;
    const before = reportPointGeom(state.notes[idx]);
    deleteWaypoint(0);                          // A goes; C-D becomes leg 1
    const n = state.notes.find(x => x && x.rp);
    const after = reportPointGeom(n);
    return { leg: n.rp.leg, t: n.rp.t, dLat: after.lat - before.lat, dLng: after.lng - before.lng };
  });
  expect(r.leg).toBe(1);                 // renumbered
  expect(r.t).toBeCloseTo(0.37, 10);     // and t preserved exactly
  expect(r.dLat).toBeCloseTo(0, 10);
  expect(r.dLng).toBeCloseTo(0, 10);
});

test('removing the anchor leg prunes the report point', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const after = await page.evaluate(() => {
    addReportPointToLeg(0);
    const before = state.notes.filter(n => n && n.rp).length;
    state.waypoints = [state.waypoints[0]];   // no legs left
    syncLegs();
    return { before, after: state.notes.filter(n => n && n.rp).length };
  });
  expect(after.before).toBe(1);
  expect(after.after).toBe(0);
});

test('a report point produces a storage snapshot that passes validation', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const r = await page.evaluate(() => {
    const idx = addReportPointToLeg(0);
    const snap = JSON.parse(JSON.stringify(routeSnapshotForStorage()));
    return { color: state.notes[idx].color, err: validateRoute(snap) };
  });
  // Regression: rp notes must carry a colour, or the strict note validator
  // rejects the whole route on the next restore ("notes[N].color: missing").
  expect(typeof r.color).toBe('string');
  expect(r.color.length).toBeGreaterThan(0);
  expect(r.err).toBeNull();
});

test('report point survives a save → load round-trip', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const r = await page.evaluate(() => {
    const idx = addReportPointToLeg(0);
    state.notes[idx].rp.t = 0.25;
    state.notes[idx].text = 'PT';
    const json = JSON.stringify(serializeRoute());
    // Wipe and reload from the serialized copy.
    state.notes = []; state.waypoints = []; state.legs = [];
    applyRouteData(JSON.parse(json));
    const n = state.notes.find(x => x && x.rp);
    return n ? { leg: n.rp.leg, t: n.rp.t, text: n.text } : null;
  });
  expect(r).not.toBeNull();
  expect(r.leg).toBe(0);
  expect(r.t).toBeCloseTo(0.25, 2);
  expect(r.text).toBe('PT');
});

// Asked, with the CAAI drawing: "time of leg indicator should be to the right of the ellipse, not
// inside". The oval stays empty (a label, if any, inside); the underlined time sits beside it,
// on its right.
test('the planned time is drawn to the right of the oval, not inside it', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const r = await page.evaluate(() => {
    addReportPointToLeg(0);
    const i = state.notes.findIndex(n => n && n.rp);
    const t = reportPointTime(state.notes[i]);
    const seen = [];
    const orig = octx.fillText;
    octx.fillText = function (txt, x, y) {
      if (txt === t) {
        const m = octx.getTransform(), dpr = m.a ? Math.hypot(m.a, m.b) : 1;
        seen.push({ x: (m.a * x + m.c * y + m.e) / dpr, y: (m.b * x + m.d * y + m.f) / dpr, align: octx.textAlign });
      }
      return orig.apply(this, arguments);
    };
    try { draw(); } finally { octx.fillText = orig; }
    const rect = noteRect(i);
    return { seen, cx: rect.x + rect.w / 2, cy: rect.y + rect.h / 2, halfW: rect.w / 2, ang: noteDrawAngle(state.notes[i]) };
  });
  expect(r.seen.length).toBe(1);
  const s = r.seen[0];
  // In the oval's own frame (turned across the track), the text starts past its right edge.
  const dx = s.x - r.cx, dy = s.y - r.cy;
  const along = dx * Math.cos(r.ang) + dy * Math.sin(r.ang);
  expect(along).toBeGreaterThan(r.halfW);
  expect(s.align).toBe('left');
});

// Asked: "If the leg time is hidden by the nav arrow, push it to the right automatically", then
// "it should not be after the nav arrow, the nav arrow should be pushed to the right". Slid along
// the leg past the leg arrow at mid-leg, the time stays right beside the oval; the arrow (at its
// default place) moves further out, clear of it -- drawn and grabbed in the same place.
test('the leg arrow moves out of the way of the time beside the oval', async ({ page }) => {
  await boot(page);
  await oneLeg(page);
  const out = await page.evaluate(() => {
    addReportPointToLeg(0);
    const i = state.notes.findIndex(n => n && n.rp);
    const n = state.notes[i];
    const keep = tune('reportTimeClearMaxPx');
    setTune('reportTimeClearMaxPx', 0);
    const base = legLabelCenter(0, 'in');          // where it sits with nothing pushing it
    setTune('reportTimeClearMaxPx', keep);
    const res = [];
    for (const t of [0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65]) {
      n.rp.t = t;
      const txt = reportPointTime(n);
      let seen = null;
      const orig = octx.fillText;
      octx.fillText = function (s, x, y) {
        const m = octx.getTransform(), dpr = m.a || m.b ? Math.hypot(m.a, m.b) : 1;
        const pt = (lx, ly) => ({ x: (m.a * lx + m.c * ly + m.e) / dpr, y: (m.b * lx + m.d * ly + m.f) / dpr });
        if (s === txt && !seen) {
          const w = octx.measureText(s).width;
          const font = parseFloat(octx.font.match(/(\d+(\.\d+)?)px/)[1]);
          seen = [pt(x, y), pt(x + w / 2, y), pt(x + w, y), pt(x, y - font / 2), pt(x + w, y + font / 2), pt(x, y + font / 2), pt(x + w, y - font / 2)];
        }
        return orig.apply(this, arguments);
      };
      try { draw(); } finally { octx.fillText = orig; }
      const r = noteRect(i);
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, ang = noteDrawAngle(n);
      const along = (p) => (p.x - cx) * Math.cos(ang) + (p.y - cy) * Math.sin(ang);
      const c = legLabelCenter(0, 'in');
      res.push({ t, drawn: !!seen, hits: seen ? seen.filter(p => hitLegLabel(p.x, p.y)).length : -1,
        start: seen ? along(seen[0]) - r.w / 2 : -1, fontPx: seen ? Math.abs(seen[3].y - seen[5].y) : 0,
        moved: Math.hypot(c.x - base.x, c.y - base.y) });
    }
    return res;
  });
  let anyMoved = false;
  for (const r of out) {
    expect(r.drawn, `t=${r.t}`).toBe(true);
    // Right beside the oval, never pushed past the arrow.
    expect(r.start, `t=${r.t}`).toBeGreaterThan(0);
    expect(r.start, `t=${r.t}`).toBeLessThan(12);
    // ...and the arrow is clear of it (its grab shape, which is where it is drawn).
    expect(r.hits, `t=${r.t}`).toBe(0);
    if (r.moved > 1) anyMoved = true;
  }
  expect(anyMoved).toBe(true);
});
