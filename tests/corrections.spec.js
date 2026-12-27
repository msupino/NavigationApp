// @ts-check
// A published altitude or frequency changed: the app offers to email the correction to NavAid. The pilot's own
// mail app sends it, or nothing does.
const { test, expect } = require('./_setup');

async function boot(page, lang = 'en') {
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => window.NavAid && NavAid.corrections && Array.isArray(window.airfields) && airfields.length && typeof loadLegAltitudes === 'function');
  await page.evaluate(async () => {
    await loadLegAltitudes(); await loadNavWaypoints(); await loadCommChange();
    NavAid.corrections._settleMs = 50; window.__mail = []; NavAid.corrections._go = (u) => window.__mail.push(u);
    state.waypoints = ['NITZA', 'HODYA'].map((n) => { const w = navWP.find((x) => x.name === n); return { lat: w.lat, lng: w.lng, name: n }; });
    state.legs = []; syncLegs(); applyLegAltitudesToRoute();
  });
}
const items = (page) => page.evaluate(() => [...NavAid.corrections._items.values()].map((x) => [x.code, x.was, x.now]));
const offer = (page) => page.locator('.toast-action');

test('an altitude typed on a leg is offered once the typing stops, and mailed with old and new', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { let old = state.legs[0].inboundAltitude; for (const v of [1, 18, 180, 1800]) { state.legs[0].inboundAltitude = v; propagateAlt(0, 'inboundAltitude', v, old); old = v; } });
  expect(await items(page)).toEqual([['NITZA-HODYA', 1500, 1800]]);
  await expect(offer(page)).toHaveCount(1);
  await offer(page).click();
  await expect(page.locator('.corrections-list')).toContainText('1800 ft');
  await page.locator('.corrections-send').click();
  const u = new URL((await page.evaluate(() => window.__mail))[0]);
  expect(u.protocol + u.pathname).toBe('mailto:navaid@supino.org');
  expect(u.searchParams.get('subject')).toBe('NavAid correction: NITZA-HODYA');
  expect(u.searchParams.get('body')).toContain('1800 ft [published: 1500 ft]');
  await expect(page.locator('.corrections-note')).toContainText('navaid@supino.org');
});

test('the way back is its own direction; a value put back is no correction', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { NavAid.corrections._settleMs = 1500; });      // time to put it back, on a busy machine too
  const set = (v) => page.evaluate((n) => { const old = state.legs[0].outboundAltitude; state.legs[0].outboundAltitude = n; propagateAlt(0, 'outboundAltitude', n, old); }, v);
  await set(2400);
  expect(await items(page)).toEqual([['HODYA-NITZA', 2000, 2400]]);
  await set(2000);
  expect(await items(page)).toEqual([]);
  await page.waitForTimeout(1800);
  await expect(offer(page)).toHaveCount(0);
});

test('frequencies: a unit\'s, an airfield\'s own and a VOR\'s; one mail for all; a reset takes it back', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    if (vors === null) await loadVors();
    commApplyCallSignFreqOverride('EILAT', '119.55');
    setAirfieldFreqOverride('LLHZ|clearance|0', '121.95');
    setVorFreqOverride('NAT', '113.95');
  });
  expect(await items(page)).toEqual([['EILAT', '119.00', '119.55'], ['LLHZ clearance', '121.70', '121.95'], ['NAT', expect.stringMatching(/^112\.4/), '113.95']]);
  await expect(offer(page)).toHaveCount(1);
  expect(decodeURIComponent(await page.evaluate(() => NavAid.corrections._mailUrl()))).toContain('121.95 MHz');
  await page.evaluate(() => { commResetCallSignFreqOverride('EILAT'); setAirfieldFreqOverride('LLHZ|clearance|0', ''); setVorFreqOverride('NAT', ''); });
  expect(await items(page)).toEqual([]);
});

test('a leg the chart has no altitude for, or a position on the map: nothing is offered', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { NavAid.corrections.altitude('NITZA', 'LLHA', 5000); });
  expect(await items(page)).toEqual([]);
  await page.evaluate(() => { gpsLiveOn = true; NavAid.corrections.altitude('NITZA', 'HODYA', 5000); });
  await page.waitForTimeout(250);
  await expect(offer(page)).toHaveCount(0);
});

test('"Don\'t offer this" is kept, and Settings turns it on again; Hebrew', async ({ page }) => {
  await boot(page, 'he');
  await page.evaluate(() => NavAid.corrections.altitude('NITZA', 'HODYA', 1800));
  await offer(page).click();
  await expect(page.locator('.corrections-modal')).toContainText('שליחת תיקון');
  const box = await page.locator('.corrections-modal').boundingBox();
  expect(box && box.width).toBeLessThanOrEqual(462);
  await page.locator('.corrections-off').click();
  expect(await page.evaluate(() => [localStorage.getItem('navaid.correctionsOff'), document.getElementById('corrections-cb').checked])).toEqual(['1', false]);
  await page.evaluate(() => NavAid.corrections.altitude('HODYA', 'NITZA', 1800));
  await page.waitForTimeout(250);
  await expect(offer(page)).toHaveCount(0);
  await page.evaluate(() => document.getElementById('corrections-cb').click());
  await page.evaluate(() => NavAid.corrections.altitude('HODYA', 'NITZA', 1900));
  await expect(offer(page)).toHaveCount(1);
});
