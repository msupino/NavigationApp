// @ts-check
// Reported (screenshot, desktop, Hebrew): the traffic panel opened with its header -- the title, the
// zoom buttons, the close button -- under the top menu bar. A panel must never sit over (or under)
// the app's menus: its top is held below the menu bar on restore, on drag, on every open, and when
// the window is resized.
const { test, expect } = require('./_setup');

test.use({ viewport: { width: 1280, height: 800 } });

async function boot(page, lang, savedPos) {
  await page.addInitScript(([pos]) => {
    try {
      if (sessionStorage.getItem('__icm') !== '1') {
        for (const k of Object.keys(localStorage)) if (/inspPos/.test(k)) localStorage.removeItem(k);
        if (pos) localStorage.setItem('__icm_pos', JSON.stringify(pos));
        sessionStorage.setItem('__icm', '1');
      }
    } catch (e) { /* */ }
  }, [savedPos || null]);
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof showInspector === 'function' && typeof navLangPosKey === 'function'
    && document.documentElement.classList.contains('menubar'));
  if (savedPos) {
    await page.evaluate(() => {
      localStorage.setItem(navLangPosKey('navaid.inspPos'), localStorage.getItem('__icm_pos'));
    });
    await page.reload();
    await page.waitForFunction(() => typeof showInspector === 'function' && document.documentElement.classList.contains('menubar'));
  }
  await page.evaluate(() => {
    state.waypoints = [{ name: 'A', lat: 32.3, lng: 34.95 }, { name: 'B', lat: 32.5, lng: 35.1 }];
    syncLegs(); draw();
    state.selected = { type: 'wp', index: 0 }; showInspector();
  });
}

const gap = (page) => page.evaluate(() => {
  const bar = document.getElementById('toolbar').getBoundingClientRect();
  const insp = document.getElementById('inspector').getBoundingClientRect();
  return { barBottom: Math.round(bar.bottom), inspTop: Math.round(insp.top) };
});

for (const lang of ['en', 'he']) {
  test(`${lang}: a saved position at the very top opens below the menu bar`, async ({ page }) => {
    await boot(page, lang, { x: 300, y: 0 });
    const g = await gap(page);
    expect(g.inspTop).toBeGreaterThanOrEqual(g.barBottom);
  });

  test(`${lang}: dragging the panel up stops below the menu bar`, async ({ page }) => {
    await boot(page, lang);
    const h = await page.locator('#insp-header').boundingBox();
    if (!h) throw new Error('no header');
    await page.mouse.move(h.x + 40, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + 60, h.y - 200, { steps: 8 });
    await page.mouse.move(h.x + 60, 2, { steps: 4 });
    await page.mouse.up();
    const g = await gap(page);
    expect(g.inspTop).toBeGreaterThanOrEqual(g.barBottom);
    // ...and that is where it reopens.
    await page.evaluate(() => { closeInspectorIfOpen(); state.selected = { type: 'wp', index: 1 }; showInspector(); });
    const g2 = await gap(page);
    expect(g2.inspTop).toBeGreaterThanOrEqual(g2.barBottom);
  });
}

test('a panel placed under the menu bar by code is moved clear when it opens', async ({ page }) => {
  await boot(page, 'en');
  await page.evaluate(() => {
    const insp = document.getElementById('inspector');
    insp.style.top = '0px';
    closeInspectorIfOpen(); state.selected = { type: 'wp', index: 1 }; showInspector();
  });
  const g = await gap(page);
  expect(g.inspTop).toBeGreaterThanOrEqual(g.barBottom);
});

// "Same for all popups": every panel that can be moved -- the flight plan and the other dialogs
// that share makeModalDraggable, the simulator panel -- stops below the menu bar too.
test('the flight plan, restored at the very top, opens below the menu bar', async ({ page }) => {
  await boot(page, 'en');
  await page.evaluate(() => {
    localStorage.setItem(navLangPosKey('navaid.fpPos'), JSON.stringify({ x: 200, y: 0 }));
    closeInspectorIfOpen(); showFlightPlan();
  });
  await page.locator('.modal-back.flight-plan .modal').first().waitFor();
  const g = await page.evaluate(() => ({
    barBottom: Math.round(document.getElementById('toolbar').getBoundingClientRect().bottom),
    top: Math.round(document.querySelector('.modal-back.flight-plan .modal').getBoundingClientRect().top),
  }));
  expect(g.top).toBeGreaterThanOrEqual(g.barBottom);
});

test('dragging the simulator panel up stops below the menu bar', async ({ page }) => {
  await boot(page, 'en');
  await page.evaluate(() => { closeInspectorIfOpen(); document.getElementById('sim-modal').classList.remove('hidden'); });
  const title = page.locator('#sim-modal .sim-modal-title');
  await title.waitFor();
  const h = await title.boundingBox();
  if (!h) throw new Error('no title');
  await page.mouse.move(h.x + 20, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + 30, 2, { steps: 10 });
  await page.mouse.up();
  // Released above the panel (it stopped below the menu bar): the end of a drag, so it stays open.
  await expect(page.locator('#sim-modal')).not.toHaveClass(/hidden/);
  const g = await page.evaluate(() => ({
    barBottom: Math.round(document.getElementById('toolbar').getBoundingClientRect().bottom),
    top: Math.round(document.querySelector('#sim-modal .modal').getBoundingClientRect().top),
  }));
  expect(g.top).toBeGreaterThanOrEqual(g.barBottom);
});

test('dragging the flight plan up stops below the menu bar, and the release does not close it', async ({ page }) => {
  await boot(page, 'en');
  await page.evaluate(() => { closeInspectorIfOpen(); showFlightPlan(); });
  const box = page.locator('.modal-back.flight-plan .modal').first();
  await box.waitFor();
  const handle = await page.evaluate(() => {
    const b = document.querySelector('.modal-back.flight-plan .modal');
    const t = b.querySelector('.modal-title, h2, h3, .fp-title') || b;
    const r = t.getBoundingClientRect();
    return { x: r.left + 30, y: r.top + 8 };
  });
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 10, 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.modal-back.flight-plan')).toHaveCount(1);
  const g = await page.evaluate(() => ({
    barBottom: Math.round(document.getElementById('toolbar').getBoundingClientRect().bottom),
    top: Math.round(document.querySelector('.modal-back.flight-plan .modal').getBoundingClientRect().top),
  }));
  expect(g.top).toBeGreaterThanOrEqual(g.barBottom);
});
