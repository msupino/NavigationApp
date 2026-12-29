// Desktop keeps the waypoint search on screen permanently under the menu bar,
// parked on the side the language reads from and draggable from there. Mobile
// keeps the summoned overlay — there is no room for a standing panel.
const { test, expect } = require('./_setup');

// The docked panel's X is the gist's (featureSearchClose, off by default): these tests are about
// what it does when it is there.
const withClose = (page) => page.evaluate(() => { setTune('featureSearchClose', true); refreshSearchClose(); });

const box = '#search-overlay';
// The card is pinned unless the gist's featureSearchDrag is true; the drag specs turn it on.
const allowDrag = (page) => page.addInitScript(() => {
  window.__navaidTune = Object.assign(window.__navaidTune || {}, { featureSearchDrag: true });
});
const geom = page => page.evaluate(() => {
  const b = document.getElementById('search-overlay');
  const r = b.getBoundingClientRect();
  const tb = document.getElementById('toolbar').getBoundingClientRect();
  return {
    left: Math.round(r.left),
    rightGap: Math.round(window.innerWidth - r.right),
    top: Math.round(r.top),
    docked: b.classList.contains('docked'),
    hidden: b.classList.contains('hidden'),
    overlapsBar: r.top < tb.bottom && r.left < tb.right && r.right > tb.left,
  };
});

for (const lang of ['en', 'he']) {
  for (const desktop of [true, false]) {
    test(`route creation keeps desktop search open and dismisses mobile search: ${lang}, ${desktop ? 'desktop' : 'mobile'}`, async ({ page }) => {
      await page.setViewportSize({ width: desktop ? 1280 : 375, height: 800 });
      await page.goto(`?lang=${lang}&nogist`);
      await page.waitForFunction(() => typeof buildRouteFromQuery === 'function');
      await page.evaluate(() => showSearchOverlay());
      await page.locator('#wp-search').fill('LLHZ BAZRA DEROR');
      await page.locator('#wp-search').press('Enter');
      await page.waitForFunction(() => state.waypoints.length >= 3);
      expect((await geom(page)).hidden).toBe(!desktop);
      await expect(page.locator('#wp-search')).toHaveValue('');
      await expect(page.locator('#wp-search-results')).toBeHidden();
      expect(await page.evaluate(() => localStorage.getItem('navaid.searchShown'))).toBeNull();
      if (desktop) {
        await page.reload();
        await page.waitForFunction(() => typeof searchDocked === 'function');
        await expect(page.locator('#wp-search')).toBeVisible();
      }
    });
  }
}

test('desktop shows the search docked below the menu bar, left in English', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const g = await geom(page);
  expect(g.docked).toBe(true);
  expect(g.hidden).toBe(false);
  expect(g.left).toBeLessThan(g.rightGap);   // parked on the left
  expect(g.overlapsBar).toBe(false);         // clear of the menu bar
});

// Reported with a picture: the card pushed the edit column down, and its last button (Legend) was cut off.
for (const [lang, sim] of /** @type {Array<[string, boolean]>} */ ([['en', false], ['en', true], ['he', false], ['he', true]])) {
  test(`the card stands beside the edit column, which starts level with it and shows whole: ${lang}${sim ? ', with the instructor button' : ''}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 737 });
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => typeof searchDocked === 'function' && !!document.querySelector('.edit-col-ctrl #legend-toggle'));
    await page.evaluate((on) => {
      if (on) { const b = document.createElement('button'); b.id = 'sim-ctl-map'; /** @type {Element} */ (document.querySelector('.edit-col-ctrl')).prepend(b); }
      state.waypoints = [{ lat: 32.0, lng: 34.9, name: 'A' }, { lat: 32.4, lng: 35.1, name: 'B' }];
      state.legs = []; syncLegs(); draw();
    }, sim);
    const look = () => page.evaluate(() => {
      const box = (/** @type {string} */ q) => /** @type {Element} */ (document.querySelector(q)).getBoundingClientRect();
      const card = box('#search-overlay'), apart = (/** @type {DOMRect} */ r) => r.right <= card.left || r.left >= card.right || r.bottom <= card.top || r.top >= card.bottom;
      return {
        level: Math.abs(box('#edit-col-layers').top - card.top) <= 1,
        apart: [...document.querySelectorAll('.edit-col-ctrl > button')].every((b) => apart(b.getBoundingClientRect())),
        whole: !document.querySelector('.edit-col-scroll') && box('#legend-toggle').bottom <= box('#route-summary').top,
        onScreen: card.left >= 0 && card.right <= innerWidth,
        side: card.left < innerWidth - card.right ? 'left' : 'right',
      };
    });
    await expect.poll(look).toEqual({ level: true, apart: true, whole: true, onScreen: true, side: lang === 'he' ? 'right' : 'left' });
  });
}

test('Hebrew parks it on the right', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const g = await geom(page);
  expect(g.docked).toBe(true);
  expect(g.rightGap).toBeLessThan(g.left);
  expect(g.overlapsBar).toBe(false);
});

test('mobile keeps the summoned centred overlay', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  let g = await geom(page);
  expect(g.docked).toBe(false);
  expect(g.hidden).toBe(true);
  // The trigger lives inside the collapsed mobile toolbar, so drive the same
  // entry point the button does rather than fighting the hamburger.
  await page.evaluate(() => showSearchOverlay());
  g = await geom(page);
  expect(g.hidden).toBe(false);
  expect(Math.abs(g.left - g.rightGap)).toBeLessThanOrEqual(2);  // centred
  await expect(page.locator('#search-close')).toBeVisible();
});

test('crossing the breakpoint docks and undocks', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  expect((await geom(page)).docked).toBe(true);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForFunction(() => !document.getElementById('search-overlay').classList.contains('docked'));
  expect((await geom(page)).hidden).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.getElementById('search-overlay').classList.contains('docked'));
  expect((await geom(page)).hidden).toBe(false);
});

test('Escape clears desktop search but only the close button dismisses it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  await withClose(page);
  await page.click('#wp-search');
  await page.fill('#wp-search', 'LLHZ');
  await page.keyboard.press('Escape');
  await expect(page.locator('#wp-search')).toHaveValue('');
  expect((await geom(page)).hidden).toBe(false);   // query gone, panel stays
  await page.keyboard.press('Escape');
  expect((await geom(page)).hidden).toBe(false);
  await page.locator('#wp-search').blur();
  await page.keyboard.press('Escape');
  expect((await geom(page)).hidden).toBe(false);  // global Escape also leaves it open
  expect(await page.evaluate(() => localStorage.getItem('navaid.searchShown'))).toBeNull();
  await page.click('#search-close');
  expect((await geom(page)).hidden).toBe(true);
});

test('Ctrl-F always reveals and focuses, never dismisses', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  expect((await geom(page)).hidden).toBe(false);
  await page.keyboard.press('Control+f');
  await expect(page.locator('#wp-search')).toBeFocused();
  expect((await geom(page)).hidden).toBe(false);
  // Pressed again while already in the box it still means "search", not "close".
  await page.keyboard.press('Control+f');
  expect((await geom(page)).hidden).toBe(false);
  await expect(page.locator('#wp-search')).toBeFocused();
});

test('a dismissal is remembered across reloads, and Ctrl-F brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  await withClose(page);
  await page.click('#search-close');
  expect((await geom(page)).hidden).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('navaid.searchShown'))).toBe('0');
  await page.reload();
  await page.waitForFunction(() => typeof searchDocked === 'function');
  await withClose(page);                          // the gist lands after boot, as here
  expect((await geom(page)).hidden).toBe(true);   // stays down until asked for
  await page.keyboard.press('Control+f');
  const g = await geom(page);
  expect(g.hidden).toBe(false);
  expect(g.docked).toBe(true);
  expect(g.left).toBeLessThan(g.rightGap);        // back on its side, still docked
  expect(await page.evaluate(() => localStorage.getItem('navaid.searchShown'))).toBeNull();
});

test('the ✕ dismisses the docked panel and the toolbar button brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  await withClose(page);
  await expect(page.locator('#search-close')).toBeVisible();
  await page.click('#search-close');
  expect((await geom(page)).hidden).toBe(true);
  // The trigger sits inside a desktop toolbar menu, so drive the handler the
  // button is wired to rather than opening the menu just to click it.
  await page.evaluate(() => document.getElementById('search-trigger').onclick());
  expect((await geom(page)).hidden).toBe(false);
  await expect(page.locator('#wp-search')).toBeFocused();
});

test('dragging the panel persists its spot across reload', async ({ page }) => {
  await allowDrag(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const before = await geom(page);
  const b = await page.locator(box).boundingBox();
  // Grab the panel's own chrome (its bottom edge), not the input.
  await page.mouse.move(b.x + b.width - 6, b.y + b.height - 3);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 6 + 180, b.y + b.height - 3 + 160, { steps: 8 });
  await page.mouse.up();
  const moved = await geom(page);
  expect(moved.left).toBeGreaterThan(before.left + 100);
  const stored = await page.evaluate(() => localStorage.getItem('navaid.searchPos.en'));
  expect(stored).not.toBeNull();
  await page.reload();
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const after = await geom(page);
  expect(Math.abs(after.left - moved.left)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.top - moved.top)).toBeLessThanOrEqual(2);
});

test('typing in the input does not drag the panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const before = await geom(page);
  await page.click('#wp-search');
  await page.keyboard.type('LLHZ');
  const after = await geom(page);
  expect(after.left).toBe(before.left);
  expect(after.top).toBe(before.top);
  await expect(page.locator('#wp-search')).toHaveValue('LLHZ');
});

test('a position dragged in Hebrew does not move the English one', async ({ page }) => {
  await allowDrag(page);
  // Positions are per-language: the RTL layout mirrors LTR, so one spot cannot
  // serve both. Every draggable stores under navLangPosKey(base).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const heBefore = await geom(page);
  const b = await page.locator(box).boundingBox();
  await page.mouse.move(b.x + 6, b.y + b.height - 3);
  await page.mouse.down();
  await page.mouse.move(b.x + 6 - 200, b.y + b.height - 3 + 140, { steps: 8 });
  await page.mouse.up();
  const heMoved = await geom(page);
  expect(heMoved.left).toBeLessThan(heBefore.left - 100);
  const keys = await page.evaluate(() => ({
    he: localStorage.getItem('navaid.searchPos.he'),
    en: localStorage.getItem('navaid.searchPos.en'),
    unscoped: localStorage.getItem('navaid.searchPos'),
  }));
  expect(keys.he).not.toBeNull();
  expect(keys.en).toBeNull();
  expect(keys.unscoped).toBeNull();
  // English is untouched: still parked at its own default on the left.
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const en = await geom(page);
  expect(en.left).toBeLessThan(en.rightGap);
  expect(en.top).not.toBe(heMoved.top);
});

test('every draggable panel stores its position under a per-language key', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof navLangPosKey === 'function');
  // The bases below are every position store in the app; each must go through
  // navLangPosKey so Hebrew and English keep separate spots.
  const bases = ['navaid.clockPos', 'navaid.legendPos', 'navaid.searchPos', 'navaid.inspPos',
    'navaid.toolbarPosDesktop', 'navaid.tunePanelPos', 'navaid.fpPos'];
  const keys = await page.evaluate(bs => bs.map(b => navLangPosKey(b)), bases);
  expect(keys).toEqual(bases.map(b => b + '.en'));
  const he = await page.evaluate(bs => {
    document.documentElement.lang = 'he';
    const out = bs.map(b => navLangPosKey(b));
    document.documentElement.lang = 'en';
    return out;
  }, bases);
  expect(he).toEqual(bases.map(b => b + '.he'));
});

// The desktop legend is a fixed dock now (bottom-left button, key opening above it): open, it
// must still keep clear of the docked search panel.
test('the open legend key keeps clear of the docked search', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function' && !!document.getElementById('legend-toggle'));
  await page.locator('#legend-toggle').click();
  await expect(page.locator('#map-legend')).toBeVisible();
  const overlap = await page.evaluate(() => {
    const l = document.getElementById('map-legend').getBoundingClientRect();
    const s = document.getElementById('search-overlay').getBoundingClientRect();
    return l.top < s.bottom && l.bottom > s.top && l.left < s.right && l.right > s.left;
  });
  expect(overlap).toBe(false);
});

// featureSearchClose off (the default): the docked panel has no X, and a dismissal stored while
// it had one no longer keeps it down -- there would be no way to put it away again.
test('by default the docked panel has no X, and an old dismissal does not hide it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => { try { localStorage.setItem('navaid.searchShown', '0'); } catch (e) {} });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof searchDocked === 'function');
  const g = await geom(page);
  expect(g.docked).toBe(true);
  expect(g.hidden).toBe(false);
  await expect(page.locator('#search-close')).toBeHidden();
});

// A summoned search (not docked: an iPad on the desktop menubar) keeps its X whatever the gist
// says -- it is the only way out of one.
test.describe('touch tablet', () => {
  test.use({ viewport: { width: 1024, height: 1366 }, hasTouch: true, isMobile: true });
  test('a summoned search keeps its X', async ({ page }) => {
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof searchDocked === 'function' && typeof setTune === 'function');
    await page.evaluate(() => {
      setTune('featureTabletDesktop', true);
      NavAid.refreshDesktopMenu();
      NavAid.refreshMobileDeck();
      showSearchOverlay();
    });
    expect(await page.evaluate(() => searchDocked())).toBe(false);
    await expect(page.locator('#search-close')).toBeVisible();
  });
});

// Asked: "make the search also non movable, with gist, like the top menu on desktop" --
// "featureSearchDrag default or empty false". Pinned: a drag does not move it, a position saved
// while it could move is not applied, and there is no grab cursor.
for (const value of [undefined, false, '']) {
  test(`featureSearchDrag ${JSON.stringify(value)} pins the docked card under the menu`, async ({ page }) => {
    await page.addInitScript((v) => {
      try { localStorage.setItem('navaid.searchPos.en', JSON.stringify({ x: 600, y: 400 })); } catch (e) { /* */ }
      if (v !== undefined) window.__navaidTune = Object.assign(window.__navaidTune || {}, { featureSearchDrag: v });
    }, value);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof searchDocked === 'function' && searchDocked());
    const before = await geom(page);
    expect(before.left).toBeLessThan(80);                      // docked beside the left column, not at the saved 600,400
    const b = await page.locator(box).boundingBox();
    await page.mouse.move(b.x + 6, b.y + b.height - 6);
    await page.mouse.down();
    await page.mouse.move(b.x + 300, b.y + 250, { steps: 8 });
    await page.mouse.up();
    const after = await geom(page);
    expect([after.left, after.top]).toEqual([before.left, before.top]);
    expect(await page.locator(box).evaluate(el => getComputedStyle(el).cursor)).not.toBe('grab');
  });
}
