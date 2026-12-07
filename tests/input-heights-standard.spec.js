// @ts-check
// One deck form-input height across the app's windows: 40 px, the Aircraft / Pilot settings
// standard. The inspector, parking, route-template and language selects were 44 px; unified so
// the form fields match (reported: the Pilot window's taller inputs "looked bad"). Tap-target
// buttons (search-close, template-swap, parking-check) and sliders keep 44 px.
const { test, expect } = require('./_setup');

test('deck: the form-input windows all use the 40 px standard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });   // satisfies the mobile media queries
  await page.addInitScript(() => { window.__navaidNoDisclaimer = true; });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function');
  const heights = await page.evaluate(() => {
    const mk = (html) => { const d = document.createElement('div'); d.innerHTML = html; const el = d.firstElementChild;
      document.body.appendChild(d); const mh = parseInt(getComputedStyle(el.querySelector('[data-probe]') || el).minHeight, 10); d.remove(); return mh; };
    const live = (el) => el ? parseInt(getComputedStyle(el).minHeight, 10) : null;
    return {
      lang: live(document.getElementById('lang-select')),
      disclaimer: mk('<select class="disclaimer-lang-select" data-probe></select>'),
      inspectorSelect: mk('<div id="inspector"><select data-probe></select></div>'),
      parking: mk('<div class="parking-row"><select data-probe></select></div>'),
      routeTemplate: mk('<div class="route-template-row"><input data-probe></div>'),
    };
  });
  for (const [k, v] of Object.entries(heights)) expect(v, k).toBe(40);
});
