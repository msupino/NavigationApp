// @ts-check
// The Israeli aircraft register (data.gov.il) in the app: what a 4X- call sign is, in the pilot's own
// aircraft and in the live-traffic panel.
const { test, expect } = require('./_setup');
const { readFileSync } = require('fs');
const { join } = require('path');
const doc = JSON.parse(readFileSync(join(__dirname, '../docs/data/aircraft-register.json'), 'utf8'));

const boot = async (page, lang = 'en') => {
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => window.NavAid && NavAid.aircraftRegister && typeof createAircraftProfile === 'function');
};
const plain = (s) => String(s || '').replace(/[⁦-⁩]/g, '');

test('the file: every entry whole, and an ICAO type only where the model is certain', () => {
  const all = Object.entries(doc.aircraft);
  expect(all.length).toBeGreaterThan(500);
  expect(doc.updated).toMatch(/^\d{4}-\d\d-\d\d$/);
  for (const [k, v] of all) {
    expect(k).toMatch(/^[A-Z]{3}$/);
    expect(v.length, k).toBe(5);
    expect(v[4], k).toMatch(/^[A-Z0-9]{0,4}$/);
  }
  expect(doc.aircraft.CDE).toEqual(['CESSNA', '172P', 1981, 1157, 'C172']);
  // Close relatives that are other types: none of them may pass for the plain one.
  const typeOf = (model) => (all.find(([, v]) => v[1] === model) || [0, [0, 0, 0, 0, 'absent']])[1][4];
  for (const m of ['R.182', 'T182T', 'PA-28R-180', 'PA-32R-300', 'DA 42 NG']) expect(typeOf(m), m).toBe('');
});

test('a registration in any spelling; nothing for a flight number or a foreign one', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const A = NavAid.aircraftRegister, out = [];
    for (const x of ['CDE', '4XCDE', '4x-cde', 'ELY315', 'N172SP', '', 'ZZZ']) { const e = await A.find(x); out.push(e ? A.text(e) : null); }
    return out;
  });
  expect(r.map((x) => x && plain(x))).toEqual([...Array(3).fill('CESSNA 172P · 1981 · 1,157 kg'), null, null, null, null]);
});

test('a new aircraft takes the type the register is sure of, and says what it is', async ({ page }) => {
  await boot(page);
  const name = async (cs) => {
    await page.evaluate(() => { const s = /** @type {HTMLSelectElement} */ (document.getElementById('ac-type'));
      const o = [...s.options].find((x) => /New aircraft/.test(x.textContent || '')); s.value = o ? o.value : ''; s.dispatchEvent(new Event('change')); });
    const box = page.locator('.modal-back input[type="text"], .follow-me-ask-modal input').last();
    await box.fill(cs); await box.press('Enter');
    await page.waitForFunction((c) => activeAircraftProfile() && activeAircraftProfile().name === c, cs);
    await page.waitForTimeout(150);
    return page.evaluate(() => { const l = document.getElementById('ac-register'); return { type: aircraft.type, line: l && !l.hidden ? l.textContent : '' }; });
  };
  await page.evaluate(() => { applyAircraftType('DA40'); });
  const a = await name('CDE');
  expect(a.type).toBe('C172');
  expect(plain(a.line)).toBe('Register: CESSNA 172P · 1981 · 1,157 kg');
  // On the register without a certain type: said, and the type in use stays.
  const odd = Object.entries(doc.aircraft).find(([, v]) => v[0] === 'TECNAM' && !v[4]);
  const b = await name(odd ? odd[0] : '');
  expect(b.type).toBe('C172');
  expect(b.line).toContain('TECNAM');
  // Not on it: nothing said.
  expect(await name('QQQ')).toEqual({ type: 'C172', line: '' });
});

test('a type the pilot already chose is not touched', async ({ page }) => {
  await boot(page);
  const t = await page.evaluate(async () => { applyAircraftType('DA40'); createAircraftProfile('CDE', 'DA40'); refreshSettingsAircraft();
    await NavAid.aircraftRegister.find('CDE'); return aircraft.type; });
  expect(t).toBe('DA40');
});

test('live traffic says what the aircraft is, by registration or call sign', async ({ page }) => {
  await boot(page, 'he');
  const rows = async (ac) => page.evaluate(async (a) => {
    window.trafficAircraft = [a]; state.selected = { type: 'traffic', hex: a.hex }; showInspector();
    await NavAid.aircraftRegister.load(); await new Promise((r) => setTimeout(r, 50));
    return document.getElementById('inspector').innerText;
  }, ac);
  const base = { hex: '738aaa', lat: 32.1, lon: 34.9, alt: 1400, gs: 97, track: 180, type: '', reg: '' };
  expect(plain(await rows({ ...base, flight: '4XCDE' }))).toMatch(/CESSNA 172P\s*\n\s*1981 · 1,157 ק״ג/);
  expect(await rows({ ...base, flight: 'ELY315' })).not.toContain('מרשם');
});

test('no network: the forms work as before', async ({ page }) => {
  await page.route('**/data/aircraft-register.json**', (r) => r.abort());
  await boot(page);
  expect(await page.evaluate(async () => [await NavAid.aircraftRegister.find('CDE'), createAircraftProfile('CDE', 'C152').type])).toEqual([null, 'C152']);
});

// Reported with a picture: on a narrow panel the line broke in the middle, "· REIMS CESSNA F.172P" over
// "1981 · 1,089 kg". Two lines of their own, each whole.
test('the register reads in two whole lines on a narrow panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'he');
  const r = await page.evaluate(async () => {
    await NavAid.aircraftRegister.load();
    window.trafficAircraft = [{ hex: '738bbb', flight: '4XDBR', lat: 32.1, lon: 34.9, alt: 5850, gs: 100, track: 131, type: 'C172', reg: '' }];
    state.selected = { type: 'traffic', hex: '738bbb' }; showInspector();
    const p = document.getElementById('inspector'); p.style.width = '275px';
    const l = [...p.querySelectorAll('.insp-line')].map((e) => ({ t: e.textContent, h: e.getClientRects().length, left: e.getBoundingClientRect().left }));
    return { l, inside: l.every((x) => x.left >= p.getBoundingClientRect().left) };
  });
  expect(r.l.map((x) => plain(x.t))).toEqual(['REIMS CESSNA F.172P', '1981 · 1,089 ק״ג']);
  expect(r.l.every((x) => x.h === 1)).toBe(true);
  expect(r.inside).toBe(true);
});

// Followed or not, whoever made it: the longest name in the register stays inside the panel.
for (const lang of ['he', 'en']) {
  test(`following an aircraft with a long maker name, ${lang}: nothing leaves the panel or touches its label`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, lang);
    const r = await page.evaluate(async () => {
      await NavAid.aircraftRegister.load();
      const out = [];
      for (const [flight, hex] of [['4XBEX', '738b01'], ['4XDBR', '738b02']]) {
        window.trafficAircraft = [{ hex, flight, lat: 32.1, lon: 34.9, alt: 1500, gs: 100, track: 131, type: 'S76', reg: '' }];
        state.selected = { type: 'traffic', hex }; showInspector();
        document.getElementById('insp-traffic-follow').click();
        const p = document.getElementById('inspector'); p.style.width = '275px';
        const row = p.querySelector('.insp-line').closest('.row'), box = p.getBoundingClientRect();
        const lab = row.querySelector('label').getBoundingClientRect();
        const text = [...row.querySelectorAll('.insp-line')].map((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); });
        out.push({ following: document.getElementById('insp-traffic-follow').getAttribute('aria-pressed'),
          inside: text.every((t) => t.left >= box.left && t.right <= box.right),
          // At the same edge as the other values: the row's, less its padding.
          edge: Math.max(...text.map((t) => document.documentElement.dir === 'rtl' ? t.left - row.getBoundingClientRect().left - parseFloat(getComputedStyle(row).paddingLeft) : row.getBoundingClientRect().right - t.right - parseFloat(getComputedStyle(row).paddingRight))),
          gap: Math.min(...text.map((t) => Math.max(t.left - lab.right, lab.left - t.right))) });
      }
      return out;
    });
    for (const x of r) { expect(x.following).toBe('true'); expect(x.inside).toBe(true); expect(x.gap).toBeGreaterThanOrEqual(8); expect(x.edge).toBeLessThan(2); }
  });
}
