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
