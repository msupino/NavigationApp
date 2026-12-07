// @ts-check
// The airways of AIP ENR 3.1, read by scripts/extract-ats-routes.py. These checks hold the
// file to what an airway is: every segment joins two known points, can be flown at least one
// way, and runs in its route's order; and the printed distance agrees with the printed points
// -- except the three segments where the AIP's own distance disagrees with its own coordinates.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'data', f), 'utf8'));
const data = read('ats-airways.json');
const nodes = read('ats-route-graph.json').nodes;
const point = (c) => nodes[c] || data.extraPoints[c];

// Printed distance vs the printed coordinates, reported by the script as FLAG lines.
const KNOWN_DISTANCE_MISPRINTS = ['J10 MZD-MALUQ', 'J14 MEGID-BARZI', 'L53 GOBRI-ITERO'];

function nm(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(h));
}

test('every segment joins two known points', () => {
  expect(data.segments.length).toBeGreaterThan(100);
  for (const s of data.segments) {
    expect(point(s.from), `${s.route} ${s.from}`).toBeTruthy();
    expect(point(s.to), `${s.route} ${s.to}`).toBeTruthy();
  }
});

test('every segment can be flown at least one way, and one-way means no backward', () => {
  for (const s of data.segments) {
    const tag = `${s.route} ${s.from}-${s.to}`;
    expect(s.forward || s.backward, tag).toBeTruthy();
    expect(s.oneWay, tag).toBe(s.backward === null);
    expect(s.mea, tag).not.toBe(0);
  }
});

test('each route\'s segments run in its points\' order, gaps only where the reader skipped', () => {
  for (const [id, r] of Object.entries(data.routes)) {
    const skipped = new Set((r.skipped || []).map(([a, b]) => a + '|' + b));
    const expected = [];
    for (let i = 1; i < r.points.length; i++) {
      const k = r.points[i - 1] + '|' + r.points[i];
      if (!skipped.has(k)) expected.push(k);
    }
    const got = data.segments.filter(s => s.route === id).map(s => s.from + '|' + s.to);
    expect(got, id).toEqual(expected);
  }
});

test('printed distances agree with the printed points, but for the known misprints', () => {
  for (const s of data.segments) {
    const tag = `${s.route} ${s.from}-${s.to}`;
    const off = Math.abs(nm(point(s.from), point(s.to)) - s.distanceNm);
    if (KNOWN_DISTANCE_MISPRINTS.includes(tag)) expect(off, tag).toBeGreaterThan(0.5);
    else expect(off, tag).toBeLessThanOrEqual(0.5);
  }
});
