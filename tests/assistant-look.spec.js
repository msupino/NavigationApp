// @ts-check
// The assistant follows the theme, draws its icons and names its fields.
const { test, expect } = require('./_setup');
const { enableAssistant } = require('./_assistant-on');

for (const [theme, ground] of [['dark', 'rgb(30, 40, 49)'], ['light', 'rgb(250, 252, 255)']]) {
  test(`assistant window in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((t) => { window.__navaidNoDisclaimer = true; localStorage.setItem('navaid.theme', t); }, theme);
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof draw === 'function');
    await enableAssistant(page);
    await expect(page.locator('.assistant-fab svg')).toHaveCount(1);
    await page.locator('.assistant-fab').click();
    await expect(page.locator('.assistant-panel')).toHaveCSS('background-color', ground);
    await expect(page.locator('.assistant-head svg')).toHaveCount(2);
    await expect(page.locator('.assistant-panel .assistant-send').last()).toHaveCSS('background-color', 'rgb(29, 111, 224)');
    const unnamed = await page.locator('.assistant-panel :is(input, select, textarea)').evaluateAll((f) => f.filter((e) => !e.getAttribute('aria-label')).length);
    expect(unnamed).toBe(0);
  });
}
