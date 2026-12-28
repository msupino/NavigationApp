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

// Asked: "the screen brightness slider has the problem of sliding when scrolling". Its first movement
// switches the phone's own brightness off, which putting the value back did not undo. So a slider's
// own handlers hear nothing until the finger has gone sideways, or lifted.
async function openMenu(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.landingCard && document.querySelector('.deck-btn-menu'));
  await page.evaluate(() => { document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting'); });
  await page.locator('.deck-btn-menu').click();
  await page.waitForTimeout(400);
}
// Puts the slider on screen whatever hides it, and counts what its handlers hear.
function show(page, id) {
  return page.evaluate((id) => {
    const el = document.getElementById(id), sec = el.closest('.tb-section');
    if (sec) for (const s of document.querySelectorAll('.tb-section')) s.classList.toggle('open', s === sec);
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      e.hidden = false;
      const c = getComputedStyle(e);
      if (c.display === 'none') e.style.setProperty('display', 'block', 'important');
      if (c.visibility === 'hidden') { e.style.setProperty('visibility', 'visible', 'important'); e.style.setProperty('height', 'auto', 'important'); }
    }
    el.disabled = false; el.style.setProperty('pointer-events', 'auto', 'important');
    el.scrollIntoView({ block: 'center' });
    window.__heard = 0;
    for (const t of ['input', 'change']) el.addEventListener(t, () => { window.__heard++; });
  }, id);
}
const swipeFrom = async (page, id, at) => {
  const b = await page.locator('#' + id).boundingBox();
  if (!b || b.width < 20) return null;
  const x = b.x + b.width * at, y = b.y + b.height / 2;
  // On top there? Another panel over it is not the slider's swipe.
  const top = await page.evaluate(([x, y, id]) => { const e = document.elementFromPoint(x, y); return !!e && e.id === id; }, [x, y, id]);
  return top ? { x, y } : null;
};

test('scrolling over the brightness slider leaves System brightness on', async ({ page }) => {
  await openMenu(page);
  await show(page, 'brightness-range');
  await expect(page.locator('#brightness-system')).toBeChecked();
  const saved = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /bright/i.test(k))));
  const before = await saved(), v = await page.locator('#brightness-range').inputValue();
  for (const at of [0.1, 0.95]) {
    const p = await swipeFrom(page, 'brightness-range', at);
    await swipe(page, p.x, p.y, p.x + 5, p.y - 150);
    await show(page, 'brightness-range');
  }
  await expect(page.locator('#brightness-system')).toBeChecked();
  await expect(page.locator('#brightness-val')).toHaveText('System');
  expect(await page.locator('#brightness-range').inputValue()).toBe(v);
  expect(await saved()).toBe(before);
  // Sideways is choosing a level, as before; so is a tap.
  const p = await swipeFrom(page, 'brightness-range', 0.5);
  await swipe(page, p.x, p.y, p.x - 40, p.y + 3);
  await expect(page.locator('#brightness-system')).not.toBeChecked();
  const slid = Number(await page.locator('#brightness-range').inputValue());
  const q = await swipeFrom(page, 'brightness-range', 0.95);
  await page.touchscreen.tap(q.x, q.y);
  await expect.poll(async () => Number(await page.locator('#brightness-range').inputValue())).toBeGreaterThan(slid);
});

test('every slider in the app: scrolling over it changes nothing, a sideways drag moves it', async ({ page }) => {
  test.setTimeout(240000);
  await openMenu(page);
  const ids = await page.evaluate(() => [...document.querySelectorAll('input[type="range"]')].map(e => e.id));
  expect(ids).toContain('brightness-range');
  expect(ids.every(Boolean)).toBe(true);
  const tested = [];
  for (const id of ids) {
    // The map clock, the panel's time and the magnifier are not in the menu, and lie under it here:
    // lifted to the top with their own handlers, as they are when their panel is open.
    if (await page.evaluate((id) => {
      const e = document.getElementById(id);
      if (e.closest('#deck-sheet')) return false;
      document.body.appendChild(e);
      e.style.cssText = 'position:fixed;left:40px;top:400px;width:300px;height:44px;z-index:2147483600;display:block';
      return true;
    }, id)) await page.waitForTimeout(30);
    await show(page, id);
    await page.waitForTimeout(60);
    const v = await page.locator('#' + id).inputValue();
    // From the end away from the thumb, where landing alone would move it.
    const near = await page.evaluate((id) => { const e = document.getElementById(id), a = Number(e.min || 0), b = Number(e.max || 100); return (Number(e.value) - a) / (b - a) > 0.5; }, id);
    const p = await swipeFrom(page, id, near ? 0.1 : 0.9);
    if (!p) continue;
    for (const dy of [-140, 140]) {
      await swipe(page, p.x, p.y, p.x + 6, p.y + dy, 6);
      expect(await page.locator('#' + id).inputValue(), id).toBe(v);
      expect(await page.evaluate(() => window.__heard), id + ' heard').toBe(0);
      await page.evaluate((id) => document.getElementById(id).scrollIntoView({ block: 'center' }), id);
      await page.waitForTimeout(40);
    }
    const s = await swipeFrom(page, id, 0.5);
    if (s) {
      const b = await page.locator('#' + id).boundingBox();
      await swipe(page, s.x, s.y, s.x + b.width * (near ? -0.4 : 0.4), s.y + 3, 6);
      expect(await page.evaluate(() => window.__heard), id + ' sideways').toBeGreaterThan(0);
    }
    tested.push(id);
  }
  expect(tested).toEqual(ids);                                         // none skipped
});

test('a slider made later, in a panel that keeps its touches to itself, is guarded too', async ({ page }) => {
  await openMenu(page);
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:40px;top:400px;width:300px;height:60px;z-index:2147483600';
    box.addEventListener('touchstart', (e) => e.stopPropagation());
    const el = document.createElement('input');
    el.type = 'range'; el.id = 'made-later'; el.min = '0'; el.max = '100'; el.value = '50'; el.style.width = '300px';
    window.__got = [];
    el.oninput = () => window.__got.push(el.value);
    box.appendChild(el); document.body.appendChild(box);
  });
  const p = await swipeFrom(page, 'made-later', 0.1);
  await swipe(page, p.x, p.y, p.x + 5, p.y - 150);
  expect(await page.evaluate(() => [document.getElementById('made-later').value, window.__got])).toEqual(['50', []]);
  await swipe(page, p.x, p.y, p.x + 120, p.y + 3);
  expect(await page.evaluate(() => window.__got.length)).toBeGreaterThan(0);
});
