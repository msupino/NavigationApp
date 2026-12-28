// @ts-check
// Chapter A-17 of the domestic AIP, update 2/26 (26 Nov 2026): the areas closed, restricted or
// dangerous to domestic flights. NavAid had only the AIP's part of them, 37 of 93.
const { test, expect } = require('./_setup');
const { readFileSync } = require('fs');
const { join } = require('path');

const doc = JSON.parse(readFileSync(join(__dirname, '../docs/data/airspace.json'), 'utf8'));
const by = Object.fromEntries(doc.areas.map((a) => [a.id, a]));
const boot = async (page, lang = 'en') => {
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => typeof loadAirspace === 'function' && typeof routeCheckFindings === 'function' && window.map);
  await page.evaluate(() => loadAirspace());
};

test('every area of the update is there, with both names and its heights', () => {
  const n = (k) => doc.areas.filter((a) => a.kind === k).length;
  expect([n('prohibited'), n('restricted'), n('danger')]).toEqual([46, 26, 21]);
  for (const a of doc.areas.filter((x) => x.source.startsWith('A-17'))) {
    expect(a.source).toContain('2/26');
    expect(a.name, a.id).toMatch(/^[ -~]+$/);
    expect(a.nameHe, a.id).toContain(a.id);
    expect(a.upperFt === null || a.upperFt > a.lowerFt || a.id === 'LLD42', a.id).toBe(true);
    expect(a.ring.length, a.id).toBeGreaterThan(2);
  }
  expect(by.LLP11.upperFt).toBeNull();            // the text governs: closed at any height
  expect(by.LLD42.upperFt).toBe(-530);            // the Dead Sea: below sea level
  expect([by.LLD41.lowerFt, by.LLD41.upperFt]).toEqual([2000, 8000]);
});

// Four places where the published table itself is wrong; the sizes are those of the areas drawn
// on the chapter's map and, where it has them, of AIP ENR 5.1.
test('the misprinted areas come out whole', () => {
  for (const [id, nm2] of /** @type {Array<[string, number]>} */ ([['LLP12', 17.7], ['LLP16', 10.4], ['LLP41', 0.7], ['LLP42', 0.9],
    ['LLP172', 354], ['LLP173', 321], ['LLR801', 174.6], ['LLR803', 54.6], ['LLR31', 9.3]])) {
    expect(Math.abs(by[id].areaNm2 - nm2) / nm2, id + ' ' + by[id].areaNm2).toBeLessThan(0.05);
  }
});

const check = (page, alt) => page.evaluate((a) => routeCheckFindings({
  waypoints: [{ lat: 31.70, lng: 34.70, name: 'A' }, { lat: 32.0272, lng: 35.2128, name: 'B' }],
  legs: [{ inboundAltitude: a }], legTimesH: [0.3], departAtMs: 0, notams: [], airspace: window.airspace, contains: airspaceContains,
}).findings.filter((f) => f.kind === 'airspace').map((f) => f.name + ' ' + f.severity), alt);

test('a long leg through a small circle is caught, and only at its heights', async ({ page }) => {
  await boot(page);
  // Mishmar Ayalon: half a kilometre in radius, midway on a leg of 32 NM
  // (between two of the 24 points a leg used to be tried at).
  expect(await check(page, 800)).toContain('Mishmar Ayalon (LLP10) stop');
  expect((await check(page, 1200)).join()).not.toContain('LLP10');
});

test('a danger area warns, and does not stop; the balloon area is for balloons', async ({ page }) => {
  await boot(page);
  const through = (id) => page.evaluate((i) => {
    const a = window.airspace.find((x) => x.id === i), la = a.ring.map((p) => p[0]), ln = a.ring.map((p) => p[1]);
    const lat = (Math.min(...la) + Math.max(...la)) / 2;
    const r = routeCheckFindings({ waypoints: [{ lat, lng: Math.min(...ln) - 0.05, name: 'A' }, { lat, lng: Math.max(...ln) + 0.05, name: 'B' }],
      legs: [{ inboundAltitude: a.lowerFt + 300 }], legTimesH: [0.1], departAtMs: 0, notams: [], airspace: [a], contains: airspaceContains });
    return r.findings.map((f) => f.severity);
  }, id);
  expect(await through('LLD51')).toEqual(['warn']);
  expect(await through('LLR31')).toEqual([]);
  expect(await through('LLP33')).toEqual(['stop']);
});

for (const [lang, title, kind] of [['en', 'Tzippori (LLD51)', 'Danger — hazardous activity'], ['he', 'ציפורי (LLD51)', 'מסוכן — פעילות מסכנת טיסה']]) {
  test(`the panel of a danger area, ${lang}`, async ({ page }) => {
    await boot(page, lang);
    await page.evaluate(() => { state.selected = { type: 'airspace', index: window.airspace.findIndex((a) => a.id === 'LLD51') }; showInspector(); });
    expect(await page.evaluate(() => Array.from(document.querySelectorAll('#inspector input')).map((i) => /** @type {HTMLInputElement} */ (i).value))).toContain(title);
    await expect(page.locator('#inspector')).toContainText(kind);
    await expect(page.locator('#inspector')).toContainText('4500');
  });
}
