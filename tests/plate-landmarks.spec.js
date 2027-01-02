// @ts-check
// Every airfield plate must sit on the CVFR chart underneath it. fixtures/plate-landmarks.json holds
// where each plate PRINTS a reporting point (or its runway), in pixels of the shipped image; the
// plate's corners must carry that pixel to where the chart draws the same point. LLHZ's training
// areas were up to 770 m out in the north, and several circuits ignored the plate's own grid tilt.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const read = (p) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', p), 'utf8'));
const plates = read('tests/fixtures/plate-landmarks.json');
const { airfields } = read('docs/data/airfields.json');
const nodes = read('docs/data/cvfr-route-graph.json').nodes;
const field = (n) => airfields.find((a) => a.name === n);

const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const unMercY = (y) => (Math.atan(Math.exp(y)) * 360) / Math.PI - 90;

// The chart's own position of a point: a reporting point, or the middle of the runway it draws.
function chartPos(at) {
  if (at.startsWith('RWY ')) {
    const r = field(at.slice(4)).runwayChart[0];
    return [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
  }
  return [nodes[at].lat, nodes[at].lng];
}

// Pixel -> lat/lng the way the map draws the image: a straight mapping in Mercator.
function place(o, fx, fy) {
  const tl = o.tl || [o.ne[0], o.sw[1]], tr = o.tr || o.ne, bl = o.bl || o.sw;
  const at = (i, f) => f(tl[i]) + (f(tr[i]) - f(tl[i])) * fx + (f(bl[i]) - f(tl[i])) * fy;
  return [unMercY(at(0, mercY)), at(1, (v) => v)];
}

function metres(a, b) {
  return Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));
}

for (const p of plates) {
  test(`${p.airfield} ${p.layer} sits on the chart`, () => {
    const o = field(p.airfield)[p.layer];
    const png = fs.readFileSync(path.join(__dirname, '..', 'docs', p.layer.split('_')[0] + '-img', o.png));
    // A redrawn plate needs its points measured again.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], 'image size').toEqual(p.size);
    const off = p.points.map((q) => metres(place(o, q.x / p.size[0], q.y / p.size[1]), chartPos(q.at)));
    // A circuit is drawn large (5-20 m a pixel) round one runway, so it is held tighter.
    const [mid, worst] = p.layer === 'circuit_overlay' ? [80, 80] : [160, 240];
    const sorted = [...off].sort((a, b) => a - b);
    const detail = p.points.map((q, i) => `${q.at} ${Math.round(off[i])} m`).join(', ');
    expect(sorted[Math.floor((off.length - 1) / 2)], `median: ${detail}`).toBeLessThan(mid);
    expect(sorted[off.length - 1], `worst: ${detail}`).toBeLessThan(worst);
  });
}
