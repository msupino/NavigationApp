// @ts-check
// Asked: "in the note inspector, allow show/hide the מסגרת (frame)". A note's outline is its own
// choice: on by default (every note so far keeps it), off for a label that should read as text on
// the chart. Off, the note has no outline; selected, it gets a dashed ring in the selection colour
// outside its edge instead, so the change shows at once and the selected note is still clear.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof draw === 'function'
    && typeof showInspector === 'function' && typeof serializeRoute === 'function'
    && typeof octx !== 'undefined' && !!octx);
}

async function addNote(page, extra = {}) {
  await page.evaluate((x) => {
    state.notes = [Object.assign({ lat: 32.0, lng: 34.9, text: 'ridge', shape: 'rect' }, x)];
    state.selected = { type: 'note', index: 0 };
    draw();
    showInspector();
  }, extra);
}

// How many outlines the notes layer strokes with nothing selected.
async function strokesUnselected(page) {
  return page.evaluate(() => {
    state.selected = null;
    const P = CanvasRenderingContext2D.prototype;
    const keep = P.strokeRect;
    let n = 0;
    P.strokeRect = function (...a) { n++; return keep.apply(this, a); };
    try { drawNotes(); } finally { P.strokeRect = keep; }
    return n;
  });
}

// Each strokeRect the notes layer draws: its width, its dash pattern and its colour.
async function rectStrokes(page) {
  return page.evaluate(() => {
    const P = CanvasRenderingContext2D.prototype; const keep = P.strokeRect; const out = [];
    P.strokeRect = function (x, y, w, h) {
      out.push({ w, h, dashed: this.getLineDash().length > 0, color: String(this.strokeStyle) });
      return keep.apply(this, arguments);
    };
    try { drawNotes(); } finally { P.strokeRect = keep; }
    return out;
  });
}

test('a note has a Frame switch, on by default', async ({ page }) => {
  await boot(page);
  await addNote(page);
  const cb = page.locator('#insp-body .insp-note-frame-cb');
  await expect(cb).toBeVisible();
  await expect(cb).toBeChecked();
  await expect(page.locator('#insp-body .note-frame-row')).toContainText('Frame');
  expect(await strokesUnselected(page)).toBe(1);
});

test('switching the frame off hides the outline and is kept with the route', async ({ page }) => {
  await boot(page);
  await addNote(page);
  await page.locator('#insp-body .insp-note-frame-cb').uncheck();
  expect(await page.evaluate(() => state.notes[0].noFrame)).toBe(1);
  expect(await strokesUnselected(page)).toBe(0);
  const back = await page.evaluate(() => {
    const d = JSON.parse(JSON.stringify(serializeRoute()));
    applyRouteData(d);
    return state.notes[0].noFrame;
  });
  expect(back).toBe(1);
  // Selected (its panel open), it shows no frame -- only a dashed ring in the selection colour,
  // outside its edge, so two notes with the same text can still be told apart (asked: "can i
  // still distinguish between two notes with the same text? which one is selected").
  await page.evaluate(() => { state.selected = { type: 'note', index: 0 }; });
  const sel = await rectStrokes(page);
  const ring = await page.evaluate(() => ({ color: tune('selectedColor'), gap: tune('noteSelectionGapPx') }));
  expect(sel.length).toBe(1);
  expect(sel[0].dashed).toBe(true);
  expect(sel[0].color.toLowerCase()).toBe(String(ring.color).toLowerCase());
  expect(ring.gap).toBeGreaterThan(0);
});

test('unchecking Frame changes the note at once, while its panel is still open', async ({ page }) => {
  await boot(page);
  await addNote(page);
  // Framed and selected: the solid outline in the selection colour.
  let st = await rectStrokes(page);
  expect(st.length).toBe(1);
  expect(st[0].dashed).toBe(false);
  await page.locator('#insp-body .insp-note-frame-cb').uncheck();
  expect(await page.evaluate(() => state.selected && state.selected.type)).toBe('note');
  // Frame off, still selected: the frame is gone, a dashed ring around it shows the selection.
  st = await rectStrokes(page);
  expect(st.length).toBe(1);
  expect(st[0].dashed).toBe(true);
  // Not selected: nothing at all.
  await page.evaluate(() => { state.selected = null; });
  expect((await rectStrokes(page)).length).toBe(0);
});


test('switching it back on returns the outline', async ({ page }) => {
  await boot(page);
  await addNote(page, { noFrame: 1 });
  const cb = page.locator('#insp-body .insp-note-frame-cb');
  await expect(cb).not.toBeChecked();
  await cb.check();
  expect(await page.evaluate(() => 'noFrame' in state.notes[0])).toBe(false);
  expect(await strokesUnselected(page)).toBe(1);
});

test('the Frame switch is in Hebrew too', async ({ page }) => {
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof showInspector === 'function');
  await addNote(page);
  await expect(page.locator('#insp-body .note-frame-row')).toContainText('מסגרת');
});

// Asked next: "and opacity in note inspector". A note's fill opacity is its own too; without one it
// follows Leg arrow opacity (kiteNoteAlpha) as every note did, and ↻ returns it to that.
async function noteFillAlpha(page) {
  return page.evaluate(() => {
    let got = null;
    const keep = window.tintFill;
    window.tintFill = (hex, a) => { got = a; return keep(hex, a); };
    try { drawNotes(); } finally { window.tintFill = keep; }
    return got;
  });
}
const opacityInput = (page) => page.locator('#insp-body .note-opacity-row input[type="range"]');

test('a note has its own opacity; without one it follows the leg-arrow opacity', async ({ page }) => {
  await boot(page);
  await addNote(page);
  await page.evaluate(() => setTune('kiteNoteAlpha', 0.4));
  expect(await noteFillAlpha(page)).toBeCloseTo(0.4, 5);
  await expect(opacityInput(page)).toBeVisible();
  await page.evaluate(() => { showInspector(); });
  await expect(opacityInput(page)).toHaveValue('40');
  await opacityInput(page).fill('80');
  await opacityInput(page).dispatchEvent('input');
  expect(await page.evaluate(() => state.notes[0].alpha)).toBeCloseTo(0.8, 5);
  expect(await noteFillAlpha(page)).toBeCloseTo(0.8, 5);
  // Kept with the route.
  const back = await page.evaluate(() => { applyRouteData(JSON.parse(JSON.stringify(serializeRoute()))); return state.notes[0].alpha; });
  expect(back).toBeCloseTo(0.8, 5);
});

test('↻ returns a note to the leg-arrow opacity', async ({ page }) => {
  await boot(page);
  await addNote(page, { alpha: 0.9 });
  await page.evaluate(() => setTune('kiteNoteAlpha', 0.3));
  await page.locator('#insp-body .note-opacity-row .slider-reset').click();
  expect(await page.evaluate(() => 'alpha' in state.notes[0])).toBe(false);
  expect(await noteFillAlpha(page)).toBeCloseTo(0.3, 5);
  await expect(opacityInput(page)).toHaveValue('30');
});

test('identification points keep the Display menu opacity, with no row of their own', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    state.waypoints = [{ lat: 32, lng: 34.8, name: 'A' }, { lat: 32.3, lng: 34.9, name: 'B' }]; syncLegs();
    addReportPointToLeg(0);
    const ni = state.notes.findIndex(n => n && n.rp);
    state.selected = { type: 'note', index: ni }; showInspector();
    return { opacity: !!document.querySelector('#insp-body .note-opacity-row'), frame: !!document.querySelector('#insp-body .note-frame-row') };
  });
  expect(r.opacity).toBe(false);
  expect(r.frame).toBe(false);
});

// Asked: "move frame after opacity". And in Hebrew the app says שקיפות for opacity everywhere
// (asked: "dont we use שקיפות instead of אטימות everywhere?").
test('Opacity comes before Frame, and Hebrew calls it שקיפות', async ({ page }) => {
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof showInspector === 'function');
  await addNote(page);
  const order = await page.evaluate(() => [...document.querySelectorAll('#insp-body .row')]
    .map(r => r.classList.contains('note-opacity-row') ? 'opacity' : r.classList.contains('note-frame-row') ? 'frame' : null)
    .filter(Boolean));
  expect(order).toEqual(['opacity', 'frame']);
  await expect(page.locator('#insp-body .note-opacity-row')).toContainText('שקיפות');
  const strings = await page.evaluate(() => JSON.stringify(S));
  expect(strings).not.toContain('אטימות');
});
