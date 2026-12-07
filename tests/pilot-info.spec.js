// @ts-check
// Pilot info (asked: "pilot info settings, license number, expiration date, medical certificate
// date etc", checked "when filing a plan", warned "before flight" and "when opening app, notify
// of near expirations or expired already"). Settings -> Pilot holds the dates; the checks
// never block, and a blank date is never checked.
const { test, expect } = require('./_setup');

const iso = (days) => {
  const d = new Date(); d.setDate(d.getDate() + days);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

async function boot(page, { lang = 'en', pilot = {}, keep = false } = {}) {
  await page.addInitScript(({ pilot, keep }) => {
    try {
      if (!keep || !sessionStorage.getItem('booted')) {
        localStorage.clear();
        localStorage.setItem('navaid.tourSeen', '1');
        for (const [k, v] of Object.entries(pilot)) localStorage.setItem(k.startsWith('navaid.') ? k : 'navaid.pilot.' + k, String(v));
        sessionStorage.setItem('booted', '1');
      }
    } catch (e) {}
    window.__navaidNoDisclaimer = true;
  }, { pilot, keep });
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof draw === 'function' && typeof window.pilotDocStatus === 'function');
}
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('#toast-stack .toast')].map(t => t.textContent));

test('status: expired, soon (valid through its day), ok, and blanks skipped', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: '2027-03-14', medicalClass: '2', ratingUntil: '2027-04-24', elpUntil: '' } });
  const st = await page.evaluate(() => ({
    after: pilotDocStatus('2027-03-15'),
    same: pilotDocStatus('2027-03-14'),
  }));
  const by = (l, k) => l.find(x => x.item === k);
  expect(by(st.after, 'medical').state).toBe('expired');
  expect(by(st.same, 'medical').state).toBe('soon');
  expect(by(st.same, 'rating').state).toBe('ok');          // 41 days ahead
  expect(by(st.after, 'rating').state).toBe('ok');          // 40 days ahead
  expect(await page.evaluate(() => pilotDocStatus('2027-03-25').find(x => x.item === 'rating').state)).toBe('soon'); // 30 days
  expect(by(st.after, 'elp')).toBeUndefined();
  expect(by(st.after, 'licence')).toBeUndefined();
  expect(by(st.after, 'medical').label).toContain('2');
});

test('the pilot keys sync through Drive; the notice marker stays on the device', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => typeof window.collectSyncableSettings === 'function');
  const got = await page.evaluate(() => {
    for (const f of PILOT_FIELDS) localStorage.setItem('navaid.pilot.' + f, 'x');
    localStorage.setItem('navaid.pilot.notifiedOn', 'x');
    if (typeof setSettingsSyncEnabled === 'function') setSettingsSyncEnabled(true);
    return Object.keys(collectSyncableSettings());
  });
  for (const f of ['licenceType', 'ratingNight', 'ratingIr', 'ratingMe', 'ratingUntil', 'medicalClass', 'medicalUntil', 'elpLevel', 'elpUntil', 'licenceUntil']) {
    expect(got, f).toContain('navaid.pilot.' + f);
  }
  expect(got).not.toContain('navaid.pilot.notifiedOn');
});

test('Settings -> Pilot: shows the flight-plan name, saves a medical date', async ({ page }) => {
  await boot(page, { pilot: { 'navaid.fpl.pic': 'A PILOT', 'navaid.fpl.license': '12345' } });
  await page.evaluate(() => document.getElementById('pilot-settings').click());
  const m = page.locator('.pilot-settings-modal');
  await expect(m).toBeVisible();
  await expect(m.locator('#pilot-pic')).toHaveValue('A PILOT');
  await expect(m.locator('#pilot-license')).toHaveValue('12345');
  await m.locator('#pilot-medicalUntil').fill('2030-01-31');
  await m.locator('#pilot-medicalUntil').dispatchEvent('change');
  expect(await page.evaluate(() => localStorage.getItem('navaid.pilot.medicalUntil'))).toBe('2030-01-31');
  await m.locator('#pilot-pic').fill('B PILOT');
  await m.locator('#pilot-pic').dispatchEvent('change');
  expect(await page.evaluate(() => localStorage.getItem('navaid.fpl.pic'))).toBe('B PILOT');
});

test('Hebrew: the window speaks Hebrew', async ({ page }) => {
  await boot(page, { lang: 'he' });
  await page.evaluate(() => document.getElementById('pilot-settings').click());
  const title = await page.locator('.pilot-settings-modal').textContent();
  expect(title).toMatch(/[֐-׿]/);
  expect(await page.locator('#pilot-settings').textContent()).toMatch(/[֐-׿]/);
});

test('app open: an expired medical is announced once a day, a new item again', async ({ page }) => {
  await boot(page, { keep: true, pilot: { medicalUntil: iso(-2), medicalClass: '2' } });
  await expect.poll(() => toasts(page)).toEqual(expect.arrayContaining([expect.stringMatching(/Medical.*expired/)]));
  await page.reload();
  await page.waitForFunction(() => typeof window.pilotDocStatus === 'function');
  await page.waitForTimeout(400);
  expect((await toasts(page)).some(t => /Medical/.test(t))).toBe(false);
  await page.evaluate((d) => localStorage.setItem('navaid.pilot.ratingUntil', d), iso(5));
  await page.reload();
  await page.waitForFunction(() => typeof window.pilotDocStatus === 'function');
  await expect.poll(() => toasts(page)).toEqual(expect.arrayContaining([expect.stringMatching(/Rating/)]));
});

test('app open: nothing near expiry, nothing said; a tap on the notice opens Pilot', async ({ page }) => {
  await boot(page, { pilot: { medicalUntil: iso(200) } });
  await page.waitForTimeout(400);
  expect((await toasts(page)).some(t => /Medical/.test(t))).toBe(false);
  await boot(page, { pilot: { medicalUntil: iso(3) } });
  const t = page.locator('#toast-stack .toast', { hasText: 'Medical' });
  await expect(t).toBeVisible();
  await t.click();
  await expect(page.locator('.pilot-settings-modal')).toBeVisible();
});
