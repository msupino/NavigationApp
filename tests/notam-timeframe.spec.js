// @ts-check
// The NOTAM list showed only what is in force right now, which hides the one a pilot most
// wants to read: an aerodrome closure that starts in twenty minutes. Reported as "why this
// notam doesn't exist in navaid" for A0673/26 — it was in the feed, correctly parsed, and
// eleven minutes from starting. The list shows two boxes, in force and not yet in force, and a
// checkbox (on when the list opens) for the second.
const { test, expect } = require('./_setup');

const HOUR = 3600 * 1000;
async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof showNotamModal === 'function');
  await page.evaluate(([hour]) => {
    const now = Date.now();
    const iso = (t) => new Date(t).toISOString();
    window.notams = [
      { id: 'A0001/26', icao: 'LLBG', type: 'FALT', text: 'IN FORCE NOW',
        start: iso(now - hour), end: iso(now + hour), geom: null },
      { id: 'A0673/26', icao: 'LLBG', type: 'FALT', text: 'AD CLSD FOR LDG FLT, DUE LABOR DISPUTE.',
        start: iso(now + hour / 4), end: iso(now + 6 * hour), geom: null },
      { id: 'A0002/26', icao: 'LLHZ', type: 'FALT', text: 'ALREADY OVER',
        start: iso(now - 4 * hour), end: iso(now - hour), geom: null },
    ];
    showNotamModal();
  }, [HOUR]);
  await page.waitForSelector('.notam-list');
}

const ids = (page) => page.evaluate(() =>
  [...document.querySelectorAll('.notam-list .notam-item')].map(i => i.textContent).join('|'));

const groups = (page) => page.evaluate(() => [...document.querySelectorAll('.notam-list .notam-group')].map(g =>
  [g.querySelector('.notam-group-title').textContent, ...[...g.querySelectorAll('.notam-item')].map(i => i.textContent.match(/A\d{4}\/26/)[0])]));

test('the list opens with a box in force and a box not yet in force; ended ones are in neither', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#notam-show-all')).toBeChecked();
  expect(await groups(page)).toEqual([['Active (1)', 'A0001/26'], ['Not yet active (1)', 'A0673/26']]);
});

test('with nothing in force the first box says so', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { notams = notams.filter(n => n.id === 'A0673/26'); showNotamModal(); });
  expect(await groups(page)).toEqual([['Active (0)'], ['Not yet active (1)', 'A0673/26']]);
  await expect(page.locator('.notam-group .notam-empty')).toHaveText('No active NOTAMs.');
  await page.locator('.notam-find').fill('LABOR');       // a search shows only the box it matches in
  expect(await groups(page)).toEqual([['Not yet active (1)', 'A0673/26']]);
});

test('each box is sorted by itself', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const at = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    const n = (id, a, b) => ({ id, icao: 'LLBG', text: id, start: at(a), end: at(b), geom: null });
    notams = [n('A0009/26', 9, 20), n('A0004/26', -1, 20), n('A0008/26', 5, 30), n('A0003/26', -2, 9)];
    showNotamModal(null, { sortMode: 'start' });
  });
  expect(await groups(page)).toEqual([['Active (2)', 'A0003/26', 'A0004/26'], ['Not yet active (2)', 'A0008/26', 'A0009/26']]);
});

test('a NOTAM that is not in force says when it starts', async ({ page }) => {
  await boot(page);
  const badges = await page.evaluate(() =>
    [...document.querySelectorAll('.notam-list .notam-item')].map(i => ({
      id: (i.textContent.match(/A\d{4}\/26/) || [''])[0],
      when: (i.querySelector('.notam-when') || {}).textContent || '',
    })));
  const future = badges.find(b => b.id === 'A0673/26');
  const live = badges.find(b => b.id === 'A0001/26');
  expect(future.when).toMatch(/^from /);
  expect(live.when).toBe('');            // in force: no badge, nothing to explain
});

test('unchecking leaves only what is in force', async ({ page }) => {
  await boot(page);
  await page.uncheck('#notam-show-all');
  expect(await ids(page)).not.toContain('A0673/26');
});

// A single NOTAM opened from the map is neither list: it shows what was clicked.
test('a map-clicked NOTAM has no time-frame toggle', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof showNotamModal === 'function');
  await page.evaluate(() => showNotamModal([{ id: 'A9/26', icao: 'LLBG', text: 'ONE', start: null, end: null }]));
  await page.waitForSelector('.notam-list');
  expect(await page.locator('#notam-show-all').count()).toBe(0);
});
