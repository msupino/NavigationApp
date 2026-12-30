// A frequency a NOTAM states outright, shown as its own dated row.
//
// The rule this sits under has not moved: NOTAM text is not substituted into the AIP rows,
// because a mis-parse puts a pilot on the wrong frequency. What changed is that two shapes
// the CAA writes the same way every time can be read exactly, and a pilot who has to open a
// NOTAM list to find the frequency they must call before taxi is being made to work for
// something the app already knows.
//
// So the grammar is narrow on purpose, and half of this file is about what must NOT parse.
const { test, expect } = require('./_setup');

const feed = (notams) => ({ generatedAt: new Date().toISOString(), source: 'test',
  fir: 'LLLL', notams });

const LIVE = [
  // Verbatim from the FIR feed on 2026-08-26 -- the two shapes this is fitted to.
  { id: 'A0685/26', icao: 'LLHA', type: 'CACS',
    text: 'NEW FREQ INSTL FOR CLEARANCE BFR TAXI (CPT) 127.800MHZ. DEP FLT SHALL CTC TWR ON '
      + 'CPT FREQ BFR STARTING UP ENGINE.',
    start: '2020-01-01T00:00:00Z', end: '2030-01-01T00:00:00Z', geom: null },
  { id: 'C1574/26', icao: 'LLHZ', type: 'CACF',
    text: 'TWR FREQ TEMPO CHG TO 125.600MHZ, CLEARANCE (CPT) FREQ CHG TO 118.550MHZ.',
    start: '2020-01-01T00:00:00Z', end: '2030-01-01T00:00:00Z', geom: null },
];

const NOTAM_RE = /notam-data\/notam\.json/;

async function boot(page, notams) {
  await page.route(NOTAM_RE, r => r.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(feed(notams)) }));
  await page.addInitScript(() => {
    try {
      for (const sec of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings'])
        localStorage.setItem('navaid.sec.' + sec, '1');
    } catch (e) {}
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof airfieldFreqChanges === 'function'
    && window.notams !== null);
}

const changes = (page, icao) => page.evaluate(c => airfieldFreqChanges(c), icao);

test('the two shapes in the feed today are read exactly', async ({ page }) => {
  await boot(page, LIVE);
  // Haifa: a clearance frequency INSTALLED where the AIP publishes none.
  expect(await changes(page, 'LLHA')).toEqual([
    { service: 'clearance', freq: '127.80', id: 'A0685/26' },
  ]);
  // Herzliya: both services changed by one NOTAM.
  expect(await changes(page, 'LLHZ')).toEqual([
    { service: 'tower', freq: '125.60', id: 'C1574/26' },
    { service: 'clearance', freq: '118.55', id: 'C1574/26' },
  ]);
});

test('127.800MHZ is shown the way a chart writes it', async ({ page }) => {
  await boot(page, LIVE);
  const [c] = await changes(page, 'LLHA');
  expect(c.freq).toBe('127.80');
});

// The half that matters. Each of these mentions a frequency and a service, and none of them
// states a new one -- a parser that fired on any of them would put a pilot on a frequency
// that is unserviceable, or on someone else's.
const MUST_NOT_PARSE = [
  'TWR FREQ 122.10MHZ U/S.',
  'CTC TWR ON 122.100MHZ FOR TAXI INSTRUCTIONS.',
  'CLEARANCE FREQ 118.550MHZ NOT AVBL DUE MAINT.',
  'TWR FREQ CHG TO BE PUBLISHED AT A LATER DATE.',
  'AD CLSD TO ALL FLT INCLUDING HEL, DUE WIP.',
  'CRANE ERECTED WI LLHA CTR, FM GND UP TO 26M 89FT AGL, 29M 95FT AMSL.',
];

test('a NOTAM that mentions a frequency without stating a new one yields nothing', async ({ page }) => {
  await boot(page, MUST_NOT_PARSE.map((text, i) => ({
    id: 'X000' + i + '/26', icao: 'LLHA', type: 'TEST', text,
    start: '2020-01-01T00:00:00Z', end: '2030-01-01T00:00:00Z', geom: null })));
  expect(await changes(page, 'LLHA')).toEqual([]);
});

test('an unparsed frequency NOTAM still raises the pointer badge', async ({ page }) => {
  await boot(page, [{ id: 'X0001/26', icao: 'LLHA', type: 'TEST',
    text: 'TWR FREQ 122.10MHZ U/S.',
    start: '2020-01-01T00:00:00Z', end: '2030-01-01T00:00:00Z', geom: null }]);
  const seen = await page.evaluate(() => ({
    parsed: airfieldFreqChanges('LLHA').length,
    pointed: airfieldFreqNotams('LLHA').map(n => n.id),
  }));
  expect(seen.parsed).toBe(0);
  expect(seen.pointed).toEqual(['X0001/26']);
});

const openField = (page, icao) => page.evaluate((c) => {
  state.selected = { type: 'airfield', index: airfields.findIndex(a => a.name === c) };
  showInspector();
  const read = (r) => ({
    cls: r.className,
    label: (r.querySelector('label') || {}).textContent || '',
    val: (r.querySelector('input') || {}).value
      || ((r.querySelector('.val') || {}).textContent || ''),
    title: r.title || '',
  });
  return Array.from(document.querySelectorAll('#insp-body .row')).map(read);
}, icao);

test('Haifa gains the clearance row it has no AIP row for, ringed', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await openField(page, 'LLHA');
  const row = rows.find(r => /clearance-row/.test(r.cls));
  expect(row).toBeTruthy();
  // One row, not two: the frequency to call, marked as not-the-published-one.
  expect(row.cls).toMatch(/freq-notam-changed/);
  expect(row.val).toBe('127.80');
  expect(row.title).toBe('NOTAM A0685/26 · not published in the AIP');
  // The dataset itself still says what the AIP says: nothing.
  const published = await page.evaluate(() =>
    airfields.find(a => a.name === 'LLHA').clearance);
  expect(published).toBeUndefined();
});

test('Herzliya keeps one row per service, each ringed, AIP value in the title', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await openField(page, 'LLHZ');
  const clearance = rows.find(r => /clearance-row/.test(r.cls));
  expect(clearance.val).toBe('118.55');
  expect(clearance.cls).toMatch(/freq-notam-changed/);
  // 121.70 is what AD 2.18 publishes; it is not lost, it is what the row says it replaced.
  expect(clearance.title).toBe('NOTAM C1574/26 · AIP 121.70');
  const tower = rows.find(r => /primary-row/.test(r.cls));
  expect(tower.val).toBe('125.60');
  expect(tower.cls).toMatch(/freq-notam-changed/);
  expect(tower.title).toMatch(/^NOTAM C1574\/26 · AIP /);
  // Exactly one row per service -- no second opinion beside it.
  expect(rows.filter(r => /clearance-row/.test(r.cls)).length).toBe(1);
});

test('the ring leaves when the NOTAM does, with no file to edit', async ({ page }) => {
  await boot(page, []);
  const rows = await openField(page, 'LLHZ');
  const clearance = rows.find(r => /clearance-row/.test(r.cls));
  expect(clearance.val).toBe('121.70');            // back to the AIP value on its own
  expect(clearance.cls).not.toMatch(/freq-notam-changed/);
  expect(await openField(page, 'LLHA')).not.toContainEqual(
    expect.objectContaining({ cls: expect.stringMatching(/clearance-row/) }));
});

test('reset returns to the NOTAM frequency, not the superseded one', async ({ page }) => {
  await boot(page, LIVE);
  await openField(page, 'LLHZ');
  const after = await page.evaluate(async () => {
    const row = document.querySelector('#insp-body .clearance-row');
    const inp = row.querySelector('input');
    inp.value = '119.00';
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 50));
    row.querySelector('.commchange-freq-reset').click();
    await new Promise(r => setTimeout(r, 50));
    return document.querySelector('#insp-body .clearance-row input').value;
  });
  expect(after).toBe('118.55');
});

test('the gist can withdraw it and the row returns to the AIP value', async ({ page }) => {
  await boot(page, LIVE);
  const seen = await page.evaluate(() => {
    setTune('featureNotamFreqRows', false);
    state.selected = { type: 'airfield', index: airfields.findIndex(a => a.name === 'LLHZ') };
    showInspector();
    const row = document.querySelector('#insp-body .clearance-row');
    return { val: row.querySelector('input').value, cls: row.className,
             pointer: !!document.querySelector('#insp-body .freq-notam-row') };
  });
  expect(seen.val).toBe('121.70');
  expect(seen.cls).not.toMatch(/freq-notam-changed/);
  expect(seen.pointer).toBe(true);                 // the badge is untouched by any of this
});

// The airfield panel is not where a pilot reads the frequency they are about to call. A
// waypoint's comm-change is, and it seeds itself from the airfield's call sign -- so Bnei
// Dror, Deror and the rest of the northern set offered 122.20 while C1574/26 had Herzliya
// on 125.60. One definition (commCallSignTemplateFreq) feeds them all.
test('a call sign on a NOTAM frequency offers the NOTAM frequency everywhere', async ({ page }) => {
  await boot(page, LIVE);
  const seen = await page.evaluate(() => ({
    template: commCallSignTemplateFreq('HERZLIYA'),
    published: commCallSignPublishedFreq('HERZLIYA'),
    effective: commCallSignEffectiveFreq('HERZLIYA'),
    icao: commCallSignIcao('HERZLIYA'),
    change: commCallSignFreqChange('HERZLIYA'),
  }));
  expect(seen.icao).toBe('LLHZ');
  expect(seen.change).toMatchObject({ service: 'tower', freq: '125.60', id: 'C1574/26' });
  expect(seen.template).toBe('125.60');
  expect(seen.effective).toBe('125.60');
  // The published one is still answerable, which is what the row's title shows.
  expect(seen.published).toBe('122.20');
});

test('with the NOTAM gone the call sign is back on its published frequency', async ({ page }) => {
  await boot(page, []);
  const seen = await page.evaluate(() => ({
    template: commCallSignTemplateFreq('HERZLIYA'),
    change: commCallSignFreqChange('HERZLIYA'),
  }));
  expect(seen.change).toBe(null);
  expect(seen.template).toBe('122.20');
});

test('a call sign with no NOTAM is untouched', async ({ page }) => {
  await boot(page, LIVE);
  const seen = await page.evaluate(() => ({
    template: commCallSignTemplateFreq('BEN_GURION'),
    published: commCallSignPublishedFreq('BEN_GURION'),
  }));
  expect(seen.template).toBe(seen.published);
});

// The Freq table under Charts is the other place a frequency is read, and it disagreed with
// the panel beside it: the call-sign rows already carried the NOTAM value but said nothing
// about why, and the airfield clearance rows read af.clearance straight from the dataset --
// so they printed the superseded number, or nothing at all where the AIP publishes none.
const openFreqTable = (page) => page.evaluate(async () => {
  showFreqTableModal();
  for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
    await new Promise(r => setTimeout(r, 50));
  }
  return Array.from(document.querySelectorAll('.charts-freq-section tbody tr')).map(tr => ({
    text: tr.textContent.replace(/\s+/g, ' ').trim(),
    marked: tr.classList.contains('freq-notam-changed'),
    title: tr.title || '',
    value: (tr.querySelector('input') || {}).value || '',
    def: (tr.querySelector('.charts-freq-template') || {}).textContent || '',
  }));
});

test('the Freq table marks a call sign a NOTAM moved, and says which', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await openFreqTable(page);
  const herzliya = rows.filter(r => /LLHZ|HERZLIYA/i.test(r.text) && r.marked);
  expect(herzliya.length).toBeGreaterThan(0);
  expect(herzliya[0].title).toMatch(/NOTAM C1574\/26/);
  expect(herzliya.some(r => r.value === '125.60')).toBe(true);
});

test('Haifa gets a clearance row it has no dataset entry for', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await openFreqTable(page);
  const haifa = rows.filter(r => /LLHA/.test(r.text) && r.marked);
  expect(haifa.length).toBe(1);
  expect(haifa[0].title).toBe('NOTAM A0685/26 · not published in the AIP');
  // In the editable value, not the Default column: a NOTAM is a change in force, not a
  // published default. See "the NOTAM is the value in force" below.
  expect(haifa[0].value).toBe('127.80');
});

test('with no NOTAM in the feed the table marks nothing', async ({ page }) => {
  await boot(page, []);
  const rows = await openFreqTable(page);
  expect(rows.some(r => r.marked)).toBe(false);
  // ...and Haifa's invented clearance row is gone with it.
  expect(rows.filter(r => /LLHA/.test(r.text) && /Clearance/i.test(r.text)).length).toBe(0);
});

// A NOTAM is not a new default. The Default column keeps what the AIP or the catalog
// publishes, so the pilot can see what the change replaced -- and so "Restore originals"
// restores to something published rather than to whatever a NOTAM chose. The change in
// force is the value beside it.
test('the NOTAM is the value in force, never the default', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await openFreqTable(page);
  const clearance = rows.find(r => /LLHZ/.test(r.text) && /Clearance/i.test(r.text));
  expect(clearance.def).toBe('121.70');       // what AD 2.18 publishes
  expect(clearance.value).toBe('118.55');     // what C1574/26 put in force
  const tower = rows.find(r => /LLHZ|HERZLIYA/i.test(r.text) && r.marked && r.value === '125.60');
  expect(tower.def).toBe('122.20');           // the catalog's own, not the NOTAM
});

// ...and where a NOTAM created the row there is nothing published to show, so the column is
// blank rather than echoing the NOTAM back as if the AIP had said it.
test('a row a NOTAM created has no default to show', async ({ page }) => {
  await boot(page, LIVE);
  const haifa = (await openFreqTable(page)).find(r => /LLHA/.test(r.text) && r.marked);
  expect(haifa.value).toBe('127.80');
  expect(haifa.def.trim()).toBe('');
});

// Reset undoes YOUR edit; it does not undo the NOTAM. The two row kinds disagreed about
// that: the call-sign rows fell back to what is in force, the airfield rows to part.def --
// so in one table, from one NOTAM, LLHZ tower reset to 125.60 and LLHZ clearance to 121.70.
const resetRow = (page, match) => page.evaluate(async (m) => {
  showFreqTableModal();
  for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
    await new Promise(r => setTimeout(r, 50));
  }
  const rows = Array.from(document.querySelectorAll('.charts-freq-section tbody tr'));
  const tr = rows.find(t => new RegExp(m.text).test(t.textContent)
    && (t.querySelector('input') || {}).value === m.value);
  const inp = tr.querySelector('input');
  inp.value = '119.00';                       // the pilot types over it
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  const edited = inp.value;
  const btn = tr.querySelector('.commchange-freq-reset');
  btn.disabled = false;
  btn.click();
  await new Promise(r => setTimeout(r, 60));
  return { edited, afterReset: tr.querySelector('input').value };
}, match);

test('both row kinds reset to the frequency in force, not to the superseded one', async ({ page }) => {
  await boot(page, LIVE);
  const clearance = await resetRow(page, { text: 'LLHZ.*Clearance|Clearance.*LLHZ', value: '118.55' });
  expect(clearance.edited).toBe('119.00');
  expect(clearance.afterReset).toBe('118.55');   // was 121.70 — the superseded number

  const tower = await resetRow(page, { text: 'LLHZ|HERZLIYA', value: '125.60' });
  expect(tower.afterReset).toBe('125.60');       // unchanged: this row was already right
});

// The table is looked up by field, so it is ordered by ICAO — the code each row shows.
test('the Freq table is one list, grouped and sorted by ICAO', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    return Array.from(document.querySelectorAll('.charts-freq-section tbody tr'))
      .map(tr => tr.dataset.icao || '');
  });
  const codes = rows.filter(c => /^LL[A-Z]{2}$/.test(c));
  expect(codes.length).toBeGreaterThan(4);
  // One ascending run, not three blocks: every row for a field sits with its own kind.
  expect(codes).toEqual([...codes].sort());
  // ...and each code appears as a single contiguous group.
  const firstSeen = new Map();
  codes.forEach((c, i) => { if (!firstSeen.has(c)) firstSeen.set(c, i); });
  for (const [c, start] of firstSeen) {
    const n = codes.filter(x => x === c).length;
    expect(codes.slice(start, start + n).every(x => x === c)).toBe(true);
  }
  // Rows with no aerodrome (VORs, area control) come after every airport, never among them.
  const lastCoded = rows.lastIndexOf(codes[codes.length - 1]);
  expect(rows.slice(lastCoded + 1).every(c => c === '')).toBe(true);
});

// The same control the NOTAM list has: every code that has rows, with its count, All first.
test('the aerodrome dropdown filters the table', async ({ page }) => {
  await boot(page, LIVE);
  const got = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    const sel = document.querySelector('.charts-freq-filter-sel');
    const opts = Array.from(sel.options).map(o => o.textContent);
    sel.value = 'LLHZ';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const visible = Array.from(document.querySelectorAll('.charts-freq-section tbody tr'))
      .filter(tr => !tr.hidden);
    return { opts, codes: visible.map(tr => tr.dataset.icao), n: visible.length };
  });
  expect(got.opts[0]).toMatch(/^All \(\d+\)$/);
  expect(got.opts.some(o => /^LLHZ \(\d+\)$/.test(o))).toBe(true);
  expect(got.n).toBeGreaterThan(0);
  expect(got.codes.every(c => c === 'LLHZ')).toBe(true);
});

// The ring says "this is not the published frequency". The Source column says what it is
// instead — and unlike colour it survives a print, an export, and a colour-blind reader.
test('every row says where its frequency came from', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    return Array.from(document.querySelectorAll('.charts-freq-section tbody tr')).map(tr => ({
      icao: tr.dataset.icao || '',
      marked: tr.classList.contains('freq-notam-changed'),
      source: (tr.querySelector('.charts-freq-source') || {}).textContent || '',
      srcTitle: (tr.querySelector('.charts-freq-source-btn') || tr.querySelector('.charts-freq-source') || {}).title || '',
      value: (tr.querySelector('input') || {}).value || '',
    }));
  });
  // Every row has one, and it is one of the two words.
  expect(rows.length).toBeGreaterThan(4);
  for (const r of rows) expect(['AIP', 'NOTAM']).toContain(r.source);
  // NOTAM exactly where the ring is, and nowhere else.
  for (const r of rows) expect(r.source === 'NOTAM').toBe(r.marked);
  // ...and it names which NOTAM.
  const herzliya = rows.filter(r => r.icao === 'LLHZ' && r.source === 'NOTAM');
  expect(herzliya.length).toBe(2);                    // tower and clearance
  for (const r of herzliya) expect(r.srcTitle).toBe('C1574/26');
  expect(rows.find(r => r.icao === 'LLHA' && r.source === 'NOTAM').srcTitle).toBe('A0685/26');
});

test('with no NOTAM in the feed every row reads AIP', async ({ page }) => {
  await boot(page, []);
  const sources = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    return Array.from(document.querySelectorAll('.charts-freq-source')).map(td => td.textContent);
  });
  expect(sources.length).toBeGreaterThan(4);
  expect(sources.every(x => x === 'AIP')).toBe(true);
});

// Naming the NOTAM and then making the pilot go and find it is half an answer. The Source
// cell is the way in: it opens that NOTAM and only that one.
test('the NOTAM source opens that NOTAM', async ({ page }) => {
  await boot(page, LIVE);
  const got = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    const row = Array.from(document.querySelectorAll('.charts-freq-section tbody tr'))
      .find(tr => tr.dataset.icao === 'LLHA' && tr.querySelector('.charts-freq-source-btn'));
    row.querySelector('.charts-freq-source-btn').click();
    await new Promise(r => setTimeout(r, 200));
    const ids = Array.from(document.querySelectorAll('.notam-id, .notam-item'))
      .map(el => el.textContent).join(' ');
    return { open: !!document.querySelector('.notam-modal, .modal-back'), ids };
  });
  expect(got.open).toBe(true);
  expect(got.ids).toMatch(/A0685\/26/);
  expect(got.ids).not.toMatch(/C1574\/26/);   // only the one the row is about
});

test('an AIP row has nothing to open', async ({ page }) => {
  await boot(page, []);
  const buttons = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    return document.querySelectorAll('.charts-freq-source-btn').length;
  });
  expect(buttons).toBe(0);
});

// פמ״ת — פרסום מידע תעופתי — is what the AIP is called in Hebrew. Written with a gershayim
// (U+05F4), not an ASCII double quote: the app's own typography rule, and the one that keeps
// the spell check from reading the string as unterminated.
test('the Hebrew build calls the AIP פמ״ת', async ({ page }) => {
  await page.route(NOTAM_RE, r => r.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(feed(LIVE)) }));
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof showFreqTableModal === 'function'
    && window.notams !== null);
  const sources = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    return Array.from(document.querySelectorAll('.charts-freq-source')).map(td => td.textContent);
  });
  expect(sources.length).toBeGreaterThan(4);
  expect(sources.some(x => x === 'פמ״ת')).toBe(true);
  expect(sources.some(x => x === 'AIP')).toBe(false);
  expect(sources.some(x => x === 'נוטאם')).toBe(true);
});

// The NOTAM opened from the Freq table explains something ON that table. Closing the
// explanation must leave the table where it was -- it read as "closing the NOTAM closed my
// table", because opening it ran closeOpenChartModals() and took the table with it.
test('the Freq table survives opening and closing the NOTAM', async ({ page }) => {
  await boot(page, LIVE);
  const seen = await page.evaluate(async () => {
    const table = () => !!document.querySelector('.charts-freq-section table');
    const notam = () => !!document.querySelector('.modal-back[data-chart-modal="notam-list"]');
    showFreqTableModal();
    for (let i = 0; i < 40 && !table(); i++) await new Promise(r => setTimeout(r, 50));
    const before = table();
    const row = Array.from(document.querySelectorAll('.charts-freq-section tbody tr'))
      .find(tr => tr.querySelector('.charts-freq-source-btn'));
    row.querySelector('.charts-freq-source-btn').click();
    await new Promise(r => setTimeout(r, 200));
    const whileOpen = { table: table(), notam: notam() };
    document.querySelector('.modal-back[data-chart-modal="notam-list"] .modal-close-x').click();
    await new Promise(r => setTimeout(r, 200));
    return { before, whileOpen, after: { table: table(), notam: notam() } };
  });
  expect(seen.before).toBe(true);
  expect(seen.whileOpen).toEqual({ table: true, notam: true });   // both on screen
  expect(seen.after).toEqual({ table: true, notam: false });      // the table stays
});

// ...but two NOTAM lists are never wanted, so a second one still replaces the first.
test('a second NOTAM list replaces the first', async ({ page }) => {
  await boot(page, LIVE);
  const count = await page.evaluate(async () => {
    showNotamModal(null, { keepCharts: true });
    showNotamModal(null, { keepCharts: true });
    await new Promise(r => setTimeout(r, 150));
    return document.querySelectorAll('.modal-back[data-chart-modal="notam-list"]').length;
  });
  expect(count).toBe(1);
});

// Five columns on a narrow screen means Override and its reset sit off the edge, and a table
// that does not obviously scroll reads as a table with nothing more to give.
test('the table says when there is more of it off the edge', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 700 });
  await boot(page, LIVE);
  const seen = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-table-wrap'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    const wrap = document.querySelector('.charts-freq-table-wrap');
    wrap.style.width = '220px';                 // force the overflow this is about
    wrap.dispatchEvent(new Event('scroll'));
    await new Promise(r => setTimeout(r, 60));
    const atStart = { start: wrap.classList.contains('scroll-start'),
                      end: wrap.classList.contains('scroll-end') };
    wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth;
    wrap.dispatchEvent(new Event('scroll'));
    await new Promise(r => setTimeout(r, 60));
    const atEnd = { start: wrap.classList.contains('scroll-start'),
                    end: wrap.classList.contains('scroll-end') };
    return { atStart, atEnd, max: wrap.scrollWidth - wrap.clientWidth };
  });
  expect(seen.max).toBeGreaterThan(1);
  // At the start: more to the right, nothing to the left.
  expect(seen.atStart).toEqual({ start: false, end: true });
  // At the far end: the promise of more is withdrawn.
  expect(seen.atEnd).toEqual({ start: true, end: false });
});

// Column order: the value in force first — it is what a pilot reads and what they edit —
// then where it came from, then what the book says it was.
test('the value in force leads, the published one follows', async ({ page }) => {
  await boot(page, LIVE);
  const got = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    const heads = Array.from(document.querySelectorAll('.charts-freq-table thead th'))
      .map(th => th.textContent);
    const row = Array.from(document.querySelectorAll('.charts-freq-section tbody tr'))
      .find(tr => tr.dataset.icao === 'LLHZ' && tr.querySelector('.charts-freq-source-btn')
        && (tr.querySelector('input') || {}).value === '118.55');
    const cells = Array.from(row.children);
    return {
      heads,
      inputAt: cells.findIndex(td => td.querySelector('input')),
      sourceAt: cells.findIndex(td => td.classList.contains('charts-freq-source')),
      defaultAt: cells.findIndex(td => td.classList.contains('charts-freq-template')),
      defaultText: (row.querySelector('.charts-freq-template') || {}).textContent || '',
    };
  });
  expect(got.heads.slice(0, 4)).toEqual(['Call sign', 'Override', 'Source', 'Default']);
  expect(got.inputAt).toBe(1);
  expect(got.sourceAt).toBe(2);
  expect(got.defaultAt).toBe(3);
  expect(got.defaultText).toBe('121.70');   // still the published one, just further right
});

// "הרצליה" on one row and "קלירנס" on another asks the pilot to hold the airport in their
// head while reading down a list of services. Each row names the field and what the
// frequency is for, the way the charts window names a field.
test('rows are named field + service', async ({ page }) => {
  await boot(page, LIVE);
  const rows = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    return Array.from(document.querySelectorAll('.charts-freq-section tbody tr')).map(tr => ({
      icao: tr.dataset.icao || '',
      label: (tr.querySelector('.charts-freq-label') || {}).textContent || '',
      code: (tr.querySelector('.charts-freq-code') || {}).textContent || '',
    }));
  });
  const hz = rows.filter(r => r.icao === 'LLHZ');
  expect(hz.length).toBeGreaterThan(1);
  // The field's own name leads every one of its rows...
  const field = hz[0].label.split(' ')[0];
  expect(hz.every(r => r.label.startsWith(field))).toBe(true);
  // ...and the services are named, not left to the reader.
  expect(hz.some(r => /Tower$/.test(r.label))).toBe(true);
  expect(hz.some(r => /Clearance$/.test(r.label))).toBe(true);
  // The code is still there, under the name, as in the charts window.
  expect(hz.every(r => r.code === 'LLHZ')).toBe(true);
});

test('a call sign with no field of its own keeps its own name', async ({ page }) => {
  await boot(page, LIVE);
  const orphan = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    const tr = Array.from(document.querySelectorAll('.charts-freq-section tbody tr'))
      .find(t => !t.dataset.icao && t.querySelector('.charts-freq-label'));
    return tr ? (tr.querySelector('.charts-freq-label').textContent || '') : null;
  });
  if (orphan !== null) expect(orphan.trim()).not.toBe('Tower');
});

// ...and in Hebrew the field's Hebrew name leads, with the service in Hebrew after it.
test('Hebrew names the field in Hebrew', async ({ page }) => {
  await page.route(NOTAM_RE, r => r.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(feed(LIVE)) }));
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof showFreqTableModal === 'function' && window.notams !== null);
  const hz = await page.evaluate(async () => {
    showFreqTableModal();
    for (let i = 0; i < 40 && !document.querySelector('.charts-freq-section table'); i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    return Array.from(document.querySelectorAll('.charts-freq-section tbody tr'))
      .filter(tr => tr.dataset.icao === 'LLHZ')
      .map(tr => (tr.querySelector('.charts-freq-label') || {}).textContent || '');
  });
  expect(hz.length).toBeGreaterThan(1);
  expect(hz.every(l => l.startsWith('הרצליה'))).toBe(true);
  expect(hz.some(l => l.endsWith('מגדל'))).toBe(true);
  expect(hz.some(l => l.endsWith('קלירנס'))).toBe(true);
});

// One published before it starts (C2761/26, Herzliya): the rows keep today's frequencies, and a
// line of its own says what changes and when. It goes when the NOTAM starts and the ring comes.
const COMING = [{ id: 'C2761/26', icao: 'LLHZ', type: 'CACF',
  text: 'TWR FREQ TEMPO CHG TO 125.600MHZ, CLEARANCE (CPT) FREQ CHG TO 118.550MHZ.',
  start: '2035-01-01T00:01:00Z', end: '2035-03-31T21:59:00Z', geom: null }];
const comingLine = (page) => page.locator('#insp-body .freq-notam-coming .freq-notam-btn');

test('a change that has not started is a dated line; the rows keep today\'s frequencies', async ({ page }) => {
  await boot(page, COMING);
  const rows = await openField(page, 'LLHZ');
  expect(rows.find(r => /clearance-row/.test(r.cls)).val).toBe('121.70');
  expect(rows.filter(r => /freq-notam-changed/.test(r.cls))).toEqual([]);
  await expect(comingLine(page)).toHaveText('From 01/01 00:01Z (C2761/26):Tower \u2066125.60\u2069 \u00b7 Clearance \u2066118.55\u2069');
  await expect(page.locator('#insp-body .freq-notam-row')).toHaveCount(1);
  await comingLine(page).click();
  await expect(page.locator('.notam-modal .notam-item')).toHaveCount(1);
  await expect(page.locator('.notam-modal .notam-item')).toContainText('C2761/26');
});

test('at a time after its start the line gives way to the ringed rows', async ({ page }) => {
  await boot(page, COMING);
  await page.evaluate(() => { window.notamViewTime = Date.parse('2035-01-02T00:00:00Z'); });
  const rows = await openField(page, 'LLHZ');
  expect(rows.find(r => /clearance-row/.test(r.cls)).val).toBe('118.55');
  await expect(comingLine(page)).toHaveCount(0);
  await expect(page.locator('#insp-body .freq-notam-row')).toHaveCount(1);
});

test('one whose wording is not read says when and which, never a frequency', async ({ page }) => {
  await boot(page, [{ ...COMING[0], text: 'TWR FREQ 122.10MHZ U/S.' }]);
  await openField(page, 'LLHZ');
  await expect(comingLine(page)).toHaveText('From 01/01 00:01Z: Frequency NOTAM: C2761/26');
  await openField(page, 'LLHA');
  await expect(comingLine(page)).toHaveCount(0);
});

test('with the applied frequencies switched off the line carries none either', async ({ page }) => {
  await boot(page, COMING);
  await page.evaluate(() => { const t = tune; window.tune = k => (k === 'featureNotamFreqRows' ? false : t(k)); });
  await openField(page, 'LLHZ');
  await expect(comingLine(page)).not.toContainText('125.60');
});

test('the time slider past the start swaps an open inspector over', async ({ page }) => {
  const start = new Date(Date.now() + 3 * 3600e3).toISOString();
  await boot(page, [{ ...COMING[0], start }]);
  await openField(page, 'LLHZ');
  await expect(comingLine(page)).toHaveCount(1);
  const slide = (h) => page.evaluate((v) => {
    const el = document.getElementById('map-time-slider');
    el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }, h);
  // A step that changes nothing here leaves the panel alone (what the pilot opened stays open).
  await page.evaluate(() => { document.querySelector('#insp-body .clearance-row').dataset.kept = '1'; });
  await slide(1);
  await expect(page.locator('#insp-body .clearance-row')).toHaveAttribute('data-kept', '1');
  await slide(6);
  await expect(comingLine(page)).toHaveCount(0);
  await expect(page.locator('#insp-body .clearance-row input')).toHaveValue('118.55');
  await slide(0);
  await expect(comingLine(page)).toHaveCount(1);
  await expect(page.locator('#insp-body .clearance-row input')).toHaveValue('121.70');
});
