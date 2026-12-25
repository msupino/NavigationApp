// @ts-check
// Frequency arrows the pilot places anywhere on the chart: the frequency-change callout's own
// arrow, with an editable station name above it and frequency below it, turned and sized.
const { test, expect } = require('./_setup');

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

async function boot(page, { lang = 'he', size = DESKTOP } = {}) {
  await page.setViewportSize(size);
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => typeof setMode === 'function' &&
    !!document.getElementById('edit-col-line') && Object.keys(commChangeCallSigns).length > 0);
  await expect(page.locator('#boot-loading')).toBeHidden({ timeout: 10000 });   // it covers the map
  await page.evaluate(() => {
    state.waypoints = []; state.legs = []; state.notes = []; state.selected = null;
    map.setView([32.1, 34.95], 11, { animate: false });
    draw();
  });
}
// An arrow at the middle of the map, selected with its panel open.
async function place(page, props = {}) {
  await page.evaluate(p => {
    const c = map.getCenter();
    addFreqArrow({ lat: c.lat, lng: c.lng });
    Object.assign(state.notes[0], p);
    showInspector(); draw();
  }, props);
}
const geom = page => page.evaluate(() => {
  const g = commCalloutGeom(state.notes[0]);
  const box = document.getElementById('map').getBoundingClientRect();
  return { tail: { x: g.tail.x + box.left, y: g.tail.y + box.top },
           tip: { x: g.target.x + box.left, y: g.target.y + box.top }, len: g.len, angle: g.textAngle };
});
const nameInput = page => page.locator('.freq-arrow-name-row input');

test('one tap puts an arrow there, pointing at the spot, and the tool goes back', async ({ page }) => {
  await boot(page);
  await page.locator('#edit-col-line').click();
  await page.locator('#draw-tools [data-mode="freq"]').click();
  await expect(page.locator('#tool-freq')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(600, 420);
  const out = await page.evaluate(() => {
    const box = document.getElementById('map').getBoundingClientRect();
    const p = proj(state.notes[0]);
    return { n: state.notes.length, x: p.x + box.left, y: p.y + box.top, mode: state.mode, sel: state.selected };
  });
  expect(out.n).toBe(1);
  expect(Math.hypot(out.x - 600, out.y - 420)).toBeLessThan(2);
  expect(out.mode).toBeNull();
  expect(out.sel).toMatchObject({ type: 'note', index: 0 });
  await expect(nameInput(page)).toBeVisible();
});

test('a tap on a route waypoint places the arrow there and leaves the route alone', async ({ page }) => {
  await boot(page);
  const p = await page.evaluate(() => {
    state.waypoints = [{ lat: 32.1, lng: 34.95, name: '' }, { lat: 32.2, lng: 35.0, name: '' }];
    syncLegs(); setMode('freq'); draw();
    const s = proj(state.waypoints[0]), b = document.getElementById('map').getBoundingClientRect();
    return { x: s.x + b.left, y: s.y + b.top };
  });
  await page.mouse.click(p.x, p.y);
  expect(await page.evaluate(() => [state.notes.filter(n => n.fa).length, state.waypoints.length])).toEqual([1, 2]);
});

test('a drag with the tool armed moves the map and places nothing', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => setMode('freq'));
  const lng = await page.evaluate(() => map.getCenter().lng);
  await page.mouse.move(600, 420);
  await page.mouse.down();
  await page.mouse.move(700, 480, { steps: 6 });
  await page.mouse.up();
  expect(await page.evaluate(() => [state.notes.length, state.mode])).toEqual([0, 'freq']);
  expect(await page.evaluate(() => map.getCenter().lng)).toBeLessThan(lng);
});

test('a locked route takes no arrow', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { state.mode = 'freq'; window.routeEditLocked = () => true; });
  await page.mouse.click(600, 420);
  expect(await page.evaluate(() => state.notes.length)).toBe(0);
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('a finger tap places it, and its tail handle turns and sizes it', async ({ page }) => {
    await boot(page, { size: PHONE });
    await page.locator('#edit-col-line').tap();
    await page.locator('#draw-tools [data-mode="freq"]').tap();
    await page.touchscreen.tap(200, 300);
    await expect.poll(() => page.evaluate(() => state.notes.length)).toBe(1);
    const g = await geom(page);
    const to = { x: g.tip.x, y: g.tip.y - 120 };
    await page.evaluate(({ from, to }) => {
      const target = document.getElementById('map');
      const send = (type, p) => {
        const t = new Touch({ identifier: 7, target, clientX: p.x, clientY: p.y });
        const on = type === 'touchend' ? [] : [t];
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: on, targetTouches: on, changedTouches: [t] }));
      };
      send('touchstart', from); send('touchmove', to); send('touchend', to);
    }, { from: g.tail, to });
    expect(Math.abs(await page.evaluate(() => state.notes[0].rot) - 270)).toBeLessThanOrEqual(1);
    const after = await geom(page);
    expect(Math.abs(after.len - 120)).toBeLessThan(6);
  });
});

test('name and frequency are edited in the panel and drawn above and below', async ({ page }) => {
  await boot(page);
  await place(page);
  await nameInput(page).fill('מגדל הרצליה 2');
  const freq = page.locator('.freq-arrow-freq-row input');
  await freq.fill('122.2');
  await freq.blur();
  expect(await page.evaluate(() => [state.notes[0].freqName, state.notes[0].freq])).toEqual(['מגדל הרצליה 2', '122.20']);
  const drawn = await drawnText(page);
  expect(drawn.map(d => d.text)).toEqual(['מגדל הרצליה 2', '122.20']);
  expect(drawn[0].y).toBeLessThan(drawn[1].y);
});

test('an out-of-band frequency is marked and not taken', async ({ page }) => {
  await boot(page);
  await place(page, { freq: '122.20' });
  const freq = page.locator('.freq-arrow-freq-row input');
  await freq.fill('99.9');
  await freq.blur();
  await expect(freq).toHaveClass(/invalid/);
  expect(await page.evaluate(() => state.notes[0].freq)).toBe('122.20');
});

// Every fillText of the arrow, with the direction and the real transform it was drawn with.
async function drawnText(page) {
  return page.evaluate(() => {
    const out = [], real = octx.fillText;
    octx.fillText = function (text, x, y) {
      const m = octx.getTransform();
      out.push({ text, dir: octx.direction, y: m.b * x + m.d * y + m.f, up: m.d, right: m.a,
                 det: m.a * m.d - m.b * m.c });
      return real.apply(this, arguments);
    };
    try { drawCommCallout(state.notes[0], false); } finally { octx.fillText = real; }
    return out;
  });
}

for (const lang of ['en', 'he']) {
  test(`${lang}: the name is Hebrew, right to left, never mirrored or upside down at any angle`, async ({ page }) => {
    await boot(page, { lang });
    await place(page, { freqName: 'מגדל הרצליה 2', freq: '122.20' });
    for (let rot = 0; rot < 360; rot += 5) {
      await page.evaluate(r => { state.notes[0].rot = r; }, rot);
      const [name, freq] = await drawnText(page);
      expect(name, `rot ${rot}`).toMatchObject({ text: 'מגדל הרצליה 2', dir: 'rtl' });
      expect(freq, `rot ${rot}`).toMatchObject({ text: '122.20', dir: 'ltr' });
      for (const t of [name, freq]) {
        expect(t.det, `rot ${rot}: not mirrored`).toBeGreaterThan(0);
        expect(t.up, `rot ${rot}: not upside down`).toBeGreaterThan(-1e-3);
      }
      if (name.up > 0.05) expect(name.y, `rot ${rot}: name above`).toBeLessThan(freq.y);
    }
  });
}

// Reported: "the arrow you made is not identical to the one that is in the code".
test('it is drawn exactly as the route\'s own frequency callout, at every zoom', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const wp = k => { const w = navWP.find(x => x.code === k || x.name === k); return { lat: w.lat, lng: w.lng, name: k }; };
    state.waypoints = ['BAZRA', 'DEROR', 'SHARO', 'HADRA'].map(wp); syncLegs(); seedCommChangeNotes();
    const cc = state.notes.find(n => n.cc), lines = noteLines(cc);
    // What each call puts on the canvas, from the arrow's own point.
    const record = (n, tip) => {
      const ops = [], keep = {};
      for (const f of ['moveTo', 'lineTo', 'fillText', 'strokeText', 'stroke', 'fill']) {
        keep[f] = octx[f];
        octx[f] = function (...a) {
          const m = octx.getTransform(), k = m0.a;
          const pt = f.endsWith('Text') ? [a[1], a[2]] : a.length >= 2 ? [a[0], a[1]] : null;
          ops.push([f, f.endsWith('Text') ? a[0] : '', ...(pt ? [(m.a * pt[0] + m.c * pt[1] + m.e - m0.e) / k - tip.x,
            (m.b * pt[0] + m.d * pt[1] + m.f - m0.f) / k - tip.y, m.a / k, m.b / k] : []),
            octx.lineWidth, String(octx.strokeStyle), String(octx.fillStyle), octx.font]);
          return keep[f].apply(this, a);
        };
      }
      const m0 = octx.getTransform();
      try { drawCommCallout(n, false); } finally { for (const f in keep) octx[f] = keep[f]; }
      return ops;
    };
    let worst = 0, count = 0; const differ = [], newLen = [];
    for (const z of [10, 11, 12, 13]) {
      map.setView([cc.lat, cc.lng], z, { animate: false }); draw();
      const g = commCalloutGeom(cc);
      const at = map.containerPointToLatLng([g.target.x, g.target.y]);
      const fa = { lat: at.lat, lng: at.lng, fa: 1, freqName: lines[0], freq: lines[1] };
      fa.flen = g.len / freqArrowPxPerDeg(fa);
      fa.rot = (Math.atan2(g.uy, g.ux) - freqArrowScreenAngle(fa)) * 180 / Math.PI;
      const a = record(cc, g.target), b = record(fa, commCalloutGeom(fa).target);
      count += a.length;
      if (a.length !== b.length) differ.push([z, a.length, b.length]);
      a.forEach((op, i) => op.forEach((v, j) => {
        if (typeof v === 'number') worst = Math.max(worst, Math.abs(v - b[i][j]));
        else if (v !== b[i][j]) differ.push([z, v, b[i][j]]);
      }));
      if (z >= 11) newLen.push(Math.round(freqArrowNewTail(at).flen * freqArrowPxPerDeg(fa) / g.len * 100));
    }
    return { worst, count, differ, newLen };
  });
  expect(out.differ).toEqual([]);
  expect(out.count).toBeGreaterThan(40);
  expect(out.worst).toBeLessThan(0.05);
  // Placed as long as a new callout, zoomed in too.
  for (const pct of out.newLen) expect(Math.abs(pct - 100)).toBeLessThan(6);
});

test('it grows with the chart as the callout does, its text the same size', async ({ page }) => {
  await boot(page);
  await place(page, { freqName: 'פלוטו מערב', freq: '118.40' });
  const read = () => page.evaluate(() => { const g = commCalloutGeom(state.notes[0]); return { len: g.len, px: g.text.namePx }; });
  const a = await read();
  await page.evaluate(() => { map.setZoom(12, { animate: false }); draw(); });
  const b = await read();
  expect(b.len / a.len).toBeCloseTo(2, 1);
  expect(b.px).toBe(a.px);
});

test('on a turned chart the arrow turns with it and the text still reads upright', async ({ page }) => {
  await boot(page);
  await place(page, { freqName: 'פלוטו מערב', freq: '118.40' });
  const before = await geom(page);
  await page.evaluate(() => { map.setBearing(180); draw(); });
  const after = await geom(page);
  expect(before.tail.x - before.tip.x).toBeGreaterThan(20);
  expect(after.tail.x - after.tip.x).toBeLessThan(-20);
  for (const t of await drawnText(page)) expect(t.up).toBeGreaterThan(0);
});

test('in English too: a known station typed in English is written in Hebrew, other Latin text is refused', async ({ page }) => {
  await boot(page, { lang: 'en' });
  await place(page);
  const station = await page.evaluate(() => {
    const o = commAllCallSignOptions().find(x => x.row.he && x.row.label && x.freq);
    return { en: o.row.label, he: o.row.he, freq: o.freq };
  });
  await nameInput(page).fill(station.en);
  await nameInput(page).blur();
  await expect(nameInput(page)).toHaveValue(station.he);
  expect(await page.evaluate(() => [state.notes[0].freqName, state.notes[0].freq])).toEqual([station.he, station.freq]);
  await nameInput(page).fill('Somewhere');
  await expect(nameInput(page)).toHaveClass(/invalid/);
  await expect(page.locator('.freq-arrow-hint')).toHaveText('Hebrew letters only');
  expect(await page.evaluate(() => state.notes[0].freqName)).toBe(station.he);
});

test('a frequency typed by hand is not replaced by choosing a station', async ({ page }) => {
  await boot(page);
  await place(page, { freq: '130.00' });
  const he = await page.evaluate(() => commAllCallSignOptions().find(x => x.row.he && x.freq).row.he);
  await nameInput(page).fill(he);
  expect(await page.evaluate(() => state.notes[0].freq)).toBe('130.00');
});

test('rotation and size sliders and the tail handle change the same arrow', async ({ page }) => {
  await boot(page);
  await place(page);
  const small = await geom(page);
  const sliders = page.locator('#insp-body input[type="range"]');
  await sliders.nth(2).fill('2');
  const big = await geom(page);
  expect(big.len / small.len).toBeCloseTo(2, 1);
  await sliders.nth(0).fill('90');
  const down = await geom(page);
  expect(down.tail.y - down.tip.y).toBeGreaterThan(50);
  // The handle: tail dragged straight up, the point stays where it was put.
  await page.mouse.move(down.tail.x, down.tail.y);
  await page.mouse.down();
  await page.mouse.move(down.tip.x, down.tip.y - 100, { steps: 5 });
  await page.mouse.up();
  const up = await geom(page);
  expect(Math.abs(await page.evaluate(() => state.notes[0].rot) - 270)).toBeLessThanOrEqual(1);
  expect(Math.abs(up.len - 100)).toBeLessThan(2);
  expect(await page.evaluate(() => state.notes[0].size)).toBe(2);        // stretched, not rescaled
  expect(Math.hypot(up.tip.x - down.tip.x, up.tip.y - down.tip.y)).toBeLessThan(1);
});

// Asked: "let me change the length".
test('the length slider stretches the line and leaves the text and the point alone', async ({ page }) => {
  await boot(page);
  await place(page, { freqName: 'פלוטו מערב', freq: '118.40' });
  const row = page.locator('#insp-body .row', { hasText: 'אורך' });
  const slider = row.locator('input[type="range"]');
  await expect(row.locator('.slider-val')).toHaveText('100%');
  const px = () => page.evaluate(() => commCalloutGeom(state.notes[0]).text.namePx);
  const a = await geom(page), aPx = await px();
  await slider.fill('2');
  const b = await geom(page);
  expect(b.len / a.len).toBeCloseTo(2, 1);
  expect(await px()).toBe(aPx);
  expect(b.tip).toEqual(a.tip);
  // Dragging the tail moves the slider too.
  await page.mouse.move(b.tail.x, b.tail.y);
  await page.mouse.down();
  await page.mouse.move(b.tip.x + a.len, b.tip.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs(Number(await slider.inputValue()) - 1)).toBeLessThan(0.06);
});

test('a new arrow and its text are on the screen wherever it is placed', async ({ page }) => {
  await boot(page, { size: PHONE });
  for (const z of [9, 11, 12, 14]) for (const x of [70, 320]) {
    const out = await page.evaluate(({ z, x }) => {
      state.notes = []; map.setView([32.1, 34.95], z, { animate: false });
      const at = map.containerPointToLatLng([x, 400]);
      addFreqArrow({ lat: at.lat, lng: at.lng });
      const g = commCalloutGeom(state.notes[0]);
      return { tail: g.tail.x, text: g.textX, half: g.text.nameW / 2, w: map.getSize().x };
    }, { z, x });
    expect(out.text - out.half, `zoom ${z}, x ${x}`).toBeGreaterThanOrEqual(0);
    expect(out.text + out.half, `zoom ${z}, x ${x}`).toBeLessThanOrEqual(out.w);
  }
});

test('it is saved with the route, reloads, and opens as a note in an app without it', async ({ page }) => {
  await boot(page);
  await place(page);
  await nameInput(page).fill('פלוטו צפון');
  await page.locator('.freq-arrow-freq-row input').fill('120.15');
  await page.locator('.freq-arrow-freq-row input').blur();
  await page.locator('#insp-body input[type="range"]').nth(0).fill('45');
  await page.locator('#insp-body input[type="range"]').nth(2).fill('1.5');
  const saved = await page.evaluate(() => {
    const d = JSON.parse(JSON.stringify(serializeRoute()));
    return { err: validateRoute(d), bad: validateRoute({ ...d, notes: [{ ...d.notes[0], fa: 'x' }] }), note: d.notes[0] };
  });
  expect(saved.err).toBeNull();
  expect(saved.bad).toBeTruthy();
  expect(saved.note).toMatchObject({ fa: 1, shape: 'rect', text: 'פלוטו צפון\n120.15', freqName: 'פלוטו צפון', freq: '120.15', rot: 45, size: 1.5 });
  await page.reload();
  await page.waitForFunction(() => typeof state !== 'undefined' && state.notes.length === 1);
  expect(await page.evaluate(() => state.notes[0])).toMatchObject({ fa: 1, freqName: 'פלוטו צפון', freq: '120.15', rot: 45, size: 1.5 });
});

test('a dragged tail survives a reload', async ({ page }) => {
  await boot(page);
  await place(page);
  const g = await geom(page);
  await page.mouse.move(g.tail.x, g.tail.y);
  await page.mouse.down();
  await page.mouse.move(g.tip.x, g.tip.y + 110, { steps: 5 });
  await page.mouse.up();
  const read = () => page.evaluate(() => [state.notes[0].rot, state.notes[0].flen]);
  const was = await read();
  expect(Math.abs(was[0] - 90)).toBeLessThanOrEqual(1);   // whole pixels
  expect(was[1]).toBeGreaterThan(0);
  await page.reload();
  await page.waitForFunction(() => typeof state !== 'undefined' && state.notes.length === 1);
  expect(await read()).toEqual(was);
});

test('the frequency-change layer does not hide it, and it can be deleted', async ({ page }) => {
  await boot(page);
  await place(page);
  const hit = await page.evaluate(() => {
    showCommChange = false; draw();
    const g = commCalloutGeom(state.notes[0]);
    return hitNote(g.textX, g.textY);
  });
  expect(hit).toBe(0);
  await page.locator('#insp-body .insp-btn-danger').click();
  expect(await page.evaluate(() => state.notes.length)).toBe(0);
});
