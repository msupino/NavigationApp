// @ts-check
// The South CVFR route data was re-read against the CAA's sheet 2/25 (2 Oct 2025), which replaced
// 1/23. scripts/cvfr-sign-check.py lists the legs whose yellow altitude tags disagree with the
// graph; two were wrong on both editions (a double-ended tag read as an arrow, a neighbouring
// leg's tag) and two were still placeholders. Army airways keep their airway-table altitudes:
// the yellow tags beside their blue lines are not theirs.
// Data only: no browser, no network.
const { test, expect } = require('./_setup');
const { readFileSync } = require('fs');
const { join } = require('path');

const root = join(__dirname, '..');
const graph = JSON.parse(readFileSync(join(root, 'docs/data/cvfr-route-graph.json'), 'utf8'));
const sheets = JSON.parse(readFileSync(join(root, 'scripts/cvfr-sheets.json'), 'utf8'));
const notes = JSON.parse(readFileSync(join(root, 'scripts/cvfr-altitude-extraction-notes.json'), 'utf8'));

function edge(a, b) {
  const rows = (graph.edges[a] || []).filter(e => e.to === b);
  expect(rows, `${a}->${b} is in the graph once`).toHaveLength(1);
  return rows[0];
}

// [from, to, altitude flown from->to, altitude flown to->from], as printed on 2/25.
const READ = [
  ['KUVSH', 'LLBS', 2000, 2000],     // one tag pointed at both ends
  ['KUVSH', 'NCITY', 2500, 2000],
  ['LLER', 'SAMAR', 3000, 2500],     // was an unknown placeholder
  ['LLMZ', 'ZOHAR', 3500, 4000],     // was an unknown placeholder; runs straight through MMORR
];

for (const [a, b, there, back] of READ) {
  test(`cvfr graph: ${a}-${b} flies ${there} toward ${b} and ${back} back, both rows`, () => {
    const ab = edge(a, b), ba = edge(b, a);
    expect([ab.inboundAltitude, ab.outboundAltitude]).toEqual([there, back]);
    expect([ba.inboundAltitude, ba.outboundAltitude]).toEqual([back, there]);
    expect(ab.status).toBe('candidate');
    expect(ab.oneWay).toBeFalsy();
  });
}

test('army airways keep their airway-table altitudes, not the civil tags beside them', () => {
  for (const [a, b, there, back] of [['LLHB', 'NASIH', 2500, 3000], ['LLOV', 'SIZFN', 3000, 2500]]) {
    const ab = edge(a, b);
    expect(ab.armyAirway).toBe(true);
    expect([ab.inboundAltitude, ab.outboundAltitude]).toEqual([there, back]);
  }
});

test('the graph, the review ledger and the sheet watcher all name the same South sheet', () => {
  const used = sheets.sheets.south.used;
  expect(used.edition).toMatch(/^2\/25\b/);
  for (const charts of [graph.sourceCharts, notes.sourceCharts]) {
    const south = charts.find(c => c.id === 'south');
    expect(south.url).toBe(used.url);
    expect(south.title).toContain('2/25');
  }
  const north = graph.sourceCharts.find(c => c.id === 'north');
  expect(decodeURIComponent(north.url)).toBe(decodeURIComponent(sheets.sheets.north.used.url));
});

test('the ledger carries the same altitudes as the graph for the re-read legs', () => {
  for (const [a, b, there, back] of READ) {
    const s = notes.segments.find(x => (x.from === a && x.to === b) || (x.from === b && x.to === a));
    expect(s, `${a}-${b} has a ledger row`).toBeTruthy();
    const pair = s.from === a ? [there, back] : [back, there];
    expect([s.inboundAltitude, s.outboundAltitude]).toEqual(pair);
    expect(s.chart).toContain('2/25');
  }
});
