// A made-up flight, one fix a second with a receiver's noise: taxi, a minute's wait at the holding
// point, takeoff from Herzliya, a climb along a straight leg, level, two full turns, descent,
// landing at Haifa and taxi in. Returns { fixes, at: seconds of each event, plan }.
function flight(opts) {
  const o = Object.assign({ t0: Date.UTC(2027, 0, 1, 8, 0, 0), noise: 1 }, opts);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const from = { lat: 32.1806, lng: 34.8347 }, to = { lat: 32.8094, lng: 35.0431 };
  const rad = Math.PI / 180, fixes = [], at = {};
  let lat = from.lat - 0.004, lng = from.lng - 0.002, kt = 0, hdg = 15.6, ft = 120, t = 0, na = 0, nx = 0, ny = 0;
  const run = (sec, f) => {
    for (let i = 0; i < sec; i++, t++) {
      const g = f(i / sec, i);
      kt = g.kt === undefined ? kt : g.kt; hdg = g.hdg === undefined ? hdg : g.hdg; ft += (g.fpm || 0) / 60;
      const m = kt * 0.514444;
      lat += m * Math.cos(hdg * rad) / 111320; lng += m * Math.sin(hdg * rad) / (111320 * Math.cos(lat * rad));
      na = na * 0.95 + rnd() * 1.2 * o.noise; nx = nx * 0.95 + rnd() * 1 * o.noise; ny = ny * 0.95 + rnd() * 1 * o.noise;
      fixes.push({ lat: lat + ny / 111320, lng: lng + nx / 94000, t: o.t0 + t * 1000, alt: ft / 3.28084 + na, acc: 5, msl: 1 });
    }
  };
  const home = () => { const dy = to.lat - lat, dx = (to.lng - lng) * Math.cos(lat * rad); return Math.atan2(dx, dy) / rad; };
  run(40, () => ({ kt: 0 })); at.taxi = t;
  run(90, () => ({ kt: 9 }));
  run(60, () => ({ kt: 0 })); at.roll = t;
  run(20, f => ({ kt: f * 62 })); at.off = t;
  run(240, f => ({ kt: 62 + 18 * f, fpm: 600, hdg: home() })); at.level = t;
  run(300, () => ({ kt: 95, hdg: home() })); at.turns = t;
  const h0 = hdg;
  run(240, (f, i) => ({ kt: 90, hdg: (h0 + i * 3) % 360 })); at.on = t;
  const left = () => Math.hypot(to.lat - lat, (to.lng - lng) * Math.cos(lat * rad)) * 60;
  const cruise = Math.max(0, Math.round((left() - 2.4 * 2.3) / 95 * 3600));
  run(cruise, () => ({ kt: 95, hdg: home() })); at.down = t;
  run(245, () => ({ kt: 82, fpm: -600, hdg: home() })); at.touch = t;
  run(20, f => ({ kt: 60 * (1 - f) }));
  run(60, () => ({ kt: 8, hdg: 90 }));
  run(30, () => ({ kt: 0 }));
  const leg = { inboundAltitude: 2500, outboundAltitude: 'NaN', flightSpeed: 90, outboundSpeed: 90, inLabel: { a: 0, p: 0 }, outLabel: { a: 0, p: 0 } };
  return { fixes, at, plan: { waypoints: [{ ...from, name: 'LLHZ' }, { ...to, name: 'LLHA' }], legs: [leg], notes: [] } };
}
module.exports = { flight };
