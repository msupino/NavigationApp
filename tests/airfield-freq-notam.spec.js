// @ts-check
// A frequency NOTAM is surfaced as a POINTER, never as a value. The published frequency
// stays what the app shows; the badge says "there is a NOTAM about a frequency here".
//
// Not parsing the value is the point. A NOTAM frequency is true today, not in general, so
// baking one into airfields.json beside `clearance` would freeze a temporary claim into a
// file meaning "published truth" — how closedHint and openFromHourHint both went wrong.
// And a mis-parse puts a pilot on the wrong frequency, which is worse than making them
// read the NOTAM.
const { test, expect } = require('./_setup');

const RE = /notam-data\/notam\.json/;
const FAR = '2035-12-31T23:59:00Z';
const DATA = {
  generatedAt: '2026-08-11T09:00:00Z', fir: 'LLLL',
  notams: [
    { id: 'F1/26', icao: 'LLHZ', end: FAR, geom: null,
      text: 'F1/26 LLHZ E) TWR FREQ CHANGED TO 125.6 MHZ.' },
    { id: 'F2/26', icao: 'LLHZ', end: FAR, geom: null,
      text: 'F2/26 LLHZ E) CRANE ERECTED 1.2NM SW OF ARP.' },
    { id: 'F3/26', icao: 'LLBG', end: FAR, geom: null,
      text: 'F3/26 LLBG E) ATIS 130.2 OUT OF SERVICE.' },
  ],
};

async function boot(page) {
  await page.route(RE, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DATA) }));
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof airfieldFreqNotams === 'function' && document.getElementById('notam-cb'));
  // The overlay toggle is what fetches the feed — same path the NOTAM specs use.
  await page.evaluate(() => { const cb = document.getElementById('notam-cb'); if (!cb.checked) cb.click(); });
  await page.waitForFunction(() => Array.isArray(notams) && notams.length > 0, null, { timeout: 15000 });
}

test('it points at frequency NOTAMs for that airfield only', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => ({
    hz: airfieldFreqNotams('LLHZ').map(n => n.id),
    bg: airfieldFreqNotams('LLBG').map(n => n.id),
    lower: airfieldFreqNotams('llhz').map(n => n.id),
    none: airfieldFreqNotams('LLER').map(n => n.id),
    blank: airfieldFreqNotams('').map(n => n.id),
  }));
  expect(out.hz).toEqual(['F1/26']);        // the crane NOTAM is not a frequency one
  expect(out.bg).toEqual(['F3/26']);        // ATIS counts; scoped to its own field
  expect(out.lower).toEqual(['F1/26']);     // ICAO match is case-insensitive
  expect(out.none).toEqual([]);
  expect(out.blank).toEqual([]);
});

test('the published frequency is never replaced by the NOTAM value', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const af = airfieldByIcao('LLHZ');
    return { published: af && af.clearance, hits: airfieldFreqNotams('LLHZ').length };
  });
  // A NOTAM says 125.6. The dataset still says what the chart says, untouched.
  expect(out.hits).toBe(1);
  expect(out.published).toContain('121.70');
  expect(out.published).not.toContain('125.6');
});

test('the airfield inspector shows a pointer row, and it opens the NOTAM', async ({ page }) => {
  await boot(page);
  // Select LLHZ's airfield and open its inspector, as a pilot would.
  const shown = await page.evaluate(async () => {
    await loadAirfields();
    const i = airfields.findIndex(a => a.name === 'LLHZ');
    state.selected = { type: 'airfield', index: i };
    showInspector();
    const btn = document.querySelector('.freq-notam-row .freq-notam-btn');
    const cRow = document.querySelector('.clearance-row');
    const cInput = cRow ? cRow.querySelector('input') : null;
    return {
      note: btn ? btn.textContent : null,
      clearance: cInput ? cInput.value : (cRow ? cRow.textContent : null),
    };
  });
  // The pointer names the NOTAM...
  expect(shown.note).toContain('F1/26');
  // ...and never a frequency: not the NOTAM's 125.6, not any number of its own.
  expect(shown.note).not.toContain('125.6');
  expect(shown.note).not.toMatch(/1[0-3][0-9]\.[0-9]/);
  // The published frequency row is untouched beside it.
  expect(shown.clearance).toContain('121.70');
});

test('no frequency NOTAM, no row', async ({ page }) => {
  await boot(page);
  const has = await page.evaluate(async () => {
    await loadAirfields();
    // LLER has no NOTAM in the fixture at all.
    const i = airfields.findIndex(a => a.name === 'LLER');
    if (i < 0) return 'no-such-field';
    state.selected = { type: 'airfield', index: i };
    showInspector();
    return !!document.querySelector('.freq-notam-row');
  });
  expect(has === false || has === 'no-such-field').toBe(true);
});

test('the pointer opens only that field\'s frequency NOTAMs, not the whole feed', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    await loadAirfields();
    const i = airfields.findIndex(a => a.name === 'LLHZ');
    state.selected = { type: 'airfield', index: i };
    showInspector();
    document.querySelector('.freq-notam-row .freq-notam-btn').click();
    const rows = [...document.querySelectorAll('.modal.notam-modal .notam-item, .modal.notam-modal .notam-row')];
    const txt = document.querySelector('.modal.notam-modal').textContent;
    return { count: rows.length, txt };
  });
  // LLHZ's frequency NOTAM is F1/26. The crane NOTAM at the same field (F2/26) and
  // LLBG's ATIS one (F3/26) are NOT the answer to "what is this frequency note".
  expect(out.txt).toContain('F1/26');
  expect(out.txt).not.toContain('F2/26');
  expect(out.txt).not.toContain('F3/26');
});

// Pressing one opens its airfield's inspector, where the frequencies are (reported). It used to
// move the map and blink the badge, and one that had not started did nothing at all.
const PRESS = {
  generatedAt: '2026-08-11T09:00:00Z', fir: 'LLLL',
  notams: [
    { id: 'P1/26', icao: 'LLHA', type: 'CACS', start: '2026-01-01T00:00:00Z', end: 'PERM', geom: null,
      text: 'NEW FREQ INSTL FOR CLEARANCE BFR TAXI (CPT) 121.800MHZ.' },
    { id: 'P2/26', icao: 'LLHZ', type: 'CACF', start: '2035-01-01T00:01:00Z', end: FAR, geom: null,
      text: 'TWR FREQ TEMPO CHG TO 125.600MHZ.' },
    { id: 'P3/26', icao: 'LLHZ', type: 'MRLT', start: '2026-01-01T00:00:00Z', end: FAR, geom: null,
      text: 'FENCE PENETRATING NW OF RWY 10.' },
    { id: 'P4/26', icao: 'LLHA', type: 'WULW', start: '2026-01-01T00:00:00Z', end: FAR,
      geom: { type: 'circle', lat: 32.6, lng: 35.2, radiusNm: 3 }, text: 'UAS ACT. CTC TWR 121.800MHZ.' },
    { id: 'P5/26', icao: 'LLLL', type: 'CACF', start: '2026-01-01T00:00:00Z', end: FAR, geom: null,
      text: 'SHANUN CTL FREQ CHG TO 122.900MHZ.' },
  ],
};
async function bootPress(page) {
  await page.route(RE, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PRESS) }));
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof showNotamModal === 'function' && document.getElementById('notam-cb'));
  await page.evaluate(() => { const cb = document.getElementById('notam-cb'); if (!cb.checked) cb.click(); });
  await page.waitForFunction(() => Array.isArray(notams) && notams.length === 5, null, { timeout: 15000 });
  await page.evaluate(() => loadAirfields());
}
const selected = (page) => page.evaluate(() => (state.selected && state.selected.type === 'airfield'
  ? airfields[state.selected.index].name : null));
const row = (page, id) => page.locator('.notam-modal .notam-item', { hasText: id });

test('pressing a frequency NOTAM opens the inspector of its airfield', async ({ page }) => {
  await bootPress(page);
  await page.evaluate(() => showNotamModal());
  await expect(row(page, 'P1/26')).toHaveAttribute('title', await page.evaluate(() => S.notamOpenAirfield));
  await row(page, 'P1/26').click();
  await expect(page.locator('.notam-modal')).toHaveCount(0);
  expect(await selected(page)).toBe('LLHA');
  await expect(page.locator('#inspector')).toBeVisible();
  await expect(page.locator('#inspector .freq-notam-btn')).toContainText('P1/26');
  await expect.poll(() => page.evaluate(() => {
    const af = airfieldByIcao('LLHA'); return map.getBounds().contains([af.lat, af.lng]);
  })).toBe(true);
});

// Asked: "highlight the line in inspector on freq change? it currently blinks on the airfield".
test('the line the NOTAM is about blinks, not the airfield on the map, and only that line', async ({ page }) => {
  await bootPress(page);
  const flashed = page.locator('#insp-body .freq-notam-flash');
  await page.evaluate(() => showNotamModal());
  await row(page, 'P1/26').click();
  await expect(flashed).toHaveCount(1);
  await expect(flashed).toHaveClass(/clearance-row/);     // the changed frequency, not the pointer under it
  await expect(page.locator('.search-flash-ring')).toHaveCount(0);
  await page.evaluate(() => showInspector());             // the panel rebuilds while call signs load
  await expect(flashed).toHaveCount(1);
  await expect(flashed).toHaveCount(0, { timeout: 6000 });
  await page.evaluate(() => showInspector());
  await expect(flashed).toHaveCount(0);
  await page.evaluate(() => showNotamModal());
  await row(page, 'P2/26').click();                       // not started: its dated line
  await expect(flashed).toHaveCount(1);
  await expect(flashed).toHaveClass(/freq-notam-coming/);
});

test('on a phone the frequencies are in sight, not below the fold', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await bootPress(page);
  await page.evaluate(() => showNotamModal());
  await row(page, 'P1/26').click();
  await page.waitForTimeout(800);   // the weather rows fill in: the scroll must hold
  const seen = await page.evaluate(() => ['.clearance-row', '.freq-notam-row'].map((q) => {
    const el = document.querySelector('#insp-body ' + q), r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
  }));
  expect(seen).toEqual([true, true]);
});

test('one that has not started opens it too, and from the keyboard', async ({ page }) => {
  await bootPress(page);
  await page.evaluate(() => showNotamModal(null, { timeFrame: 'all' }));
  await row(page, 'P2/26').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.notam-modal')).toHaveCount(0);
  expect(await selected(page)).toBe('LLHZ');
});

test('other NOTAMs keep showing on the map; an FIR-wide frequency has no airfield to open', async ({ page }) => {
  await bootPress(page);
  for (const id of ['P3/26', 'P4/26']) {
    await page.evaluate(() => { state.selected = null; showNotamModal(); });
    await row(page, id).click();
    await expect(page.locator('.notam-modal')).toHaveCount(0);
    expect(await selected(page)).toBeNull();
  }
  await page.evaluate(() => showNotamModal());
  await expect(row(page, 'P5/26')).not.toHaveClass(/notam-item-clickable/);
});

test('opened from a chart that stays behind, it closes that chart: the inspector is not left under it', async ({ page }) => {
  await bootPress(page);
  await page.evaluate(() => {
    const b = document.createElement('div'); b.className = 'modal-back'; b.dataset.chartModal = 'freq';
    b._navaidClose = () => b.remove(); document.body.appendChild(b);
    showNotamModal(notams.filter(n => n.id === 'P1/26'), { keepCharts: true });
  });
  await row(page, 'P1/26').click();
  await expect(page.locator('.modal-back')).toHaveCount(0);
  expect(await selected(page)).toBe('LLHA');
});

test('found by search, it opens the airfield as well', async ({ page }) => {
  await bootPress(page);
  await page.locator('#wp-search').fill('P1/26');
  await page.locator('#wp-search-results > *', { hasText: 'P1/26' }).first().click();
  expect(await selected(page)).toBe('LLHA');
});
