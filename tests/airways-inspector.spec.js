// @ts-check
// Tapping an airway segment opens its AIP row: track each way, distance, the band it may be
// flown in, flight levels, who controls it, and its conditions. Where the AIP prints no
// minimum en-route altitude, the panel says so in words -- never "0 ft", never a blank.
const { test, expect } = require('./_setup');

async function boot(page, lang = 'en') {
  await page.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof loadAirways === 'function');
  await page.evaluate(async () => {
    const cb = document.getElementById('airways-cb');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    await loadAirways();
  });
}

const segIndex = (page, route, from, to) => page.evaluate(([r, f, t]) =>
  airways.segments.findIndex(s => s.route === r && s.from === f && s.to === t), [route, from, to]);

// Open the inspector on one segment and read it back as { title, rows, text }.
const open = (page, index) => page.evaluate((i) => {
  state.selected = { type: 'airway', index: i };
  showInspector();
  const rows = {};
  for (const r of document.querySelectorAll('#insp-body .row')) {
    const l = r.querySelector('label'), v = r.querySelector('.val');
    if (l && v) rows[l.textContent.trim()] = v.textContent.trim();
  }
  return { title: document.getElementById('insp-title').value, rows,
    text: document.getElementById('insp-body').textContent };
}, index);

test('a tap on J10 NAT–ADLOD opens that segment', async ({ page }) => {
  await boot(page);
  const at = await page.evaluate(() => {
    const s = airways.segments.find(x => x.route === 'J10' && x.from === 'NAT' && x.to === 'ADLOD');
    const a = airways.points[s.from], b = airways.points[s.to];
    // a quarter of the way along: clear of the midpoint label and of the end points
    const m = { lat: a.lat + (b.lat - a.lat) * 0.25, lng: a.lng + (b.lng - a.lng) * 0.25 };
    map.setView([m.lat, m.lng], 10, { animate: false });
    draw();
    const p = map.latLngToContainerPoint([m.lat, m.lng]);
    const r = map.getContainer().getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  });
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('#insp-title')).toHaveValue('J10 NAT–ADLOD');
  const body = await page.locator('#insp-body').textContent();
  for (const want of ['138°', '318°', '24.2', '6000', 'FL370', 'odd', 'even']) expect(body).toContain(want);
});

test('H11 says one way, and only its own track', async ({ page }) => {
  await boot(page);
  const out = await open(page, await segIndex(page, 'H11', 'NAT', 'DAFNA'));
  expect(out.text).toContain('One way');
  expect(out.text).toContain('284°');
  expect(out.text).not.toContain('104°');
});

test('no printed MEA reads "not published"', async ({ page }) => {
  await boot(page);
  const i = await page.evaluate(() => airways.segments.findIndex(s => s.mea === null));
  expect(i).toBeGreaterThanOrEqual(0);
  const out = await open(page, i);
  expect(out.rows['Minimum en-route altitude']).toBe('not published');
  expect(out.text).not.toMatch(/\b0 ft\b/);
});

test('an airway under a hidden layer is not tappable', async ({ page }) => {
  await boot(page);
  const hits = await page.evaluate(() => {
    const s = airways.segments.find(x => x.route === 'J10' && x.from === 'NAT');
    const a = airways.points[s.from], b = airways.points[s.to];
    const m = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
    map.setView([m.lat, m.lng], 10, { animate: false });
    const on = airwaysAtLatLng(m).length;
    window.showAirways = false;
    return { on, off: airwaysAtLatLng(m).length };
  });
  expect(hits.on).toBeGreaterThan(0);
  expect(hits.off).toBe(0);
});

test('in Hebrew the numbers stay left-to-right', async ({ page }) => {
  await boot(page, 'he');
  const out = await open(page, await segIndex(page, 'J10', 'NAT', 'ADLOD'));
  const limits = Object.values(out.rows).find(v => v.includes('FL370'));
  expect(limits).toBeTruthy();
  expect(limits).toContain('⁨');
  expect(limits).toContain('⁩');
});

test('a selected segment comes back after a reload', async ({ page }) => {
  // No localStorage.clear() init script here: it would run again on the reload.
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof loadAirways === 'function');
  await page.evaluate(async () => {
    const cb = document.getElementById('airways-cb');
    if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
    await loadAirways();
    const i = airways.segments.findIndex(s => s.route === 'J10' && s.from === 'NAT' && s.to === 'ADLOD');
    state.selected = { type: 'airway', index: i };
    showInspector();
    persistInspectorSelection();
  });
  await page.reload();
  await expect(page.locator('#insp-title')).toHaveValue('J10 NAT–ADLOD', { timeout: 10000 });
});

test('in Hebrew a printed condition stays one left-to-right run', async ({ page }) => {
  await boot(page, 'he');
  const out = await open(page, await segIndex(page, 'J10', 'NAT', 'ADLOD'));
  const row = Object.values(out.rows).find(v => v.includes('Only By ATC'));
  expect(row).toMatch(/⁨[^⁩]*Only By ATC[^⁨]*⁩/);
});

// Hebrew lays the canvas out right to left, which turned "5000–FL370" into "FL370–5000" on the
// map. Airway designators and limits are Latin runs: they are drawn left to right in both.
test('airway labels on the map are drawn left to right in Hebrew too', async ({ page }) => {
  await boot(page, 'he');
  const dirs = await page.evaluate(() => {
    map.setView([32.3, 34.3], 10, { animate: false });
    const seen = [];
    const real = octx.fillText;
    octx.fillText = function (t, x, y) { if (/FL\d|^[A-Z]\d+$/.test(String(t))) seen.push(octx.direction); return real.call(this, t, x, y); };
    try { draw(); } finally { octx.fillText = real; }
    return seen;
  });
  expect(dirs.length).toBeGreaterThan(10);
  expect([...new Set(dirs)]).toEqual(['ltr']);
});

// On the desktop the panel is narrow: a long value ("AIP ENR 3.1 · AIRAC AMDT 001/2025",
// "KONFO → VOLFO 149° · Flight levels odd") ran into its label. Every row keeps a clear gap.
for (const lang of ['en', 'he']) {
  test(`desktop: no airway row's value touches its label (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, lang);
    await open(page, await segIndex(page, 'L609', 'KONFO', 'VOLFO'));
    const gaps = await page.evaluate(() => [...document.querySelectorAll('#insp-body .row')].map(r => {
      const l = r.querySelector('label'), v = r.querySelector('.val');
      if (!l || !v) return null;
      const a = l.getBoundingClientRect(), b = v.getBoundingClientRect();
      const rtl = getComputedStyle(r).direction === 'rtl';
      return { label: l.textContent, gap: Math.round(rtl ? a.left - b.right : b.left - a.right), vertical: b.top >= a.bottom };
    }).filter(Boolean));
    expect(gaps.length).toBeGreaterThan(8);
    for (const g of gaps) expect(g.vertical || g.gap >= 6, JSON.stringify(g)).toBe(true);
  });
}
