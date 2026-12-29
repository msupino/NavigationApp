// @ts-check
const { test, expect } = require('./_setup');

async function armConnectorTool(page) {
  await page.goto('?lang=en');
  await page.waitForFunction(() =>
    typeof state !== 'undefined' && typeof setMode === 'function');
  await page.evaluate(() => {
    state.waypoints = [];
    state.legs = [];
    state.notes = [];
    setMode('line');
    draw();
  });
  await expect(page.locator('#tool-line')).toHaveAttribute('aria-pressed', 'true');
}

async function mapPoint(page, x, y) {
  const box = await page.locator('#map').boundingBox();
  if (!box) throw new Error('Map is not visible');
  return { x: box.x + x, y: box.y + y };
}

async function touchTap(page, x, y, identifier) {
  await page.evaluate(({ x, y, identifier }) => {
    const target = document.getElementById('map');
    const touch = new Touch({ identifier, target, clientX: x, clientY: y });
    target.dispatchEvent(new TouchEvent('touchstart', {
      bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch],
    }));
    target.dispatchEvent(new TouchEvent('touchend', {
      bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [touch],
    }));
  }, { x, y, identifier });
}

async function touchDrag(page, start, end, identifier) {
  await page.evaluate(({ start, end, identifier }) => {
    const target = document.getElementById('map');
    const makeTouch = point => new Touch({
      identifier, target, clientX: point.x, clientY: point.y,
    });
    const first = makeTouch(start);
    target.dispatchEvent(new TouchEvent('touchstart', {
      bubbles: true, cancelable: true, touches: [first], targetTouches: [first], changedTouches: [first],
    }));
    const last = makeTouch(end);
    target.dispatchEvent(new TouchEvent('touchmove', {
      bubbles: true, cancelable: true, touches: [last], targetTouches: [last], changedTouches: [last],
    }));
    target.dispatchEvent(new TouchEvent('touchend', {
      bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [last],
    }));
  }, { start, end, identifier });
}

test.describe('Chart connector lines', () => {
  test('dragging between chart points creates a persistent line annotation', async ({ page }) => {
    await armConnectorTool(page);
    const start = await mapPoint(page, 400, 280);
    const end = await mapPoint(page, 600, 400);

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 5 });
    await page.mouse.up();

    const saved = await page.evaluate(() => {
      const line = state.notes.find(n => n.shape === 'line');
      if (!line) return null;
      const roundTrip = serializeRoute();
      return {
        line,
        valid: validateRoute(roundTrip),
        savedLine: roundTrip.notes.find(n => n.shape === 'line'),
        hit: hitNote(...(() => {
          const a = map.latLngToContainerPoint([line.lat, line.lng]);
          const b = map.latLngToContainerPoint([line.endLat, line.endLng]);
          return [(a.x + b.x) / 2, (a.y + b.y) / 2];
        })()),
      };
    });

    expect(saved).not.toBeNull();
    expect(saved.valid).toBeNull();
    expect(saved.savedLine).toMatchObject({
      shape: 'line',
      endLat: expect.any(Number),
      endLng: expect.any(Number),
    });
    expect(saved.line.lat).not.toBe(saved.line.endLat);
    expect(saved.hit).toBeGreaterThanOrEqual(0);
  });

  test('two taps provide an alternative to dragging and routes round-trip the line', async ({ page }) => {
    await armConnectorTool(page);
    const start = await mapPoint(page, 500, 300);
    const end = await mapPoint(page, 700, 430);

    await page.mouse.click(start.x, start.y);
    expect(await page.evaluate(() => state.notes.filter(n => n.shape === 'line').length)).toBe(0);
    await page.mouse.click(end.x, end.y);

    const result = await page.evaluate(() => {
      const data = serializeRoute();
      const line = data.notes.find(n => n.shape === 'line');
      applyRouteData(data);
      return { line, restored: state.notes.find(n => n.shape === 'line') };
    });
    expect(result.line).toBeTruthy();
    expect(result.restored).toMatchObject({
      lat: result.line.lat,
      lng: result.line.lng,
      endLat: result.line.endLat,
      endLng: result.line.endLng,
      shape: 'line',
    });
  });

  test('two touch taps create a connector', async ({ page }) => {
    await armConnectorTool(page);
    const start = await mapPoint(page, 500, 300);
    const end = await mapPoint(page, 700, 430);
    await touchTap(page, start.x, start.y, 1);
    expect(await page.evaluate(() => state.notes.filter(n => n.shape === 'line').length)).toBe(0);
    await touchTap(page, end.x, end.y, 2);
    await expect.poll(() =>
      page.evaluate(() => state.notes.filter(n => n.shape === 'line').length)).toBe(1);
  });

  test('touch dragging creates a connector', async ({ page }) => {
    await armConnectorTool(page);
    const start = await mapPoint(page, 450, 280);
    const end = await mapPoint(page, 650, 400);
    await touchDrag(page, start, end, 3);
    await expect.poll(() =>
      page.evaluate(() => state.notes.filter(n => n.shape === 'line').length)).toBe(1);
  });

  test('dragging a selected connector moves both endpoints and persists the change', async ({ page }) => {
    await armConnectorTool(page);
    const initial = await page.evaluate(() => {
      const start = map.containerPointToLatLng([450, 300]);
      const end = map.containerPointToLatLng([650, 420]);
      setMode(null);
      addConnectorLine(start, end);
      state.selected = { type: 'note', index: 0 };
      draw();
      return { ...state.notes[0] };
    });

    await page.mouse.move(550, 360);
    await page.mouse.down();
    await page.mouse.move(630, 420, { steps: 5 });
    await page.mouse.up();

    await expect.poll(() => page.evaluate(() => {
      const line = state.notes[0];
      const saved = JSON.parse(localStorage.getItem('navaid.route') || '{}').notes?.[0];
      return !!saved && saved.lat === line.lat && saved.lng === line.lng &&
        saved.endLat === line.endLat && saved.endLng === line.endLng;
    })).toBe(true);
    const result = await page.evaluate(() => ({
      line: state.notes[0],
      saved: JSON.parse(localStorage.getItem('navaid.route')).notes[0],
    }));
    expect(result.line.lat).not.toBe(initial.lat);
    expect(result.line.endLat).toBe(result.saved.endLat);
    expect(result.line.endLng).toBe(result.saved.endLng);
  });

  test('an unselected connector scales with the leg-width slider', async ({ page }) => {
    await armConnectorTool(page);
    const widths = await page.evaluate(() => {
      setMode('select');
      state.selected = null;
      state.notes = [{ shape: 'line', lat: 32.0, lng: 34.8, endLat: 32.2, endLng: 35.0 }];
      const out = [];
      for (const lw of [0.5, 1.5]) {
        window.legLineWidth = lw;
        // Leave a different width behind first: an unset width would inherit it.
        octx.lineWidth = 17;
        const seen = [];
        const stroke = octx.stroke;
        octx.stroke = function () { seen.push(octx.lineWidth); return stroke.apply(this, arguments); };
        try { drawConnectorLines(); } finally { octx.stroke = stroke; }
        out.push({ want: tune('connectorLineWidthPx') * lw, got: seen[0] });
      }
      return out;
    });
    for (const w of widths) expect(w.got).toBeCloseTo(w.want, 5);
  });

  test('connectors take their width and colour from their own gist tunables', async ({ page }) => {
    await page.addInitScript(() => {
      window.__navaidTune = Object.assign(window.__navaidTune || {},
        { connectorLineWidthPx: 6, connectorColor: '#123456' });
    });
    await armConnectorTool(page);
    const r = await page.evaluate(() => {
      setMode('select');
      state.selected = null;
      state.notes = [{ shape: 'line', lat: 32.0, lng: 34.8, endLat: 32.2, endLng: 35.0, text: '', color: '' }];
      window.legLineWidth = 1;
      const seen = [];
      const stroke = octx.stroke;
      octx.stroke = function () { seen.push([octx.lineWidth, octx.strokeStyle]); return stroke.apply(this, arguments); };
      try { drawConnectorLines(); } finally { octx.stroke = stroke; }
      return { seen: seen[0], route: tune('routeLineWidthPx'), ink: tune('inkColor') };
    });
    expect(r.seen[0]).toBeCloseTo(6, 5);
    expect(r.seen[1]).toBe('#123456');
    expect(r.route).not.toBe(6);
    expect(r.ink).not.toBe('#123456');
  });

  test('a selected connector keeps its own colour and width, over the frequency-change glow', async ({ page }) => {
    await armConnectorTool(page);
    const r = await page.evaluate(() => {
      setMode(null);
      state.notes = [{ shape: 'line', lat: 32.0, lng: 34.8, endLat: 32.2, endLng: 35.0, text: '', color: '#c0392b' }];
      window.legLineWidth = 1;
      const shoot = () => {
        const seen = [];
        const stroke = octx.stroke;
        octx.stroke = function () {
          seen.push({ w: octx.lineWidth, c: octx.strokeStyle, a: octx.globalAlpha });
          return stroke.apply(this, arguments);
        };
        try { drawConnectorLines(); } finally { octx.stroke = stroke; }
        return seen;
      };
      state.selected = null;
      const plain = shoot();
      state.selected = { type: 'note', index: 0 };
      return { plain, selected: shoot(), glow: { w: tune('connectorLineWidthPx') + tune('commChangeSelectedWidthAddPx'),
        c: tune('commChangeSelectedColor'), a: tune('commChangeSelectedAlpha') } };
    });
    expect(r.plain).toHaveLength(1);
    expect(r.plain[0].c).toBe('#c0392b');
    expect(r.selected).toHaveLength(2);
    expect(r.selected[0].c).toBe(r.glow.c);
    expect(r.selected[0].w).toBeCloseTo(r.glow.w, 5);
    expect(r.selected[0].a).toBeCloseTo(r.glow.a, 2);
    expect(r.selected[1]).toEqual(r.plain[0]);
  });

  for (const how of ['drag', 'two clicks', 'finger']) {
    test(`a line just drawn (${how}) is selected with its inspector open, and the tool stays on`, async ({ page }) => {
      await armConnectorTool(page);
      const a = await mapPoint(page, 450, 300), b = await mapPoint(page, 650, 420);
      if (how === 'drag') {
        await page.mouse.move(a.x, a.y); await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up();
      } else if (how === 'two clicks') {
        await page.mouse.click(a.x, a.y); await page.mouse.click(b.x, b.y);
      } else await touchDrag(page, a, b, 7);
      await expect(page.locator('#inspector')).not.toHaveClass(/hidden/);
      expect(await page.evaluate(() => [state.notes.length, state.selected, state.mode]))
        .toEqual([1, { type: 'note', index: 0 }, 'line']);
      // The next press draws another line; the handles wait until the tool is off.
      expect(await page.evaluate(() => connectorHandleAt(650, 420))).toBe(null);
      expect(await page.evaluate(() => { setMode(null); return connectorHandleAt(650, 420); })).toBe('end');
    });
  }

  // Asked: a tap on a line already there opens it, as a tap on a waypoint does; it used to start a new one.
  for (const how of ['mouse', 'finger']) {
    test(`with the tool on, a tap on an existing line opens it and starts no line (${how})`, async ({ page }) => {
      await armConnectorTool(page);
      await page.evaluate(() => {
        addConnectorLine(map.containerPointToLatLng([450, 300]), map.containerPointToLatLng([650, 420]));
        state.selected = null; showInspector(); draw();
      });
      const inspector = page.locator('#inspector');
      const now = () => page.evaluate(() => [state.notes.length, state.selected, state.mode, !!connectorDraft]);
      let id = 20;
      const tap = async (/** @type {number} */ x, /** @type {number} */ y) => {
        const p = await mapPoint(page, x, y);
        if (how === 'mouse') await page.mouse.click(p.x, p.y); else await touchTap(page, p.x, p.y, id++);
      };
      await expect(inspector).toHaveClass(/hidden/);
      await tap(550, 360);
      await expect(inspector).not.toHaveClass(/hidden/);
      await expect(page.locator('#insp-title')).toHaveValue('Connector line');
      expect(await now()).toEqual([1, { type: 'note', index: 0 }, 'line', false]);

      // The second point of a line under way may lie on another line: it joins the two.
      await tap(450, 480);
      expect((await now())[3]).toBe(true);
      await tap(550, 360);
      expect(await now()).toEqual([2, { type: 'note', index: 1 }, 'line', false]);

      // A drag that starts on a line still draws from there.
      const a = await mapPoint(page, 600, 390), b = await mapPoint(page, 600, 520);
      if (how === 'mouse') {
        await page.mouse.move(a.x, a.y); await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up();
      } else await touchDrag(page, a, b, id++);
      expect(await now()).toEqual([3, { type: 'note', index: 2 }, 'line', false]);
    });
  }

  // Reported: "first iteration disappear". A hand moves a pixel or two while it presses; that dropped the
  // first point and started again from the second.
  for (const how of ['mouse', 'finger']) for (const slip of [3, 25]) {
    test(`a second press that slips ${slip} px finishes the line from its first point (${how})`, async ({ page }) => {
      await armConnectorTool(page);
      let id = 40;
      const press = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ d) => {
        const a = await mapPoint(page, x, y), b = { x: a.x + d, y: a.y };
        if (how === 'finger') { await touchDrag(page, a, b, id++); return; }
        await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y); await page.mouse.up();
      };
      const now = () => page.evaluate(() => ({ under: !!connectorDraft, sel: state.selected,
        lines: state.notes.map((n) => { const a = proj(n), b = proj({ lat: n.endLat, lng: n.endLng }); return [a.x, a.y, b.x, b.y].map(Math.round); }) }));
      await press(450, 300, 3);
      expect(await now()).toEqual({ under: true, sel: null, lines: [] });
      await press(650, 420, slip);
      const one = await now();
      expect(one.lines).toHaveLength(1);
      expect(one.under).toBe(false);
      const [x1, y1, x2, y2] = one.lines[0];
      expect(Math.hypot(x1 - 450, y1 - 300)).toBeLessThanOrEqual(4);
      expect(Math.hypot(x2 - 650 - slip, y2 - 420)).toBeLessThanOrEqual(4);
      // A slip on a line already there still opens it.
      await page.evaluate(() => { state.selected = null; showInspector(); draw(); });
      await press(550, 360, 3);
      expect(await now()).toEqual({ under: false, sel: { type: 'note', index: 0 }, lines: one.lines });
      await expect(page.locator('#inspector')).not.toHaveClass(/hidden/);
    });
  }

  // The click the browser sends after a drag started a second line at the end of the first, so the next
  // click anywhere drew one nobody asked for.
  test('a line dragged onto a waypoint leaves no second line under way', async ({ page }) => {
    await armConnectorTool(page);
    await page.evaluate(() => {
      const at = map.containerPointToLatLng([650, 420]);
      state.waypoints = [{ lat: at.lat, lng: at.lng, name: 'A' }]; syncLegs(); draw();
    });
    const a = await mapPoint(page, 450, 300), b = await mapPoint(page, 650, 420);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up();
    const now = () => page.evaluate(() => [state.notes.filter(n => n.shape === 'line').length, !!connectorDraft]);
    await expect.poll(now).toEqual([1, false]);
    const c = await mapPoint(page, 450, 520);
    await page.mouse.click(c.x, c.y);
    expect(await now()).toEqual([1, true]);          // the first point of the next line, no more
  });

  // A selected line has a round handle at each end; dragging one moves that end only.
  async function selectedLine(page) {
    await armConnectorTool(page);
    return page.evaluate(() => {
      setMode(null);
      addConnectorLine(map.containerPointToLatLng([450, 300]), map.containerPointToLatLng([650, 420]));
      state.selected = { type: 'note', index: 0 };
      draw();
      return { ...state.notes[0] };
    });
  }
  const endsPx = page => page.evaluate(() => {
    const n = state.notes[0], a = proj(n), b = proj({ lat: n.endLat, lng: n.endLng });
    return { a: [Math.round(a.x), Math.round(a.y)], b: [Math.round(b.x), Math.round(b.y)] };
  });

  test('dragging an end handle changes the direction and length, one end at a time, as one undo', async ({ page }) => {
    const before = await selectedLine(page);
    const box = await page.locator('#map').boundingBox();
    const drag = async (x1, y1, x2, y2) => {
      await page.mouse.move(box.x + x1, box.y + y1);
      await page.mouse.down();
      await page.mouse.move(box.x + x2, box.y + y2, { steps: 6 });
      await page.mouse.up();
    };
    await page.waitForTimeout(600);   // the add is its own undo entry
    await drag(650, 420, 700, 300);
    let px = await endsPx(page);
    expect(px.a).toEqual([450, 300]);
    expect(Math.hypot(px.b[0] - 700, px.b[1] - 300)).toBeLessThan(2);
    const mid = await page.evaluate(() => ({ ...state.notes[0] }));
    expect([mid.lat, mid.lng]).toEqual([before.lat, before.lng]);
    expect(await page.evaluate(() => state.selected)).toEqual({ type: 'note', index: 0 });

    await page.waitForTimeout(600);
    await drag(450, 300, 500, 450);
    px = await endsPx(page);
    expect(Math.hypot(px.a[0] - 500, px.a[1] - 450)).toBeLessThan(2);
    expect(await page.evaluate(() => [state.notes[0].endLat, state.notes[0].endLng])).toEqual([mid.endLat, mid.endLng]);

    await page.evaluate(() => document.getElementById('undo').click());
    await expect.poll(() => page.evaluate(() => { const n = state.notes[0]; return n && [n.lat, n.lng, n.endLat, n.endLng]; }))
      .toEqual([mid.lat, mid.lng, mid.endLat, mid.endLng]);
  });

  test('a finger drags an end handle, and the line stays selected for the other end', async ({ page }) => {
    const before = await selectedLine(page);
    await page.evaluate(() => showInspector());
    const box = await page.locator('#map').boundingBox();
    // Off the end by 12 px: a fingertip need not land on the dot itself.
    await touchDrag(page, { x: box.x + 650, y: box.y + 432 }, { x: box.x + 600, y: box.y + 512 }, 5);
    const px = await endsPx(page);
    expect(px.a).toEqual([450, 300]);
    expect(Math.hypot(px.b[0] - 600, px.b[1] - 500)).toBeLessThan(2);   // no jump to the finger
    const n = await page.evaluate(() => ({ note: { ...state.notes[0] }, sel: state.selected }));
    expect([n.note.lat, n.note.lng]).toEqual([before.lat, before.lng]);
    expect(n.sel).toEqual({ type: 'note', index: 0 });
    // With the panel shut, a drag leaves it shut (and the handles where they are).
    await page.evaluate(() => document.getElementById('inspector').classList.add('hidden'));
    await touchDrag(page, { x: box.x + 450, y: box.y + 300 }, { x: box.x + 480, y: box.y + 220 }, 6);
    expect((await endsPx(page)).a).toEqual([480, 220]);
    await expect(page.locator('#inspector')).toHaveClass(/hidden/);
    expect(await page.evaluate(() => state.selected)).toEqual({ type: 'note', index: 0 });
  });

  test('no end handles on a locked route or an unselected line, and an end never lands on the other', async ({ page }) => {
    await selectedLine(page);
    const r = await page.evaluate(() => {
      const at = () => connectorHandleAt(650, 420);
      const out = { selected: at(), middle: connectorHandleAt(550, 360) };
      const lock = window.routeEditLocked;
      window.routeEditLocked = () => true;
      out.locked = at();
      window.routeEditLocked = lock;
      const n = state.notes[0], kept = [n.endLat, n.endLng];
      moveConnectorEnd(n, 'end', { lat: n.lat, lng: n.lng });
      out.collapsed = n.endLat !== kept[0] || n.endLng !== kept[1];
      state.selected = null;
      out.unselected = at();
      return out;
    });
    expect(r).toEqual({ selected: 'end', middle: null, locked: null, collapsed: false, unselected: null });
  });

  test('route validation rejects out-of-range connector endpoints', async ({ page }) => {
    await armConnectorTool(page);
    const errors = await page.evaluate(() => validateRoute({
      ...serializeRoute(),
      waypoints: [],
      legs: [],
      notes: [{ lat: 32, lng: 34, text: '', color: '', shape: 'line', endLat: 91, endLng: 34 }],
    }));
    expect(errors).toContain('notes[0].endLat: out of range (91)');
  });

  test('the connector inspector saves its color and deletes the line', async ({ page }) => {
    await armConnectorTool(page);
    await page.evaluate(() => {
      const start = map.containerPointToLatLng([450, 280]);
      const end = map.containerPointToLatLng([650, 400]);
      setMode(null);
      addConnectorLine(start, end);
      state.selected = { type: 'note', index: 0 };
      showInspector();
    });

    await expect(page.locator('#insp-title')).toHaveValue('Connector line');
    await page.locator('#inspector input[type="color"]').fill('#123456');
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('navaid.route') || '{}').notes?.[0]?.color)).toBe('#123456');

    await expect(page.locator('#inspector .insp-btn-danger')).toHaveText('Delete connector line');
    await page.locator('#inspector .insp-btn-danger').click();
    await expect.poll(() => page.evaluate(() => state.notes.length)).toBe(0);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('navaid.route'))).toBeNull();
  });

  test('connector controls are localized in Hebrew', async ({ page }) => {
    await page.goto('?lang=he');
    await page.waitForFunction(() =>
      typeof state !== 'undefined' && typeof showInspector === 'function');
    await expect(page.locator('#tool-line')).toHaveAttribute(
      'title',
      'גררו בין שתי נקודות במפה, או הקישו פעמיים כדי לחבר ביניהן',
    );
    await page.evaluate(() => {
      const start = map.containerPointToLatLng([450, 280]);
      const end = map.containerPointToLatLng([650, 400]);
      addConnectorLine(start, end);
      state.selected = { type: 'note', index: 0 };
      showInspector();
    });
    await expect(page.locator('#insp-title')).toHaveValue('קו מחבר');
    await expect(page.locator('#inspector .insp-btn-danger')).toHaveText('מחק קו מחבר');
  });
});
