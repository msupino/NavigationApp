// NOTAM alerts with the app closed (#3225, the local-only version). Run by
// @capacitor/background-runner -- not in the web view: no DOM, no app code, only fetch,
// CapacitorKV and CapacitorNotifications -- when iOS / Android let it (asked for every 30 min;
// the system decides, and may wait longer).
//
// Two events:
//   setWatch     from the app (docs/app/notam-alerts.js) whenever it runs: whether alerts are on,
//                the route, its departure and destination fields, the interface language, and
//                the NOTAMs the app already had (never announced). Kept in CapacitorKV.
//   checkNotams  from the system: download the feed, find NOTAMs in force that were not known and
//                touch the route -- crossing it, or at its first or last field -- and post ONE
//                notification for them. They join the known list, so each is announced once.
//
// The route test is a compact copy of the app's own (ui.js notamAffectsPlannedRoute): a circle
// within its radius of a leg, a polygon that holds a waypoint or crosses a leg, a line that
// crosses a leg. Ships inside the app (mobile/shell): a change here needs a store build.

var NOTAM_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/notam-data/notam.json';
var NOTIFY_DELAY_MS = 5000;  // how far ahead the notification is dated
var KNOWN_MAX = 3000;        // the oldest ids drop off first; the feed holds a few hundred

var TEXT = {
  en: {
    one: 'New NOTAM on your route',
    many: function (n) { return n + ' new NOTAMs on your route'; },
    more: function (n) { return 'and ' + n + ' more'; },
  },
  he: {
    one: 'NOTAM חדש במסלול שלך',
    many: function (n) { return n + ' הודעות NOTAM חדשות במסלול שלך'; },
    more: function (n) { return 'ועוד ' + n; },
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
function inForce(n, now) {
  var s = Date.parse(n && n.start || ''), e = Date.parse(n && n.end || '');
  if (isFinite(s) && s > now) return false;
  if (isFinite(e) && e <= now) return false;
  return true;
}

// --- events ----------------------------------------------------------------------------------
addEventListener('setWatch', function (resolve, reject, args) {
  var w = args && typeof args === 'object' ? args : {};
  var prev = readWatch() || {};
  var known = Array.isArray(prev.known) ? prev.known.slice() : [];
  var seen = {};
  for (var i = 0; i < known.length; i++) seen[known[i]] = true;
  var add = Array.isArray(w.known) ? w.known : [];
  for (var j = 0; j < add.length; j++) if (!seen[add[j]]) { seen[add[j]] = true; known.push(String(add[j])); }
  if (known.length > KNOWN_MAX) known = known.slice(known.length - KNOWN_MAX);
  saveWatch({
    on: w.on === true,
    lang: w.lang === 'he' ? 'he' : 'en',
    route: Array.isArray(w.route) ? w.route.filter(function (p) { return Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]); }) : [],
    ends: Array.isArray(w.ends) ? w.ends.map(function (s) { return String(s).toUpperCase(); }) : [],
    known: known,
  });
  resolve();
});

addEventListener('checkNotams', function (resolve, reject) {
  var w = readWatch();
  if (!w || !w.on || !Array.isArray(w.route) || w.route.length < 2) { resolve(); return; }
  fetch(NOTAM_URL, { method: 'GET' }).then(function (res) {
    if (!res || !res.ok) throw new Error('feed ' + (res && res.status));
    return res.json();
  }).then(function (feed) {
    var list = feed && Array.isArray(feed.notams) ? feed.notams : [];
    var now = Date.now();
    var known = {};
    for (var i = 0; i < w.known.length; i++) known[w.known[i]] = true;
    var ends = {};
    for (var j = 0; j < w.ends.length; j++) ends[w.ends[j]] = true;
    var fresh = [];
    for (var k = 0; k < list.length; k++) {
      var n = list[k];
      if (!n || !n.id || known[n.id] || !inForce(n, now)) continue;
      if (ends[String(n.icao || '').toUpperCase()] || touchesRoute(n, w.route)) fresh.push(n);
    }
    if (fresh.length) {
      var t = TEXT[w.lang] || TEXT.en;
      var shown = fresh.slice(0, 3).map(function (n) { return n.id + ' ' + (n.icao || ''); });
      var body = shown.join(' · ') + (fresh.length > 3 ? ' · ' + t.more(fresh.length - 3) : '');
      CapacitorNotifications.schedule([{
        id: Math.floor(now / 1000) % 2147483647,
        title: fresh.length === 1 ? t.one : t.many(fresh.length),
        body: body,
        // Required on iOS, and must lie ahead: a zero delay throws there. Android takes it too.
        scheduleAt: new Date(now + NOTIFY_DELAY_MS),
      }]);
      for (var m = 0; m < fresh.length; m++) w.known.push(String(fresh[m].id));
      if (w.known.length > KNOWN_MAX) w.known = w.known.slice(w.known.length - KNOWN_MAX);
      saveWatch(w);
    }
    resolve();
  }).catch(function (e) {
    // Offline or a bad feed: nothing sent, nothing forgotten; the next wake tries again.
    reject(e);
  });
});
