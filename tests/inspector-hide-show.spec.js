// @ts-check
// Reported: "There are functions on mobile I can't use, like VOR from a random waypoint, the
// inspector hides most of the screen, and closing it removes the VOR line"; asked: "maybe every
// inspector needs a hide and show option, not only close". The header's arrow hides the details
// down to the header: the selection, and the line on the map, stay. On a phone the spot also
// drags by finger, which only the mouse could do.
const { test, expect } = require('./_setup');

const SPOT = [32.30, 34.70];
async function boot(page, lang = 'en') {
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof loadVors === 'function' && typeof setInspFolded === 'function');
  await page.evaluate(async () => { await loadVors(); map.setView([32.2, 34.8], 9, { animate: false }); draw(); });
}
const openCourse = (page) => page.evaluate((ll) => {
  const id = vorsNearPoint(ll[0], ll[1])[0].v.ident;
  state.selected = { type: 'coord', lat: ll[0], lng: ll[1], held: true, vorCrs: { vor: id, dir: 'to' } };
  showInspector(); draw();
}, SPOT);
const spotXY = (page) => page.evaluate(() => {
  const c = map.getContainer().getBoundingClientRect(), p = map.latLngToContainerPoint([state.selected.lat, state.selected.lng]);
  return { x: c.left + p.x, y: c.top + p.y };
});
const height = (page) => page.evaluate(() => document.getElementById('inspector').getBoundingClientRect().height);

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const lang of ['en', 'he']) {
    test(`${lang}: hide leaves the bar and the VOR line, show brings the details back, close drops both`, async ({ page }) => {
      await boot(page, lang);
      await openCourse(page);
      const btn = page.locator('#insp-fold');
      const full = await height(page);
      expect(full).toBeGreaterThan(300);
      const box = await btn.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      await expect(btn).toHaveAttribute('aria-expanded', 'true');
      await expect(btn).toHaveAttribute('aria-label', await page.evaluate(() => S.inspFold));
      await btn.tap();
      expect(await height(page)).toBeLessThan(70);
      await expect(page.locator('#insp-body')).toBeHidden();
      await expect(btn).toHaveAttribute('aria-expanded', 'false');
      await expect(btn).toHaveAttribute('aria-label', await page.evaluate(() => S.inspUnfold));
      expect(await page.evaluate(() => !!vorCourseHereLine())).toBe(true);
      // The map's zoom buttons are clear of the bar.
      const bar = await page.locator('#inspector').boundingBox(), out = await page.locator('.leaflet-control-zoom-out').boundingBox();
      expect(bar.x + bar.width <= out.x || bar.x >= out.x + out.width || out.y + out.height <= bar.y).toBe(true);
      // A rebuild (data that arrives late) does not bring the details back over the map.
      await page.evaluate(() => { showInspector(); });
      expect(await height(page)).toBeLessThan(70);
      // The whole bar shows them again, not only the arrow.
      await page.locator('#insp-title').tap();
      expect(await height(page)).toBeGreaterThan(300);
      await btn.tap();
      await page.locator('#insp-close').tap();
      await expect(page.locator('#inspector')).toBeHidden();
      expect(await page.evaluate(() => vorCourseHereLine())).toBeNull();
      // The next one opens with its details.
      await openCourse(page);
      expect(await height(page)).toBeGreaterThan(300);
    });
  }

  test('a finger drags the spot with the details hidden; a tap on it shows them', async ({ page }) => {
    await boot(page);
    await openCourse(page);
    await page.locator('#insp-fold').tap();
    const a = await spotXY(page), centre = await page.evaluate(() => map.getCenter());
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', a.x + 8, a.y + 8);      // a finger lands near it, not on it
    for (let i = 1; i <= 5; i++) await touch('touchMove', a.x + 8 + i * 12, a.y + 8 + i * 8);
    await touch('touchEnd', 0, 0);
    const b = await spotXY(page);
    expect(Math.abs(b.x - a.x - 60)).toBeLessThan(3);
    expect(Math.abs(b.y - a.y - 40)).toBeLessThan(3);
    expect(await page.evaluate(() => map.getCenter())).toEqual(centre);
    expect(await page.evaluate(() => !!vorCourseHereLine())).toBe(true);
    expect(await height(page)).toBeLessThan(70);
    await page.waitForTimeout(500);                   // not the second tap of a double tap
    await page.touchscreen.tap(b.x, b.y);
    await expect(page.locator('#insp-body')).toBeVisible();
    expect(await height(page)).toBeGreaterThan(300);
  });
});

test.describe('computer', () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test('every kind hides and shows; another item opens with its details; a resized panel keeps its size', async ({ page }) => {
    await boot(page);
    await page.evaluate(async () => {
      state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'A' }, { lat: 32.4, lng: 34.9, name: 'B' }];
      syncLegs(); draw();
    });
    for (const sel of [{ type: 'wp', index: 0 }, { type: 'leg', index: 0 }, { type: 'vor', index: 0 }, { type: 'coord', lat: 32.3, lng: 34.7 }]) {
      await page.evaluate((s) => { state.selected = s; showInspector(); }, sel);
      await expect(page.locator('#insp-body')).toBeVisible();     // the one before was left hidden
      await page.locator('#insp-fold').click();
      expect(await height(page), sel.type).toBeLessThan(60);
      expect(await page.evaluate(() => state.selected.type)).toBe(sel.type);
    }
    await page.locator('#insp-fold').click();
    await page.evaluate(() => { const i = document.getElementById('inspector'); i.style.height = '400px'; });
    await page.locator('#insp-fold').click();
    expect(await height(page)).toBeLessThan(60);
    await page.locator('#insp-fold').click();
    expect(await height(page)).toBe(400);
  });
});

// Found in the code review: what brought the hidden details back, or dropped the line, unasked.
test.describe('phone, hidden details stay hidden', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  // A waypoint `dx` px from the spot, the course open and hidden; the page points of both.
  async function setup(page, dx, dy) {
    await boot(page);
    await openCourse(page);
    await page.evaluate(([dx, dy]) => {
      const p = map.latLngToContainerPoint([state.selected.lat, state.selected.lng]);
      const ll = map.containerPointToLatLng([p.x + dx, p.y + dy]);
      state.waypoints = [{ lat: ll.lat, lng: ll.lng, name: 'A' }]; syncLegs(); draw();
    }, [dx, dy]);
    await page.locator('#insp-fold').tap();
    const s = await spotXY(page);
    return { spot: s, wp: { x: s.x + dx, y: s.y + dy } };
  }
  async function finger(page) {
    const cdp = await page.context().newCDPSession(page);
    return (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  }

  test('a double tap on a waypoint zooms: the spot and its line are back, still hidden', async ({ page }) => {
    const { wp } = await setup(page, 60, -140);         // above where the first tap's sheet opens
    const z = await page.evaluate(() => map.getZoom());
    await page.touchscreen.tap(wp.x, wp.y);
    await page.touchscreen.tap(wp.x, wp.y);
    await expect.poll(() => page.evaluate(() => map.getZoom())).toBe(z + 1);
    expect(await page.evaluate(() => state.selected.type)).toBe('coord');
    expect(await height(page)).toBeLessThan(70);
  });

  test('dragging a waypoint does not open its details', async ({ page }) => {
    const { wp } = await setup(page, 90, 60);
    const t = await finger(page);
    await t('touchStart', wp.x, wp.y);
    for (let i = 1; i <= 5; i++) await t('touchMove', wp.x + i * 10, wp.y + i * 6);
    await t('touchEnd', 0, 0);
    const now = await page.evaluate(() => { const c = map.getContainer().getBoundingClientRect(), p = map.latLngToContainerPoint([state.waypoints[0].lat, state.waypoints[0].lng]); return c.left + p.x; });
    expect(now).toBeGreaterThan(wp.x + 30);              // it did move
    expect(await height(page)).toBeLessThan(70);
  });

  test('holding the spot without moving it does not open its details', async ({ page }) => {
    const { spot } = await setup(page, 90, 60);
    const t = await finger(page);
    await t('touchStart', spot.x, spot.y);
    await page.waitForTimeout(700);
    await t('touchEnd', 0, 0);
    expect(await height(page)).toBeLessThan(70);
    expect(await page.evaluate(() => !!vorCourseHereLine())).toBe(true);
  });

  test('a waypoint beside the spot keeps its own tap; in Add the spot takes none', async ({ page }) => {
    const { spot, wp } = await setup(page, 16, 0);
    await page.touchscreen.tap(wp.x, wp.y);
    expect(await page.evaluate(() => state.selected.type)).toBe('wp');
    await openCourse(page);
    expect(await page.evaluate(([x, y]) => { const c = map.getContainer().getBoundingClientRect(), p = { x: x - c.left, y: y - c.top };
      const sel = touchGrabsSpot(p); state.mode = 'add'; const add = touchGrabsSpot(p); state.mode = 'select'; return [sel, add]; }, [spot.x, spot.y])).toEqual([true, false]);
  });

  test('the Layers list and the legend leave the line; the bar waits for them', async ({ page }) => {
    await setup(page, 90, 60);
    await page.locator('#edit-col-layers').tap();
    await expect(page.locator('#quick-layers')).toBeVisible();
    expect(await page.evaluate(() => !!vorCourseHereLine())).toBe(true);
    await expect(page.locator('#insp-header')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('#insp-header')).toBeVisible();
    await page.evaluate(() => closeInspectorIfOpen());
    expect(await page.evaluate(() => !!vorCourseHereLine())).toBe(true);
  });
});

test.describe('mouse', () => {
  test.use({ viewport: { width: 1300, height: 850 } });
  test('dragging a waypoint, or double-clicking it, leaves hidden details hidden', async ({ page }) => {
    await boot(page);
    await openCourse(page);
    await page.evaluate(() => { state.waypoints = [{ lat: 32.0, lng: 34.9, name: 'A' }]; syncLegs(); draw(); });
    await page.locator('#insp-fold').click();
    const at = () => page.evaluate(() => { const c = map.getContainer().getBoundingClientRect(), p = map.latLngToContainerPoint([state.waypoints[0].lat, state.waypoints[0].lng]); return { x: c.left + p.x, y: c.top + p.y }; });
    let w = await at();
    await page.mouse.dblclick(w.x, w.y);
    expect(await page.evaluate(() => state.selected.type)).toBe('coord');
    expect(await height(page)).toBeLessThan(60);
    await page.waitForTimeout(600);
    w = await at();
    await page.mouse.move(w.x, w.y); await page.mouse.down();
    await page.mouse.move(w.x + 40, w.y + 30, { steps: 5 });
    expect(await height(page)).toBeLessThan(60);
    await page.mouse.up();
    expect(await height(page)).toBeLessThan(60);
  });
});

// Found in the UI review: beside the deck (tablet, a phone on its side) the panel is pinned top and
// bottom, so hidden it stayed full height, empty; and at 320 px in Hebrew the bar ran off the
// screen with its close button.
for (const [name, width, tall] of [['tablet', 820, 1180], ['phone on its side', 844, 390], ['small phone', 320, 640]]) {
  for (const lang of ['en', 'he']) {
    test.describe(`${name}, ${lang}`, () => {
      test.use({ viewport: { width, height: tall }, hasTouch: true, isMobile: true });
      test('hidden, only the bar is left, all of it on the screen', async ({ page }) => {
        await boot(page, lang);
        await openCourse(page);
        await page.locator('#insp-fold').tap();
        expect(await height(page)).toBeLessThan(70);
        for (const id of ['#inspector', '#insp-fold', '#insp-close']) {
          const b = await page.locator(id).boundingBox();
          expect(b.x, id).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width, id).toBeLessThanOrEqual(width);
        }
        await page.locator('#insp-fold').tap();
        expect(await page.evaluate(() => document.getElementById('insp-title').clientWidth)).toBeGreaterThan(80);
      });
    });
  }
}
