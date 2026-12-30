// Which NOTAMs and SIGMETs a device hears about, and the words. A port of the on-device runner
// (mobile/shell/runners/notam-alerts.js), so a push and a local notification read the same and
// fire for the same things; tests/push-worker.spec.js runs both on one fixture set.
//
// Rules (as the runner):
//   - NOTAMs that have not ended, not announced, that touch the route (cross it, or sit at its
//     first or last field) -> one "route" alert;
//   - else NOTAMs at the home base -> one "home" alert (route or no route);
//   - either way, a NOTAM published before it starts is told at once, with its start time;
//   - SIGMETs in force over the route (route of 2+ points only) -> one "sigmet" alert.

export const TEXT = {
  en: {
    one: 'New NOTAM on your route',
    many: (n) => n + ' new NOTAMs on your route',
    homeOne: 'New NOTAM at your home base',
    homeMany: (n) => n + ' new NOTAMs at your home base',
    sigOne: 'SIGMET on your route',
    sigMany: (n) => n + ' SIGMETs on your route',
    more: (n) => 'and ' + n + ' more',
    from: (s) => 'from ' + s,
  },
  he: {
    one: 'NOTAM חדש במסלול שלך',
    many: (n) => n + ' הודעות NOTAM חדשות במסלול שלך',
    homeOne: 'NOTAM חדש בשדה הבית שלך',
    homeMany: (n) => n + ' הודעות NOTAM חדשות בשדה הבית שלך',
    sigOne: 'SIGMET במסלול שלך',
    sigMany: (n) => n + ' הודעות SIGMET במסלול שלך',
    more: (n) => 'ועוד ' + n,
    // Isolated: the text around it is Latin, and loose digits after Hebrew swap date and time.
    from: (s) => '\u2067מ־\u2066' + s + '\u2069\u2069',
  },
};

// --- geometry (degrees in, kilometres out; flat earth over a leg, as the app does) ------------
function toXY(p, lat0) {
  const k = Math.PI / 180;
  return [p[1] * 111.32 * Math.cos(lat0 * k), p[0] * 110.57];
}
function perpKm(pt, a, b) {
  const lat0 = (a[0] + b[0]) / 2;
  const P = toXY(pt, lat0), A = toXY(a, lat0), B = toXY(b, lat0);
  const dx = B[0] - A[0], dy = B[1] - A[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = A[0] + t * dx - P[0], y = A[1] + t * dy - P[1];
  return Math.sqrt(x * x + y * y);
}
function segsCross(p1, p2, p3, p4) {
  const o = (a, b, c) => (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
  const d1 = o(p3, p4, p1), d2 = o(p3, p4, p2), d3 = o(p1, p2, p3), d4 = o(p1, p2, p4);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
function inPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (((a[0] > pt[0]) !== (b[0] > pt[0])) &&
        (pt[1] < (b[1] - a[1]) * (pt[0] - a[0]) / (b[0] - a[0]) + a[1])) inside = !inside;
  }
  return inside;
}
function lineHitsRoute(coords, route) {
  for (let i = 1; i < coords.length; i++) {
    for (let j = 1; j < route.length; j++) {
      if (segsCross(coords[i - 1], coords[i], route[j - 1], route[j])) return true;
    }
  }
  return false;
}

export function touchesRoute(n, route) {
  const g = n && n.geom;
  if (!g) return false;
  if (g.type === 'circle' && isFinite(g.lat) && isFinite(g.lng)) {
    const rKm = Math.max(0, Number(g.radiusNm) || 0) * 1.852;
    for (let i = 1; i < route.length; i++) if (perpKm([g.lat, g.lng], route[i - 1], route[i]) <= rKm) return true;
    return false;
  }
  const c = Array.isArray(g.coords) ? g.coords : [];
  if (g.type === 'polygon' && c.length >= 3) {
    for (const p of route) if (inPolygon(p, c)) return true;
    return lineHitsRoute(c.concat([c[0]]), route);
  }
  if (g.type === 'line' && c.length >= 2) return lineHitsRoute(c, route);
  return false;
}

export function ended(n, now) {
  const e = Date.parse((n && n.end) || '');
  return isFinite(e) && e <= now;
}
// '31/01 00:01Z' for a NOTAM that has not started, in the order of the app's Settings -> Date
// format (day first until the app says), else ''.
export function startStamp(n, now, format) {
  const s = Date.parse((n && n.start) || '');
  if (!isFinite(s) || s <= now) return '';
  const iso = new Date(s).toISOString(), m = iso.slice(5, 7), d = iso.slice(8, 10);
  return (format === 'ymd' ? m + '-' + d : format === 'mdy' ? m + '/' + d : d + '/' + m) + ' ' + iso.slice(11, 16) + 'Z';
}

// A SIGMET has no id: its raw text (else its hazard and validity) names it.
export function sigmetKey(s) {
  return String(s.raw || [s.hazard, s.qualifier, s.validFrom, s.validTo].join('|')).slice(0, 200);
}
// NOAA's validity is UNIX seconds; 0 or absent is an open bound.
export function sigmetInForce(s, now) {
  const from = s.validFrom > 0 ? s.validFrom * 1000 : NaN, to = s.validTo > 0 ? s.validTo * 1000 : NaN;
  if (isFinite(from) && now < from) return false;
  if (isFinite(to) && now > to) return false;
  return true;
}

export function body(lines, t) {
  return lines.slice(0, 3).join(' · ') + (lines.length > 3 ? ' · ' + t.more(lines.length - 3) : '');
}

// device: {home, ends: string[], route: [[lat,lng]]}; announced: Set of NOTAM ids.
export function notamMatches(device, notams, now, announced = new Set()) {
  const route = Array.isArray(device.route) ? device.route : [];
  const hasRoute = route.length >= 2;
  const ends = new Set((device.ends || []).map(s => String(s).toUpperCase()));
  const home = String(device.home || '').toUpperCase();
  const out = { route: [], home: [] };
  for (const n of Array.isArray(notams) ? notams : []) {
    if (!n || !n.id || announced.has(String(n.id)) || ended(n, now)) continue;
    const at = String(n.icao || '').toUpperCase();
    if (hasRoute && (ends.has(at) || touchesRoute(n, route))) out.route.push(n);
    else if (home && at === home) out.home.push(n);
  }
  return out;
}

// announced: Set holding SIGMET keys too.
export function sigmetMatches(device, sigmets, now, announced = new Set()) {
  const route = Array.isArray(device.route) ? device.route : [];
  if (route.length < 2) return [];
  const out = [], seen = new Set();
  for (const s of Array.isArray(sigmets) ? sigmets : []) {
    if (!s || !Array.isArray(s.coords) || s.coords.length < 3 || !sigmetInForce(s, now)) continue;
    const key = sigmetKey(s);
    if (announced.has(key) || seen.has(key)) continue;
    if (touchesRoute({ geom: { type: 'polygon', coords: s.coords } }, route)) { out.push(s); seen.add(key); }
  }
  return out;
}

// Every alert a device gets for these feeds: [{kind:'route'|'home'|'sigmet', title, body, ids}].
// Pass notams or sigmets as null to skip that kind.
export function alerts(device, notams, sigmets, now, announced = new Set()) {
  const t = TEXT[device.lang] || TEXT.en;
  const label = (n) => {
    const from = startStamp(n, now, device.dateFormat);
    return n.id + ' ' + (n.icao || '') + (from ? ' ' + t.from(from) : '');
  };
  const out = [];
  if (notams) {
    const m = notamMatches(device, notams, now, announced);
    if (m.route.length) out.push({ kind: 'route', title: m.route.length === 1 ? t.one : t.many(m.route.length), body: body(m.route.map(label), t), ids: m.route.map(n => String(n.id)) });
    if (m.home.length) out.push({ kind: 'home', title: m.home.length === 1 ? t.homeOne : t.homeMany(m.home.length), body: body(m.home.map(label), t), ids: m.home.map(n => String(n.id)) });
  }
  if (sigmets) {
    const s = sigmetMatches(device, sigmets, now, announced);
    if (s.length) out.push({ kind: 'sigmet', title: s.length === 1 ? t.sigOne : t.sigMany(s.length), body: body(s.map(x => [x.qualifier, x.hazard].filter(Boolean).join(' ') || 'SIGMET'), t), ids: s.map(sigmetKey) });
  }
  return out;
}
