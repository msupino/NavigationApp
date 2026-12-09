// @ts-check
// Companion to android-back-single-listener: the exit dialog is only correct when nothing is open.
// Every window/panel must be caught by backButtonStep so one Back press closes it instead of
// falling through to "Close NavAid?". Guards against a new window added without a Back branch.
const { test, expect } = require('./_setup');
test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 900 } });

const windows = [
  ['a createDraggableModal window (route templates)', () => { const b = document.getElementById('route-templates'); if (b) b.click(); else window.showRouteTemplatesModal && window.showRouteTemplatesModal(); }],
  ['the saved-routes modal', () => { window.showRouteLibraryModal && window.showRouteLibraryModal(); }],
  ['the NOTAM modal', () => { window.showNotamModal && window.showNotamModal(); }],
  ['the simulator panel (hand-rolled, not .modal-back)', () => { const b = document.getElementById('sim-trigger'); if (b) b.click(); }],
  ['the footer More menu', () => { const b = document.querySelector('[aria-controls="footer-more-menu"]'); if (b) b.click(); }],
  ['the deck Menu sheet', () => { const b = document.querySelector('.deck-btn-menu'); if (b) b.click(); }],
  ['the quick Layers popover', () => { const b = document.getElementById('edit-col-layers'); if (b) b.click(); else window.toggleQuickLayers && window.toggleQuickLayers(); }],
];

for (const [name, open] of windows) {
  test(`Back closes ${name} instead of offering to quit`, async ({ page }) => {
    await page.addInitScript(() => { window.__navaidNoDisclaimer = true; });
    await page.goto('?lang=he&nogist');
    await page.waitForFunction(() => typeof window.backButtonStep === 'function');
    await page.evaluate(open);
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => {
      const openNow = () => !!document.querySelector('.modal-back')
        || !!document.getElementById('quick-layers')
        || (() => { const m = document.getElementById('footer-more-menu'); return m && !m.hidden; })()
        || (() => { const s = document.getElementById('sim-modal'); return s && !s.classList.contains('hidden'); })()
        || !!(window.NavAid && NavAid.deckSheetOpen && NavAid.deckSheetOpen());
      const before = openNow();
      const consumed = window.backButtonStep();
      return { before, consumed };
    });
    expect(r.before).toBe(true);     // the window actually opened
    expect(r.consumed).toBe(true);   // Back consumed it -- exit path not reached
  });
}
