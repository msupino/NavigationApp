// @ts-check
// The edit column (phone and desktop): the Build menu's first commands -- Add waypoint,
// Add note, Connect spots, Undo, Clear map, in that order -- as round buttons at the top left,
// the other side from the in-flight column. Requested: "on mobile, I want some edit buttons ... opposite side of the
// live buttons", "in the same order like the edit menu", "each button is activate/deactivate".
const { test, expect, answerAppDialogs } = require('./_setup');

const PHONE = { width: 390, height: 844 };

async function boot(page, size) {
  await page.setViewportSize(size || PHONE);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof setMode === 'function' && !!document.getElementById('edit-col-add'));
}

test('on a phone: quick layers, route check, then the menu\'s five, top left, drawn icons', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const col = document.querySelector('.edit-col-ctrl');
    const r = col.getBoundingClientRect();
    return {
      ids: [...col.querySelectorAll('button')].map(b => b.id),
      icons: [...col.querySelectorAll('button')].map(b => b.dataset.icon),
      left: r.left, top: r.top, visible: getComputedStyle(col).display !== 'none',
      stripBottom: (document.querySelector('.deck-strip, #deck-strip') || { getBoundingClientRect: () => ({ bottom: 0 }) })
        .getBoundingClientRect().bottom,
    };
  });
  expect(out.visible).toBe(true);
  expect(out.ids).toEqual(['edit-col-layers', 'edit-col-check', 'edit-col-add', 'edit-col-note', 'edit-col-line', 'edit-col-undo', 'edit-col-clear', 'edit-col-fit', 'edit-col-route', 'edit-col-pilot', 'legend-toggle']);
  expect(out.icons).toEqual(['layers', 'routeCheck', 'addWp', 'addNote', 'connector', 'undo', 'clearMap', 'fitFrame', 'route', 'pilotInfo', 'list']);
  expect(out.left).toBeLessThan(40);                 // the left edge, opposite the live column
  expect(out.top).toBeGreaterThanOrEqual(out.stripBottom);   // below the top strip, not under it
});

test('on a desktop too: below the menubar and the search card, clear of the legend', async ({ page }) => {
  await boot(page, { width: 1280, height: 800 });
  const out = await page.evaluate(() => {
    const box = sel => { const e = document.querySelector(sel); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
    const col = box('.edit-col-ctrl'), search = box('#search-overlay'), legend = box('#map-legend');
    const hit = (a, b) => !!(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
    return { shown: !!col, left: col && col.left, onSearch: hit(col, search), onLegend: hit(col, legend) };
  });
  expect(out.shown).toBe(true);
  expect(out.left).toBeLessThan(40);
  expect(out.onSearch).toBe(false);
  expect(out.onLegend).toBe(false);
});

test('a short phone: the open legend steps clear of the column', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('navaid.legendCollapsed', '0'); } catch (e) {} });
  await boot(page, { width: 360, height: 640 });
  await page.waitForTimeout(300);
  const hit = await page.evaluate(() => {
    const a = document.querySelector('.edit-col-ctrl').getBoundingClientRect();
    const b = document.getElementById('map-legend').getBoundingClientRect();
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  });
  expect(hit).toBe(false);
});

test('a short phone: the column ends above the bottom bar, its buttons still 44 px and the last one reached', async ({ page }) => {
  await boot(page, { width: 360, height: 640 });
  // Laid out by the stylesheet: on a busy machine it could be measured before that (8102 px down).
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.edit-col-ctrl button')).height === '44px' && document.getElementById('deck-bar'));
  const out = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.edit-col-ctrl button')].map(x => x.getBoundingClientRect());
    const col = document.querySelector('.edit-col-ctrl');
    col.scrollTop = 1e4;                                 // with the legend in it, it scrolls here
    return { bottom: Math.max(col.getBoundingClientRect().bottom, col.lastElementChild.getBoundingClientRect().bottom), min: Math.min(...b.map(r => Math.min(r.width, r.height))),
             dock: document.querySelector('.deck-btn-menu').getBoundingClientRect().top };
  });
  expect(out.bottom).toBeLessThanOrEqual(out.dock);
  expect(out.min).toBeGreaterThanOrEqual(44);
});

test('add mode has no chip over the chart: the lit Add button is the cue and the way out', async ({ page }) => {
  for (const size of [PHONE, { width: 1280, height: 800 }]) {
    await boot(page, size);
    await page.locator('#edit-col-add').click();
    expect(await page.evaluate(() => state.mode)).toBe('add');
    await expect(page.locator('#mode-chip')).toHaveCount(0);
    await expect(page.locator('#edit-col-add')).toHaveClass(/edit-col-on/);
    await page.locator('#edit-col-add').click();
    expect(await page.evaluate(() => state.mode)).toBeNull();
  }
});

test('map tools switch on and off, and only one mode is active at a time', async ({ page }) => {
  await boot(page);
  const add = page.locator('#edit-col-add');
  const note = page.locator('#edit-col-note');
  const line = page.locator('#edit-col-line');
  await add.click();
  expect(await page.evaluate(() => state.mode)).toBe('add');
  await expect(add).toHaveClass(/edit-col-on/);
  await note.click();
  expect(await page.evaluate(() => state.mode)).toBe('note');
  await expect(add).not.toHaveClass(/edit-col-on/);
  await expect(note).toHaveClass(/edit-col-on/);
  await line.click();
  await page.locator('#draw-tools [data-mode="line"]').click();
  expect(await page.evaluate(() => state.mode)).toBe('line');
  await expect(note).not.toHaveClass(/edit-col-on/);
  await expect(line).toHaveClass(/edit-col-on/);
  await line.click();                                   // again: off
  expect(await page.evaluate(() => state.mode)).toBe(null);
  await expect(line).not.toHaveClass(/edit-col-on/);
});

// Requested: no room for another button, "add the arrow's button to the line's button".
test('the line button holds the frequency arrow too: it opens both, and shows the one in use', async ({ page }) => {
  for (const size of [PHONE, { width: 1280, height: 800 }]) {
    await boot(page, size);
    const btn = page.locator('#edit-col-line');
    const pop = page.locator('#draw-tools');
    await btn.click();
    await expect(pop.locator('.ql-row')).toHaveText(['Connect spots', 'Frequency arrow']);
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    const box = await page.evaluate(() => {
      const p = document.getElementById('draw-tools').getBoundingClientRect();
      const b = document.getElementById('edit-col-line').getBoundingClientRect();
      return { beside: p.left >= b.right, inside: p.right <= innerWidth && p.bottom <= innerHeight,
               rows: [...document.querySelectorAll('#draw-tools .ql-row')].map(r => r.getBoundingClientRect().height) };
    });
    expect(box).toMatchObject({ beside: true, inside: true });
    expect(Math.min(...box.rows)).toBeGreaterThanOrEqual(44);
    await pop.locator('[data-mode="freq"]').click();
    await expect(pop).toHaveCount(0);
    expect(await page.evaluate(() => state.mode)).toBe('freq');
    await expect(btn).toHaveClass(/edit-col-on/);
    await expect(btn).toHaveAttribute('data-icon', 'freqArrow');
    await btn.click();                                    // again: off, the line's icon back
    expect(await page.evaluate(() => state.mode)).toBeNull();
    await expect(pop).toHaveCount(0);
    await expect(btn).toHaveAttribute('data-icon', 'connector');
  }
});

test('the line button\'s choices close on the button, Escape, Back and a tap elsewhere', async ({ page }) => {
  await boot(page);
  const btn = page.locator('#edit-col-line');
  const pop = page.locator('#draw-tools');
  const closers = [() => btn.click(), () => page.keyboard.press('Escape'), () => page.locator('#edit-col-add').click(),
    () => page.evaluate(() => backButtonStep())];
  for (const close of closers) {
    await page.evaluate(() => { if (state.mode) setMode(state.mode); });
    await btn.click();
    await expect(pop).toHaveCount(1);
    await close();
    await expect(pop).toHaveCount(0);
  }
  await page.evaluate(() => { window.editLocked = true; refreshEditLockControl(); });
  await btn.click({ force: true });
  await expect(pop).toHaveCount(0);                       // locked: refused, with the reason
});

// Requested: "add the check route button above add waypoint, a V icon", "dimmed if no route".
test('Route check is dim without a route, says why, and opens the check once there is one', async ({ page }) => {
  await boot(page);
  const btn = page.locator('#edit-col-check');
  await expect(btn).toHaveClass(/is-dim/);
  await expect(btn).toBeVisible();
  expect(await btn.getAttribute('aria-label')).toBe('Route check');
  expect(await btn.getAttribute('data-why')).toMatch(/Draw a route first/);
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' }, { lat: 32.98, lng: 35.57, name: 'LLIB' }];
    syncLegs(); draw();
  });
  await expect(btn).not.toHaveClass(/is-dim/);
  await btn.click();
  await expect(page.locator('.route-check-modal').first()).toBeVisible();
});

test('Undo is dim until there is something to undo, then undoes', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#edit-col-undo')).toBeDisabled();
  await page.locator('#edit-col-add').click();
  await page.evaluate(() => map.fire('click', { latlng: map.getCenter() }));
  await expect.poll(() => page.evaluate(() => state.waypoints.length)).toBe(1);
  await expect(page.locator('#edit-col-undo')).toBeEnabled();
  await page.locator('#edit-col-undo').click();
  await expect.poll(() => page.evaluate(() => state.waypoints.length)).toBe(0);
});

test('Clear map asks first, in the app, then clears', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' }, { lat: 32.8, lng: 35.04, name: 'LLHA' }];
    syncLegs(); draw();
  });
  await answerAppDialogs(page, false);
  await page.locator('#edit-col-clear').click();
  await expect(page.locator('.follow-me-ask-modal')).toHaveCount(0);
  expect(await page.evaluate(() => state.waypoints.length)).toBe(2);   // Cancel: kept
  await answerAppDialogs(page, true);
  await page.locator('#edit-col-clear').click();
  await expect.poll(() => page.evaluate(() => state.waypoints.length)).toBe(0);
});

test('while the route is locked, map editing tools are dimmed, not hidden', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.editLocked = true; refreshEditLockControl(); });
  await expect(page.locator('#edit-col-add')).toHaveClass(/is-dim/);
  await expect(page.locator('#edit-col-note')).toHaveClass(/is-dim/);
  await expect(page.locator('#edit-col-line')).toHaveClass(/is-dim/);
  await expect(page.locator('#edit-col-add')).toBeVisible();
});

test('Hebrew desktop: top left like English, and the inspector opens beside it, not over it', async ({ page }) => {
  for (const [w, h] of [[1280, 800], [1024, 600]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('?lang=he&nogist');
    await page.waitForFunction(() => typeof showInspector === 'function' && !!document.getElementById('edit-col-add'));
    const out = await page.evaluate(() => {
      state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'A' }, { lat: 32.05, lng: 34.81, name: 'B' }]; syncLegs();
      state.selected = { type: 'wp', index: 1 }; showInspector(); draw();
      const r = sel => { const e = document.querySelector(sel); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
      const hit = (a, b) => !!(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
      const col = r('.edit-col-ctrl');
      return { left: col.left < 40, column: col.height > col.width, onInspector: hit(col, r('#inspector')), onSearch: hit(col, r('#search-overlay')) };
    });
    expect(out).toEqual({ left: true, column: true, onInspector: false, onSearch: false });
  }
});

// Reported with a picture: on a short desktop window the last buttons lay under the Legend button and
// off the screen. The column moves up into the room there is, then scrolls.
for (const [lang, height] of /** @type {Array<[string, number]>} */ ([['he', 640], ['he', 480], ['en', 640], ['en', 480]])) {
  test(`a ${height} px desktop window, ${lang}: every button can be reached, none under the legend`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height });
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => document.querySelector('.edit-col-ctrl') && typeof placeEditColumn === 'function');
    await page.evaluate(() => { document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting'); placeEditColumn(); });
    await page.waitForTimeout(200);
    const ids = await page.locator('.edit-col-ctrl > button').evaluateAll((l) => l.map((b) => b.id).filter((i) => i !== 'sim-ctl-map'));
    expect(ids.length).toBeGreaterThan(8);
    for (const id of ids) {
      const hit = await page.evaluate((i) => {
        const b = document.getElementById(i); b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const e = document.elementFromPoint(x, y);
        return { on: !!e && (e === b || b.contains(e)), w: Math.round(r.width) };
      }, id);
      expect(hit, id).toEqual({ on: true, w: 44 });
    }
    // Beside the buttons the map keeps its clicks, also where the scroller reaches over it.
    const c = await page.locator('.edit-col-ctrl').boundingBox();
    expect(await page.evaluate(([x, y]) => !document.elementFromPoint(x, y).closest('.edit-col-ctrl'), [(c ? c.x : 0) + 120, (c ? c.y : 0) + 30])).toBe(true);
  });
}
// Asked: "legend should be included in scroll?" -- on the desktop it was pinned to the map's corner.
for (const lang of ['en', 'he']) {
  test(`a short desktop window, ${lang}: Legend scrolls with the column, which ends above the route totals`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 520 });
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => document.querySelector('.edit-col-ctrl.edit-col-scroll') && typeof syncLegs === 'function');
    await page.evaluate(() => {
      document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting');
      state.waypoints = [{ lat: 32.0, lng: 34.9, name: 'A' }, { lat: 32.4, lng: 35.1, name: 'B' }];
      state.legs = []; syncLegs(); draw();
    });
    await expect(page.locator('#route-summary')).toBeVisible();
    const look = () => page.evaluate(() => {
      const box = (/** @type {string} */ s) => /** @type {Element} */ (document.querySelector(s)).getBoundingClientRect();
      const col = /** @type {HTMLElement} */ (document.querySelector('.edit-col-ctrl')), b = box('#legend-toggle'), t = box('#route-summary');
      const e = document.elementFromPoint(b.left + 22, b.top + 22);
      return { last: !!col.lastElementChild && col.lastElementChild.id, top: b.top, colFoot: box('.edit-col-ctrl').bottom, totals: t.top, hit: !!e && !!e.closest('#legend-toggle') };
    });
    await expect.poll(async () => { const l = await look(); return l.colFoot <= l.totals; }).toBe(true);
    const up = await look();
    await page.evaluate(() => { /** @type {HTMLElement} */ (document.querySelector('.edit-col-ctrl')).scrollTop = 1e4; });
    const down = await look();
    expect(down.last).toBe('legend-toggle');
    expect(down.top).toBeLessThan(up.top);
    expect(down.hit).toBe(true);
  });
}
test('scrolled, the line button still opens its tools beside it', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 480 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => document.querySelector('.edit-col-ctrl.edit-col-scroll'));
  await page.evaluate(() => { document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting'); document.getElementById('edit-col-line').scrollIntoView({ block: 'center' }); });
  await page.locator('#edit-col-line').click();
  await page.waitForTimeout(200);
  const t = await page.evaluate(() => { const l = document.getElementById('edit-col-line').getBoundingClientRect();
    const e = document.elementFromPoint(l.right + 8 + 22, l.top + 22); return e && e.closest('button') ? e.closest('button').id || e.closest('button').className : ''; });
  expect(t).not.toBe('');
});

// Held sideways, the bottom tab bar hid half of the column.
for (const [name, width, height] of /** @type {Array<[string, number, number]>} */ ([['a small phone', 375, 553], ['a phone held sideways', 844, 390]])) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });
    test('every button of the column can be reached above the tab bar', async ({ page }) => {
      await page.goto('?lang=en&nogist');
      await page.waitForFunction(() => document.body.classList.contains('deck-on') && document.querySelector('.edit-col-ctrl.edit-col-scroll'));
      await page.evaluate(() => { document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting'); });
      await page.waitForTimeout(300);
      const out = await page.evaluate(() => [...document.querySelectorAll('.edit-col-ctrl > button:not(#sim-ctl-map)')].map((b) => {
        b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { id: b.id, on: !!e && b.contains(e), left: Math.round(r.left) };
      }));
      expect(out.length).toBeGreaterThan(8);
      expect(out.filter((b) => !b.on)).toEqual([]);
      expect(new Set(out.map((b) => b.left))).toEqual(new Set([10]));      // where they stand on a taller phone
    });
  });
}
