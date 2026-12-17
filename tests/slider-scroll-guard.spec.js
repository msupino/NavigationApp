// @ts-check
// Asked: "When scrolling in mobile, a slider moves with finger on a roll up down". In the phone's
// Menu sheet the sliders run the full width, so a swipe up or down to scroll the menu very often
// starts on one -- and the slider took it: the thumb jumped to the finger and followed it.
// A vertical swipe that starts on a slider now scrolls and leaves the slider where it was; a
// sideways drag still moves it.
const { test, expect } = require('./_setup');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function openDisplay(page) {
  await page.addInitScript(() => { try { localStorage.setItem('navaid.sec.display', '1'); } catch (e) {} });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('kite-alpha'));
  await page.evaluate(() => { document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting'); });
  await page.locator('#deck-bar [data-deck="menu"], #deck-menu-btn, .deck-btn-menu').first().click();
  await page.evaluate(() => {
    const t = document.getElementById('kite-alpha'); const sec = t.closest('.tb-section');
    for (const s of document.querySelectorAll('.tb-section')) s.classList.toggle('open', s === sec);
    t.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(400);
}
async function swipe(page, x0, y0, x1, y1, steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const pt = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(x0, y0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(200);
}

test('a swipe up or down that starts on a slider leaves its value alone', async ({ page }) => {
  await openDisplay(page);
  const b = await page.locator('#kite-alpha').boundingBox();
  const before = await page.locator('#kite-alpha').inputValue();
  // Start well away from the thumb (50% sits in the middle): near the right end, then go up.
  const x = b.x + b.width * 0.9, y = b.y + b.height / 2;
  await swipe(page, x, y, x + 6, y - 160);
  expect(await page.locator('#kite-alpha').inputValue()).toBe(before);
  expect(await page.evaluate(() => String(Math.round(tune('kiteNoteAlpha') * 100)))).toBe(before);
});

test('a sideways drag still moves the slider', async ({ page }) => {
  await openDisplay(page);
  const b = await page.locator('#kite-alpha').boundingBox();
  const before = Number(await page.locator('#kite-alpha').inputValue());
  const y = b.y + b.height / 2;
  await swipe(page, b.x + b.width * 0.5, y, b.x + b.width * 0.9, y + 4);
  expect(Number(await page.locator('#kite-alpha').inputValue())).toBeGreaterThan(before);
});

test('sliders hand vertical swipes to the page (touch-action)', async ({ page }) => {
  await openDisplay(page);
  const ta = await page.evaluate(() => getComputedStyle(document.getElementById('kite-alpha')).touchAction);
  expect(ta).toBe('pan-y');
});
