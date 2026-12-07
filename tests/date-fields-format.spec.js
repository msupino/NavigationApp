// @ts-check
// Asked: "check all date fields follow settings". A native <input type=date> writes its value in
// the browser's own form (mm/dd/yyyy on an English Chrome), whatever Settings > Date format says.
// Every date field now shows its value the app's way; short day-and-month stamps follow too.
const { test, expect } = require('./_setup');

async function boot(page, fmt) {
  await page.addInitScript((fmt) => {
    try {
      localStorage.clear();
      localStorage.setItem('navaid.tourSeen', '1');
      localStorage.setItem('navaid.dateFormat', fmt);
      for (const sec of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings']) localStorage.setItem('navaid.sec.' + sec, '1');
    } catch (e) {}
    window.__navaidNoDisclaimer = true;
  }, fmt);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof showFlightPlan === 'function' && typeof showFplXcForm === 'function'
    && typeof showParkingRequestModal === 'function' && typeof airfieldByIcao === 'function' && airfieldByIcao('LLHZ'));
}
const shownFor = (page, sel) => page.locator(sel).locator('xpath=..').locator('.date-field-shown');

test('the departure date in the nav log', async ({ page }) => {
  await boot(page, 'dmy');
  await page.evaluate(() => {
    etdWrite('2027-03-14', '10:00');
    for (const n of ['LLHZ', 'LLHA']) { const a = airfieldByIcao(n); state.waypoints.push({ lat: a.lat, lng: a.lng, name: n }); }
    syncLegs(); showFlightPlan();
  });
  await expect(shownFor(page, '#fp-etd-date')).toHaveText('14/03/2027');
  await page.locator('#fp-etd-date').evaluate(el => { el.value = '2027-04-02'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect(shownFor(page, '#fp-etd-date')).toHaveText('02/04/2027');
});

test('the parking request\'s "until" date', async ({ page }) => {
  await boot(page, 'mdy');
  await page.evaluate(() => showParkingRequestModal({ dep: 'LLBG', dest: 'LLHZ', dof: '260902' },
    airfieldParkingRule('LLHZ'), { depTimeLocal: '08:15' }));
  const input = page.locator('.parking-when input[type="date"]');
  await expect(shownFor(page, '.parking-when input[type="date"]')).toHaveText('MM/DD/YYYY');
  await input.evaluate(el => { el.value = '2027-03-14'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(shownFor(page, '.parking-when input[type="date"]')).toHaveText('03/14/2027');
});

test('the cross-country form\'s date', async ({ page }) => {
  await boot(page, 'ymd');
  await page.evaluate(() => {
    for (const n of ['LLHZ', 'LLHA']) { const a = airfieldByIcao(n); state.waypoints.push({ lat: a.lat, lng: a.lng, name: n }); }
    syncLegs(); showFplXcForm({ dateLocal: '2027-03-14', timeLocal: '09:20' });
  });
  await expect(shownFor(page, '#xc-date')).toHaveText('2027-03-14');
});

test('short day-and-month stamps follow the setting', async ({ page }) => {
  await boot(page, 'mdy');
  const r = await page.evaluate(() => ({
    wx: wxHhmmZ(Date.UTC(2026, 8, 3, 5, 24)),
    dm: fmtDayMonth(9, 3),
  }));
  expect(r.wx).toBe('09/03 05:24Z');
  expect(r.dm).toBe('09/03');
  await page.evaluate(() => localStorage.setItem('navaid.dateFormat', 'dmy'));
  expect(await page.evaluate(() => wxHhmmZ(Date.UTC(2026, 8, 3, 5, 24)))).toBe('03/09 05:24Z');
});

test('the browser\'s own text is hidden until a key is typed, then back on blur', async ({ page }) => {
  await boot(page, 'dmy');
  await page.evaluate(() => { document.body.classList.add('theme-light'); showParkingRequestModal({ dep: 'LLBG', dest: 'LLHZ', dof: '260902' },
    airfieldParkingRule('LLHZ'), { depTimeLocal: '08:15' }); });
  const input = page.locator('.parking-when input[type="date"]');
  await input.focus();
  const native = () => input.evaluate(el => getComputedStyle(el).webkitTextFillColor);
  const shownVis = () => input.evaluate(el => getComputedStyle(el.parentElement.querySelector('.date-field-shown')).visibility);
  expect(await native()).toBe('rgba(0, 0, 0, 0)');
  expect(await shownVis()).toBe('visible');
  await page.keyboard.press('ArrowUp');
  expect(await native()).not.toBe('rgba(0, 0, 0, 0)');
  expect(await shownVis()).toBe('hidden');
  await input.evaluate(el => el.blur());
  expect(await shownVis()).toBe('visible');
});
