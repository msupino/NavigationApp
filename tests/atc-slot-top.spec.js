// @ts-check
// The ATC radio button's slot is reserved from first paint (no layout shift when the gist turns
// it on). With the feature off the slot was an empty 44 px gap under the ruler: on a phone in a
// browser (URL bar eating height) the column ran a button too tall and the audio-alerts (voice)
// button wrapped into a second column, left of north-up (reported with a screenshot). Asked:
// "remove the hidden atc button from the bottom of that line, hide it in top". The empty slot now
// sits at the top of the column, so it is the one that overflows, out of sight.
const { test, expect } = require('./_setup');

async function boot(browser, { w = 390, h = 700, atc = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  // The radio is offered in the apps only: the app shell says it is native.
  await page.addInitScript(() => { window.__navaidNoDisclaimer = true; window.Capacitor = { isNativePlatform: () => true, Plugins: {} }; });
  await page.goto(process.env.BASE_URL + '?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof window.refreshAtcRadioFeature === 'function'
    && document.querySelector('.leaflet-bottom.leaflet-right .atc-fab-control'));
  await page.evaluate((on) => {
    if (typeof clearBootLoading === 'function') clearBootLoading();
    const bl = document.getElementById('boot-loading'); if (bl) bl.remove();
    NavAid.tuningDefaults.featureAtcIlEmbed.value = on;
    window.refreshAtcRadioFeature();
    draw();
  }, atc);
  await page.waitForTimeout(100);
  return { ctx, page };
}

const geo = (page) => page.evaluate(() => {
  const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
  return { voice: box('.voice-ctrl'), orient: box('.orient-ctrl'), measure: box('.measure-ctrl'), atc: box('.atc-fab-control'),
    wrapped: getComputedStyle(document.documentElement).getPropertyValue('--navaid-map-ctrl-wrapped').trim() };
});

test('ATC off: its empty slot goes to the top, and voice stays in the column above north-up', async ({ browser }) => {
  for (const h of [640, 700, 760]) {
    const { ctx, page } = await boot(browser, { h });
    const g = await geo(page);
    expect(g.voice.left, '390x' + h + ': voice shares the column with north-up').toBe(g.orient.left);
    expect(g.voice.bottom, '390x' + h + ': voice above north-up').toBeLessThanOrEqual(g.orient.top);
    // The empty slot is no longer between the ruler and what sits below it.
    expect(g.atc.top < g.measure.top || g.atc.left !== g.measure.left, '390x' + h + ': empty slot not under the ruler').toBe(true);
    expect(g.wrapped, '390x' + h + ': an empty slot alone does not count as a second column').toBe('');
    await ctx.close();
  }
});

test('ATC on: the button sits at the top of the column, above voice (so turning it on does not push the others up)', async ({ browser }) => {
  const { ctx, page } = await boot(browser, { h: 844, atc: true });
  const g = await geo(page);
  // Same column as the rest...
  expect(g.atc.left).toBe(g.voice.left);
  // ...and at the very top: above the voice button, which heads the rest of the column.
  expect(g.atc.bottom).toBeLessThanOrEqual(g.voice.top);
  await ctx.close();
});
