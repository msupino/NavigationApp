// @ts-check
// Reported from the phone: opening a long section in the Menu made the whole sheet scroll, so
// reaching another section meant scrolling through all of the open one's rows. The open section's
// body now scrolls inside the sheet instead, keeping every section head in place.
const { test, expect } = require('./_setup');

test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 900 } });

// The id of a section whose rows are tall enough to overflow the sheet at this size.
async function tallestSection(page) {
  return await page.evaluate(() => {
    const secs = Array.from(document.querySelectorAll('#deck-sheet .tb-section:not(.tb-standalone)'));
    let best = null, h = 0;
    for (const s of secs) {
      const body = s.querySelector('.tb-section-body');
      if (!body) continue;
      const was = s.classList.contains('open');
      s.classList.add('open');
      const sh = body.scrollHeight;
      if (!was) s.classList.remove('open');
      if (sh > h) { h = sh; best = s.dataset.sec; }
    }
    return best;
  });
}

test('an open section scrolls inside the sheet; the sheet itself does not', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof NavAid !== 'undefined' && NavAid.deckSheetOpen);
  await page.locator('.deck-btn-menu').click();
  await expect.poll(() => page.evaluate(() => NavAid.deckSheetOpen())).toBe(true);

  const sec = await tallestSection(page);
  expect(sec).toBeTruthy();
  await page.locator(`#deck-sheet .tb-section[data-sec="${sec}"] .tb-section-head`).click();
  // The pilot pulls the sheet up to read a long section; cap engages once there is room for the
  // heads plus the body. Raise it to the tall detent and let the clamp recompute.
  await page.evaluate(() => {
    const s = document.getElementById('deck-sheet');
    s.style.transition = 'none';
    s.style.height = Math.round(window.innerHeight * 0.92) + 'px';
    if (typeof window.reclampToolbarSections === 'function') window.reclampToolbarSections();
  });
  await page.waitForTimeout(150);

  const r = await page.evaluate((s) => {
    const body = document.querySelector(`#deck-sheet .tb-section[data-sec="${s}"] .tb-section-body`);
    const sheetBody = document.querySelector('#deck-sheet .deck-sheet-body');
    const head = document.querySelector(`#deck-sheet .tb-section[data-sec="${s}"] .tb-section-head`);
    return {
      overflowY: getComputedStyle(body).overflowY,
      headSticky: getComputedStyle(head).position,
      capped: !!body.style.maxHeight,
      clientH: body.clientHeight,
      scrollH: body.scrollHeight,
      sheetClient: sheetBody.clientHeight,
    };
  }, sec);

  // The open body is a bounded scroll area of its own: capped, scrollable inside, and never longer
  // than the sheet -- so it can't push the other sections far down. Its head is sticky.
  expect(r.capped).toBe(true);
  expect(r.overflowY).toBe('auto');
  expect(r.scrollH).toBeGreaterThan(r.clientH + 1);           // more to scroll inside it
  expect(r.clientH).toBeLessThan(r.sheetClient);              // bounded within the sheet
  expect(r.headSticky).toBe('sticky');
});

// The sticky head paints a background so scrolled rows don't show through it; that background must
// match the sheet in BOTH themes. --navaid-ctrl-bg is white in both, so a sticky head that used it
// went white-on-light-text in dark mode (reported from the phone).
for (const theme of ['light', 'dark']) {
  test(`the sticky section head matches the sheet in ${theme} mode`, async ({ page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem('navaid.theme', t); } catch (e) {} }, theme);
    await page.goto('?lang=he&nogist');
    await page.waitForFunction(() => typeof NavAid !== 'undefined' && NavAid.deckSheetOpen);
    await page.locator('.deck-btn-menu').click();
    await page.waitForFunction(() => NavAid.deckSheetOpen());
    const r = await page.evaluate(() => {
      const head = document.querySelector('#deck-sheet .tb-section:not(.tb-standalone) .tb-section-head');
      const sheet = document.querySelector('#deck-sheet');
      const lum = (c) => { const m = c.match(/\d+/g).map(Number); return 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]; };
      return { headBg: getComputedStyle(head).backgroundColor, sheetBg: getComputedStyle(sheet).backgroundColor,
        headLum: lum(getComputedStyle(head).backgroundColor), textLum: lum(getComputedStyle(head).color) };
    });
    // The head background sits on the same side of mid-grey as the sheet's -- not a light head in a
    // dark sheet. And it contrasts with its own text (heads stay readable).
    const sheetDark = r.sheetBg.includes('22, 30, 38') || r.sheetBg.match(/\d+/g).map(Number).slice(0,3).every(v => v < 90);
    expect(r.headLum < 128).toBe(!!sheetDark);
    expect(Math.abs(r.headLum - r.textLum)).toBeGreaterThan(90);   // head readable
  });
}
