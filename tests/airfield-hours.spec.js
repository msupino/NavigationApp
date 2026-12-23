// @ts-check
// Published operating hours in the airfield panel (airfield-hours.js, data/airfield-hours.json).
// The verdict says "within / outside published hours" only when the AIP's rules decide it;
// twilight either side of a daytime-only field, a day the AIP's "holiday" may or may not mean,
// and the evening after Yom Kippur get no verdict at all.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const HOURS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'data', 'airfield-hours.json'), 'utf8'));
const AIRFIELDS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'data', 'airfields.json'), 'utf8')).airfields;

async function boot(page, lang, when) {
  if (when) await page.clock.setFixedTime(new Date(when));
  await page.goto('?lang=' + (lang || 'en') + '&nogist');
  await page.waitForFunction(() => !!(window.NavAid && NavAid.airfieldHours) && !!window.airfields);
  await page.evaluate(() => NavAid.airfieldHours.load());
}

async function open(page, icao) {
  await page.evaluate((name) => {
    const i = airfields.findIndex(a => String(a.name || '').toUpperCase() === name);
    state.selected = { type: 'airfield', index: i };
    showInspector();
  }, icao);
  await page.waitForFunction(() => {
    const s = document.querySelector('#insp-body .hours-section');
    return s && s.querySelector('.hours-line');
  });
}

const readHours = (page) => page.evaluate(() => {
  const s = document.querySelector('#insp-body .hours-section');
  const pill = s.querySelector('.hours-now');
  return {
    title: s.querySelector('.insp-section-badge').textContent,
    lines: [...s.querySelectorAll('.hours-line')].map(n => n.textContent),
    src: (s.querySelector('.hours-src') || {}).textContent || '',
    pill: pill.hidden ? null : pill.textContent,
    open: pill.classList.contains('is-open'),
    closed: pill.classList.contains('is-closed'),
  };
});

const status = (page, icao, iso) => page.evaluate(([k, t]) => {
  const look = n => airfields.find(a => a.name === n);
  const r = NavAid.airfieldHours.status(k, look(k), new Date(t), look);
  return r.state + (r.until ? ' until ' + r.until : '') + (r.opens ? ' opens ' + r.opens : '') + ' ' + r.reason;
}, [icao, iso]);

test('every field with hours is a real airfield, in both languages', async () => {
  const names = new Set(AIRFIELDS.map(a => a.name));
  for (const [icao, e] of Object.entries(HOURS.fields)) {
    expect(names.has(icao), icao + ' in airfields.json').toBe(true);
    expect(e.he.length, icao + ' he/en line count').toBe(e.en.length);
    expect(e.source && e.source.title && e.source.amdt && e.source.date, icao + ' source').toBeTruthy();
    expect(Array.isArray(e.schedule) && e.schedule.length, icao + ' schedule').toBeTruthy();
  }
});

test('every schedule decides every hour of a year without failing', async ({ page }) => {
  await boot(page);
  const result = await page.evaluate((keys) => {
    const look = n => airfields.find(a => a.name === n);
    const start = Date.UTC(2026, 8, 1);
    const tally = {};
    for (const k of keys) {
      tally[k] = { open: 0, closed: 0, none: 0, errors: 0 };
      for (let h = 0; h < 365 * 24; h += 5) {
        try {
          const r = NavAid.airfieldHours.status(k, look(k), new Date(start + h * 3600e3), look);
          if (r.state === 'open') tally[k].open++;
          else if (r.state === 'closed') tally[k].closed++;
          else tally[k].none++;
        } catch (e) { tally[k].errors++; }
      }
    }
    return tally;
  }, Object.keys(HOURS.fields));
  for (const [k, t] of Object.entries(result)) {
    expect(t.errors, k + ' errors').toBe(0);
    expect(t.open, k + ' is within its hours some of the time').toBeGreaterThan(0);
    // A schedule can deliberately leave whole days undecided when the AIP requires prior
    // coordination. The unknown verdict should otherwise be the exception, never the rule.
    if (!HOURS.fields[k].schedule.some(r => r.ppr)) {
      expect(t.none, k + ' undecided hours').toBeLessThan((t.open + t.closed) * 0.1);
    }
  }
});

test('Herzliya: clock windows, twilight, the eve and the day of Yom Kippur', async ({ page }) => {
  await boot(page);
  // Monday 12 Oct 2026 (summer time). Twilight end at Ben Gurion is about 18:38.
  expect(await status(page, 'LLHZ', '2026-10-12T05:30:00+03:00')).toBe('closed opens 07:00 window');
  expect(await status(page, 'LLHZ', '2026-10-12T10:00:00+03:00')).toBe('open until 14:00 window');
  expect(await status(page, 'LLHZ', '2026-10-12T15:00:00+03:00')).toBe('closed opens 16:00 window');
  expect(await status(page, 'LLHZ', '2026-10-12T18:10:00+03:00')).toMatch(/^open until 18:2\d window$/);
  expect(await status(page, 'LLHZ', '2026-10-12T18:45:00+03:00')).toBe('closed window');
  // A June evening: 19:30 comes before twilight, so 19:30 governs.
  expect(await status(page, 'LLHZ', '2026-06-22T19:00:00+03:00')).toBe('open until 19:30 window');
  // Erev Yom Kippur (Sun 20 Sep 2026): closes 13:00. Yom Kippur: closed; after it, no verdict.
  expect(await status(page, 'LLHZ', '2026-09-20T12:00:00+03:00')).toBe('open until 13:00 window');
  expect(await status(page, 'LLHZ', '2026-09-20T13:30:00+03:00')).toBe('closed window');
  expect(await status(page, 'LLHZ', '2026-09-21T10:00:00+03:00')).toBe('closed closedDay');
  expect(await status(page, 'LLHZ', '2026-09-21T20:00:00+03:00')).toBe('null reopens');
  // 4 Iyar 5787 (Tue 11 May 2027): Yom HaZikaron / the eve of Yom HaAtzmaut. Not guessed.
  expect(await status(page, 'LLHZ', '2027-05-11T10:00:00+03:00')).toBe('null calendar');
});

test('other rule shapes: weekdays, summer time, closures, daytime only', async ({ page }) => {
  await boot(page);
  // Haifa on a Wednesday at 21:00 is open only to commercial flights of 30+ seats.
  expect(await status(page, 'LLHA', '2026-10-14T21:00:00+03:00')).toBe('closed window');
  expect(await status(page, 'LLHA', '2026-10-15T21:00:00+03:00')).toBe('open until 22:00 window');
  // Rosh Pina on Saturday: 09:00-19:00 in summer time, 09:00-18:00 in winter.
  expect(await status(page, 'LLIB', '2026-07-04T18:30:00+03:00')).toBe('open until 19:00 window');
  expect(await status(page, 'LLIB', '2026-12-05T18:30:00+02:00')).toBe('closed window');
  // Rishon closes Mon and Wed 14:00-15:00.
  expect(await status(page, 'LLRS', '2026-10-14T14:30:00+03:00')).toBe('closed opens 15:00 window');
  // Ktziot: Sun-Thu only.
  expect(await status(page, 'LLKZ', '2026-10-16T10:00:00+03:00')).toBe('closed closedDay');
  // Ein Yahav, daytime only: midday is within, civil twilight is undecided.
  expect(await status(page, 'LLEY', '2026-10-12T12:00:00+03:00')).toMatch(/^open until 18:\d\d window$/);
  expect(await status(page, 'LLEY', '2026-10-12T18:25:00+03:00')).toBe('null twilight');
  // Its amended schedule requires prior coordination on weekends, holidays and holiday eves.
  for (const t of ['2026-10-16T12:00:00+03:00', '2026-10-17T12:00:00+03:00',
    '2026-09-20T12:00:00+03:00', '2026-09-21T12:00:00+03:00']) {
    expect(await status(page, 'LLEY', t), 'LLEY PPR at ' + t).toBe('null ppr');
  }
  expect(await status(page, 'LLBG', '2026-10-16T03:00:00+03:00')).toBe('open h24');
});

test('the panel shows the AIP hours, the source and the verdict', async ({ page }) => {
  await boot(page, 'en', '2026-10-12T10:00:00+03:00');
  await open(page, 'LLHZ');
  const h = await readHours(page);
  expect(h.title).toBe('Hours');
  expect(h.lines[0]).toContain('Weekdays: 07:00-14:00');
  expect(h.src).toContain('AIP, amendment 1/26');
  expect(h.src).toContain('check NOTAMs');
  expect(h.pill).toBe('Within published hours · until 14:00');
  expect(h.open).toBe(true);
  // "Within published hours" is not "open": the caveat sits beside the verdict, unfolded.
  const caveat = () => page.evaluate(() => {
    const c = document.querySelector('#insp-body .hours-section .hours-caveat');
    return c && c.offsetParent ? c.textContent : null;
  });
  expect(await caveat()).toBe('Published hours only: weather, security, NOTAMs or the operator may still close the field.');
  // The AIP text starts folded: the verdict is what is read in passing.
  const fold = () => page.evaluate(() => {
    const sec = document.querySelector('#insp-body .hours-section');
    const t = sec.querySelector('.hours-toggle');
    return { hidden: sec.querySelector('.hours-text').hidden, expanded: t.getAttribute('aria-expanded'),
      visibleLines: [...sec.querySelectorAll('.hours-line')].filter(n => n.offsetParent).length };
  });
  expect(await fold()).toEqual({ hidden: true, expanded: 'false', visibleLines: 0 });
  await page.click('#insp-body .hours-section .hours-toggle');
  const open1 = await fold();
  expect(open1.hidden).toBe(false);
  expect(open1.expanded).toBe('true');
  expect(open1.visibleLines).toBeGreaterThan(3);
  await page.click('#insp-body .hours-section .insp-section-badge');
  expect((await fold()).hidden).toBe(true);
  // It sits before the radios.
  const order = await page.evaluate(() => {
    const secs = [...document.querySelectorAll('#insp-body .insp-frame')].map(s => s.className);
    return secs.findIndex(c => c.includes('hours-section')) < secs.findIndex(c => c.includes('comm-section'));
  });
  expect(order).toBe(true);
});

test('a prior-coordination field says so; a field with no hours says that', async ({ page }) => {
  await boot(page, 'en', '2026-10-12T10:00:00+03:00');
  await open(page, 'LLMG');
  expect((await readHours(page)).pill).toBe('Within published hours · prior coordination required');
  await open(page, 'LLEK');
  const h = await readHours(page);
  expect(h.lines).toEqual(['No hours published in the AIP']);
  expect(h.pill).toBe(null);
  // Nothing to fold: the one line shows, and there is no toggle.
  expect(await page.evaluate(() => {
    const sec = document.querySelector('#insp-body .hours-section');
    return { lineShown: !!sec.querySelector('.hours-none').offsetParent, toggle: sec.querySelector('.hours-toggle').hidden };
  })).toEqual({ lineShown: true, toggle: true });
});

test('in Hebrew: the AIP wording and a Hebrew verdict', async ({ page }) => {
  await boot(page, 'he', '2026-10-12T15:00:00+03:00');
  await open(page, 'LLHZ');
  const h = await readHours(page);
  expect(h.title).toBe('שעות פעילות');
  expect(h.lines[0]).toContain('ימי חול');
  expect(h.pill).toBe('מחוץ לשעות הפעילות המפורסמות · נפתח ב-16:00');
  expect(h.closed).toBe(true);
  // Outside the hours there is nothing to qualify.
  expect(await page.evaluate(() => document.querySelector('#insp-body .hours-section .hours-caveat').hidden)).toBe(true);
});

// The verdict answers for the moment the time slider points at, not only for now: the
// question a pilot asks is whether the field will be open when they get there.
test('the verdict follows the time slider', async ({ page }) => {
  await boot(page, 'en', '2026-10-12T10:00:00+03:00');   // Monday, 07:00Z
  await open(page, 'LLHZ');
  const slide = (h) => page.evaluate((v) => {
    const m = document.getElementById('lookahead-time');
    m.value = String(v);
    m.dispatchEvent(new Event('input'));
  }, h);
  // ...and the day's last landing on its own line under it, when it is not the "until" already said.
  expect((await readHours(page)).pill).toBe('Within published hours · until 14:00');
  expect(await page.locator('#insp-body .hours-section .hours-last').textContent()).toMatch(/^Last landing (today, )?12\/10\/2026: 18:2\d$/);
  await slide(5);                                          // 15:00 local: the midday break
  let h = await readHours(page);
  expect(h.pill).toBe('At 15:00 local · Outside published hours · opens 16:00');
  expect(h.closed).toBe(true);
  await slide(7);                                          // 17:00 local
  h = await readHours(page);
  expect(h.pill).toMatch(/^At 17:00 local · Within published hours · until 18:2\d$/);
  await slide(0);                                          // back to live
  expect((await readHours(page)).pill).toBe('Within published hours · until 14:00');
});

// Reported: "בתוך שעות הפעילות המפורסמות · עד ..." -- the verdict was cut off with an ellipsis,
// hiding the part a pilot reads it for. It now wraps inside the panel; nothing is clipped.
for (const lang of ['he', 'en']) {
  test(`the hours verdict wraps instead of being cut off (${lang}, desktop panel)`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, lang, '2026-12-02T12:30:00Z');
    await open(page, 'LLMG');
    await page.waitForFunction(() => { const p = document.querySelector('#insp-body .hours-now'); return p && !p.hidden; });
    const m = await page.evaluate(() => {
      const p = document.querySelector('#insp-body .hours-now');
      const cs = getComputedStyle(p);
      return { scroll: p.scrollWidth, client: p.clientWidth, ellipsis: cs.textOverflow, ws: cs.whiteSpace,
        right: p.getBoundingClientRect().right, panelRight: p.closest('.hours-section').getBoundingClientRect().right };
    });
    expect(m.scroll).toBeLessThanOrEqual(m.client + 1);
    expect(m.ellipsis).not.toBe('ellipsis');
    expect(m.ws).not.toBe('nowrap');
    expect(m.right).toBeLessThanOrEqual(m.panelRight + 1);
  });
}

// Reported with a phone screenshot of Herzliya before opening: the card led with the weather
// and the runways, and the "outside published hours" verdict sat far below them. A field the
// published hours say is shut now says so FIRST -- the top of the card, loud -- and follows the
// time slider like the verdict.
test('a field shut by its published hours says so at the top of the card', async ({ page }) => {
  await boot(page, 'en', '2026-10-12T05:30:00+03:00');   // Monday, before the 07:00 opening
  await open(page, 'LLHZ');
  const banner = page.locator('#insp-body .af-closed-hours');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveText('Probably closed now — outside published hours · opens 07:00');
  expect(await page.evaluate(() => document.querySelector('#insp-body').firstElementChild.classList.contains('af-closed-banner'))).toBe(true);
  // Two hours on (07:30 local): open, so no banner.
  await page.evaluate(() => { const m = document.getElementById('lookahead-time'); m.value = '2'; m.dispatchEvent(new Event('input')); });
  await expect(banner).toBeHidden();
});

test('open now: no banner; in Hebrew the banner is Hebrew', async ({ page }) => {
  await boot(page, 'en', '2026-10-12T10:00:00+03:00');
  await open(page, 'LLHZ');
  await expect(page.locator('#insp-body .af-closed-hours')).toBeHidden();
  await boot(page, 'he', '2026-10-12T15:00:00+03:00');   // the midday break
  await open(page, 'LLHZ');
  await expect(page.locator('#insp-body .af-closed-hours')).toHaveText('כנראה סגור כעת — מחוץ לשעות הפעילות המפורסמות · נפתח ב-16:00');
});

// Herzliya's last landing is "10 minutes before the end of evening civil twilight, as in the Ben
// Gurion table (AIP A-1-16)": the AIP's own GEN 2.7 table, not a sun computed in the browser. So
// a field whose sun is read at Ben Gurion takes it from that table, interpolated between its
// four-day rows, and the time is exact (no "~"). Haifa and Eilat add the table's monthly
// deviation to sunrise and sunset; any other field keeps the computed sun, marked "~".
test('the sun at Ben Gurion, Haifa and Eilat comes from the AIP table (GEN 2.7)', async ({ page }) => {
  const t = HOURS.sunTable;
  expect(t.source.title).toContain('GEN 2.7');
  expect(t.rows.length).toBe(93);
  expect(t.rows[0]).toEqual([1, 1, '04:15', '04:42', '14:47', '15:14']);
  expect(t.rows.find(r => r[0] === 12 && r[1] === 22)).toEqual([12, 22, '04:11', '04:38', '14:41', '15:08']);
  expect(t.deviation.LLHA[11]).toEqual([2, -4]);
  expect(t.deviation.LLER[5]).toEqual([6, -7]);
  await boot(page, 'en');
  const sun = (icao, y, m, d, off) => page.evaluate(([k, a, b, c, o]) => NavAid.airfieldHours._tableSun(k, a, b, c, o), [icao, y, m, d, off]);
  // A row's own day, in Israel local time (UTC+2 in December).
  expect(await sun('LLBG', 2026, 12, 22, 2)).toEqual({ dawn: 371, sunrise: 398, sunset: 1001, dusk: 1028 });
  // Between rows: 22 Dec 15:08Z and 26 Dec 15:10Z put 24 Dec at 15:09Z.
  expect((await sun('LLBG', 2026, 12, 24, 2)).dusk).toBe(17 * 60 + 9);
  // Past the last row it wraps to 1 January: 30 Dec 15:13Z, 1 Jan 15:14Z.
  expect((await sun('LLBG', 2026, 12, 31, 2)).dusk).toBe(17 * 60 + 14);
  // Haifa in December: sunrise +2, sunset -4; its twilight is not in the table.
  expect(await sun('LLHA', 2026, 12, 22, 2)).toEqual({ dawn: null, sunrise: 400, sunset: 997, dusk: null });
  expect(await sun('LLHZ', 2026, 12, 22, 2)).toBe(null);
});

test('Herzliya\'s last landing is the AIP table\'s, exact', async ({ page }) => {
  await boot(page, 'en');
  const last = (iso) => page.evaluate((t) => {
    const look = n => airfields.find(a => a.name === n);
    const r = NavAid.airfieldHours.lastLanding('LLHZ', look('LLHZ'), new Date(t), look);
    return r && (r.approx ? '~' : '') + r.until;
  }, iso);
  expect(await last('2026-12-22T10:00:00+02:00')).toBe('16:58');     // table dusk 17:08 - 10
  expect(await last('2026-12-24T10:00:00+02:00')).toBe('16:59');
  expect(await last('2026-06-21T10:00:00+03:00')).toBe('19:30');     // 19:30 is earlier
  // Rosh Pina's sunset is its own, not in the table: still computed.
  const rs = await page.evaluate(() => {
    const look = n => airfields.find(a => a.name === n);
    return NavAid.airfieldHours.lastLanding('LLRS', look('LLRS'), new Date('2026-12-22T10:00:00+02:00'), look);
  });
  expect(rs && rs.approx).toBe(true);
});
