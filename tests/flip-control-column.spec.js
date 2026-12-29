// @ts-check
// On a short screen (a Samsung flip in portrait, a landscape phone, split-screen) the bottom-right
// control column was a button too tall and wrapped: the audio-alerts (voice) button spilled into a
// second column LEFT of north-up (reported). It now stays a single right-edge column at flip
// heights, and a normal-height phone is untouched.
const { test, expect } = require('./_setup');

async function cols(w, h, browser) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__navaidNoDisclaimer = true; });
  await page.goto(process.env.BASE_URL + '?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && document.querySelector('.leaflet-bottom.leaflet-right'));
  const r = await page.evaluate(() => {
    if (typeof clearBootLoading === 'function') clearBootLoading();
    const bl = document.getElementById('boot-loading'); if (bl) bl.remove();
    // Production reality: ATC + assistant off via the gist.
    NavAid.tuningDefaults.featureAtcIlEmbed.value = false;
    if (NavAid.tuningDefaults.featureAssistant) NavAid.tuningDefaults.featureAssistant.value = false;
    document.querySelectorAll('.atc-fab-control, .assistant-fab-control').forEach(e => { e.style.display = 'none'; });
    draw();
    const v = document.querySelector('.voice-ctrl').getBoundingClientRect();
    const o = document.querySelector('.orient-ctrl').getBoundingClientRect();
    return { voiceLeft: Math.round(v.left), orientLeft: Math.round(o.left) };
  });
  await ctx.close();
  return r;
}

test('a flip-height screen keeps the controls in one column (voice not orphaned left of north-up)', async ({ browser }) => {
  for (const h of [580, 600, 640, 667]) {
    const r = await cols(360, h, browser);
    expect(r.voiceLeft, '360x' + h + ': voice and north-up share a column').toBe(r.orientLeft);
  }
});

test('a normal-height phone is untouched (one column, the usual spacing)', async ({ browser }) => {
  const r = await cols(390, 844, browser);
  expect(r.voiceLeft).toBe(r.orientLeft);
});

// Asked: "the left buttons scroll is great, do the same for the right side". Too short even for that, the
// column wrapped into a second one on a phone, and on a desktop ran off the top of the window.
for (const [name, viewport, phone, lang] of /** @type {Array<[string, any, boolean, string]>} */ ([
  ['a phone held sideways', { width: 844, height: 390 }, true, 'en'], ['a small phone', { width: 375, height: 553 }, true, 'he'],
  ['a short desktop window', { width: 1280, height: 400 }, false, 'en'], ['the same, in Hebrew, under the search card', { width: 1100, height: 480 }, false, 'he']])) {
  test.describe(name, () => {
    test.use({ viewport, hasTouch: phone, isMobile: phone });
    test('the right-hand column scrolls: every button is reached, the readouts stay beside it', async ({ page }) => {
      await page.goto(`?lang=${lang}&nogist`);
      await page.waitForFunction(() => document.querySelector('.right-col-scroll'));
      await page.evaluate(() => { document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting'); });
      await page.waitForTimeout(400);
      const hit = `(b) => { const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && b.contains(e); }`;
      // It opens at its top button.
      expect(await page.evaluate(`(${hit})(document.querySelector('.voice-ctrl button'))`)).toBe(true);
      const out = await page.evaluate(`[...document.querySelectorAll('.right-col-scroll button, .right-col-scroll .leaflet-control-zoom a, #rotate-dial')]
        .filter((b) => b.getClientRects().length).map((b) => { b.scrollIntoView({ block: 'nearest' }); return { id: b.id || b.className || b.title, on: (${hit})(b) }; })`);
      expect(out.length).toBeGreaterThan(6);
      expect(out.filter((b) => !b.on)).toEqual([]);
      const beside = await page.evaluate(() => {
        const col = document.querySelector('.right-col-scroll').getBoundingClientRect(), c = document.getElementById('coord-readout');
        const r = c.getBoundingClientRect();
        return { apart: !!c.closest('.map-readouts'), clear: r.right <= [...document.querySelectorAll('.right-col-scroll > *')].filter((x) => x.getClientRects().length)
          .reduce((m, x) => Math.min(m, x.getBoundingClientRect().left), 9999), onScreen: r.bottom <= innerHeight && r.left >= 0, col: col.width };
      });
      expect(beside).toMatchObject({ apart: true, clear: true, onScreen: true });
      expect(beside.col).toBeLessThan(80);
    });
    // Reported: "it jumps around up and down". Every turn of the wheel was answered by going back to the top.
    test('scrolled, it stays where it was left, while fixes and readouts keep coming', async ({ page }) => {
      await page.goto(`?lang=${lang}&nogist`);
      await page.waitForFunction(() => document.querySelector('.right-col-scroll'));
      await page.evaluate(() => { document.getElementById('boot-loading')?.remove(); document.documentElement.classList.remove('app-booting'); });
      await page.waitForTimeout(1500);
      const top = () => page.evaluate(() => Math.round(document.querySelector('.follow-ctrl').getBoundingClientRect().top));
      const start = await top();
      const at = await page.locator('.orient-ctrl').boundingBox();
      if (phone) await page.evaluate(() => { document.querySelector('.right-col-scroll').scrollTop += 1000; });
      else { await page.mouse.move((at ? at.x : 0) + 20, (at ? at.y : 0) + 20); await page.mouse.wheel(0, 1000); }
      await page.waitForTimeout(250);
      const left = await top();
      expect(left).toBeLessThan(start - 1);
      const seen = await page.evaluate(async () => {
        const out = [], c = document.querySelector('.right-col-scroll');
        for (let i = 0; i < 12; i++) {
          document.getElementById('coord-readout').textContent = 'N ' + i;
          c.appendChild(c.firstElementChild);                      // out of order, as a control that comes back
          orderMapControls(c);
          dispatchEvent(new Event('resize'));
          await new Promise((r) => setTimeout(r, 60));
          out.push(Math.round(document.querySelector('.follow-ctrl').getBoundingClientRect().top));
        }
        return [...new Set(out)];
      });
      expect(seen).toEqual([left]);
    });
    test('room again: one plain column, everything back in its corner', async ({ page }) => {
      await page.goto(`?lang=${lang}&nogist`);
      await page.waitForFunction(() => document.querySelector('.right-col-scroll'));
      await page.setViewportSize({ width: viewport.width, height: 900 });
      await page.waitForFunction(() => !document.querySelector('.right-col-scroll, .map-readouts'));
      expect(await page.evaluate(() => !!document.getElementById('coord-readout').closest('.leaflet-bottom.leaflet-right'))).toBe(true);
    });
  });
}

// From the code review of the scrolling column.
test('typing a position: the keyboard shortens the screen, and the typing goes on', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__navaidNoDisclaimer = true; });     // it can open late and take the focus
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof enterGotoEdit === 'function' && document.querySelector('.follow-ctrl'));
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => !!document.querySelector('.right-col-scroll'))).toBe(false);
  await page.evaluate(() => { enterGotoEdit(); document.querySelector('#coord-readout input').focus(); });
  await page.setViewportSize({ width: 390, height: 480 });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => [gotoEditing, document.activeElement.tagName])).toEqual([true, 'INPUT']);
  await page.evaluate(() => document.activeElement.blur());
  await page.waitForFunction(() => !gotoEditing && document.querySelector('.right-col-scroll'));
  await ctx.close();
});

test('beside a scrolling column the totals still make way for a readout that grows', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => document.querySelector('.map-readouts') && typeof liftRouteSummaryClearOfReadouts === 'function');
  await page.waitForTimeout(800);
  const n = await page.evaluate(async () => {
    const el = document.createElement('div');
    let seen = 0;
    const pill = document.getElementById('route-summary'), real = pill.getBoundingClientRect;
    pill.getBoundingClientRect = function () { seen++; return real.call(this); };
    pill.classList.remove('hidden'); pill.textContent = 'x';
    await new Promise((r) => setTimeout(r, 300));
    seen = 0;
    document.querySelector('.map-readouts').appendChild(el);
    await new Promise((r) => setTimeout(r, 300));
    return seen;
  });
  expect(n).toBeGreaterThan(0);
  await ctx.close();
});

test('Hebrew desktop: the column follows the search card as it grows and closes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => document.querySelector('.right-col-scroll'));
  await page.waitForTimeout(1200);
  const h = () => page.evaluate(() => parseInt(document.querySelector('.right-col-scroll').style.getPropertyValue('--right-col-h'), 10));
  const before = await h();
  await page.evaluate(() => { document.getElementById('search-overlay').style.minHeight = (document.getElementById('search-overlay').offsetHeight + 50) + 'px'; });
  await expect.poll(h).toBeLessThan(before - 30);
});
