// @ts-check
// The inspector: rows in cards, actions as tiles, on a phone and on the desktop (style.css, "The inspector (asked").
const { test, expect } = require('./_setup');

async function openWaypoint(page, w, h, zoom) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof loadNavWaypoints === 'function' && typeof showInspector === 'function' && typeof applyInspZoom === 'function');
  await page.evaluate(async (z) => {
    await loadNavWaypoints();
    state.waypoints = ['BAZRA', 'DEROR'].map(n => navWP.find(p => p.name === n)).map(p => ({ lat: p.lat, lng: p.lng, name: p.name }));
    syncLegs(); state.selected = { type: 'wp', index: 0 }; showInspector();
    if (z) applyInspZoom(z);
  }, zoom);
}

test('phone: every action keeps the 44px touch size, and the eight take two rows', async ({ page }) => {
  await openWaypoint(page, 390, 844);
  const r = await page.evaluate(() => [...document.querySelectorAll('#insp-body .insp-actions > .insp-btn')]
    .map(b => b.getBoundingClientRect()).map(b => ({ w: b.width, h: b.height, y: Math.round(b.top) })));
  expect(r).toHaveLength(8);
  for (const b of r) { expect(b.w).toBeGreaterThanOrEqual(44); expect(b.h).toBeGreaterThanOrEqual(44); }
  expect(new Set(r.map(b => b.y)).size).toBe(2);
});

test('phone: at twice the text size nothing runs off the side, and the actions do not cover the details', async ({ page }) => {
  await openWaypoint(page, 390, 844, 2);
  const r = await page.evaluate(() => {
    const b = document.getElementById('insp-body');
    return { over: b.scrollWidth - b.clientWidth, pos: getComputedStyle(b.querySelector('.insp-actions')).position };
  });
  expect(r.over).toBeLessThanOrEqual(1);
  expect(r.pos).toBe('static');
});

// Asked: "get desktop also modern look", "match mobile".
test('desktop: the same tiles, two rows of four, and nothing off the side at either text size', async ({ page }) => {
  await openWaypoint(page, 1280, 800);
  const look = () => page.evaluate(() => {
    const b = document.getElementById('insp-body'), t = [...b.querySelectorAll('.insp-actions > .insp-btn')];
    return { dir: getComputedStyle(t[0]).flexDirection, rows: new Set(t.map(x => Math.round(x.getBoundingClientRect().top))).size,
      over: b.scrollWidth - b.clientWidth, cut: t.filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.textContent) };
  });
  expect(await look()).toEqual({ dir: 'column', rows: 2, over: 0, cut: [] });
  await page.evaluate(() => applyInspZoom(2));
  expect((await look()).over).toBeLessThanOrEqual(1);
});

// Reported with a screenshot: in a panel dragged narrow three tiles fitted, and VOR 2 dropped alone
// under VOR 1. Four stay four across or two and two, so the pair keeps together.
for (const lang of ['en', 'he']) {
  test(`${lang}: at every width the VOR's four sit 4 or 2 + 2, and a leg's never leave one alone but Delete`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('?lang=' + lang + '&nogist');
    await page.waitForFunction(() => typeof loadVors === 'function' && typeof showInspector === 'function');
    const rows = (deck) => page.evaluate(async (deck) => {
      await loadVors();
      document.body.classList.toggle('deck-on', deck);
      state.waypoints = [{ lat: 32, lng: 34.9, name: 'A' }, { lat: 32.3, lng: 34.9, name: 'B' }]; syncLegs();
      const p = document.getElementById('inspector'), out = { vor: new Set(), leg: new Set() };
      for (const [k, sel] of [['vor', { type: 'vor', index: 0 }], ['leg', { type: 'leg', index: 0 }]]) {
        state.selected = sel; showInspector();
        for (let w = 220; w <= 460; w += 6) {
          p.style.width = w + 'px'; p.style.maxWidth = 'none';
          const by = {};
          for (const b of p.querySelectorAll('.insp-actions > .insp-btn')) { const y = Math.round(b.getBoundingClientRect().top); by[y] = (by[y] || 0) + 1; }
          out[k].add(Object.values(by).join('+'));
        }
      }
      return { vor: [...out.vor].sort(), leg: [...out.leg].sort() };
    }, deck);
    for (const deck of [false, true]) expect(await rows(deck), 'deck ' + deck).toEqual({ vor: ['2+2', '4'], leg: ['2+2+1', '4+1'] });
  });
}
