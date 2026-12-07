// @ts-check
// Regression coverage for the CVFR altitude-pair table direction columns.
const { test, expect } = require('./_setup');
const { stubGraph } = require('./_layerData');

const ALTITUDE_FIXTURE = {
  version: 1,
  source: 'altitude direction column fixture',
  segments: [
    {
      from: 'AAKKO',
      to: 'AHIUD',
      distanceNm: 4.3,
      inboundAltitude: null,
      outboundAltitude: 2000,
      oneWay: true,
    },
    {
      from: 'BAZRA',
      to: 'DEROR',
      distanceNm: 2.4,
      inboundAltitude: 800,
      outboundAltitude: 2000,
    },
  ],
};

async function installAltitudeFixture(page) {
  await stubGraph(page, { segments: ALTITUDE_FIXTURE.segments });
}

async function boot(page, lang) {
  await page.addInitScript(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('navaid.sec.charts', '1');
    } catch (e) {}
  });
  await page.goto('?lang=' + encodeURIComponent(lang));
  await page.waitForFunction(() => typeof showAltitudePairsModal === 'function');
}

async function cssSnapshot(locator) {
  return locator.evaluate(el => {
    const style = getComputedStyle(el);
    return {
      direction: style.direction,
      unicodeBidi: style.unicodeBidi,
    };
  });
}

test.describe('Altitude pair direction columns', () => {
  test('Hebrew table separates directions from altitude values', async ({ page }) => {
    await installAltitudeFixture(page);
    await boot(page, 'he');
    await page.locator('.tb-section[data-sec="settings"] .tb-section-head').click();   // the tables live in Settings
    await page.locator('.tb-section[data-sec="settings"] #alt-pairs').click();

    const heads = page.locator('.charts-alt-current-head th');
    await expect(heads.nth(0)).toHaveText('נתיב');
    await expect(heads.nth(1)).toHaveText('כיוון');
    await expect(heads.nth(2)).toHaveText('גובה');
    await expect(heads.nth(3)).toHaveText('כיוון');
    await expect(heads.nth(4)).toHaveText('גובה');
    await expect(heads.nth(5)).toHaveText('סוג');
    await expect(heads.nth(6)).toHaveText('מ״י');

    const directions = page.locator('.charts-alt-direction');
    await expect(directions.nth(0)).toHaveText('AAKKO → AHIUD');
    await expect(directions.nth(1)).toHaveText('AHIUD → AAKKO');
    const bidi = await cssSnapshot(directions.first());
    expect(bidi.direction).toBe('ltr');
    expect(bidi.unicodeBidi).toContain('isolate');
  });

  test('English table uses the same explicit direction layout', async ({ page }) => {
    await installAltitudeFixture(page);
    await boot(page, 'en');
    await page.locator('.tb-section[data-sec="settings"] .tb-section-head').click();   // the tables live in Settings
    await page.locator('.tb-section[data-sec="settings"] #alt-pairs').click();

    const heads = page.locator('.charts-alt-current-head th');
    await expect(heads.nth(0)).toHaveText('Pair');
    await expect(heads.nth(1)).toHaveText('Direction');
    await expect(heads.nth(2)).toHaveText('Altitude');
    await expect(heads.nth(3)).toHaveText('Direction');
    await expect(heads.nth(4)).toHaveText('Altitude');
    await expect(heads.nth(5)).toHaveText('Type');
    await expect(heads.nth(6)).toHaveText('NM');

    const directions = page.locator('.charts-alt-direction');
    await expect(directions.nth(0)).toHaveText('AAKKO → AHIUD');
    await expect(directions.nth(1)).toHaveText('AHIUD → AAKKO');
  });

  // The module loads in the second phase (index.html `later`), off the first chart's critical
  // path (speed-budget.spec.js). A pilot can open the table before it arrives: the table that
  // is already open still gets its columns.
  test('loads after the first chart, and still fixes a table opened before it', async ({ page }) => {
    // The source loader, not the served one: the deploy bundles each phase into one file.
    const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'docs', 'index.html'), 'utf8');
    const srcs = /var srcs = \[([\s\S]*?)\];/.exec(html)[1];
    const later = /var later = \[([\s\S]*?)\];/.exec(html)[1];
    expect(srcs).not.toContain('alt-pair-directions.js');
    expect(later).toContain('alt-pair-directions.js');
    // Deployed, the module arrives inside later.bundle.js and cannot be held back on its own.
    const served = await page.request.get('index.html').then(r => r.text());
    const servedLater = /var later = \[([\s\S]*?)\];/.exec(served);
    test.skip(!servedLater || !servedLater[1].includes('alt-pair-directions.js'), 'the deployed site bundles the second phase');

    let release;
    const held = new Promise(r => { release = r; });
    await page.route(/app\/alt-pair-directions\.js/, async (route) => { await held; await route.continue(); });
    await installAltitudeFixture(page);
    await page.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('navaid.sec.charts', '1'); } catch (e) {}
    });
    // The held script holds the load event too, so wait for the DOM only.
    await page.goto('?lang=en', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof showAltitudePairsModal === 'function');
    await page.evaluate(() => showAltitudePairsModal());
    await expect(page.locator('.charts-alt-table')).toBeVisible();
    expect(await page.locator('.charts-alt-direction').count()).toBe(0);
    release();
    await expect(page.locator('.charts-alt-direction').first()).toHaveText('AAKKO → AHIUD');
  });
});
