// @ts-check
// Asked: "can we capture right click for quick edit actions?" A right-click on the map opens a
// small menu at the cursor with what can be done to whatever is under it. On a route point, a
// leg, a chart point or a note it carries that item's own inspector actions (mirrored, so the
// two cannot disagree), plus insert / rename / edit; on open map: add a waypoint or a note,
// Direct to, point details, distance from the aircraft. Dimmed, never hidden.
const { test, expect } = require('./_setup');

test.use({ viewport: { width: 1300, height: 850 } });

async function boot(page, lang = 'en') {
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => window.NavAidContextMenu && typeof syncLegs === 'function');
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' }, { lat: 32.40, lng: 34.95, name: 'B' },
      { lat: 32.60, lng: 35.05, name: 'C' }];
    state.legs = []; syncLegs();
    map.setView([32.38, 34.95], 10, { animate: false }); draw();
  });
}
// Right-click at a lat/lng (or with modifiers); returns the menu's items, '~' marking dimmed.
const rightClick = (page, ll, opts = {}) => page.evaluate(([ll, opts]) => {
  const c = map.getContainer().getBoundingClientRect();
  const p = map.latLngToContainerPoint(ll);
  const ev = new MouseEvent('contextmenu', Object.assign({ bubbles: true, cancelable: true,
    clientX: c.left + p.x, clientY: c.top + p.y }, opts));
  map.getContainer().dispatchEvent(ev);
  const m = document.querySelector('.ctx-menu');
  return { prevented: ev.defaultPrevented,
    items: m ? [...m.querySelectorAll('.ctx-item')].map(b => (b.classList.contains('is-dim') ? '~' : '') + b.textContent.trim()) : null };
}, [ll, opts]);
const press = (page, text) => page.evaluate((text) => {
  const b = [...document.querySelectorAll('.ctx-menu .ctx-item')].find(x => x.textContent.includes(text));
  b.click();
}, text);

test('on open map: add to the route, a note, Direct to, point details, distance', async ({ page }) => {
  await boot(page);
  const r = await rightClick(page, [32.05, 35.25]);
  expect(r.prevented).toBe(true);                       // no browser menu
  // VOR course: dimmed only until the stations have loaded (tests/vor-course-here.spec.js).
  // With them it is dropdowns, no item to press.
  expect(r.items.filter(s => s !== '~VOR course from here')).toEqual(['Add to route', '~Direct to',
    'Add note here', 'What\'s here', '~Distance from the aircraft']);
  await press(page, 'Add note here');
  const notes = await page.evaluate(() => ({ n: state.notes.length, sel: state.selected && state.selected.type }));
  expect(notes).toEqual({ n: 1, sel: 'note' });
  await expect(page.locator('.ctx-menu')).toHaveCount(0);
});

test('on a route waypoint: its inspector actions, plus insert after and rename', async ({ page }) => {
  await boot(page);
  const r = await rightClick(page, [32.40, 34.95]);
  // Only the menu: its inspector is not opened with it.
  expect(await page.evaluate(() => state.selected)).toBeNull();
  await expect(page.locator('#inspector')).toBeHidden();
  const inspector = await page.evaluate(() => {
    state.selected = { type: 'wp', index: 1 }; showInspector();
    const buttons = [...document.querySelectorAll('#insp-body .insp-actions button.insp-btn')]
      .map(b => b.textContent.trim().replace(/^[^\p{L}\p{N}(]+/u, ''));
    state.selected = null; showInspector();
    return { buttons };
  });
  expect(r.items.slice(0, 2)).toEqual(['Insert waypoint after', 'Rename']);
  // Every inspector action is in the menu, in the panel's order.
  expect(r.items.slice(2).map(s => s.replace(/^~/, ''))).toEqual(inspector.buttons);
  await press(page, 'Insert waypoint after');
  const wps = await page.evaluate(() => state.waypoints.map(w => [w.lat, w.lng]));
  expect(wps.length).toBe(4);
  expect(wps[2]).toEqual([32.5, 35]);                   // halfway along the next leg
});

test('the last waypoint has no leg after it: insert after is dimmed, saying why', async ({ page }) => {
  await boot(page);
  const r = await rightClick(page, [32.60, 35.05]);
  expect(r.items[0]).toBe('~Insert waypoint after');
  await press(page, 'Insert waypoint after');
  await expect(page.locator('.toast')).toContainText('The last point has no leg after it');
  expect(await page.evaluate(() => state.waypoints.length)).toBe(3);
});

test('on a leg: insert a waypoint where it was clicked', async ({ page }) => {
  await boot(page);
  const r = await rightClick(page, [32.50, 35.00]);
  expect(r.items[0]).toBe('Insert waypoint here');
  await press(page, 'Insert waypoint here');
  expect(await page.evaluate(() => state.waypoints.length)).toBe(4);
});

test('a locked route dims the edits, with the lock as the reason', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.editLocked = true; });
  const r = await rightClick(page, [32.05, 35.25]);
  expect(r.items).toContain('~Add note here');
  await press(page, 'Add note here');
  expect(await page.evaluate(() => state.notes.length)).toBe(0);
});

test('Escape closes it; Shift + right-click is the browser\'s own menu', async ({ page }) => {
  await boot(page);
  await rightClick(page, [32.05, 35.25]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ctx-menu')).toHaveCount(0);
  const r = await rightClick(page, [32.05, 35.25], { shiftKey: true });
  expect(r.prevented).toBe(false);
  expect(r.items).toBeNull();
});

test('Hebrew', async ({ page }) => {
  await boot(page, 'he');
  const r = await rightClick(page, [32.05, 35.25]);
  expect(r.items).toContain('הוסף הערה כאן');
  expect(r.items).toContain('מה יש כאן');
});

test('on a leg kite (time / heading label): the leg menu, not the open-map one', async ({ page }) => {
  await boot(page);
  // Find a pixel the kite covers: scan around the first leg's midpoint.
  const at = await page.evaluate(() => {
    const a = map.latLngToContainerPoint([32.18, 34.83]), b = map.latLngToContainerPoint([32.40, 34.95]);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    for (let r = 0; r < 120; r += 3) for (let t = 0; t < 360; t += 15) {
      const x = Math.round(mx + r * Math.cos(t * Math.PI / 180)), y = Math.round(my + r * Math.sin(t * Math.PI / 180));
      const kite = (x, y) => hitLegLabel(x, y) || hitCumLabel(x, y);
      // Well inside the kite (its neighbours hit too), off the line and the points.
      if ([[0, 0], [4, 4], [-4, -4], [4, -4], [-4, 4]].every(([dx, dy]) => kite(x + dx, y + dy))
          && hitLeg(x, y) < 0 && hitWaypointCandidates(x, y).length === 0) {
        const ll = map.containerPointToLatLng([x, y]); return [ll.lat, ll.lng];
      }
    }
    return null;
  });
  expect(at).not.toBeNull();
  const r = await rightClick(page, at);
  expect(r.items[0]).toBe('Insert waypoint here');
  await expect(page.locator('#inspector')).toBeHidden();
});

// Reported, with LLHZ's panel and its menu side by side: "right click on llhz opens both menus".
test.describe('only the menu opens', () => {
  const shown = (page) => page.evaluate(() => ({ sel: state.selected && [state.selected.type, state.selected.index],
    open: !document.getElementById('inspector').classList.contains('hidden') }));

  test('a real right-click on a waypoint, a leg and a note leaves the inspector closed', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { state.notes = [{ lat: 32.10, lng: 35.20, text: 'hello', w: 90, h: 40 }]; draw(); });
    for (const ll of [[32.18, 34.83], [32.50, 35.00], [32.10, 35.20]]) {
      const at = await page.evaluate((ll) => { const c = map.getContainer().getBoundingClientRect(), p = map.latLngToContainerPoint(ll);
        return [c.left + p.x, c.top + p.y]; }, ll);
      await page.mouse.click(at[0], at[1], { button: 'right' });
      await expect(page.locator('.ctx-menu .ctx-item').first()).toBeVisible();
      expect(await shown(page), String(ll)).toEqual({ sel: null, open: false });
      await page.keyboard.press('Escape');
    }
  });

  test('an inspector open on another item stays on it, folded as it was; an action works on the clicked one', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { state.selected = { type: 'wp', index: 2 }; showInspector(); setInspFolded(true); });
    await rightClick(page, [32.40, 34.95]);
    expect(await shown(page)).toEqual({ sel: ['wp', 2], open: true });
    await expect(page.locator('#inspector')).toHaveClass(/insp-folded/);
    await press(page, 'hotspot');
    expect(await page.evaluate(() => state.waypoints.map((w) => !!w.hotspot))).toEqual([false, true, false]);
    expect(await shown(page)).toEqual({ sel: ['wp', 2], open: true });
  });

  test('an action leaves the inspector closed; Rename opens it on the name', async ({ page }) => {
    await boot(page);
    await rightClick(page, [32.40, 34.95]);
    await press(page, 'hotspot');
    expect(await page.evaluate(() => state.waypoints.map((w) => !!w.hotspot))).toEqual([false, true, false]);
    expect(await shown(page)).toEqual({ sel: null, open: false });
    await rightClick(page, [32.40, 34.95]);
    await press(page, 'Rename');
    expect(await shown(page)).toEqual({ sel: ['wp', 1], open: true });
    expect(await page.evaluate(() => document.activeElement.value)).toBe('B');
  });

  test('deleting a point from the menu keeps the open inspector on its own point', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { state.selected = { type: 'wp', index: 2 }; showInspector(); });
    await rightClick(page, [32.40, 34.95]);
    await press(page, 'Delete');
    expect(await page.evaluate(() => state.waypoints.map((w) => w.name))).toEqual(['LLHZ', 'C']);
    expect(await shown(page)).toEqual({ sel: ['wp', 1], open: true });     // C, renumbered
  });
});
