// @ts-check
// NOTAMs published but not started, counted beside the ones in force: "(1)" at the airfield's
// badge on the map, "(2 +1)" in the menus, "View 2 (+1)" in the airfield inspector, and
// "2 (+1)" in the list's title.
const { test, expect } = require('./_setup');

const iso = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const N = (id, icao, from, to) => ({ id, icao, type: 'XX', start: iso(from), end: iso(to), geom: null, text: id + ' FUEL.' });
const FEED = () => [N('H1/26', 'LLHZ', -5, 500), N('H2/26', 'LLHZ', -5, 500), N('H3/26', 'LLHZ', 3, 500),
  N('B1/26', 'LLBG', 200, 500), N('A1/26', 'LLHA', -5, 500), N('A2/26', 'LLHA', -50, -5),
  N('I1/26', 'LLIB', -50, -5)];

async function boot(page, lang = 'en') {
  await page.route(/notam-data\/notam\.json/, r => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ generatedAt: iso(0), fir: 'LLLL', notams: FEED() }) }));
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => typeof comingNotams === 'function' && document.getElementById('notam-cb'));
  await page.evaluate(() => { const cb = document.getElementById('notam-cb'); if (!cb.checked) cb.click(); });
  await page.waitForFunction(() => Array.isArray(notams) && notams.length === 7);
  await page.evaluate(() => loadAirfields());
  await page.evaluate(() => { map.setView([32.1, 34.86], 11, { animate: false }); refreshNotamListBtn(); draw(); });
  // Taps land on the map only once the loading screen lets them through.
  await page.waitForFunction(() => { const b = document.getElementById('boot-loading'); return !b || getComputedStyle(b).pointerEvents === 'none'; });
}
// Every text the badges paint, by airfield position: [{ t, x, y }].
const painted = (page) => page.evaluate(() => {
  const said = [], f = octx.fillText;
  octx.fillText = function (t, x, y) { said.push({ t: String(t), x, y }); return f.apply(this, arguments); };
  try { drawNotamAirportMarkers(); } finally { octx.fillText = f; }
  const at = (c) => { const af = airfieldByIcao(c), p = proj({ lat: af.lat, lng: af.lng }); return p; };
  const near = (c) => { const p = at(c); return said.filter(s => Math.hypot(s.x - p.x, s.y - p.y) < 45).map(s => s.t); };
  return { LLHZ: near('LLHZ'), LLBG: near('LLBG'), LLHA: near('LLHA') };
});
const slide = (page, h) => page.evaluate((v) => {
  const el = document.getElementById('map-time-slider');
  el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, h);

test('map: (n) beside the badge, alone where nothing is in force, absent where none is to come', async ({ page }) => {
  await boot(page);
  expect(await painted(page)).toEqual({ LLHZ: ['2', '(1)'], LLBG: ['(1)'], LLHA: ['1'] });
  await slide(page, 6);                                   // past H3's start: it joins the badge
  expect((await painted(page)).LLHZ).toEqual(['3']);
});

// The label's centre on the screen, as painted.
const labelAt = (page, icao, has) => page.evaluate(([c, h]) => {
  const af = airfieldByIcao(c), l = notamComingLabel(proj({ lat: af.lat, lng: af.lng }), 1, h);
  const r = map.getContainer().getBoundingClientRect();
  return { x: r.left + l.x + l.w / 2, y: r.top + l.y };
}, [icao, has]);

test('map: a tap on (n) lists the field with those not started; the badge lists as before', async ({ page }) => {
  await boot(page);
  await page.waitForTimeout(300);
  let p = await labelAt(page, 'LLHZ', true);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#notam-show-all')).toBeChecked();
  await expect(page.locator('.notam-modal .notam-item')).toHaveCount(3);
  await page.keyboard.press('Escape');
  p = await labelAt(page, 'LLBG', false);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.notam-modal .notam-item')).toHaveCount(1);
  await expect(page.locator('.notam-modal .notam-item')).toContainText('B1/26');
  await page.keyboard.press('Escape');
  const b = await page.evaluate(() => { const af = airfieldByIcao('LLHZ'), q = proj({ lat: af.lat, lng: af.lng }), r = map.getContainer().getBoundingClientRect();
    return { x: r.left + q.x, y: r.top + q.y + tune('notamBadgeOffsetPx') + 3 }; });
  await page.mouse.click(b.x, b.y);
  await expect(page.locator('.notam-group:not(.notam-group-coming) .notam-item')).toHaveCount(2);
});

for (const lang of ['en', 'he']) {
  test(`menus, inspector and list title say how many are to come (${lang})`, async ({ page }) => {
    await boot(page, lang);
    for (const id of ['#notam-count', '#notam-list-count']) await expect(page.locator(id)).toHaveText(/\u2066\(3 \+2\)\u2069/);
    const open = (c) => page.evaluate((x) => { state.selected = { type: 'airfield', index: airfields.findIndex(a => a.name === x) }; showInspector(); }, c);
    const link = page.locator('#insp-body .insp-notam-link');
    await open('LLHZ');
    await expect(link).toHaveText(/2 \(\+1\)/);
    await slide(page, 6);
    await expect(link).toHaveText(/3$/);
    await slide(page, 0);
    await open('LLHA');
    await expect(link).toHaveText(/1$/);
    await open('LLIB');                                    // only an ended one: nothing to view
    await expect(link).toHaveCount(0);
    await open('LLBG');
    await expect(link).toHaveText(/0 \(\+1\)/);
    await link.click();                                    // nothing in force: straight to those to come
    await expect(page.locator('.notam-modal .notam-item')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.evaluate(() => showNotamModal(null, { filterIcao: 'LLHZ' }));
    const title = page.locator('.notam-modal h3');
    await expect(title).toContainText('2 (+1)');
    await expect(page.locator('.notam-filter-sel option:checked')).toContainText('(2 +1)');
    await page.locator('#notam-show-all').uncheck();       // the counts stay, the box goes
    await expect(title).toContainText('2 (+1)');
    await expect(page.locator('.notam-group')).toHaveCount(1);
  });
}

test('map: (n) opens a long list at the box of those to come', async ({ page }) => {
  await boot(page);
  await page.evaluate((more) => { notams = notams.concat(more); draw(); },
    [...Array(25)].map((_, i) => N('H' + (50 + i) + '/26', 'LLHZ', -5, 500)));
  const p = await labelAt(page, 'LLHZ', true);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.notam-group-coming .notam-item')).toBeInViewport();
});

test('with only upcoming ones the list button is not dimmed and opens them', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { notams = notams.filter(n => n.id === 'B1/26'); refreshNotamListBtn(); document.getElementById('notam-list-btn').onclick(); });
  await expect(page.locator('.notam-modal .notam-item')).toHaveCount(1);
  expect(await page.evaluate(() => document.getElementById('notam-list-btn').getAttribute('aria-disabled'))).not.toBe('true');
});

// Reported with a screenshot: a frequency NOTAM not in force yet, pressed in the airfield inspector,
// opened as "Active NOTAMs" with only its end time -- it read as already in force.
for (const [lang, active, coming] of [['en', 'Active NOTAMs', 'NOTAMs not yet active'], ['he', 'NOTAM פעילים', 'NOTAM שטרם נכנסו לתוקף']]) {
  test(`${lang}: one opened by itself says whether it is in force, and when it starts`, async ({ page }) => {
    await boot(page, lang);
    const look = (ids) => page.evaluate((ids) => {
      showNotamModal(ids.map(id => notams.find(n => n.id === id)));
      const m = document.querySelector('.notam-modal'), bare = (s) => s.replace(/[\u2066-\u2069]/g, '');
      return { title: bare(m.querySelector('h3').textContent), groups: [...m.querySelectorAll('.notam-group-title')].map(g => g.textContent),
        whens: [...m.querySelectorAll('.notam-item')].map(i => (i.querySelector('.notam-when') ? 'starts' : 'in force')),
        starts: [...m.querySelectorAll('.notam-when')].map(w => w.textContent) };
    }, ids);
    const [now, later] = await page.evaluate(() => [S.notamGroupNow, S.notamGroupComing]);

    const one = await look(['H3/26']);                    // not started
    expect(one.title.startsWith(coming + ' (')).toBe(true);
    expect(one.title).toMatch(/— 1( |$)/);
    expect(one.groups).toEqual([later + ' (1)']);
    expect(one.starts).toEqual([await page.evaluate(() => S.notamStartsAt(notamStamp(notams.find(n => n.id === 'H3/26').start)))]);

    const live = await look(['H1/26']);                   // in force: as it was
    expect(live.title.startsWith(active + ' (')).toBe(true);
    expect([live.groups, live.whens]).toEqual([[], ['in force']]);

    const both = await look(['H3/26', 'H1/26']);          // a press that covers both kinds
    expect(both.title.startsWith(active + ' (')).toBe(true);
    expect(both.title).toContain('1 (+1)');
    expect([both.groups, both.whens]).toEqual([[now + ' (1)', later + ' (1)'], ['in force', 'starts']]);
  });
}
