// The watch's extra pages and alerts, worked out on the phone (like everything else the watch
// shows -- wear.js), so the Apple Watch and the Wear OS watch agree with the phone and with each
// other. wear.js calls extend() on each nav message; every field here is optional, and a watch
// build that does not know one ignores it.
//
//   cdi      -- the course needle: the leg's desired track (magnetic) and the cross-track
//               distance, + = the aircraft is RIGHT of the leg (fly left).
//   freq     -- the frequency for this leg, and the next change ahead (which, at which waypoint).
//   destFreq -- the destination's tower and ATIS.
//   wx       -- the destination's METAR: wind (magnetic), visibility, ceiling, the runway the wind
//               favours with its crosswind, and `below` when any of them is past the pilot's
//               minimums (the gist's watchMin* tunables).
//   nearest  -- the three nearest airfields: bearing, distance, time at the current GS.
//   flight   -- this flight's takeoff time (GS above watchTakeoffKt) and landing time (below
//               watchLandingKt for watchLandingSec); `log`: the last flights, newest first.
//   fuel     -- when the next fuel / tank check is due (every watchFuelReminderMin in the air).
//   airspace -- the prohibited or restricted area the aircraft is in, or will enter on this
//               track within watchAirspaceLookaheadSec, at its altitude.
//   alert    -- the latest thing worth a buzz on the wrist, with an id that only grows: a new id
//               vibrates the watch once. Kinds: wpSoon, wpNext, altDev, offRoute, airspace, fuel.
//
// handle(): commands from the watch. One so far: "direct" to an airfield from the Nearest page,
// which re-routes exactly as the phone's Divert button does.
(function () {
  const finite = (x) => typeof x === 'number' && Number.isFinite(x);
  const r1 = (x) => Math.round(x * 10) / 10;
  const r2 = (x) => Math.round(x * 100) / 100;
  function tn(key, def) {
    try {
      const v = typeof tune === 'function' ? tune(key) : undefined;
      return finite(v) ? v : def;
    } catch (e) { return def; }
  }
  const mag = (t) => (!finite(t) ? null : (typeof toMagnetic === 'function' ? toMagnetic(t) : Math.round(t)));
  function label(wp, i) {
    if (typeof waypointDisplayLabel === 'function') {
      try { return String(waypointDisplayLabel(wp, i) || ''); } catch (e) { /* fall through */ }
    }
    return String((wp && wp.name) || ('WP' + (i + 1)));
  }
  const nowMs = () => Date.now();

  // --- course needle -----------------------------------------------------------------------
  // Flat-earth cross-track over one leg: at CVFR leg lengths (a few to 30 NM) the error is far
  // below what a needle can show.
  function cdi(own, a, b) {
    if (!own || !a || !b || typeof geo !== 'function') return null;
    const leg = geo(a, b);
    const toOwn = geo(a, own);
    if (!finite(leg.brg) || !finite(toOwn.dist)) return null;
    const off = (toOwn.brg - leg.brg) * Math.PI / 180;
    return { crsMag: mag(leg.brg), crsTrue: Math.round(leg.brg), xteNm: r2(toOwn.dist * Math.sin(off)) };
  }

  // --- frequencies -------------------------------------------------------------------------
  function freqs(i, wps) {
    if (typeof routeFreqSources !== 'function' || typeof legActiveFreq !== 'function') return null;
    let src;
    try { src = routeFreqSources(); } catch (e) { return null; }
    const now = legActiveFreq(i, src) || '';
    let next = '', nextAt = '';
    for (const c of src) {
      if (c.wpi > i && c.freq && c.freq !== now) { next = c.freq; nextAt = label(wps[c.wpi], c.wpi); break; }
    }
    if (!now && !next) return null;
    return { now, next, nextAt };
  }
  function firstFreq(s) {
    const m = String(s || '').match(/\d{3}\.\d{1,3}/);
    return m ? m[0] : '';
  }
  function destFreq(af) {
    if (!af) return null;
    const twr = typeof airfieldPrimaryText === 'function' ? firstFreq(airfieldPrimaryText(af)) : '';
    const atis = typeof airfieldAtisText === 'function' ? firstFreq(airfieldAtisText(af)) : '';
    return twr || atis ? { twr, atis } : null;
  }

  // --- destination weather -----------------------------------------------------------------
  // The phone's own weather file (loadWxFile), re-read in the background at most every 5 min:
  // the nav message never waits for the network.
  let wxFile = null, wxAt = 0, wxBusy = false;
  function refreshWx(now) {
    if (wxBusy || now - wxAt < 5 * 60e3 || typeof loadWxFile !== 'function') return;
    wxBusy = true; wxAt = now;
    Promise.resolve(loadWxFile()).then(f => { wxFile = f; }).catch(() => {}).then(() => { wxBusy = false; });
  }
  function visKm(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return null;
    const n = parseFloat(s);
    return finite(n) ? n : null;
  }
  function ceilingFt(clouds) {
    let c = null;
    for (const l of (Array.isArray(clouds) ? clouds : [])) {
      if (l && /^(BKN|OVC|VV)$/.test(l.cover) && finite(l.base) && (c === null || l.base < c)) c = l.base;
    }
    return c;
  }
  // m: a METAR as the weather file carries it (AWC JSON: wdir true, wspd/wgst kt, visib km,
  // clouds [{cover, base ft}]). af: the airfield, for its runways. shut: the ends closed then, never
  // offered while another is into the wind; with none left, no runway.
  function wxOf(m, af, now, shut) {
    if (!m) return null;
    const dirTrue = finite(Number(m.wdir)) ? Number(m.wdir) : null;   // "VRB": no direction
    const kt = finite(Number(m.wspd)) ? Math.round(Number(m.wspd)) : null;
    const gust = finite(Number(m.wgst)) ? Math.round(Number(m.wgst)) : null;
    const out = {
      dirMag: dirTrue === null ? null : mag(dirTrue), kt, gust,
      visKm: visKm(m.visib), ceilFt: ceilingFt(m.clouds),
      rwy: null, xwKt: null, xwSide: '', below: false, ageMin: null,
    };
    const at = typeof wxIssuedAt === 'function' ? wxIssuedAt(m) : null;
    if (finite(at)) out.ageMin = Math.max(0, Math.round((now - at) / 60e3));
    const RR = window.NavAid && NavAid.runwayRules;
    if (RR && af && out.dirMag !== null && kt !== null) {
      const best = RR.favoured(RR.pairs(af), out.dirMag, Math.max(kt, gust || 0), shut);
      if (best && !best.shut) { out.rwy = best.end; out.xwKt = Math.round(best.crossKt); out.xwSide = best.crossSide; }
    }
    out.below = (out.ceilFt !== null && out.ceilFt < tn('watchMinCeilingFt', 1500)) ||
      (out.visKm !== null && out.visKm < tn('watchMinVisKm', 5)) ||
      (out.xwKt !== null && out.xwKt > tn('watchMaxCrosswindKt', 15));
    return out;
  }
  // The QNH on the watch faces: the nearest airfield with a current METAR to `pos`, in inches
  // of mercury (two decimals, as the altimeter's subscale) and hPa. A report older than
  // wxStaleAfterMin is a gap, not a setting. Null with no position or no current station.
  function qnhNear(file, pos, now) {
    if (!pos || !finite(pos.lat) || !finite(pos.lng) || !file || !file.stations || typeof geo !== 'function') return null;
    const t = finite(now) ? now : nowMs();
    const maxAge = tn('wxStaleAfterMin', 75) * 60e3;
    const fields = Array.isArray(window.airfields) ? window.airfields : [];
    let best = null;
    for (const icao of Object.keys(file.stations)) {
      const m = file.stations[icao] && file.stations[icao].metar;
      const hPa = m ? Number(m.altim) : NaN;
      if (!finite(hPa) || hPa < 900 || hPa > 1100) continue;
      const at = typeof wxIssuedAt === 'function' ? wxIssuedAt(m) : null;
      if (!finite(at) || t - at > maxAge) continue;
      const af = fields.find(a => a && a.name === icao);
      if (!af) continue;
      const d = geo(pos, af).dist;
      if (finite(d) && (!best || d < best.d)) best = { d, icao, hPa, at };
    }
    if (!best) return null;
    const HPA = typeof HPA_PER_INHG === 'number' ? HPA_PER_INHG : 33.8639;
    return { icao: best.icao, inHg: (best.hPa / HPA).toFixed(2), hPa: Math.round(best.hPa), at: best.at };
  }

  // at: the arrival, for the runways closed then.
  function destWx(af, now, at) {
    refreshWx(now);
    const icao = af && String(af.name || '').toUpperCase();
    const st = icao && wxFile && wxFile.stations && wxFile.stations[icao];
    const RR = window.NavAid && NavAid.runwayRules;
    return st && st.metar ? wxOf(st.metar, af, now, RR && RR.shutAt(icao, RR.pairs(af), 'ldg', at || now)) : null;
  }

  // --- nearest airfields -------------------------------------------------------------------
  function nearestFields(own, gs) {
    const d = window.NavAid && NavAid.divert;
    if (!d || typeof d.nearest !== 'function' || !own) return null;
    let rows;
    try { rows = d.nearest(own, 3); } catch (e) { return null; }
    const key = (typeof S === 'object' && S && S.airfieldLabelField) || 'en';
    return rows.map(r => ({
      icao: String(r.af.name || ''),
      name: String(r.af[key] || r.af.en || r.af.name || ''),
      brgMag: mag(r.brgTrue), distNm: r1(r.dist),
      eteSec: finite(gs) && gs >= 20 ? Math.round(r.dist / gs * 3600) : null,
    }));
  }
  function fieldAt(pos) {
    const d = window.NavAid && NavAid.divert;
    if (!d || typeof d.nearest !== 'function' || !pos) return '';
    try {
      const r = d.nearest(pos, 1)[0];
      return r && r.dist <= tn('watchLogFieldNm', 3) ? String(r.af.name || '') : '';
    } catch (e) { return ''; }
  }

  // --- flight times and log ----------------------------------------------------------------
  // Kept on this device (navaid.flightLog): the current flight survives a reload mid-air.
  const LOG_KEY = 'navaid.flightLog';
  const LOG_MAX = 20;
  let book = null;
  function loadBook() {
    if (book) return book;
    try { book = JSON.parse(localStorage.getItem(LOG_KEY) || 'null'); } catch (e) { book = null; }
    if (!book || typeof book !== 'object') book = {};
    if (!Array.isArray(book.log)) book.log = [];
    if (!book.cur || typeof book.cur !== 'object') book.cur = null;
    return book;
  }
  function saveBook() {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(book)); } catch (e) { /* full: keep in memory */ }
  }
  let slowSince = null;
  const FLIGHT_MAX_MS = 12 * 3600e3;
  function trackFlight(own, gs, now) {
    const b = loadBook();
    // Left open (the app closed in the air): over 12 h is no flight to land now -- dropped, not
    // logged with a landing days later, and no altitude or fuel alerts on the ground meanwhile.
    if (b.cur && !b.cur.onAt && now - b.cur.offAt > FLIGHT_MAX_MS) { b.cur = null; saveBook(); }
    if (!finite(gs)) return b;
    if (!b.cur || b.cur.onAt) {
      if (gs >= tn('watchTakeoffKt', 40)) {
        b.cur = { offAt: now, onAt: null, from: fieldAt(own), to: '' };
        slowSince = null;
        saveBook();
      }
      return b;
    }
    if (gs < tn('watchLandingKt', 30)) {
      if (slowSince === null) slowSince = now;
      if (now - slowSince >= tn('watchLandingSec', 30) * 1000) {
        b.cur.onAt = slowSince;
        b.cur.to = fieldAt(own);
        b.log.unshift({ offAt: b.cur.offAt, onAt: b.cur.onAt, from: b.cur.from, to: b.cur.to });
        b.log.length = Math.min(b.log.length, LOG_MAX);
        slowSince = null;
        saveBook();
      }
    } else {
      slowSince = null;
    }
    return b;
  }
  const airborne = (b) => !!(b && b.cur && b.cur.offAt && !b.cur.onAt);

  // --- airspace ahead ----------------------------------------------------------------------
  // The app's own airspace (draw.js loadAirspace: fetched once, retried after a failure).
  function loadAreas() {
    if (typeof airspace !== 'undefined' && Array.isArray(airspace)) return airspace;
    if (typeof loadAirspace === 'function') Promise.resolve(loadAirspace()).catch(() => {});
    return null;
  }
  const WARN_KINDS = { prohibited: 1, restricted: 1 };
  // LLR31 is closed to balloon flights only. The code names an area here: its full name ("Judea and
  // Samaria Centre") does not fit a watch.
  const warns = (a) => !!(a && WARN_KINDS[a.kind] && !a.balloonsOnly);
  function atAltitude(a, alt) {
    if (!finite(alt)) return true;                     // no altitude: assume it matters
    const lo = finite(a.lowerFt) ? a.lowerFt : 0;
    const hi = finite(a.upperFt) ? a.upperFt : Infinity;
    return alt >= lo && alt <= hi;
  }
  // Straight ahead on the track, in 10 s steps out to the look-ahead.
  function ahead(own, trkTrue, gs, sec) {
    const d = (gs * sec / 3600) / 60;                  // degrees of arc
    const t = trkTrue * Math.PI / 180;
    return { lat: own.lat + d * Math.cos(t), lng: own.lng + d * Math.sin(t) / Math.cos(own.lat * Math.PI / 180) };
  }
  function airspaceAhead(own, trkTrue, gs, alt) {
    const areas = loadAreas();
    if (!areas || !own || typeof airspaceContains !== 'function') return null;
    const cands = areas.filter(a => warns(a) && atAltitude(a, alt));
    for (const a of cands) {
      if (airspaceContains(a, own)) return { name: a.id || a.name, kind: a.kind, inSec: 0, h24: (a.hours || []).includes('H24') };
    }
    if (!finite(trkTrue) || !finite(gs) || gs < 20) return null;
    const look = tn('watchAirspaceLookaheadSec', 120);
    for (let s = 10; s <= look; s += 10) {
      const p = ahead(own, trkTrue, gs, s);
      for (const a of cands) {
        if (airspaceContains(a, p)) return { name: a.id || a.name, kind: a.kind, inSec: s, h24: (a.hours || []).includes('H24') };
      }
    }
    return null;
  }

  // --- alerts ------------------------------------------------------------------------------
  // One tracker for the whole run: each kind fires once per occasion (a waypoint, an excursion,
  // an area), never again on the next fix.
  let al = null;
  function resetAlerts() {
    // fuelK null: not seen yet -- a reload mid-flight picks up the count instead of firing an
    // overdue check. route: the route the waypoint alerts refer to.
    al = { id: 0, last: null, soonFor: null, nextIdx: null, altOut: false, altSince: null,
           offRoute: false, area: '', fuelK: null, route: '' };
  }
  resetAlerts();
  function raise(now, a) {
    al.id += 1;
    al.last = Object.assign({ id: al.id, at: now }, a);
  }
  function checkAlerts(msg, b, now, routeKey) {
    // A new route (a Divert, an edit): its waypoints are news again, and moving to its first is
    // not "the next waypoint".
    if (routeKey !== al.route) { al.route = routeKey; al.soonFor = null; al.nextIdx = null; }
    // Off route: the moment it starts.
    if (msg.offRoute && !al.offRoute) raise(now, { kind: 'offRoute' });
    al.offRoute = !!msg.offRoute;
    const n = msg.next;
    if (n && finite(n.idx)) {
      // A new next waypoint: the last one was passed (not on the first fix of the run).
      if (al.nextIdx !== null && n.idx > al.nextIdx) raise(now, { kind: 'wpNext', name: n.name });
      al.nextIdx = n.idx;
      const soon = tn('watchAlertWpAheadSec', 60);
      if (soon > 0 && finite(n.eteSec) && n.eteSec <= soon && al.soonFor !== n.idx) {
        al.soonFor = n.idx;
        raise(now, { kind: 'wpSoon', name: n.name, sec: n.eteSec });
      }
    }
    // Away from the planned altitude for a while, in the air only (a field below the leg's
    // altitude is not an excursion). Once per excursion: back inside rearms it.
    const thr = tn('watchAlertAltDevFt', 200);
    if (airborne(b) && thr > 0 && finite(msg.alt) && finite(msg.altPlan)) {
      const dev = msg.alt - msg.altPlan;
      if (Math.abs(dev) > thr) {
        if (al.altSince === null) al.altSince = now;
        if (!al.altOut && now - al.altSince >= tn('watchAlertAltDevSec', 15) * 1000) {
          al.altOut = true;
          raise(now, { kind: 'altDev', ft: Math.round(dev / 10) * 10 });
        }
      } else { al.altSince = null; al.altOut = false; }
    } else { al.altSince = null; al.altOut = false; }
    // A new area ahead (or entered); the same one is not news again until clear of it.
    const ar = msg.airspace;
    if (ar && ar.name !== al.area) raise(now, { kind: 'airspace', name: ar.name, sec: ar.inSec });
    al.area = ar ? ar.name : '';
    // The fuel check, every interval in the air.
    const every = tn('watchFuelReminderMin', 30);
    if (airborne(b) && every > 0) {
      const k = Math.floor((now - b.cur.offAt) / (every * 60e3));
      if (al.fuelK !== null && k > al.fuelK) raise(now, { kind: 'fuel', min: k * every });
      al.fuelK = k;
    } else { al.fuelK = airborne(b) ? null : 0; }
  }

  // --- the message -------------------------------------------------------------------------
  function extend(msg, wps, i, now) {
    now = now || nowMs();
    if (!msg || !msg.fix) return msg;
    const own = { lat: msg.lat, lng: msg.lng };
    try {
      if (!msg.offRoute && wps.length >= 2 && wps[i] && wps[i + 1]) {
        msg.cdi = cdi(own, wps[i], wps[i + 1]);
        msg.freq = freqs(i, wps);
      }
      const last = wps.length - 1;
      const destAf = last >= 1 && typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wps[last]) : null;
      msg.destFreq = destFreq(destAf);
      msg.wx = destAf ? destWx(destAf, now, msg.dest && msg.dest.etaUtc) : null;
      msg.nearest = nearestFields(own, msg.gs);
      const b = trackFlight(own, msg.gs, now);
      msg.flight = b.cur ? { offAt: b.cur.offAt, onAt: b.cur.onAt || null } : null;
      msg.log = b.log.slice(0, 5);
      const every = tn('watchFuelReminderMin', 30);
      msg.fuel = airborne(b) && every > 0
        ? { everyMin: every, nextAt: b.cur.offAt + (Math.floor((now - b.cur.offAt) / (every * 60e3)) + 1) * every * 60e3 }
        : null;
      msg.airspace = airspaceAhead(own, msg.trkTrue, msg.gs, msg.alt);
      checkAlerts(msg, b, now, wps.map(w => w.lat + ',' + w.lng).join(';'));
      msg.alert = al.last;
    } catch (e) { /* a watch extra never breaks the basic picture */ }
    return msg;
  }

  // --- with the route: what the watch needs to navigate on its own GPS ---------------------
  // The phone's screen off, NavAid in the background, Location off: the watch still has the
  // route and its own GPS, and works out the card, the needle and the alerts itself
  // (WatchNav.kt / WatchNav.swift) from these -- the same figures the phone would send. Only
  // what needs no position, so it goes with the route (resent when any of it changes):
  //   magVar  -- M = T + magVar, the phone's convention.
  //   legs    -- per leg i (wps[i] -> wps[i+1]): its planned altitude and active frequency.
  //   destFreq, wx -- the destination's tower / ATIS and its METAR (as on the Info page).
  //   fields  -- airfields within FIELD_NM of the route, for the Divert list (FIELD_MAX nearest).
  //   areas   -- prohibited / restricted areas within AREA_NM of the route, outline thinned to
  //              AREA_PTS points (the airspace warning).
  //   tune    -- the alert thresholds (the gist's watch* tunables).
  //   log     -- the last flights.
  const FIELD_NM = 30, FIELD_MAX = 40, AREA_NM = 15, AREA_MAX = 80, AREA_PTS = 48;   // A-17 has 71 to warn of: none is left out
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  function nearRoute(p, wps, nm) {
    if (typeof geo !== 'function') return false;
    for (let k = 0; k < wps.length; k++) {
      if (geo(wps[k], p).dist <= nm) return true;
      const b = wps[k + 1];
      if (b) {
        // Mid-leg: within nm of the leg's track (flat over one leg), between its ends.
        const leg = geo(wps[k], b), to = geo(wps[k], p);
        const off = (to.brg - leg.brg) * Math.PI / 180;
        const along = to.dist * Math.cos(off);
        if (along >= 0 && along <= leg.dist && Math.abs(to.dist * Math.sin(off)) <= nm) return true;
      }
    }
    return false;
  }
  function routeFields(wps) {
    const list = typeof airfields !== 'undefined' && Array.isArray(airfields) ? airfields : [];
    const key = (typeof S === 'object' && S && S.airfieldLabelField) || 'en';
    const out = [];
    for (const af of list) {
      if (!af || !finite(af.lat) || !finite(af.lng) || !af.name) continue;
      if (!nearRoute(af, wps, FIELD_NM)) continue;
      const d = Math.min(...wps.map(w => geo(w, af).dist));
      out.push({ d, f: { icao: String(af.name), name: String(af[key] || af.en || af.name), lat: r4(af.lat), lng: r4(af.lng) } });
    }
    // The closest to the route's waypoints first, when there are more than FIELD_MAX.
    return out.sort((a, b) => a.d - b.d).slice(0, FIELD_MAX).map(x => x.f);
  }
  function thin(ring, nm2) {
    const max = nm2 < 10 ? AREA_PTS / 2 : AREA_PTS;    // a small circle is as round with half the points
    if (ring.length <= max) return ring;
    const step = ring.length / max, out = [];
    for (let k = 0; k < max; k++) out.push(ring[Math.floor(k * step)]);
    return out;
  }
  function routeAreas(wps) {
    const areas = loadAreas();
    if (!areas) return [];
    const out = [];
    for (const a of areas) {
      if (!warns(a) || !Array.isArray(a.ring) || a.ring.length < 3) continue;
      const near = a.ring.some(c => nearRoute({ lat: c[0], lng: c[1] }, wps, AREA_NM)) ||
        wps.some(w => typeof airspaceContains === 'function' && airspaceContains(a, w));
      if (!near) continue;
      out.push({ name: String(a.id || a.name || ''), kind: a.kind,
        lo: finite(a.lowerFt) ? a.lowerFt : null, hi: finite(a.upperFt) ? a.upperFt : null,
        h24: (a.hours || []).includes('H24'), ring: thin(a.ring, a.areaNm2).map(c => [r4(c[0]), r4(c[1])]) });
      if (out.length >= AREA_MAX) break;
    }
    return out;
  }
  function routeExtras(wps, now) {
    now = now || nowMs();
    const out = {};
    try {
      if (wps.length < 2) return out;
      out.magVar = typeof currentMagVar === 'function' ? Number(currentMagVar()) || 0 : 0;
      let src = [];
      try { src = typeof routeFreqSources === 'function' ? routeFreqSources() : []; } catch (e) { src = []; }
      const legs = (typeof state !== 'undefined' && state.legs) || [];
      out.legs = [];
      for (let i = 0; i < wps.length - 1; i++) {
        out.legs.push({
          alt: legs[i] && finite(legs[i].inboundAltitude) ? Math.round(legs[i].inboundAltitude) : null,
          freq: typeof legActiveFreq === 'function' ? (legActiveFreq(i, src) || '') : '',
        });
      }
      const last = wps.length - 1;
      const destAf = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wps[last]) : null;
      out.destFreq = destFreq(destAf);
      out.wx = destAf ? destWx(destAf, now) : null;
      if (out.wx) out.wx.ageMin = null;       // the watch works the age out from wxAt
      out.wxAt = out.wx && wxFile ? wxIssued(destAf) : null;
      out.fields = routeFields(wps);
      out.areas = routeAreas(wps);
      out.tune = {
        wpAheadSec: tn('watchAlertWpAheadSec', 60), altDevFt: tn('watchAlertAltDevFt', 200),
        altDevSec: tn('watchAlertAltDevSec', 15), fuelMin: tn('watchFuelReminderMin', 30),
        lookSec: tn('watchAirspaceLookaheadSec', 120), takeoffKt: tn('watchTakeoffKt', 40),
        landingKt: tn('watchLandingKt', 30), landingSec: tn('watchLandingSec', 30),
        minCeilFt: tn('watchMinCeilingFt', 1500), minVisKm: tn('watchMinVisKm', 5),
        maxXwKt: tn('watchMaxCrosswindKt', 15),
      };
      out.log = loadBook().log.slice(0, 5);
    } catch (e) { /* the route goes anyway */ }
    return out;
  }
  function wxIssued(af) {
    const icao = af && String(af.name || '').toUpperCase();
    const st = icao && wxFile && wxFile.stations && wxFile.stations[icao];
    const at = st && st.metar && typeof wxIssuedAt === 'function' ? wxIssuedAt(st.metar) : null;
    return finite(at) ? at : null;
  }

  // --- commands from the watch -------------------------------------------------------------
  // A command carries the watch's time (at, ms): one older than a minute -- queued on the iPhone
  // while it was out of reach and delivered late -- or with no time is dropped, never acted on.
  const CMD_MAX_AGE_MS = 60e3;
  function handle(cmd) {
    if (!cmd || typeof cmd !== 'object') return false;
    if (!finite(cmd.at) || Math.abs(nowMs() - cmd.at) > CMD_MAX_AGE_MS) return false;
    if (cmd.cmd === 'direct' && typeof cmd.icao === 'string') {
      const d = window.NavAid && NavAid.divert;
      const list = typeof airfields !== 'undefined' && Array.isArray(airfields) ? airfields : [];
      const af = list.find(a => a && a.name === cmd.icao) || null;
      if (!d || typeof d.toField !== 'function' || !af) return false;
      return d.toField(af);
    }
    return false;
  }

  window.NavAid = window.NavAid || {};
  NavAid.watchExtras = {
    extend, handle, routeExtras,
    // A field's METAR as the watch shows it (also the home-screen widget's, home-widget.js).
    wxOf,
    // The nearest current QNH, for the watch faces (home-widget.js puts it in the snapshot).
    qnhNear,
    destFreq,
    _cdi: cdi, _wxOf: wxOf, _reset: () => { resetAlerts(); book = null; slowSince = null; wxFile = null; wxAt = 0; },
    _setWx: (f) => { wxFile = f; wxAt = nowMs(); },
  };
})();
