// NOTAM alerts with the app closed (#3225, the local-only version). Run by
// @capacitor/background-runner -- not in the web view: no DOM, no app code, only fetch,
// CapacitorKV and CapacitorNotifications -- when iOS / Android let it (asked for every 30 min;
// the system decides, and may wait longer).
//
// Two events:
//   setWatch     from the app (docs/app/notam-alerts.js) whenever it runs: whether alerts are on,
//                whether instant (push) alerts are registered -- then this runner stays quiet --
//                the route, its departure and destination fields, the pilot's home base, the saved
//                routes to watch ({name, ends, route}), the
//                interface language, and the NOTAMs the app already had (never announced): `known`,
//                and `upcoming` for those that have not started. Kept in CapacitorKV.
//   checkNotams  from the system: download the feeds and post at most one notification per kind:
//                - NOTAMs that have not ended, not known, that touch the route (crossing it, or at
//                  its first or last field); one that has not started is told with its start time;
//                - else NOTAMs at the home base (a closure, changed hours), route or no route;
//                - else NOTAMs that touch a saved route the pilot marked, told with its name;
//                - else NOTAMs for the whole FIR (LLLL) that give no area to match;
//                - those already told that start within 24 hours, then within 12: one reminder
//                  (unless the app says remind: false);
//                - SIGMETs in force over the route, not announced before;
//                - AIRMETs over the route that have not ended, once a day per hazard (the IMS
//                  reissues them every few hours under a new id).
//                Each joins its known list, so it is announced once.
//
// The route test is a compact copy of the app's own (ui.js notamAffectsPlannedRoute): a circle
// within its radius of a leg, a polygon that holds a waypoint or crosses a leg, a line that
// crosses a leg. Ships inside the app (mobile/shell): a change here needs a store build.

var NOTAM_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/notam-data/notam.json';
var SIGMET_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/sigmet-data/sigmet.json';
var AIRMET_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/airmet-data/airmet.json';
var NOTIFY_DELAY_MS = 5000;  // how far ahead the notification is dated
var KNOWN_MAX = 3000;
var PUSH_TRUST_MS = 36 * 3600e3;  // a push confirmation older than this no longer silences us        // the oldest ids drop off first; the feed holds a few hundred

function hoursEn(h) { return h === 1 ? '1 hour' : h + ' hours'; }
function hoursHe(h) { return h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : h + ' שעות'; }

var TEXT = {
  en: {
    one: 'New NOTAM on your route',
    many: function (n) { return n + ' new NOTAMs on your route'; },
    homeOne: 'New NOTAM at your home base',
    homeMany: function (n) { return n + ' new NOTAMs at your home base'; },
    sigOne: 'SIGMET on your route',
    sigMany: function (n) { return n + ' SIGMETs on your route'; },
    airOne: 'AIRMET on your route',
    airMany: function (n) { return n + ' AIRMETs on your route'; },
    // The name is the pilot's own, in either script: isolated.
    savedOne: function (s) { return 'New NOTAM on saved route \u2068' + s + '\u2069'; },
    savedMany: function (n, s) { return n + ' new NOTAMs on saved route \u2068' + s + '\u2069'; },
    savedAll: function (n) { return n + ' new NOTAMs on your saved routes'; },
    firOne: 'New country-wide NOTAM',
    firMany: function (n) { return n + ' new country-wide NOTAMs'; },
    // Reminders before a start: h whole hours to go.
    soonRoute: function (h) { return 'NOTAM on your route starts in ' + hoursEn(h); },
    soonHome: function (h) { return 'NOTAM at your home base starts in ' + hoursEn(h); },
    soonSaved: function (h, s) { return 'NOTAM on saved route \u2068' + s + '\u2069 starts in ' + hoursEn(h); },
    soonFir: function (h) { return 'Country-wide NOTAM starts in ' + hoursEn(h); },
    // `where` from the four below; '' when they are from more than one place.
    soonMany: function (n, h, where) { return n + ' NOTAMs' + where + ' start within ' + hoursEn(h); },
    manyRoute: ' on your route', manyHome: ' at your home base', manySaved: function (s) { return ' on saved route \u2068' + s + '\u2069'; }, manyFir: ' (country-wide)',
    // Which one a line is about, when they differ.
    inRoute: 'your route', inHome: 'home base', inSaved: function (s) { return 'saved route \u2068' + s + '\u2069'; }, inFir: 'country-wide',
    more: function (n, all) { return 'and ' + n + ' more (' + all + ' in all)'; },
    from: function (s) { return 'from ' + s; },
  },
  he: {
    one: 'NOTAM חדש במסלול שלך',
    many: function (n) { return n + ' הודעות NOTAM חדשות במסלול שלך'; },
    homeOne: 'NOTAM חדש בשדה הבית שלך',
    homeMany: function (n) { return n + ' הודעות NOTAM חדשות בשדה הבית שלך'; },
    sigOne: 'SIGMET במסלול שלך',
    sigMany: function (n) { return n + ' הודעות SIGMET במסלול שלך'; },
    airOne: 'AIRMET במסלול שלך',
    airMany: function (n) { return n + ' הודעות AIRMET במסלול שלך'; },
    savedOne: function (s) { return 'NOTAM חדש במסלול השמור \u2068' + s + '\u2069'; },
    savedMany: function (n, s) { return n + ' הודעות NOTAM חדשות במסלול השמור \u2068' + s + '\u2069'; },
    savedAll: function (n) { return n + ' הודעות NOTAM חדשות במסלולים השמורים שלך'; },
    firOne: 'NOTAM כלל-ארצי חדש',
    firMany: function (n) { return n + ' הודעות NOTAM כלל-ארציות חדשות'; },
    soonRoute: function (h) { return 'NOTAM במסלול שלך מתחיל בעוד ' + hoursHe(h); },
    soonHome: function (h) { return 'NOTAM בשדה הבית שלך מתחיל בעוד ' + hoursHe(h); },
    soonSaved: function (h, s) { return 'NOTAM במסלול השמור \u2068' + s + '\u2069 מתחיל בעוד ' + hoursHe(h); },
    soonFir: function (h) { return 'NOTAM כלל-ארצי מתחיל בעוד ' + hoursHe(h); },
    soonMany: function (n, h, where) { return n + ' הודעות NOTAM' + where + ' מתחילות בתוך ' + hoursHe(h); },
    manyRoute: ' במסלול שלך', manyHome: ' בשדה הבית שלך', manySaved: function (s) { return ' במסלול השמור \u2068' + s + '\u2069'; }, manyFir: ' כלל-ארציות',
    inRoute: 'המסלול שלך', inHome: 'שדה הבית', inSaved: function (s) { return 'מסלול שמור \u2068' + s + '\u2069'; }, inFir: 'כלל-ארצי',
    more: function (n, all) { return 'ועוד ' + n + ' (סה״כ ' + all + ')'; },
    // Isolated: the text around it is Latin, and loose digits after Hebrew swap date and time.
    from: function (s) { return '\u2067מ־\u2066' + s + '\u2069\u2069'; },
  },
};

function readWatch() {
  try {
    var r = CapacitorKV.get('watch');
    var w = r && r.value ? JSON.parse(r.value) : null;
    return w && typeof w === 'object' ? w : null;
  } catch (e) { return null; }
}
function saveWatch(w) {
  try { CapacitorKV.set('watch', JSON.stringify(w)); } catch (e) { /* storage gone */ }
}

// --- geometry (degrees in, kilometres out; flat earth over a leg, as the app does) ----------
function toXY(p, lat0) {
  var k = Math.PI / 180;
  return [p[1] * 111.32 * Math.cos(lat0 * k), p[0] * 110.57];
}
function perpKm(pt, a, b) {
  var lat0 = (a[0] + b[0]) / 2;
  var P = toXY(pt, lat0), A = toXY(a, lat0), B = toXY(b, lat0);
  var dx = B[0] - A[0], dy = B[1] - A[1];
  var len2 = dx * dx + dy * dy;
  var t = len2 ? ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  var x = A[0] + t * dx - P[0], y = A[1] + t * dy - P[1];
  return Math.sqrt(x * x + y * y);
}
function segsCross(p1, p2, p3, p4) {
  function o(a, b, c) { return (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]); }
  var d1 = o(p3, p4, p1), d2 = o(p3, p4, p2), d3 = o(p1, p2, p3), d4 = o(p1, p2, p4);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
function inPolygon(pt, poly) {
  var inside = false;
  for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    var a = poly[i], b = poly[j];
    if (((a[0] > pt[0]) !== (b[0] > pt[0])) &&
        (pt[1] < (b[1] - a[1]) * (pt[0] - a[0]) / (b[0] - a[0]) + a[1])) inside = !inside;
  }
  return inside;
}
function lineHitsRoute(coords, route) {
  for (var i = 1; i < coords.length; i++) {
    for (var j = 1; j < route.length; j++) {
      if (segsCross(coords[i - 1], coords[i], route[j - 1], route[j])) return true;
    }
  }
  return false;
}
function touchesRoute(n, route) {
  var g = n && n.geom;
  if (!g) return false;
  if (g.type === 'circle' && isFinite(g.lat) && isFinite(g.lng)) {
    var rKm = Math.max(0, Number(g.radiusNm) || 0) * 1.852;
    for (var i = 1; i < route.length; i++) if (perpKm([g.lat, g.lng], route[i - 1], route[i]) <= rKm) return true;
    return false;
  }
  var c = Array.isArray(g.coords) ? g.coords : [];
  if (g.type === 'polygon' && c.length >= 3) {
    for (var k = 0; k < route.length; k++) if (inPolygon(route[k], c)) return true;
    return lineHitsRoute(c.concat([c[0]]), route);
  }
  if (g.type === 'line' && c.length >= 2) return lineHitsRoute(c, route);
  return false;
}
// For the whole FIR, with no area to match. Not a checklist, nor a trigger NOTAM saying nothing changed.
function firWide(n) {
  var type = String(n.type || '').toUpperCase();
  return String(n.icao || '').toUpperCase() === 'LLLL' && !n.geom &&
    !/KK$/.test(type) && !(/TT$/.test(type) && /\bNIL\b/.test(String(n.text || '')));
}
function ended(n, now) {
  var e = Date.parse(n && n.end || '');
  return isFinite(e) && e <= now;
}
// '31/01 00:01Z' for a NOTAM that has not started, in the order of Settings -> Date format (as
// the app's NOTAM list writes it), else ''.
function startStamp(n, now, format) {
  var s = Date.parse(n && n.start || '');
  if (!isFinite(s) || s <= now) return '';
  var iso = new Date(s).toISOString(), m = iso.slice(5, 7), d = iso.slice(8, 10);
  return (format === 'ymd' ? m + '-' + d : format === 'mdy' ? m + '/' + d : d + '/' + m) + ' ' + iso.slice(11, 16) + 'Z';
}

// What the NOTAM says, on one line, cut at a word; shorter the more there are to list.
function words(n, count) {
  var s = String((n && n.text) || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  var max = Math.max(50, Math.min(240, Math.floor(260 / Math.min(count, 5))));
  if (s.length <= max) return s;
  var cut = s.slice(0, max + 1), at = cut.lastIndexOf(' ');
  return cut.slice(0, at > 0 ? at : max).replace(/[\s,.:;]+$/, '') + '\u2026';
}

var HOUR_MS = 3600e3;
// The reminder a NOTAM is due now, as the id it is known under: 'START24|A1/26' from 24 hours
// before its start, 'START12|A1/26' from 12; '' further ahead, started, or without a start.
function startKey(n, now) {
  var left = Date.parse(n && n.start || '') - now;
  if (!(left > 0) || left > 24 * HOUR_MS) return '';
  return (left > 12 * HOUR_MS ? 'START24|' : 'START12|') + n.id;
}
function hoursLeft(n, now) {
  return Math.max(1, Math.round((Date.parse(n.start) - now) / HOUR_MS));
}

function cleanPoints(route) {
  return Array.isArray(route) ? route.filter(function (p) { return Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]); }) : [];
}
function cleanEnds(ends) {
  return Array.isArray(ends) ? ends.map(function (s) { return String(s).toUpperCase(); }) : [];
}

// --- events ----------------------------------------------------------------------------------
addEventListener('setWatch', function (resolve, reject, args) {
  var w = args && typeof args === 'object' ? args : {};
  var prev = readWatch() || {};
  var known = Array.isArray(prev.known) ? prev.known.slice() : [];
  var seen = {};
  for (var i = 0; i < known.length; i++) seen[known[i]] = true;
  var add = (Array.isArray(w.known) ? w.known : []).concat(Array.isArray(w.upcoming) ? w.upcoming : []);
  for (var j = 0; j < add.length; j++) if (!seen[add[j]]) { seen[add[j]] = true; known.push(String(add[j])); }
  if (known.length > KNOWN_MAX) known = known.slice(known.length - KNOWN_MAX);
  saveWatch({
    on: w.on === true,
    // Instant alerts registered with the push worker (relay/push): the server tells this phone,
    // so this runner stays quiet rather than announce the same NOTAM twice.
    push: w.push === true,
    // When the server last confirmed it can deliver here: past PUSH_TRUST_MS the runner checks
    // again by itself, even if the app is never opened to say so.
    pushAt: Number(w.pushAt) || 0,
    remind: w.remind !== false,
    lang: w.lang === 'he' ? 'he' : 'en',
    dateFormat: w.dateFormat === 'ymd' || w.dateFormat === 'mdy' ? w.dateFormat : 'dmy',
    route: cleanPoints(w.route),
    ends: cleanEnds(w.ends),
    saved: (Array.isArray(w.saved) ? w.saved : []).map(function (r) {
      return { name: String((r && r.name) || ''), ends: cleanEnds(r && r.ends), route: cleanPoints(r && r.route) };
    }).filter(function (r) { return r.route.length >= 2; }),
    home: w.home ? String(w.home).trim().toUpperCase() : '',
    known: known,
    sigKnown: Array.isArray(prev.sigKnown) ? prev.sigKnown : [],
  });
  resolve();
});

// A SIGMET has no id: its raw text (else its hazard and validity) names it.
function sigmetKey(s) {
  return String(s.raw || [s.hazard, s.qualifier, s.validFrom, s.validTo].join('|')).slice(0, 200);
}
// NOAA's validity is UNIX seconds; 0 or absent is an open bound (as the app's sigmetActive).
function sigmetInForce(s, now) {
  var from = s.validFrom > 0 ? s.validFrom * 1000 : NaN, to = s.validTo > 0 ? s.validTo * 1000 : NaN;
  if (isFinite(from) && now < from) return false;
  if (isFinite(to) && now > to) return false;
  return true;
}
// The same hazard on the same day (UTC) is one AIRMET, however often it is reissued.
function airmetKey(a) {
  return ('AIRMET|' + (a.hazard || '') + '|' + String(a.validFrom || '').slice(0, 10)).slice(0, 200);
}
function airmetLabel(a) {
  function at(v) { var t = Date.parse(v || ''); return isFinite(t) ? new Date(t).toISOString().slice(11, 16) : ''; }
  var from = at(a.validFrom), to = at(a.validTo);
  return (a.hazard || 'AIRMET') + (from && to ? ' ' + from + '-' + to + 'Z' : '');
}
function getJson(url) {
  return fetch(url, { method: 'GET' }).then(function (res) {
    if (!res || !res.ok) throw new Error('feed ' + (res && res.status));
    return res.json();
  });
}
function notify(id, title, lines, t, now) {
  // One a line, all of them up to five; of six or more, four and how many are left out.
  var body = (lines.length <= 5 ? lines : lines.slice(0, 4).concat(t.more(lines.length - 4, lines.length))).join('\n');
  CapacitorNotifications.schedule([{
    id: id,
    title: title,
    body: body,
    largeBody: body,   // Android: without it the text stays one line, even opened
    // Required on iOS, and must lie ahead: a zero delay throws there. Android takes it too.
    scheduleAt: new Date(now + NOTIFY_DELAY_MS),
  }]);
}

addEventListener('checkNotams', function (resolve, reject) {
  var w = readWatch();
  var hasRoute = !!w && Array.isArray(w.route) && w.route.length >= 2;
  var pushing = w && w.push && Date.now() - (Number(w.pushAt) || 0) < PUSH_TRUST_MS;
  var saved = w && Array.isArray(w.saved) ? w.saved : [];
  if (!w || !w.on || pushing || (!hasRoute && !w.home && !saved.length)) { resolve(); return; }
  if (!Array.isArray(w.sigKnown)) w.sigKnown = [];
  // The SIGMET and AIRMET feeds are a bonus: down, they cost the NOTAM check nothing.
  function bonus(url) { return hasRoute ? getJson(url).catch(function () { return null; }) : Promise.resolve(null); }
  var sigs = bonus(SIGMET_URL), airs = bonus(AIRMET_URL);
  getJson(NOTAM_URL).then(function (feed) {
    return sigs.then(function (sf) { return airs.then(function (af) { return [feed, sf, af]; }); });
  }).then(function (both) {
    var feed = both[0], sf = both[1], af = both[2];
    var list = feed && Array.isArray(feed.notams) ? feed.notams : [];
    var now = Date.now();
    var t = TEXT[w.lang] || TEXT.en;
    var base = Math.floor(now / 1000) % 2147483000;
    var known = {};
    for (var i = 0; i < w.known.length; i++) known[w.known[i]] = true;
    var ends = {};
    for (var j = 0; j < w.ends.length; j++) ends[w.ends[j]] = true;
    var fresh = [], home = [], other = [], fir = [], soon = [[], [], [], []], names = {}, nameCount = 0;   // other: [NOTAM, saved route's name]
    for (var k = 0; k < list.length; k++) {
      var n = list[k];
      if (!n || !n.id || ended(n, now)) continue;
      var told = known[n.id] === true, sk0 = startKey(n, now);
      // Already told: only a reminder of its start can be due.
      if (told && (w.remind === false || !sk0 || known[sk0])) continue;
      var at = String(n.icao || '').toUpperCase();
      if (hasRoute && (ends[at] || touchesRoute(n, w.route))) (told ? soon[0] : fresh).push(n);
      else if (w.home && at === w.home) (told ? soon[1] : home).push(n);
      else {
        var hit = false;
        for (var v = 0; v < saved.length; v++) {
          if (saved[v].ends.indexOf(at) < 0 && !touchesRoute(n, saved[v].route)) continue;
          var name = saved[v].name;
          hit = true;
          if (told) { soon[2].push([n, name]); break; }
          other.push([n, name]);
          if (!names['$' + name]) { names['$' + name] = true; nameCount++; }
          break;
        }
        if (!hit && firWide(n)) (told ? soon[3] : fir).push(n);
      }
    }
    // 'LLHZ: TWR FREQ CHG TO 125.600MHZ · C1/26 · from 01/01 00:01Z'; LLLL is the whole FIR.
    var label = function (n, count) {
      var from = startStamp(n, now, w.dateFormat), says = words(n, count), icao = n.icao || '';
      if (!says) return n.id + ' ' + icao + (from ? ' ' + t.from(from) : '');
      return (icao && icao !== 'LLLL' ? icao + ': ' : '') + says + ' \u00b7 ' + n.id + (from ? ' \u00b7 ' + t.from(from) : '');
    };
    var labels = function (l) { return l.map(function (n) { return label(n, l.length); }); };
    var changed = false;
    if (fresh.length) notify(base, fresh.length === 1 ? t.one : t.many(fresh.length), labels(fresh), t, now);
    if (home.length) notify(base + 1, home.length === 1 ? t.homeOne : t.homeMany(home.length), labels(home), t, now);
    if (other.length) {
      notify(base + 3, nameCount > 1 ? t.savedAll(other.length) : other.length === 1 ? t.savedOne(other[0][1]) : t.savedMany(other.length, other[0][1]),
        other.map(function (o) { return label(o[0], other.length) + (nameCount > 1 ? ' (\u2068' + o[1] + '\u2069)' : ''); }), t, now);
    }
    if (fir.length) notify(base + 6, fir.length === 1 ? t.firOne : t.firMany(fir.length), labels(fir), t, now);
    var due = soon[0].concat(soon[1], soon[2].map(function (o) { return o[0]; }), soon[3]);
    if (due.length) {
      // Where each is from: in the title when it is one place, else on each line.
      var where = soon[0].map(function () { return t.inRoute; }).concat(soon[1].map(function () { return t.inHome; }), soon[2].map(function (o) { return t.inSaved(o[1]); }), soon[3].map(function () { return t.inFir; }));
      var mixed = where.some(function (x) { return x !== where[0]; });
      var from1 = mixed ? '' : soon[0].length ? t.manyRoute : soon[1].length ? t.manyHome : soon[2].length ? t.manySaved(soon[2][0][1]) : t.manyFir;
      var h = Math.max.apply(null, due.map(function (n) { return hoursLeft(n, now); }));
      notify(base + 5, due.length > 1 ? t.soonMany(due.length, h, from1) : soon[0].length ? t.soonRoute(h) : soon[1].length ? t.soonHome(h) : soon[2].length ? t.soonSaved(h, soon[2][0][1]) : t.soonFir(h),
        labels(due).map(function (l, i) { return l + (mixed ? ' (' + where[i] + ')' : ''); }), t, now);
      for (var d = 0; d < due.length; d++) { w.known.push(startKey(due[d], now)); changed = true; }
    }
    var all = fresh.concat(home, other.map(function (o) { return o[0]; }), fir);
    for (var m = 0; m < all.length; m++) {
      w.known.push(String(all[m].id)); changed = true;
      // Told now, it needs no reminder of the window it is already in.
      if (startKey(all[m], now)) w.known.push(startKey(all[m], now));
    }
    if (w.known.length > KNOWN_MAX) w.known = w.known.slice(w.known.length - KNOWN_MAX);
    var sl = sf && Array.isArray(sf.sigmets) ? sf.sigmets : [];
    var sk = {};
    for (var q = 0; q < w.sigKnown.length; q++) sk[w.sigKnown[q]] = true;
    var sfresh = [];
    for (var r = 0; r < sl.length; r++) {
      var s = sl[r];
      if (!s || !Array.isArray(s.coords) || s.coords.length < 3 || !sigmetInForce(s, now)) continue;
      var key = sigmetKey(s);
      if (sk[key]) continue;
      if (touchesRoute({ geom: { type: 'polygon', coords: s.coords } }, w.route)) { sfresh.push(s); sk[key] = true; }
    }
    if (sfresh.length) {
      notify(base + 2, sfresh.length === 1 ? t.sigOne : t.sigMany(sfresh.length), sfresh.map(function (s) {
        return [s.qualifier, s.hazard].filter(Boolean).join(' ') || 'SIGMET';
      }), t, now);
      for (var u = 0; u < sfresh.length; u++) w.sigKnown.push(sigmetKey(sfresh[u]));
      changed = true;
    }
    var al = af && Array.isArray(af.airmets) ? af.airmets : [], afresh = [];
    for (var x = 0; x < al.length; x++) {
      var a = al[x];
      if (!a || !Array.isArray(a.coords) || a.coords.length < 3 || Date.parse(a.validTo || '') <= now) continue;
      var ak = airmetKey(a);
      if (sk[ak] || !touchesRoute({ geom: { type: 'polygon', coords: a.coords } }, w.route)) continue;
      afresh.push(a); sk[ak] = true; w.sigKnown.push(ak);
    }
    if (afresh.length) {
      notify(base + 4, afresh.length === 1 ? t.airOne : t.airMany(afresh.length), afresh.map(airmetLabel), t, now);
      changed = true;
    }
    if (w.sigKnown.length > 200) w.sigKnown = w.sigKnown.slice(w.sigKnown.length - 200);
    if (changed) saveWatch(w);
    resolve();
  }).catch(function (e) {
    // Offline or a bad feed: nothing sent, nothing forgotten; the next wake tries again.
    reject(e);
  });
});
