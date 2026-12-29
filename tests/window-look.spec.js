// @ts-check
// One look for the windows: the same title and button sizes, the main button last, nothing
// drawn by the browser itself, nothing outside its window.
const { test, expect } = require('./_setup');

async function open(page, code, { dark = true } = {}) {
  await page.addInitScript((theme) => {
    window.__navaidNoDisclaimer = true;
    localStorage.setItem('navaid.theme', theme);
  }, dark ? 'dark' : 'light');
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof showExportModal === 'function');
  await page.evaluate((c) => { (0, eval)('(() => {' + c + '})()'); }, code);
  await page.locator('.modal:visible').last().waitFor();
}
const top = (page) => page.locator('.modal:visible').last();

test('the share link field stays inside its window', async ({ page }) => {
  await open(page, `showCopyText('Share link', 'https://navaid.supino.org/?r=abc')`);
  const box = await top(page).boundingBox();
  const area = await page.locator('.copy-text-area').boundingBox();
  expect(area.x).toBeGreaterThanOrEqual(box.x);
  expect(area.x + area.width).toBeLessThanOrEqual(box.x + box.width);
});

test('Export: Cancel first, the one filled button last, no yellow slider', async ({ page }) => {
  await open(page, 'showExportModal()');
  const row = top(page).locator('.modal-btns').last().locator('button');
  await expect(row.first()).toHaveClass(/modal-cancel/);
  const bg = await row.evaluateAll((bs) => bs.map((b) => getComputedStyle(b).backgroundColor));
  expect(bg.filter((c) => c === 'rgb(29, 111, 224)')).toHaveLength(1);
  expect(bg[bg.length - 1]).toBe('rgb(29, 111, 224)');
  const accents = await top(page).locator('input[type=range]').evaluateAll((r) => r.map((e) => getComputedStyle(e).accentColor));
  expect(accents.length).toBeGreaterThan(0);
  expect(accents).not.toContain('rgb(255, 217, 102)');
});

for (const dark of [true, false]) {
  test(`no window button is the browser's own (${dark ? 'dark' : 'light'})`, async ({ page }) => {
    for (const code of ['showStorageModal()', 'showMemoryModal()', `showParkingContactModal('Parking', 'Call.', '03-1234567')`]) {
      await open(page, code, { dark });
      const raw = await top(page).locator('button').evaluateAll((bs) => bs
        .filter((b) => /outset/.test(getComputedStyle(b).borderStyle)).map((b) => b.className || b.textContent));
      expect(raw, code).toEqual([]);
    }
  });
}

test('titles share one size, larger than the buttons', async ({ page }) => {
  for (const code of ['showExportModal()', `document.getElementById('sim-modal').classList.remove('hidden')`, 'showStorageModal()']) {
    await open(page, code);
    const size = await top(page).locator('.modal-title, .sim-modal-title').first().evaluate((e) => getComputedStyle(e).fontSize);
    expect(size, code).toBe('17px');
  }
});

test('an empty NOTAM list shrinks to its sentence', async ({ page }) => {
  await open(page, 'notams = []; showNotamModal()');
  expect((await top(page).boundingBox()).height).toBeLessThan(320);
});

test('a question keeps its "?" at the end in the other language\'s window', async ({ page }) => {
  await open(page, `askYesNo('Clear', 'Remove it?', 'Clear', 'Keep')`);
  expect(await page.locator('.follow-me-ask-text').evaluate((e) => getComputedStyle(e).unicodeBidi)).toBe('plaintext');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const [name, code, input] of [
    ['Freq table', 'showFreqTableModal()', '.charts-freq-input'],
    ['Alt pairs', 'showAltitudePairsModal()', '.charts-alt-input'],
  ]) {
    test(`${name}: the value being edited is on screen without scrolling sideways`, async ({ page }) => {
      await open(page, code);
      const field = page.locator(input).first();
      await field.waitFor();
      // Against the table's own scroller, which is what clips it.
      const wrap = page.locator('.charts-freq-table-wrap, .charts-alt-table-wrap').first();
      const box = await wrap.boundingBox();
      const f = await field.boundingBox();
      expect(f.x).toBeGreaterThanOrEqual(box.x);
      expect(f.x + f.width).toBeLessThanOrEqual(box.x + box.width);
      // And the last row can be scrolled fully into the window.
      const last = wrap.locator('tbody tr').last();
      await last.scrollIntoViewIfNeeded();
      const [l, m] = [await last.boundingBox(), await top(page).boundingBox()];
      expect(l.y + l.height).toBeLessThanOrEqual(m.y + m.height + 1);
    });
  }
  test('flight plan form fields are a full tap', async ({ page }) => {
    await open(page, `state.waypoints=[{lat:32.18,lng:34.83,name:'LLHZ'},{lat:32.78,lng:35.04,name:'LLHA'}];syncLegs();showFplDialog()`);
    const small = await top(page).locator('.fpl-row :is(input:not([type=checkbox]), select):visible')
      .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.id || e.className));
    expect(small).toEqual([]);
  });
});

test('dark windows and the panel are navy, and a section heading is not a yellow tag', async ({ page }) => {
  await open(page, `state.waypoints=[{lat:32.1806,lng:34.8347,name:'LLHZ'}];syncLegs();showStorageModal();state.selected={type:'wp',index:0};showInspector()`);
  const got = await page.evaluate(() => {
    const rgb = (el) => getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number);
    return { modal: rgb([...document.querySelectorAll('.modal')].filter((e) => e.getClientRects().length).pop()),
      panel: rgb(document.getElementById('inspector')),
      tag: getComputedStyle(document.querySelector('#insp-body .insp-section-badge')).backgroundColor };
  });
  for (const c of [got.modal, got.panel]) expect(c[2]).toBeGreaterThan(c[0]);   // blue over red
  expect(got.tag).toBe('rgba(0, 0, 0, 0)');
});

// Fields used to come in eight grounds and five corners, one set per window.
for (const dark of [true, false]) {
  test(`fields share one ground and one corner (${dark ? 'dark' : 'light'})`, async ({ page }) => {
    test.setTimeout(60000);          // six page loads
    const seen = new Set();
    for (const code of ['showFplDialog()', 'showNotamModal()', `askText('NavAid', '', 'x', 'OK')`, 'openPilotSettings()',
      'showChartsModal()', `document.getElementById('sim-modal').classList.remove('hidden')`]) {
      await open(page, code, { dark });
      const got = await top(page).locator('input:visible:not([type=checkbox]):not([type=radio]):not([type=range]), select:visible')
        .evaluateAll((f) => f.filter((e) => e.isConnected).map((e) => { const s = getComputedStyle(e); return s.backgroundColor + ' ' + s.borderTopLeftRadius; }));
      expect(got.length, code).toBeGreaterThan(0);
      got.forEach((g) => seen.add(g));
    }
    expect([...seen]).toEqual([dark ? 'rgb(34, 45, 55) 6px' : 'rgb(255, 255, 255) 6px']);
  });
}

test('comm failure while the GPS searches: styled buttons, the main one last', async ({ page }) => {
  await page.addInitScript(() => { navigator.geolocation.watchPosition = () => 1; navigator.geolocation.getCurrentPosition = () => {}; });
  await open(page, `document.getElementById('commfail-btn').click()`);
  const row = page.locator('.commfail-actions button');
  await expect(row).toHaveCount(2);
  await expect(row.last()).toHaveClass(/commfail-use-centre/);
  expect(await row.evaluateAll((b) => b.map((e) => getComputedStyle(e).borderTopStyle))).not.toContain('outset');
  await expect(row.last()).toHaveCSS('background-color', 'rgb(29, 111, 224)');
});

test('the correction window ends with its main button', async ({ page }) => {
  await open(page, `NavAid.corrections._items.set('x', { code: 'A-B', name: 'A', was: 800, now: 1000, unit: 'ft', live: null }); NavAid.corrections.open()`);
  await expect(top(page).locator('.modal-btns button').last()).toHaveClass(/corrections-send/);
});

test.describe('phone title', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the SIGMET title is clear of the Raw button', async ({ page }) => {
    await open(page, `showMetList('sigmet', [{ id: '1', raw: 'LLLL SIGMET 1 VALID 290600/291000 LLBD- SEV TURB' }])`);
    const [t, b] = await top(page).evaluate((m) => {
      const r = document.createRange(); r.selectNodeContents(m.querySelector('h3, .modal-title'));
      return [r.getBoundingClientRect().right, m.querySelector('.notam-raw-toggle').getBoundingClientRect().left];
    });
    expect(t).toBeLessThanOrEqual(b);
  });
});

test('a wrong speed in Route templates still shows red', async ({ page }) => {
  await open(page, 'showRouteTemplatesModal()');
  const speed = top(page).locator('.route-template-row input[type="number"]');
  await speed.fill('0');
  await top(page).getByRole('button', { name: 'Build route' }).click();
  await expect(speed).toHaveAttribute('aria-invalid', 'true');
  await expect(speed).toHaveCSS('background-color', 'rgba(231, 76, 60, 0.12)');
});

test('every frequency field in the table says which frequency it is', async ({ page }) => {
  await open(page, 'showFreqTableModal()');
  const names = await top(page).locator('.charts-freq-input').evaluateAll((f) => f.map((e) => e.getAttribute('aria-label')));
  expect(names.length).toBeGreaterThan(20);
  expect(new Set(names).size).toBe(names.length);
});
