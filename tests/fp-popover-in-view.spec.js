// @ts-check
// Reported with a phone screenshot: windows hid text on a phone with the system text size up.
// In the flight plan the VOR row was squeezed to 11 px under the fuel figures (a scroll
// container the plan's column could shrink), VOR 2 sat past the edge, and a popover opened low
// in the panel (ETD) ran past its bottom. Android scales text with the system font size; the
// spec does the same to every font in the plan.
const { test, expect } = require('./_setup');

async function openPlan(page, lang = 'he', zoom = 1.3) {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof syncLegs === 'function'
    && Array.isArray(airfields) && airfields.length && document.getElementById('deck-bar'));
  await page.evaluate(() => {
    document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting');
    const a = airfields.find(x => x.name === 'LLBS'), b = airfields.find(x => x.name === 'LLHZ');
    state.waypoints = [{ lat: a.lat, lng: a.lng, name: 'LLBS' }, { lat: 31.9, lng: 34.9, name: 'MID' },
      { lat: b.lat, lng: b.lng, name: 'LLHZ' }]; syncLegs(); draw();
  });
  await page.locator('#deck-bar [class*="plan"]').first().click();
  await page.locator('.modal-back.flight-plan').waitFor();
  await page.evaluate((k) => {
    const all = [...document.querySelectorAll('.modal-back.flight-plan *')];
    const fs = all.map(e => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => { e.style.fontSize = (fs[i] * k) + 'px'; });
  }, zoom);
}

for (const lang of ['he', 'en']) {
  test('the VOR row keeps its height and both pickers inside the panel (' + lang + ')', async ({ page }) => {
    await openPlan(page, lang);
    const g = await page.evaluate(() => {
      const row = document.querySelector('.fp-vor-row');
      const box = row.closest('.modal').getBoundingClientRect();
      const sels = [...row.querySelectorAll('select')].map(s => s.getBoundingClientRect());
      return { h: row.getBoundingClientRect().height, sh: row.scrollHeight,
        inside: sels.every(r => r.left >= box.left - 1 && r.right <= box.right + 1), n: sels.length };
    });
    expect(g.h).toBeGreaterThanOrEqual(g.sh - 1);       // not squeezed
    expect(g.n).toBe(2);
    expect(g.inside).toBe(true);                        // VOR 2 within the panel, no sideways scroll
  });

  test('the ETD popover opens fully in view (' + lang + ')', async ({ page }) => {
    await openPlan(page, lang);
    await page.locator('details.fp-when summary').click();
    const menu = page.locator('details.fp-when .fp-when-menu');
    await expect.poll(async () => page.evaluate(() => {
      const m = document.querySelector('details.fp-when .fp-when-menu').getBoundingClientRect();
      const b = document.querySelector('.modal-back.flight-plan .modal').getBoundingClientRect();
      return m.top >= b.top - 1 && m.bottom <= b.bottom + 1;
    })).toBe(true);
    await expect(menu.locator('#fp-eta-zulu')).toBeInViewport();
  });
}
