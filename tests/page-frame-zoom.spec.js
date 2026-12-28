// @ts-check
// Asked: "can the page layout dont move from the place it was before zoom?" The page frame is held
// in the middle of the screen, while a wheel, double-click or pinch zoom keeps the point under the
// cursor -- so every zoom slid the chart under the page and it framed other ground. With a page on,
// a zoom is about the page.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof setPage === 'function' && typeof pageFrameRect === 'function');
}
// The ground under the page's corners, in metres from where it was: the largest of the four.
const corners = (page) => page.evaluate(() => {
  const r = pageFrameRect();
  return [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]
    .map(p => { const ll = map.containerPointToLatLng(p); return [ll.lat, ll.lng]; });
});
const moved = (page, was) => page.evaluate(({ was }) => {
  const r = pageFrameRect();
  return Math.max(...[[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]
    .map((p, i) => map.distance(map.containerPointToLatLng(p), was[i])));
}, { was });
const NEAR_M = 250;   // 1 mm on the paper

for (const size of ['A4', 'A3', 'A4x2']) {
  for (const orient of ['landscape', 'portrait']) {
    test(`${size} ${orient}: the page keeps its ground through wheel, double-click and pinch zooms`, async ({ page }) => {
      await boot(page);
      await page.evaluate(({ size, orient }) => { pageOrient = orient; setPage(size); }, { size, orient });
      const was = await corners(page);
      const box = await page.locator('#map').boundingBox();
      const at = { x: box.x + box.width * 0.62, y: box.y + box.height * 0.7 };
      let z = await page.evaluate(() => map.getZoom());
      const zoomed = async (what) => {
        await expect.poll(() => page.evaluate(() => map.getZoom()), { message: what }).not.toBe(z);
        z = await page.evaluate(() => map.getZoom());
        expect(await moved(page, was), what).toBeLessThan(NEAR_M);
      };
      await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(0, -240);
      await zoomed('wheel in');
      await page.mouse.wheel(0, 480);
      await zoomed('wheel out');
      await page.evaluate(({ x, y }) => {
        map.fire('dblclick', { containerPoint: L.point(x, y), latlng: map.containerPointToLatLng([x, y]), originalEvent: {} });
      }, { x: at.x - box.x, y: at.y - box.y });
      await zoomed('double click');
      await page.evaluate(async ({ x, y }) => {
        const el = map.getContainer();
        const send = (type, target, d) => {
          const touches = type === 'touchend' ? [] : [-d, d].map((o, i) => new Touch({ identifier: i, target: el, clientX: x + o, clientY: y }));
          target.dispatchEvent(new TouchEvent(type, { touches, changedTouches: touches, bubbles: true, cancelable: true }));
        };
        const h = map.touchGestures || map.touchZoom;
        h.enable();
        send('touchstart', el, 80);
        send('touchmove', document, 45);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        send('touchend', document, 0);
      }, at);
      await zoomed('pinch');
    });
  }
}

test('with no page on, the wheel still zooms at the cursor', async ({ page }) => {
  await boot(page);
  const box = await page.locator('#map').boundingBox();
  const p = { x: Math.round(box.width * 0.62), y: Math.round(box.height * 0.7) };
  const ground = () => page.evaluate(({ x, y }) => { const l = map.containerPointToLatLng([x, y]); return [l.lat, l.lng]; }, p);
  const was = await ground();
  const z = await page.evaluate(() => map.getZoom());
  await page.mouse.move(box.x + p.x, box.y + p.y);
  await page.mouse.wheel(0, -240);
  await expect.poll(() => page.evaluate(() => map.getZoom())).toBeGreaterThan(z);
  const now = await ground();
  expect(await page.evaluate(({ a, b }) => map.distance(a, b), { a: was, b: now })).toBeLessThan(NEAR_M);
});
