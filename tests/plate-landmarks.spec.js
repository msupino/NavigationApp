// @ts-check
// Every airfield sheet must lie where it says it does. fixtures/plate-landmarks.json holds, in pixels
// of the shipped image, things each sheet PRINTS whose position is known: its own latitude and
// longitude lines, a VOR or fix with coordinates, the runway, or the CVFR chart's reporting points.
// The sheet's corners must carry each pixel to that position. Most sheets are printed turned about
// one degree from true north, and that was ignored: the instrument sheets were up to 3 km out at a
// corner, the LLHZ training areas 770 m.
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

// Where a printed thing really is. A grid line fixes one of the two, the other is null.
function truePos(q) {
  if (!q.at) return [q.lat ?? null, q.lng ?? null];
  if (q.at.startsWith('RWY ')) {
    const g = field(q.at.slice(4)).runwayGeom[0];
    return [(g[0] + g[2]) / 2, (g[1] + g[3]) / 2];
  }
  return [nodes[q.at].lat, nodes[q.at].lng];
}

// Pixel -> lat/lng the way the map draws the image: a straight mapping in Mercator.
function place(o, fx, fy) {
  const tl = o.tl || [o.ne[0], o.sw[1]], tr = o.tr || o.ne, bl = o.bl || o.sw;
  const at = (i, f) => f(tl[i]) + (f(tr[i]) - f(tl[i])) * fx + (f(bl[i]) - f(tl[i])) * fy;
  return [unMercY(at(0, mercY)), at(1, (v) => v)];
}

function metres(a, b) {
  const dLat = b[0] === null ? 0 : (a[0] - b[0]) * 111000;
  const dLng = b[1] === null ? 0 : (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

for (const p of plates) {
  test(`${p.airfield} ${p.layer} lies where it says`, () => {
    const ifr = p.layer.startsWith('ifr:');
    const o = ifr ? field(p.airfield).ifr_overlays.find((s) => s.png === p.layer.slice(4))
      : field(p.airfield)[p.layer];
    const dir = ifr ? 'ifr-img' : p.layer.split('_')[0] + '-img';
    const png = fs.readFileSync(path.join(__dirname, '..', 'docs', dir, o.png));
    // A redrawn sheet needs its points measured again.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], 'image size').toEqual(p.size);
    const off = p.points.map((q) => metres(place(o, q.x / p.size[0], q.y / p.size[1]), truePos(q)));
    const detail = p.points.map((q, i) => `${q.at || q.lat || q.lng} ${Math.round(off[i])} m`).join(', ');
    // Reporting points are symbols the CVFR chart places by eye; printed lines and fixes are exact.
    const symbols = p.points.some((q) => q.at && !q.at.startsWith('RWY '));
    const sorted = [...off].sort((a, b) => a - b);
    expect(sorted[Math.floor((off.length - 1) / 2)], `median: ${detail}`).toBeLessThan(symbols ? 100 : 60);
    expect(sorted[off.length - 1], `worst: ${detail}`).toBeLessThan(symbols ? 200 : 130);
    // ...and turned the way it is printed: one right point alone would not show a lost degree.
    const a = place(o, 0, 0), b = place(o, 1, 0);
    const tilt = Math.atan2(mercY(a[0]) - mercY(b[0]), ((b[1] - a[1]) * Math.PI) / 180) * 180 / Math.PI;
    expect(Math.abs(tilt - p.tilt), `tilt ${tilt.toFixed(2)}`).toBeLessThan(0.15);
  });
}
