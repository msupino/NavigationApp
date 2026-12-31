// Which NOTAMs, SIGMETs and AIRMETs a device hears about, and the words. A port of the on-device runner
// (mobile/shell/runners/notam-alerts.js), so a push and a local notification read the same and
// fire for the same things; tests/push-worker.spec.js runs both on one fixture set.
//
// Rules (as the runner):
//   - NOTAMs that have not ended, not announced, that touch the route (cross it, or sit at its
//     first or last field) -> one "route" alert;
//   - else NOTAMs at the home base -> one "home" alert (route or no route);
//   - either way, a NOTAM published before it starts is told at once, with its start time;
//   - else NOTAMs that touch a saved route the pilot marked -> one "saved" alert, by its name;
//   - else NOTAMs for the whole FIR (LLLL) that give no area -> one "fir" alert: a border strip or GPS
//     trouble cannot be matched to a route, and must not be missed;
//   - one already told that starts within 24 hours, then within 12 -> one "start" reminder for all
//     that are due, unless the pilot turned reminders off (device.remind === false). Told for the
//     first time inside a window, that window's reminder is not sent: the alert just said so;
//   - SIGMETs in force over the route (route of 2+ points only) -> one "sigmet" alert;
//   - AIRMETs over the route that have not ended -> one "airmet" alert, once a day per hazard:
//     the IMS reissues them every few hours under a new id. Saved routes get no weather.

const hoursEn = (h) => (h === 1 ? '1 hour' : h + ' hours');
const hoursHe = (h) => (h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : h + ' שעות');

export const TEXT = {
  en: {
    one: 'New NOTAM on your route',
    many: (n) => n + ' new NOTAMs on your route',
    homeOne: 'New NOTAM at your home base',
    homeMany: (n) => n + ' new NOTAMs at your home base',
    sigOne: 'SIGMET on your route',
    sigMany: (n) => n + ' SIGMETs on your route',
    airOne: 'AIRMET on your route',
    airMany: (n) => n + ' AIRMETs on your route',
    // The name is the pilot's own, in either script: isolated.
    savedOne: (s) => 'New NOTAM on saved route \u2068' + s + '\u2069',
    savedMany: (n, s) => n + ' new NOTAMs on saved route \u2068' + s + '\u2069',
    savedAll: (n) => n + ' new NOTAMs on your saved routes',
    firOne: 'New country-wide NOTAM',
    firMany: (n) => n + ' new country-wide NOTAMs',
    // Reminders before a start: h whole hours to go.
    soonRoute: (h) => 'NOTAM on your route starts in ' + hoursEn(h),
    soonHome: (h) => 'NOTAM at your home base starts in ' + hoursEn(h),
    soonSaved: (h, s) => 'NOTAM on saved route \u2068' + s + '\u2069 starts in ' + hoursEn(h),
    soonFir: (h) => 'Country-wide NOTAM starts in ' + hoursEn(h),
    // `where` from the four below; '' when they are from more than one place.
    soonMany: (n, h, where) => n + ' NOTAMs' + where + ' start within ' + hoursEn(h),
    manyRoute: ' on your route', manyHome: ' at your home base', manySaved: (s) => ' on saved route \u2068' + s + '\u2069', manyFir: ' (country-wide)',
    // Which one a line is about, when they differ.
    inRoute: 'your route', inHome: 'home base', inSaved: (s) => 'saved route \u2068' + s + '\u2069', inFir: 'country-wide',
    more: (n, all) => 'and ' + n + ' more (' + all + ' in all)',
    from: (s) => 'from ' + s,
  },
  he: {
    one: 'NOTAM חדש במסלול שלך',
    many: (n) => n + ' הודעות NOTAM חדשות במסלול שלך',
    homeOne: 'NOTAM חדש בשדה הבית שלך',
    homeMany: (n) => n + ' הודעות NOTAM חדשות בשדה הבית שלך',
    sigOne: 'SIGMET במסלול שלך',
    sigMany: (n) => n + ' הודעות SIGMET במסלול שלך',
    airOne: 'AIRMET במסלול שלך',
    airMany: (n) => n + ' הודעות AIRMET במסלול שלך',
    savedOne: (s) => 'NOTAM חדש במסלול השמור \u2068' + s + '\u2069',
    savedMany: (n, s) => n + ' הודעות NOTAM חדשות במסלול השמור \u2068' + s + '\u2069',
    savedAll: (n) => n + ' הודעות NOTAM חדשות במסלולים השמורים שלך',
    firOne: 'NOTAM כלל-ארצי חדש',
    firMany: (n) => n + ' הודעות NOTAM כלל-ארציות חדשות',
    soonRoute: (h) => 'NOTAM במסלול שלך מתחיל בעוד ' + hoursHe(h),
    soonHome: (h) => 'NOTAM בשדה הבית שלך מתחיל בעוד ' + hoursHe(h),
    soonSaved: (h, s) => 'NOTAM במסלול השמור \u2068' + s + '\u2069 מתחיל בעוד ' + hoursHe(h),
    soonFir: (h) => 'NOTAM כלל-ארצי מתחיל בעוד ' + hoursHe(h),
    soonMany: (n, h, where) => n + ' הודעות NOTAM' + where + ' מתחילות בתוך ' + hoursHe(h),
    manyRoute: ' במסלול שלך', manyHome: ' בשדה הבית שלך', manySaved: (s) => ' במסלול השמור \u2068' + s + '\u2069', manyFir: ' כלל-ארציות',
    inRoute: 'המסלול שלך', inHome: 'שדה הבית', inSaved: (s) => 'מסלול שמור \u2068' + s + '\u2069', inFir: 'כלל-ארצי',
    more: (n, all) => 'ועוד ' + n + ' (סה״כ ' + all + ')',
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

// For the whole FIR, with no area to match. Not a checklist, nor a trigger NOTAM saying nothing changed.
export function firWide(n) {
  const type = String(n.type || '').toUpperCase();
  return String(n.icao || '').toUpperCase() === 'LLLL' && !n.geom &&
    !/KK$/.test(type) && !(/TT$/.test(type) && /\bNIL\b/.test(String(n.text || '')));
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

const HOUR_MS = 3600e3;
// The reminder a NOTAM is due now, as the id it is announced under: 'START24|A1/26' from 24 hours
// before its start, 'START12|A1/26' from 12; '' further ahead, started, or without a start.
export function startKey(n, now) {
  const left = Date.parse((n && n.start) || '') - now;
  if (!(left > 0) || left > 24 * HOUR_MS) return '';
  return (left > 12 * HOUR_MS ? 'START24|' : 'START12|') + n.id;
}
export function hoursLeft(n, now) {
  return Math.max(1, Math.round((Date.parse(n.start) - now) / HOUR_MS));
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

// The same hazard on the same day (UTC) is one AIRMET, however often it is reissued.
export function airmetKey(a) {
  return ('AIRMET|' + (a.hazard || '') + '|' + String(a.validFrom || '').slice(0, 10)).slice(0, 200);
}
export function airmetLabel(a) {
  const at = (v) => { const t = Date.parse(v || ''); return isFinite(t) ? new Date(t).toISOString().slice(11, 16) : ''; };
  const from = at(a.validFrom), to = at(a.validTo);
  return (a.hazard || 'AIRMET') + (from && to ? ' ' + from + '-' + to + 'Z' : '');
}

// One a line, all of them up to five: "and 1 more" under a title that says 4 read as a fifth
// (reported). Of six or more, four and how many are left out, with the total.
export function body(lines, t) {
  if (lines.length <= 5) return lines.join('\n');
  return lines.slice(0, 4).concat(t.more(lines.length - 4, lines.length)).join('\n');
}

// What the NOTAM says, on one line, cut at a word. The more there are to list the shorter each is:
// an opened notification shows about ten lines.
export function words(n, count) {
  const s = String((n && n.text) || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const max = Math.max(50, Math.min(240, Math.floor(260 / Math.min(count, 5))));
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1), at = cut.lastIndexOf(' ');
  return cut.slice(0, at > 0 ? at : max).replace(/[\s,.:;]+$/, '') + '\u2026';
}

// device: {home, ends: string[], route: [[lat,lng]], saved: [{name, ends, route}]}; announced: Set of NOTAM ids.
export function notamMatches(device, notams, now, announced = new Set()) {
  const route = Array.isArray(device.route) ? device.route : [];
  const hasRoute = route.length >= 2;
  const ends = new Set((device.ends || []).map(s => String(s).toUpperCase()));
  const home = String(device.home || '').toUpperCase();
  const saved = (Array.isArray(device.saved) ? device.saved : []).filter(r => r && Array.isArray(r.route) && r.route.length >= 2);
  const watching = hasRoute || home || saved.length > 0;
  const out = { route: [], home: [], saved: [], fir: [] };   // saved: [NOTAM, route name]
  for (const n of Array.isArray(notams) ? notams : []) {
    if (!n || !n.id || announced.has(String(n.id)) || ended(n, now)) continue;
    const at = String(n.icao || '').toUpperCase();
    if (hasRoute && (ends.has(at) || touchesRoute(n, route))) out.route.push(n);
    else if (home && at === home) out.home.push(n);
    else {
      const hit = saved.find(r => (r.ends || []).some(e => String(e).toUpperCase() === at) || touchesRoute(n, r.route));
      if (hit) out.saved.push([n, String(hit.name || '')]);
      else if (watching && firWide(n)) out.fir.push(n);
    }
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

export function airmetMatches(device, airmets, now, announced = new Set()) {
  const route = Array.isArray(device.route) ? device.route : [];
  if (route.length < 2) return [];
  const out = [], seen = new Set();
  for (const a of Array.isArray(airmets) ? airmets : []) {
    if (!a || !Array.isArray(a.coords) || a.coords.length < 3 || Date.parse(a.validTo || '') <= now) continue;
    const key = airmetKey(a);
    if (announced.has(key) || seen.has(key)) continue;
    if (touchesRoute({ geom: { type: 'polygon', coords: a.coords } }, route)) { out.push(a); seen.add(key); }
  }
  return out;
}

// Every alert a device gets for these feeds:
// [{kind:'route'|'home'|'saved'|'fir'|'start'|'sigmet'|'airmet', title, body, ids, notams}]. ids: what is
// announced by it; notams: the NOTAMs a tap on it opens. Pass a feed as null to skip it.
export function alerts(device, notams, sigmets, now, announced = new Set(), airmets = null) {
  const t = TEXT[device.lang] || TEXT.en;
  // 'LLHZ: TWR FREQ CHG TO 125.600MHZ · C1/26 · from 01/01 00:01Z': numbers alone said nothing
  // (reported). LLLL is the whole FIR, no field to name.
  const label = (n, count) => {
    const from = startStamp(n, now, device.dateFormat), says = words(n, count), icao = n.icao || '';
    if (!says) return n.id + ' ' + icao + (from ? ' ' + t.from(from) : '');
    return (icao && icao !== 'LLLL' ? icao + ': ' : '') + says + ' \u00b7 ' + n.id + (from ? ' \u00b7 ' + t.from(from) : '');
  };
  const labels = (list) => list.map(n => label(n, list.length));
  const idsOf = (list) => list.map(n => String(n.id));
  // Told now, a NOTAM needs no reminder of the window it is already in.
  const told = (list) => list.flatMap(n => [String(n.id), startKey(n, now)].filter(Boolean));
  const out = [];
  const m = notams && notamMatches(device, notams, now, announced);
  if (m) {
    if (m.route.length) out.push({ kind: 'route', title: m.route.length === 1 ? t.one : t.many(m.route.length), body: body(labels(m.route), t), ids: told(m.route), notams: idsOf(m.route) });
    if (m.home.length) out.push({ kind: 'home', title: m.home.length === 1 ? t.homeOne : t.homeMany(m.home.length), body: body(labels(m.home), t), ids: told(m.home), notams: idsOf(m.home) });
  }
  if (m && m.saved.length) {
    const names = new Set(m.saved.map(([, name]) => name)), n = m.saved.length, name = m.saved[0][1];
    out.push({ kind: 'saved',
      title: names.size > 1 ? t.savedAll(n) : n === 1 ? t.savedOne(name) : t.savedMany(n, name),
      body: body(m.saved.map(([x, nm]) => label(x, n) + (names.size > 1 ? ' (\u2068' + nm + '\u2069)' : '')), t),
      ids: told(m.saved.map(([x]) => x)), notams: idsOf(m.saved.map(([x]) => x)) });
  }
  if (m && m.fir.length) out.push({ kind: 'fir', title: m.fir.length === 1 ? t.firOne : t.firMany(m.fir.length), body: body(labels(m.fir), t), ids: told(m.fir), notams: idsOf(m.fir) });
  if (notams && device.remind !== false) {
    const due = notamMatches(device, notams.filter(n => n && announced.has(String(n.id)) &&
      startKey(n, now) && !announced.has(startKey(n, now))), now);
    const list = due.route.concat(due.home, due.saved.map(([x]) => x), due.fir);
    if (list.length) {
      const h = Math.max(...list.map(n => hoursLeft(n, now)));
      // Where each is from: in the title when it is one place, else on each line.
      const where = due.route.map(() => t.inRoute).concat(due.home.map(() => t.inHome), due.saved.map(([, s]) => t.inSaved(s)), due.fir.map(() => t.inFir));
      const mixed = new Set(where).size > 1;
      const all = mixed ? '' : due.route.length ? t.manyRoute : due.home.length ? t.manyHome : due.saved.length ? t.manySaved(due.saved[0][1]) : t.manyFir;
      out.push({ kind: 'start',
        title: list.length > 1 ? t.soonMany(list.length, h, all) : due.route.length ? t.soonRoute(h) : due.home.length ? t.soonHome(h) : due.saved.length ? t.soonSaved(h, due.saved[0][1]) : t.soonFir(h),
        body: body(labels(list).map((l, i) => l + (mixed ? ' (' + where[i] + ')' : '')), t), ids: list.map(n => startKey(n, now)), notams: idsOf(list) });
    }
  }
  if (sigmets) {
    const s = sigmetMatches(device, sigmets, now, announced);
    if (s.length) out.push({ kind: 'sigmet', title: s.length === 1 ? t.sigOne : t.sigMany(s.length), body: body(s.map(x => [x.qualifier, x.hazard].filter(Boolean).join(' ') || 'SIGMET'), t), ids: s.map(sigmetKey) });
  }
  if (airmets) {
    const a = airmetMatches(device, airmets, now, announced);
    if (a.length) out.push({ kind: 'airmet', title: a.length === 1 ? t.airOne : t.airMany(a.length), body: body(a.map(airmetLabel), t), ids: a.map(airmetKey) });
  }
  return out;
}
