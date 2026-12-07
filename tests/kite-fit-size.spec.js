// @ts-check
// "Fit arrow size" (the edit column's last button): where leg arrows and time boxes cover each
// other, one press makes ALL of them one smaller size -- the largest step of the Leg arrow size
// slider at which none covers another. Nothing moves on its own and no single arrow is resized
// apart from the rest (asked: "all kites the same size to resolve the overlapping", on a button).
// Undo puts the size back.
const { test, expect } = require('./_setup');

// Two short legs in a row, due north: at the shipped size the first leg's arrow runs into the
// second's at BRAVO; smaller, they clear. The arrows are ground-sized, so this holds at any zoom;
// legs `step` degrees long. Long enough legs leave them clear.
async function boot(page, { step = 0.03 } = {}) {
  await page.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof legZoomScale === 'function'
    && !!document.getElementById('edit-col-kitefit'));
  await page.evaluate((d) => {
    state.waypoints = [
      { lat: 32.00, lng: 34.80, name: 'ALPHA' },
      { lat: 32.00 + d, lng: 34.80, name: 'BRAVO' },
      { lat: 32.00 + 2 * d, lng: 34.80, name: 'CHARLIE' },
    ];
    syncLegs();
    state.legs.forEach(l => { l.flightSpeed = 90; l.inboundAltitude = 2000; });
    map.setView([32.00 + d, 34.80], 12, { animate: false });
    draw();
    persist();
  }, step);
}

const overlaps = (page) => page.evaluate(() => kiteOverlapCount());
const size = (page) => page.evaluate(() => ({ v: legArrowSize, slider: Number(document.getElementById('leg-arrow-size').value) }));

test('one press: every arrow one smaller size, the largest on the slider at which none overlap', async ({ page }) => {
  await boot(page);
  expect(await overlaps(page)).toBeGreaterThan(0);
  await page.locator('#edit-col-kitefit').click();
  const s = await size(page);
  expect(s.v).toBeLessThan(1);
  expect(s.slider).toBeCloseTo(s.v, 5);
  expect(await page.evaluate(() => localStorage.getItem('navaid.legArrowSize'))).toBe(String(s.v));
  expect(await overlaps(page)).toBe(0);
  // ...and the largest such size: one step up, they overlap again.
  const up = await page.evaluate((v) => { const was = legArrowSize; legArrowSize = Math.round((v + 0.1) * 10) / 10;
    const n = kiteOverlapCount(); legArrowSize = was; draw(); return n; }, s.v);
  expect(up).toBeGreaterThan(0);
  await expect(page.locator('.toast.show').last()).toContainText('1.00');
});

test('Undo puts the size back, and leaves no extra step behind', async ({ page }) => {
  await boot(page);
  const route = await page.evaluate(() => JSON.stringify(state.waypoints));
  const steps = () => page.evaluate(() => undoStack.length);
  const before = await steps();
  await page.locator('#edit-col-kitefit').click();
  expect((await size(page)).v).toBeLessThan(1);
  expect(await steps()).toBe(before + 1);
  await page.locator('#edit-col-undo').click();
  expect(await size(page)).toEqual({ v: 1, slider: 1 });
  expect(await page.evaluate(() => JSON.stringify(state.waypoints))).toBe(route);
  // A redraw after the undo is not a new edit.
  await page.evaluate(() => { draw(); persist(); });
  expect(await steps()).toBe(before);
});

test('nothing overlapping: the size stays, and the toast says so', async ({ page }) => {
  await boot(page, { step: 0.2 });
  expect(await overlaps(page)).toBe(0);
  await page.locator('#edit-col-kitefit').click();
  expect((await size(page)).v).toBe(1);
  await expect(page.locator('.toast.show').last()).toContainText('No arrows overlap');
});

test('dimmed, with its reason, while there is no route', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => !!document.getElementById('edit-col-kitefit'));
  await expect(page.locator('#edit-col-kitefit')).toHaveAttribute('aria-disabled', 'true');
});

test('Hebrew: the button and its toast are in Hebrew', async ({ page }) => {
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => !!document.getElementById('edit-col-kitefit'));
  const label = await page.locator('#edit-col-kitefit').getAttribute('aria-label');
  expect(label).toMatch(/[֐-׿]/);
});

test('still overlapping at the smallest size: the size stays, and the toast says to drag them', async ({ page }) => {
  await boot(page);
  // No size on the slider clears them (two arrows on one spot overlap at every size).
  await page.evaluate(() => { window.largestClearKiteSize = () => null; });
  await page.locator('#edit-col-kitefit').click();
  expect((await size(page)).v).toBe(1);
  await expect(page.locator('.toast.show').last()).toContainText('drag them apart');
});

test('Hebrew toast keeps both sizes in order (each figure isolated)', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.S.kiteFitDone = 'גודל החיצים שונה מ-{from} ל-{to}: אין חיצים חופפים'; });
  await page.locator('#edit-col-kitefit').click();
  await expect(page.locator('.toast.show').last()).toContainText('⁨1.00⁩');
});

// Asked: "resizing with slider doesn't reset button action". A size the pilot then sets by hand
// stands: the press's undo step goes, and Undo no longer jumps back to the size before it.
test('moving the slider by hand after a press drops the press from Undo', async ({ page }) => {
  await boot(page);
  const steps = () => page.evaluate(() => undoStack.length);
  const before = await steps();
  await page.locator('#edit-col-kitefit').click();
  expect(await steps()).toBe(before + 1);
  await page.evaluate(() => {
    const el = document.getElementById('leg-arrow-size');
    el.value = '1.5';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(await steps()).toBe(before);
  expect((await size(page)).v).toBe(1.5);
  await page.evaluate(() => { draw(); persist(); });
  expect(await steps()).toBe(before);
});

// Asked: "if I move a leg arrow to overlap another one, it changes size again, instead of moving
// it off it -- resize is not always the right fix". Fit moves first: the arrow goes to the nearest
// clear spot (kept on its leg's length, as a drag is), and every arrow keeps its size. Resizing (above) is left for
// overlaps no slide can clear.
async function dragOnto(page) {
  await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('navaid.tourSeen', '1'); } catch (e) {} });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && !!document.getElementById('edit-col-kitefit'));
  return page.evaluate(() => {
    state.waypoints = [{ lat: 32.0, lng: 34.8, name: 'A' }, { lat: 32.15, lng: 34.8, name: 'B' }, { lat: 32.15, lng: 34.98, name: 'C' }];
    syncLegs(); state.legs.forEach(l => { l.flightSpeed = 90; l.inboundAltitude = 2000; });
    map.setView([32.1, 34.85], 11, { animate: false }); draw();
    // Leg A-B's arrow dragged onto leg B-C's, as setLegLabelFromPoint stores a drag.
    const sc = legZoomScale(), f0 = legFrame(0), c1 = legLabelCenter(1, 'in');
    const lab = state.legs[0].inLabel;
    lab.a = ((c1.x - f0.mx) * f0.dx + (c1.y - f0.my) * f0.dy) / sc; clampLegLabelAlong(0, lab);
    lab.p = ((c1.x - f0.mx) * f0.nx + (c1.y - f0.my) * f0.ny) / sc; delete lab._default;
    draw(); persist();
    return { a: lab.a, p: lab.p };
  });
}

test('an arrow dragged onto another: Fit moves it off, and no arrow changes size', async ({ page }) => {
  const was = await dragOnto(page);
  expect(await overlaps(page)).toBeGreaterThan(0);
  await page.locator('#edit-col-kitefit').click();
  expect((await size(page)).v).toBe(1);
  expect(await overlaps(page)).toBe(0);
  const now = await page.evaluate(() => ({ a: state.legs[0].inLabel.a, p: state.legs[0].inLabel.p, b: state.legs[1].inLabel }));
  expect(Math.abs(now.a - was.a) + Math.abs(now.p - was.p)).toBeGreaterThan(0.01);   // moved off it
  expect(now.b._default).toBeTruthy();            // the arrow it covered stays put
  // Fully clear, not just under the allowance, with a gap: no point touching the next box.
  const touching = await page.evaluate(() => {
    const boxes = measureKiteBoxes();
    const k = boxes.findIndex(b => b.tag && b.tag.i === 0 && b.tag.which === 'in');
    const half = tune('kiteFitGapPx') / 2, grow = (q) => Object.assign({}, q, { hl: q.hl + half, hw: q.hw + half });
    return boxes.filter((o, j) => j !== k && _kiteBoxesOverlap(grow(boxes[k]), grow(o))).length;
  });
  expect(touching).toBe(0);
  await expect(page.locator('.toast.show').last()).toContainText('size unchanged');
});

test('Undo puts the slid arrow back where it was dragged', async ({ page }) => {
  const was = await dragOnto(page);
  await page.locator('#edit-col-kitefit').click();
  await page.locator('#edit-col-undo').click();
  const back = await page.evaluate(() => state.legs[0].inLabel);
  expect(back.a).toBeCloseTo(was.a, 6);
  expect(back.p).toBeCloseTo(was.p, 6);
  expect((await size(page)).v).toBe(1);
});
