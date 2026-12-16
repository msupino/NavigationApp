// @ts-check
// Phone Menu sheet: an open section shows every row; the sheet (not the section) scrolls, and
// opening a section brings its head to the top of the sheet.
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

test('an open section shows all its rows (no inner scroll); the sheet scrolls it to the top', async ({ page }) => {
  // Asked: "expanding a menu should show all it's items, not scroll to see them". The earlier
  // inner scroll area (a capped body) also let flex shrink its rows, so a slider ran under its
  // label in the phone sheet ("check sliders in mobile mode").
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof NavAid !== 'undefined' && NavAid.deckSheetOpen);
  await page.locator('.deck-btn-menu').click();
  await expect.poll(() => page.evaluate(() => NavAid.deckSheetOpen())).toBe(true);

  const sec = await tallestSection(page);
  expect(sec).toBeTruthy();
  await page.locator(`#deck-sheet .tb-section[data-sec="${sec}"] .tb-section-head`).click();
  await page.evaluate(() => {
    const s = document.getElementById('deck-sheet');
    s.style.transition = 'none';
    s.style.height = Math.round(window.innerHeight * 0.92) + 'px';
    if (typeof window.reclampToolbarSections === 'function') window.reclampToolbarSections();
  });
  await page.waitForTimeout(400);

  const r = await page.evaluate((s) => {
    const body = document.querySelector(`#deck-sheet .tb-section[data-sec="${s}"] .tb-section-body`);
    const sheetBody = document.querySelector('#deck-sheet .deck-sheet-body');
    const head = document.querySelector(`#deck-sheet .tb-section[data-sec="${s}"] .tb-section-head`);
    // No row overlaps the next one: each row's top is at or below the previous row's bottom.
    const rows = [...body.children].filter(e => e.offsetParent && e.getBoundingClientRect().height > 0);
    let overlaps = 0;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].getBoundingClientRect().top < rows[i - 1].getBoundingClientRect().bottom - 1) overlaps++;
    }
    return {
      capped: !!body.style.maxHeight,
      overflowY: getComputedStyle(body).overflowY,
      clientH: body.clientHeight, scrollH: body.scrollHeight,
      headTop: Math.round(head.getBoundingClientRect().top - sheetBody.getBoundingClientRect().top),
      sheetScrolled: sheetBody.scrollTop > 0 || head.getBoundingClientRect().top - sheetBody.getBoundingClientRect().top < 4,
      overlaps,
      headSticky: getComputedStyle(head).position,
    };
  }, sec);

  expect(r.capped).toBe(false);
  expect(r.overflowY).not.toBe('auto');
  expect(r.scrollH).toBeLessThanOrEqual(r.clientH + 1);       // every row shown, nothing to scroll inside
  expect(r.overlaps).toBe(0);
  expect(r.headTop).toBeLessThan(4);                           // the opened section starts at the top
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
