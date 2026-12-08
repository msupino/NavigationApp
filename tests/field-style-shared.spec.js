// @ts-check
// Every text-like form field shares one look (reported: "look and feel should be consistent").
// The Pilot window used to keep the browser's native field; it now resolves to the same field
// tokens as the rest of the app, in both themes.
const { test, expect } = require('./_setup');

async function pilotField(page, theme) {
  await page.addInitScript(() => { window.__navaidNoDisclaimer = true; });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof window.openPilotSettings === 'function');
  await page.evaluate((t) => {
    const b = document.getElementById('boot-loading'); if (b) b.remove();
    document.body.classList.toggle('theme-light', t === 'light');
    document.body.classList.toggle('theme-dark', t === 'dark');
    window.openPilotSettings();
  }, theme);
  await page.waitForSelector('.pilot-settings-modal');
  return page.evaluate(() => {
    const read = (el) => { const c = getComputedStyle(el); return { bg: c.backgroundColor, border: c.borderTopColor, radius: c.borderTopLeftRadius }; };
    return { text: read(document.getElementById('pilot-pic')), select: read(document.getElementById('pilot-licenceType')) };
  });
}

test('dark: pilot fields take the shared field bg, and the select matches the text input', async ({ page }) => {
  const f = await pilotField(page, 'dark');
  expect(f.text.bg).toBe('rgb(47, 43, 43)');        // --nf-bg dark (#2f2b2b): the shared base, not native
  expect(f.text.radius).toBe('4px');
  // The select used to be a different native grey; it now matches the text input exactly.
  expect(f.select.bg).toBe(f.text.bg);
  expect(f.select.border).toBe(f.text.border);
});

test('light: pilot fields take the shared light field bg, select matches text', async ({ page }) => {
  const f = await pilotField(page, 'light');
  expect(f.text.bg).toBe('rgb(255, 255, 255)');     // --nf-bg light (#fff)
  expect(f.select.bg).toBe(f.text.bg);
  expect(f.select.border).toBe(f.text.border);
});
