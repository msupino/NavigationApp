// @ts-check
// Asked: "add to the right click menu a 'Course to VOR from here', with a dropdown to select a
// VOR", "with a TO/FROM dropdown", "TO does -180 to the radial". On open map the menu carries a
// VOR course item with two dropdowns (the station, nearest first; TO or FROM). Pressing it opens
// the spot's What's here with a row for that course -- its own two dropdowns to change it --
// and draws the course on the map: TO, an arrow from the spot to the station; FROM, an arrow out
// of the station through the spot. The line goes with the panel.
const { test, expect } = require('./_setup');

test.use({ viewport: { width: 1300, height: 850 } });

const SPOT = [32.30, 34.70];

async function boot(page, lang = 'en') {
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => window.NavAidContextMenu && typeof loadVors === 'function');
  await page.evaluate(async () => {
    await loadVors();
    map.setView([32.3, 34.8], 10, { animate: false }); draw();
  });
}
const rightClick = (page, ll) => page.evaluate((ll) => {
  const c = map.getContainer().getBoundingClientRect();
  const p = map.latLngToContainerPoint(ll);
  map.getContainer().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
    clientX: c.left + p.x, clientY: c.top + p.y }));
}, ll);
// What the course should read, from the station's own radial (vorRadialDme): FROM is the radial,
// TO the radial -180.
const expected = (page, ident, at = SPOT) => page.evaluate(([ident, ll]) => {
  const v = vorByIdent(ident);
  const rd = vorRadialDme(v, ll[0], ll[1]);
  const r = Number(rd.radial);
  return { from: String(r).padStart(3, '0'), to: String(((r + 180) % 360) || 360).padStart(3, '0'), dme: rd.dme };
}, [ident, at]);

test('the menu: the nearest station first, TO by default; choosing a station opens the course, nothing to press', async ({ page }) => {
  await boot(page);
  await rightClick(page, SPOT);
  const menu = await page.evaluate((ll) => {
    const m = document.querySelector('.ctx-menu');
    const vor = m.querySelector('select.ctx-vor-crs-vor'), dir = m.querySelector('select.ctx-vor-crs-dir');
    // Nearest first, by distance from the spot.
    const want = vors.filter(v => !v.dmeOnly).map(v => ({ id: v.ident, d: vorRadialDme(v, ll[0], ll[1]).dme }))
      .filter(x => Number(x.d) <= tune('vorReadoutMaxNm')).sort((a, b) => a.d - b.d).map(x => x.id);
    return { items: [...m.querySelectorAll('.ctx-item')].map(b => b.textContent.trim()), name: vor.closest('.ctx-choice').textContent,
      vors: [...vor.options].map(o => o.value).slice(1), vor: vor.value, dir: dir.value,
      dirs: [...dir.options].map(o => o.value), want,
      labelled: !!vor.getAttribute('aria-label') && !!dir.getAttribute('aria-label') };
  }, SPOT);
  expect(menu.items).not.toContain('VOR course from here');
  expect(menu.name).toContain('VOR course from here');
  expect(menu.vors).toEqual(menu.want);
  expect(menu.vor).toBe('');                       // Choose…
  expect(menu.dirs).toEqual(['to', 'from']);
  expect(menu.dir).toBe('to');
  expect(menu.labelled).toBe(true);
  // FROM first: nothing happens yet; the station does it.
  await page.selectOption('.ctx-menu select.ctx-vor-crs-dir', 'from');
  await expect(page.locator('.ctx-menu')).toHaveCount(1);
  await page.selectOption('.ctx-menu select.ctx-vor-crs-vor', menu.want[0]);
  await expect(page.locator('.ctx-menu')).toHaveCount(0);
  const got = await page.evaluate(() => ({ sel: state.selected, row: document.querySelector('#inspector .vor-crs-here-val').textContent,
    line: window.vorCourseHereLine() }));
  // The spot is where the click landed (to the pixel).
  expect(got.sel).toMatchObject({ type: 'coord', vorCrs: { vor: menu.want[0], dir: 'from' } });
  expect(got.sel.lat).toBeCloseTo(SPOT[0], 2);
  expect(got.sel.lng).toBeCloseTo(SPOT[1], 2);
  const e = await expected(page, menu.want[0], [got.sel.lat, got.sel.lng]);
  expect(got.row).toBe(`${e.from}°M FROM ${menu.want[0]} · ${e.dme} NM`);
  // FROM: out of the station, through the spot.
  const st = await page.evaluate((id) => { const v = vorByIdent(id); return { lat: v.lat, lng: v.lng }; }, menu.want[0]);
  expect(got.line.from).toEqual(st);
  expect(got.line.to).toEqual({ lat: got.sel.lat, lng: got.sel.lng });
});

test('TO is the radial -180, the arrow to the station; the panel changes it; the line goes with the panel', async ({ page }) => {
  await boot(page);
  const ident = await page.evaluate(() => vors.find(v => !v.dmeOnly).ident);
  await page.evaluate(([ll, id]) => { state.selected = { type: 'coord', lat: ll[0], lng: ll[1], held: true, vorCrs: { vor: id, dir: 'to' } }; showInspector(); draw(); }, [SPOT, ident]);
  const e = await expected(page, ident);
  const row = page.locator('#inspector .vor-crs-here-val');
  await expect(row).toHaveText(`${e.to}°M TO ${ident} · ${e.dme} NM`);
  const line = await page.evaluate(() => window.vorCourseHereLine());
  expect(line.from).toEqual({ lat: SPOT[0], lng: SPOT[1] });
  expect(line.label).toBe(`${e.to}°M TO ${ident} · ${e.dme} NM`);
  // The circle marks the spot: TO starts there, FROM ends there.
  expect(line.spot).toBe('from');
  // Changed in the panel: the row and the line follow.
  await page.selectOption('#inspector select.insp-vor-crs-dir', 'from');
  await expect(row).toHaveText(`${e.from}°M FROM ${ident} · ${e.dme} NM`);
  expect(await page.evaluate(() => window.vorCourseHereLine())).toMatchObject({ to: { lat: SPOT[0], lng: SPOT[1] }, spot: 'to' });
  const other = await page.evaluate((id) => vors.find(v => !v.dmeOnly && v.ident !== id).ident, ident);
  await page.selectOption('#inspector select.insp-vor-crs-vor', other);
  expect(await page.evaluate(() => state.selected.vorCrs)).toEqual({ vor: other, dir: 'from' });
  await expect(row).toContainText(`FROM ${other}`);
  // Closed: no line.
  await page.evaluate(() => { state.selected = null; showInspector(); draw(); });
  expect(await page.evaluate(() => window.vorCourseHereLine())).toBeNull();
});

test('a TO course 180 off a 180 radial reads 360, not 000', async ({ page }) => {
  await boot(page);
  // A spot due south (magnetic) of a station: radial 180.
  const r = await page.evaluate(() => {
    const v = vors.find(x => !x.dmeOnly);
    for (let dLng = -0.3; dLng <= 0.3; dLng += 0.0005) {
      const rd = vorRadialDme(v, v.lat - 0.3, v.lng + dLng);
      if (rd && rd.radial === '180') {
        state.selected = { type: 'coord', lat: v.lat - 0.3, lng: v.lng + dLng, held: true, vorCrs: { vor: v.ident, dir: 'to' } };
        showInspector();
        return document.querySelector('#inspector .vor-crs-here-val').textContent;
      }
    }
    return null;
  });
  expect(r).toMatch(/^360°M TO /);
});

test('Hebrew: the item, the TO/FROM words and the row read right to left', async ({ page }) => {
  await boot(page, 'he');
  await rightClick(page, SPOT);
  const m = await page.evaluate(() => {
    const menu = document.querySelector('.ctx-menu');
    return { items: [...menu.querySelectorAll('.ctx-choice > span')].map(b => b.textContent.trim()),
      dirs: [...menu.querySelector('select.ctx-vor-crs-dir').options].map(o => o.textContent) };
  });
  expect(m.items).toContain(await page.evaluate(() => S.ctxVorCourseHere));
  expect(m.dirs.join(' ')).toMatch(/TO.*FROM/);
});

// Reported: "vor name doesnt fit window" -- in Hebrew the panel's station dropdown shrank and
// showed "AT · 10.5 NM" for NAT. Every dropdown of the course, in the panel and in the menu, is at
// least as wide as its chosen text plus the arrow, in both languages and at a narrow panel.
for (const lang of ['en', 'he']) {
  test(`${lang}: the course's dropdowns show their whole text`, async ({ page }) => {
    await boot(page, lang);
    await rightClick(page, SPOT);
    const fit = () => page.evaluate(() => [...document.querySelectorAll('.ctx-menu select, #inspector .vor-crs-here-row select')].map(sel => {
      const c = document.createElement('canvas').getContext('2d');
      c.font = getComputedStyle(sel).font;
      const text = sel.options[sel.selectedIndex].textContent;
      return { text, need: Math.ceil(c.measureText(text).width) + 20, have: sel.clientWidth };
    }));
    for (const f of await fit()) expect(f.have, f.text).toBeGreaterThanOrEqual(f.need);
    // In the menu, the longest name of the list too: a chosen one is never cut.
    const longest = await page.evaluate(() => { const sel = document.querySelector('.ctx-menu select.ctx-vor-crs-vor'), c = document.createElement('canvas').getContext('2d');
      c.font = getComputedStyle(sel).font; return { need: Math.max(...[...sel.options].map(o => c.measureText(o.textContent).width)) + 20, have: sel.clientWidth }; });
    expect(longest.have).toBeGreaterThanOrEqual(longest.need);
    await page.selectOption('.ctx-menu select.ctx-vor-crs-vor', { index: 1 });
    // The panel at its narrowest.
    await page.evaluate(() => { const i = document.getElementById('inspector'); i.style.width = '260px'; });
    const panel = await fit();
    expect(panel.length).toBe(2);
    for (const f of panel) expect(f.have, f.text).toBeGreaterThanOrEqual(f.need);
  });
}

// Asked: "add a circle in the end of the vor dotted line", "filled, that can be dragged". The
// spot is a filled circle on the line; dragging it moves the spot, and the course follows.
test('the spot circle drags: the spot moves, the course and the panel follow', async ({ page }) => {
  await boot(page);
  const ident = await page.evaluate(() => vors.find(v => !v.dmeOnly).ident);
  await page.evaluate(([ll, id]) => { state.selected = { type: 'coord', lat: ll[0], lng: ll[1], held: true, vorCrs: { vor: id, dir: 'to' } }; showInspector(); draw(); }, [SPOT, ident]);
  const at = (ll) => page.evaluate((ll) => { const c = map.getContainer().getBoundingClientRect(); const p = map.latLngToContainerPoint(ll); return { x: c.left + p.x, y: c.top + p.y }; }, ll);
  const from = await at(SPOT);
  const center0 = await page.evaluate(() => map.getCenter());
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 });
  // Asked: "can sat image in whats here inspector move with dot": it follows while still held.
  await page.waitForTimeout(150);
  await page.mouse.move(from.x + 41, from.y + 30);
  const held = await page.evaluate(() => { const sn = document.querySelector('#inspector .satellite-snippet');
    return { lat: Number(sn.dataset.lat), lng: Number(sn.dataset.lng), sel: [state.selected.lat, state.selected.lng] }; });
  expect(held.lat).toBeCloseTo(held.sel[0], 6);
  expect(held.lng).toBeCloseTo(held.sel[1], 6);
  expect(Math.abs(held.lat - SPOT[0]) + Math.abs(held.lng - SPOT[1])).toBeGreaterThan(0.01);
  await page.mouse.up();
  const r = await page.evaluate(() => ({ sel: state.selected, center: map.getCenter(),
    row: document.querySelector('#inspector .vor-crs-here-val').textContent }));
  // The map did not pan; the spot moved by the drag, its course kept.
  expect(r.center).toEqual(center0);
  expect(r.sel.vorCrs).toEqual({ vor: ident, dir: 'to' });
  const to = await page.evaluate(() => map.containerPointToLatLng(map.latLngToContainerPoint([state.selected.lat, state.selected.lng])));
  const want = await page.evaluate(([x, y]) => { const c = map.getContainer().getBoundingClientRect(); return map.containerPointToLatLng([x - c.left, y - c.top]); }, [from.x + 40, from.y + 30]);
  expect(Math.abs(to.lat - want.lat)).toBeLessThan(0.002);
  expect(Math.abs(to.lng - want.lng)).toBeLessThan(0.002);
  const e = await expected(page, ident, [r.sel.lat, r.sel.lng]);
  expect(r.row).toBe(`${e.to}°M TO ${ident} · ${e.dme} NM`);
});

// Asked: "the vor menu should show up in an inspector of a point when opened from right click
// 'whats here', we should have consistent inspectors". What's here carries the VOR course row
// however it was opened: with no station chosen it reads "none" and draws nothing; choosing one
// draws the course, and "none" takes it away again.
test('What\'s here always has the VOR course row; none chosen, nothing drawn', async ({ page }) => {
  await boot(page);
  await rightClick(page, SPOT);
  await page.evaluate(() => [...document.querySelectorAll('.ctx-menu .ctx-item')].find(b => b.textContent.trim() === 'What\'s here').click());
  const row = page.locator('#inspector .vor-crs-here-row');
  await expect(row).toHaveCount(1);
  expect(await page.evaluate(() => ({ vor: document.querySelector('#inspector select.insp-vor-crs-vor').value,
    first: document.querySelector('#inspector select.insp-vor-crs-vor').options[0].value,
    line: window.vorCourseHereLine(), sel: state.selected.vorCrs }))).toEqual({ vor: '', first: '', line: null, sel: undefined });
  const nearest = await page.evaluate(() => document.querySelector('#inspector select.insp-vor-crs-vor').options[1].value);
  await page.selectOption('#inspector select.insp-vor-crs-vor', nearest);
  expect(await page.evaluate(() => state.selected.vorCrs)).toEqual({ vor: nearest, dir: 'to' });
  expect(await page.evaluate(() => !!window.vorCourseHereLine())).toBe(true);
  await expect(page.locator('#inspector .vor-crs-here-val')).toContainText(`TO ${nearest}`);
  await page.selectOption('#inspector select.insp-vor-crs-vor', '');
  expect(await page.evaluate(() => ({ line: window.vorCourseHereLine(), sel: state.selected.vorCrs }))).toEqual({ line: null, sel: undefined });
  // The same panel, the same rows, as the menu's VOR course opens (only the course chosen).
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#insp-body > .row > label')].map(l => l.textContent));
  const plain = await rows();
  await page.evaluate(() => { state.selected = null; showInspector(); });
  await rightClick(page, SPOT);
  await page.selectOption('.ctx-menu select.ctx-vor-crs-vor', { index: 1 });
  expect(await rows()).toEqual(plain);
});

// Asked: "when selecting a place for 'whats here', show the dot if no VOR was selected". The
// spot is a dot on the map whenever its What's here is open, and it drags with no course too.
test('What\'s here with no VOR: the dot is there, and drags', async ({ page }) => {
  await boot(page);
  await page.evaluate((ll) => { state.selected = { type: 'coord', lat: ll[0], lng: ll[1], held: true }; showInspector(); draw(); }, SPOT);
  const at = await page.evaluate((ll) => { const c = map.getContainer().getBoundingClientRect(); const p = map.latLngToContainerPoint(ll); return { x: c.left + p.x, y: c.top + p.y, px: p.x, py: p.y }; }, SPOT);
  expect(await page.evaluate(() => ({ line: window.vorCourseHereLine(), spot: window.pointDetailsSpot() }))).toEqual({ line: null, spot: { lat: SPOT[0], lng: SPOT[1] } });
  expect(await page.evaluate(([x, y]) => hitVorCourseSpot(x, y), [at.px, at.py])).toBe(true);
  // Drawn: the course colour under the spot on the overlay canvas.
  const ink = await page.evaluate(([x, y]) => { const cv = document.getElementById('overlay'); const k = cv.width / cv.clientWidth;
    const d = cv.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; return [d[0], d[1], d[2], d[3]]; }, [at.px, at.py]);
  expect(ink[3]).toBeGreaterThan(200);
  expect(ink[2]).toBeGreaterThan(ink[0]);              // the blue of vorCourseColor
  await page.mouse.move(at.x, at.y); await page.mouse.down();
  await page.mouse.move(at.x - 30, at.y + 20, { steps: 4 }); await page.mouse.up();
  const moved = await page.evaluate(() => [state.selected.lat, state.selected.lng]);
  expect(Math.abs(moved[0] - SPOT[0]) + Math.abs(moved[1] - SPOT[1])).toBeGreaterThan(0.01);
  // Closed: no dot.
  await page.evaluate(() => { state.selected = null; showInspector(); draw(); });
  expect(await page.evaluate(() => window.pointDetailsSpot())).toBeNull();
});

// Asked: "if the VOR from Whats here inspector is out of range of VOR, add comment that its too
// far, or out of range". Out of range = farther than the station's published coverage (AIP ENR
// 4.1, coverageNm): the panel says so under the course, with both distances. In range, or a
// station with no published coverage: the next test.
test('a spot beyond the station\'s published coverage: the panel says it is out of range', async ({ page }) => {
  await boot(page);
  // A station with a published coverage, and a spot due north of it 10 NM past that coverage.
  const c = await page.evaluate(() => {
    const v = vors.find(x => !x.dmeOnly && x.coverageNm > 0 && x.coverageNm < 150);
    return { id: v.ident, cov: v.coverageNm, lat: v.lat, lng: v.lng };
  });
  const far = [c.lat + (c.cov + 10) / 60, c.lng];
  const open = (ll) => page.evaluate(([ll, id]) => {
    state.selected = { type: 'coord', lat: ll[0], lng: ll[1], held: true, vorCrs: { vor: id, dir: 'to' } };
    showInspector(); draw();
  }, [ll, c.id]);
  await open(far);
  const note = page.locator('#inspector .vor-crs-here-range');
  await expect(note).toBeVisible();
  const dme = await page.evaluate(([ll, id]) => vorRadialDme(vorByIdent(id), ll[0], ll[1]).dme, [far, c.id]);
  await expect(note).toHaveText(`Out of range: ${c.id} covers ${c.cov} NM, this spot is ${dme} NM away`);
  // The course is still given (and drawn): the note warns, it does not take it away.
  await expect(page.locator('#inspector .vor-crs-here-val')).toBeVisible();
  // Inside the coverage: no note.
  await open([c.lat + (c.cov - 10) / 60, c.lng]);
  await expect(page.locator('#inspector .vor-crs-here-range')).toBeHidden();
  // Hebrew: its own words, read right to left with the Latin runs isolated.
  await boot(page, 'he');
  await open(far);
  const he = await page.evaluate(() => {
    const n = document.querySelector('#inspector .vor-crs-here-range');
    return { text: n.textContent, dir: getComputedStyle(n).direction };
  });
  expect(he.text).toContain('מחוץ לטווח');
  expect(he.text).toContain(c.id);
  expect(he.dir).toBe('rtl');
});

// Asked: "if not found, the radial to/from in 'whats here' inspector should always warn about
// ramon, for any distance". A station whose AIP row gives no coverage (Ramon): reception at the
// spot cannot be judged, so the panel warns at any distance, near or far.
test('a station with no published range: the panel warns at any distance', async ({ page }) => {
  await boot(page);
  const ram = await page.evaluate(() => { const v = vorByIdent('RAM'); return { lat: v.lat, lng: v.lng, cov: v.coverageNm }; });
  expect(ram.cov).toBeFalsy();
  for (const nm of [5, 60]) {
    await page.evaluate(([ll]) => {
      state.selected = { type: 'coord', lat: ll[0], lng: ll[1], held: true, vorCrs: { vor: 'RAM', dir: 'to' } };
      showInspector(); draw();
    }, [[ram.lat - nm / 60, ram.lng]]);
    await expect(page.locator('#inspector .vor-crs-here-range')).toHaveText('RAM publishes no range: reception here is not assured');
    await expect(page.locator('#inspector .vor-crs-here-val')).toBeVisible();
  }
  await boot(page, 'he');
  await page.evaluate(([ll]) => {
    state.selected = { type: 'coord', lat: ll[0], lng: ll[1], held: true, vorCrs: { vor: 'RAM', dir: 'to' } };
    showInspector(); draw();
  }, [[ram.lat - 5 / 60, ram.lng]]);
  const he = await page.locator('#inspector .vor-crs-here-range').textContent();
  expect(he).toContain('RAM');
  expect(he).toContain('לא פורסם');
});

// Asked: "Show the out of range on the right click menu for vor". The list says it of each station, before
// the choice; the panel it opens has the whole note.
test('the right-click menu marks the stations out of range, or that publish no range', async ({ page }) => {
  await boot(page);
  const c = await page.evaluate(() => { const v = vorByIdent('BGN'); return { cov: v.coverageNm, lat: v.lat, lng: v.lng }; });
  const spot = [c.lat + (c.cov + 10) / 60, c.lng];
  await page.evaluate((ll) => map.setView(ll, 9, { animate: false }), spot);
  await rightClick(page, spot);
  const got = await page.evaluate((ll) => {
    const near = vorsNearPoint(ll[0], ll[1]);
    return [...document.querySelectorAll('.ctx-menu select.ctx-vor-crs-vor option')].slice(1).map(o => {
      const n = near.find(x => x.v.ident === o.value), d = Number(n.dme), cov = n.v.coverageNm;
      // Within a mile of its edge either is right: the click lands on a pixel.
      return { id: o.value, text: o.textContent, want: !(cov > 0) ? 'range not published' : d > cov + 1 ? 'out of range' : d < cov - 1 ? '' : null };
    });
  }, spot);
  expect(got.find(x => x.id === 'BGN').text).toMatch(/ · out of range$/);
  for (const x of got) {
    if (x.want === '') expect(x.text, x.id).toMatch(/ NM$/);
    else if (x.want) expect(x.text, x.id).toContain(x.want);
  }
  await page.selectOption('.ctx-menu select.ctx-vor-crs-vor', 'BGN');
  await expect(page.locator('#inspector .vor-crs-here-range')).toHaveText(/^Out of range: BGN covers 40 NM/);
});

// Asked: the text was in the middle of the line, "for long legs, i need to move map to see it , move it to the
// beginning of the line". It stands by the spot, whichever way the line runs, and is on the screen.
test('the course is written beside the spot, on the screen, however far the station is', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const size = { x: 1000, y: 700 }, w = 130, gap = 10, out = {};
    const ends = (o) => { const x0 = o.align === 'left' ? 0 : o.align === 'right' ? -w : -w / 2; return [x0, x0 + w].map((d) => [Math.round(o.x + Math.cos(o.ang) * d), Math.round(o.y + Math.sin(o.ang) * d)]); };
    for (const [k, p, q] of [['east', [500, 350], [5000, 350]], ['west', [500, 350], [-5000, 350]], ['north', [500, 350], [500, -4000]], ['south-west', [500, 350], [-3000, 4000]],
      ['by the edge', [960, 350], [5000, 350]], ['short', [500, 350], [560, 350]]]) {
      const o = vorCourseLabelAt({ x: p[0], y: p[1] }, { x: q[0], y: q[1] }, w, gap, size), e = ends(o);
      out[k] = { near: Math.round(Math.min(...e.map((z) => Math.hypot(z[0] - p[0], z[1] - p[1])))), on: e.every((z) => z[0] >= 0 && z[1] >= 0 && z[0] <= size.x && z[1] <= size.y), upright: Math.cos(o.ang) >= -1e-9, align: o.align };
    }
    return out;
  });
  for (const k of ['east', 'west', 'north', 'south-west', 'by the edge']) expect(r[k], k).toMatchObject({ near: 10, on: true, upright: true });
  expect(r.short.align).toBe('center');
});

// Reported, with VOR 1 and VOR 2 saying "none" above a course to NAT: "VOR from here on right click
// shouldnt show it also in inspector ?". The course is the spot's one VOR choice.
test('What\'s here has one VOR choice, the course; a chart point keeps VOR 1 and VOR 2', async ({ page }) => {
  await boot(page);
  await rightClick(page, SPOT);
  await page.selectOption('.ctx-menu select.ctx-vor-crs-vor', 'NAT');
  const rows = () => page.evaluate(() => ['.vor-crs-here-row', '.vor-radial-row', '.vor-radial-row-2']
    .map(q => document.querySelectorAll('#inspector ' + q).length));
  expect(await rows()).toEqual([1, 0, 0]);
  await expect(page.locator('#inspector select.insp-vor-crs-vor')).toHaveValue('NAT');
  // The same for a position typed into the search box.
  await page.evaluate((ll) => { state.selected = { type: 'coord', lat: ll[0], lng: ll[1] }; showInspector(); }, SPOT);
  expect(await rows()).toEqual([1, 0, 0]);
  await page.evaluate(() => { state.selected = { type: 'navwp', index: 0 }; showInspector(); });
  expect(await rows()).toEqual([0, 1, 1]);
});
