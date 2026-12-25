'use strict';

// Home-screen widgets (#3226): the installed app's iOS WidgetKit widget and Android app widget.
// They run no app code -- this file hands them a small snapshot through the HomeWidget plugin
// (native: an App Group / SharedPreferences entry, then a widget reload), whenever the app runs:
//
//   { v: 1, at, lang,
//     home:  the pilot's home base (Pilot info), or null --
//            { icao, name, state: 'open' | 'closed' | null, until, opens ('HH:MM' or null),
//              hours: [{ t, state, until, opens }], hoursTo: the same verdict for the next three
//              days, change by change (t: ms, the first 0), so the widgets switch by themselves,
//              wind: { dir (deg magnetic, null if variable), kt, gust } or null, ceilFt, below,
//              wxAt: when that METAR was issued, or null, notams: new NOTAMs there,
//              qnh: that METAR's, hPa,
//              fc: [[t, dir (magnetic), kt, gust]] hourly, the forecast wind AT the home base, when it
//              has no current METAR: shown as a forecast (asked: "wind on home field"),
//              near: { icao, wind, ceilFt, qnh, wxAt } from the nearest airfield with a current METAR,
//              or null: its QNH and ceiling, under its own code, when the home base has none, and its
//              wind only without a forecast. Apart from `wind`, so an
//              older widget that does not know it never passes it off as the home base's,
//              rwyClosed: [{ ends, from, to }] its runway ends closed for take-off by NOTAM and when
//              (ms, null: open-ended), so the widget never calls a closed runway preferred,
//              check: what the phone widget needs to read the weather and NOTAM feeds itself with
//              the app closed -- { magVar, ends (runway headings), minCeilFt, minVisKm, maxXwKt,
//              wxMaxAgeMin, runways ("10/28"), calmKt and startMin (for the runway the wind favours, drawn on
//              the phone widget, and shown closed until startMin before the field opens), qnhUnit ('inHg' or 'hPa', the pilot's), near (the other stations, nearest first), seen (NOTAM ids there already
//              read; null: count none) } },
//     route: the loaded route, or null -- { title, etd ('HH:MM' or null), notams } }
//
// Opening hours are the airfield-hours rules (the panel's own); the wind, ceiling and "below
// minima" are the watch's reading of the METAR (watch-extras.js wxOf, its minima tunables); the
// NOTAM counts are the list's "new" (not yet read), the route's the app-icon badge's. Sent when
// something changed, every minute while the app runs and on going to the background; `at` lets
// the widget say how old the picture is. With the app closed the phone's widget reads the home
// base's METAR and NOTAMs itself about every half hour (HomeWidgetRefresh.java,
// HomeWidgetModel.swift: mobile/testdata/home-widget-cases.json holds them to the rules here);
// the route's NOTAM count waits for the app. In a browser there is no plugin and nothing is sent.
(function () {
  const REFRESH_MS = 60000;

  function plugin() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.HomeWidget) || null;
  }
  // The watch (Wear OS tile and complication, Apple Watch complication) shows the same summary
  // when there is no flight: it gets the very snapshot the widget gets.
  function watchPlugin() {
    const C = window.Capacitor;
    const W = C && C.Plugins && C.Plugins.NavAidWear;
    return W && typeof W.publishHome === 'function' ? W : null;
  }
  const lang = () => (document.documentElement.lang === 'he' ? 'he' : 'en');
  const fields = () => (Array.isArray(window.airfields) ? window.airfields : []);
  const fieldOf = (icao) => fields().find(a => a && a.name === icao) || null;

  function liveNotams() {
    if (typeof notams === 'undefined' || !Array.isArray(notams)) return [];
    return typeof activeNotams === 'function' ? activeNotams({ allCharts: true }) : notams;
  }
  function newAt(icao) {
    if (typeof notamSeenRead !== 'function' || typeof notamIsNew !== 'function') return 0;
    const seen = notamSeenRead();
    const firstRun = Object.keys(seen).length === 0;
    return liveNotams().filter(n => notamIsNew(n, seen, firstRun) &&
      String(n && n.icao || '').toUpperCase() === icao).length;
  }

  // Read or not, by id: what the widget must not count again. Null before the list was ever read
  // (a new phone: nothing is "new" there yet, as in newAt).
  function seenAt(icao) {
    if (typeof notamSeenRead !== 'function' || typeof notams === 'undefined' || !Array.isArray(notams)) return null;
    const seen = notamSeenRead();
    if (!Object.keys(seen).length) return null;
    return notams.filter(n => n && n.id && String(n.icao || '').toUpperCase() === icao &&
      Object.prototype.hasOwnProperty.call(seen, n.id)).map(n => String(n.id)).sort();
  }

  // The runway ends a NOTAM closes for take-off, of `runways` ("10/28"). Not one closed for landing
  // only, or to large aircraft only, nor a taxiway beside it.
  function closedEnds(n, icao, runways) {
    if (!n || String(n.icao || '').toUpperCase() !== icao) return [];
    const all = runways.flatMap(p => p.split('/')), t = String(n.text || '').toUpperCase();
    if (/^FA/.test(n.type || '') && /^\W*AD\s+(CLSD|CLOSED)\b/.test(t)) return all;
    const out = [];
    const re = /(\S+\s+)?\bRWY\s*(\d{2}[LRC]?)(?:\s*\/\s*(\d{2}[LRC]?))?\s+(?:IS\s+)?(?:CLSD|CLOSED)\b([^.]*)/g;
    for (let m; (m = re.exec(t));) {
      if (/^OF\s/.test(m[1] || '')) continue;                          // "TWY A S OF RWY 10/28 CLSD"
      if (/\bACFT\b|WINGSPAN|MTOW/.test(m[4])) continue;
      if (/\b(LDG|LANDING)\b/.test(m[4]) && !/TKOF|TAKE-?OFF|DEP/.test(m[4])) continue;
      for (const e of [m[2], m[3]]) if (e && all.includes(e) && !out.includes(e)) out.push(e);
    }
    return out;
  }
  function closures(icao, runways) {
    if (typeof notams === 'undefined' || !Array.isArray(notams)) return [];
    const ms = (v) => { const x = Date.parse(v || ''); return Number.isFinite(x) ? x : null; };
    return notams.map(n => ({ ends: closedEnds(n, icao, runways), from: ms(n && n.start), to: ms(n && n.end) })).filter(c => c.ends.length);
  }

  // The opening hours ahead: the verdict at each change over HOURS_AHEAD, found by stepping
  // through the panel's own rules and narrowing each change to its minute. The span ends on a
  // six-hour mark, so an unchanged picture stays the same text; worked out once per span.
  const HOURS_AHEAD = 72 * 3600e3, STEP = 15 * 60e3, MARK = 6 * 3600e3;
  let ahead = null;
  function hoursAhead(icao, af, now) {
    const AH = window.NavAid && NavAid.airfieldHours;
    if (!AH || !af) return { hours: [], hoursTo: null };
    const entry = typeof AH.entryFor === 'function' ? AH.entryFor(icao) : null;   // null until the file is in
    const to = Math.ceil(now / MARK) * MARK + HOURS_AHEAD;
    const at = (t) => {
      const st = AH.status(icao, af, new Date(t), k => fieldOf(k));
      const known = st && (st.state === 'open' || st.state === 'closed');
      return { state: known ? st.state : null, until: (known && st.until) || null, opens: (known && st.opens) || null };
    };
    const same = (a, b) => a.state === b.state && a.until === b.until && a.opens === b.opens;
    try {
      const first = at(now);
      if (ahead && ahead.icao === icao && ahead.entry === entry && ahead.to === to && same(first, ahead.pick(now))) return ahead.out;
      const hours = [Object.assign({ t: 0 }, first)];
      let prev = first, t0 = now;
      for (let t = Math.floor(now / STEP) * STEP + STEP; t <= to; t += STEP) {
        const v = at(t);
        if (!same(v, prev)) {
          let lo = t0, hi = t;
          while (hi - lo > 60e3) { const m = Math.floor((lo + hi) / 2); if (same(at(m), prev)) lo = m; else hi = m; }
          const change = Math.floor(hi / 60e3) * 60e3;
          hours.push(Object.assign({ t: change }, at(change + 1000)));
          prev = v;
        }
        t0 = t;
      }
      const pick = (n) => { let h = hours[0]; for (const x of hours) if (x.t <= n) h = x; return h; };
      ahead = { icao, entry, to, pick, out: { hours, hoursTo: to } };
      return ahead.out;
    } catch (e) { return { hours: [], hoursTo: null }; }
  }

  // The other airfields in the weather file, nearest to the home base first.
  function stationsNear(icao, af) {
    if (!af || !wx || !wx.stations || typeof geo !== 'function') return [];
    return Object.keys(wx.stations).filter(k => k !== icao).map(k => ({ k, f: fieldOf(k) })).filter(x => x.f)
      .map(x => ({ k: x.k, d: geo(af, x.f).dist })).sort((a, b) => a.d - b.d).map(x => x.k);
  }
  const obsAt = (m) => { const t = Number(m && m.obsTime) * 1000; return t > 0 ? t : null; };
  // The first of them with a METAR younger than the app's own age limit.
  function nearestCurrent(stations, near, maxAgeMin, now) {
    return near.find(k => {
      const at = obsAt(stations && stations[k] && stations[k].metar);
      return at && now < at + maxAgeMin * 60e3;
    }) || null;
  }
  const qnhOf = (m) => { const v = Number(m && m.altim); return v >= 900 && v <= 1100 ? v : null; };

  // The forecast wind at the home base itself, hour by hour, from the airfield-wind layer's own
  // request: every airfield at once, so it says nothing about whose home base is where.
  let fcReady = false;
  async function refreshForecast(now) {
    const icao = homeIcao(), m = wx && wx.stations && wx.stations[icao] && wx.stations[icao].metar;
    const at = obsAt(m), aw = window.NavAid && NavAid.afWind;
    const maxMin = typeof tune === 'function' ? Number(tune('wxStaleAfterMin')) || 90 : 90;
    fcReady = false;
    if (!icao || (at && now < at + maxMin * 60e3) || !aw || typeof aw.fetchWinds !== 'function') return;
    try { fcReady = !!(await aw.fetchWinds(fields())); } catch (e) { /* offline: no forecast */ }
  }
  function forecastPart(af, now) {
    if (!fcReady || !af) return null;
    const rows = [], H = 3600e3, from = Math.floor(now / H) * H;
    for (let t = from; t <= from + 48 * H; t += H) {
      const s = NavAid.afWind.sampleFor(af, 0, t);
      if (!s || s.t !== t) continue;
      const gust = s.gustKt !== null && s.gustKt >= s.kt + 5 ? s.gustKt : null;
      rows.push([t, typeof toMagnetic === 'function' ? toMagnetic(s.dirTrue) : s.dirTrue, s.kt, gust]);
    }
    return rows.length ? rows : null;
  }

  function nearPart(check, now) {
    const k = nearestCurrent(wx && wx.stations, check.near, check.wxMaxAgeMin, now);
    const we = window.NavAid && NavAid.watchExtras;
    const w = k && we && typeof we.wxOf === 'function' ? we.wxOf(wx.stations[k].metar, null, now) : null;
    return w ? { icao: k, wind: w.kt !== null ? { dir: w.dirMag, kt: w.kt, gust: w.gust } : null,
      ceilFt: w.ceilFt, qnh: qnhOf(wx.stations[k].metar), wxAt: obsAt(wx.stations[k].metar) } : null;
  }

  // Engine start is usually allowed this long before opening (asked): until then the widget shows the
  // runway closed outside the field's hours.
  const START_MIN = 15;
  function checkPart(icao, af) {
    const tn = (k, d) => { const v = typeof tune === 'function' ? Number(tune(k)) : NaN; return Number.isFinite(v) ? v : d; };
    const ends = [], runways = [];
    for (const pair of (af && Array.isArray(af.runways) ? af.runways : [])) {
      const name = String(typeof pair === 'string' ? pair : (pair && pair.name) || '');
      if (/^\d{1,2}[LRC]?\/\d{1,2}[LRC]?$/.test(name)) runways.push(name);
      for (const e of name.split('/')) {
        if (/^\d{1,2}[LRC]?$/.test(e.trim())) ends.push((parseInt(e, 10) * 10) % 360);
      }
    }
    return {
      magVar: typeof currentMagVar === 'function' ? currentMagVar() : -5, ends, runways,
      calmKt: tn('afWindCalmMaxKt', 2), startMin: START_MIN,
      minCeilFt: tn('watchMinCeilingFt', 1500), minVisKm: tn('watchMinVisKm', 5), maxXwKt: tn('watchMaxCrosswindKt', 15),
      wxMaxAgeMin: tn('wxStaleAfterMin', 90), near: stationsNear(icao, af),
      qnhUnit: typeof pressureUnit === 'function' ? pressureUnit() : 'inHg', seen: seenAt(icao),
    };
  }

  let wx = null;          // the weather file last read (loadWxFile caches it for 5 min)
  async function refreshWx() {
    if (typeof window.loadWxFile !== 'function') return;
    try { wx = await window.loadWxFile(); } catch (e) { /* offline: keep the last */ }
  }

  const homeIcao = () => (typeof pilotRead === 'function' ? String(pilotRead().homeBase || '') : '').trim().toUpperCase();
  function homePart(now) {
    const icao = homeIcao();
    if (!icao) return null;
    const af = fieldOf(icao);
    const out = { icao, name: af ? ((lang() === 'he' ? af.he : af.en) || icao) : icao,
      state: null, until: null, opens: null, wind: null, ceilFt: null, below: false, wxAt: null, qnh: null, notams: newAt(icao),
      check: checkPart(icao, af) };
    out.near = nearPart(out.check, now);
    out.fc = forecastPart(af, now);
    out.rwyClosed = closures(icao, out.check.runways);
    const AH = window.NavAid && NavAid.airfieldHours;
    if (AH && af) {
      try {
        const st = AH.status(icao, af, new Date(now), k => fieldOf(k));
        if (st && (st.state === 'open' || st.state === 'closed')) {
          out.state = st.state; out.until = st.until || null; out.opens = st.opens || null;
        }
      } catch (e) { /* rules could not decide */ }
    }
    Object.assign(out, hoursAhead(icao, af, now));
    const m = wx && wx.stations && wx.stations[icao] && wx.stations[icao].metar;
    const we = window.NavAid && NavAid.watchExtras;
    if (m && we && typeof we.wxOf === 'function') {
      const w = we.wxOf(m, af, now);
      if (w) {
        if (w.kt !== null) out.wind = { dir: w.dirMag, kt: w.kt, gust: w.gust };
        out.ceilFt = w.ceilFt;
        out.below = !!w.below;
        out.qnh = qnhOf(m);
        const at = Number(m.obsTime) * 1000;
        out.wxAt = at > 0 ? at : ((typeof wxIssuedAt === 'function' && wxIssuedAt(m, now)) || null);
      }
    }
    return out;
  }

  function routePart() {
    const wps = (typeof state !== 'undefined' && Array.isArray(state.waypoints)) ? state.waypoints : [];
    if (wps.length < 2) return null;
    const nm = (w) => String((w && (w.name || w.code)) || '').trim();
    const from = nm(wps[0]), to = nm(wps[wps.length - 1]);
    const e = typeof etdRead === 'function' ? etdRead() : null;
    const nb = window.NavAid && NavAid.notamBadge;
    return {
      title: from && to ? from + ' → ' + to : (from || to),
      etd: e ? e.time : null,
      notams: nb && typeof nb.count === 'function' ? nb.count() : 0,
    };
  }

  // The QNH for the watch faces: the nearest current METAR to the phone's own position while it
  // has a recent fix (in flight), to the home base otherwise (watch-extras.js qnhNear).
  const FIX_FRESH_MS = 10 * 60000;
  function qnhPart(now) {
    const we = window.NavAid && NavAid.watchExtras;
    if (!we || typeof we.qnhNear !== 'function') return null;
    const own = typeof gpsOwn !== 'undefined' ? gpsOwn : null;
    let pos = own && Number.isFinite(own.lat) && Number.isFinite(own.lng) &&
      (!Number.isFinite(own.t) || now - own.t < FIX_FRESH_MS) ? own : null;
    if (!pos) {
      const icao = (typeof pilotRead === 'function' ? String(pilotRead().homeBase || '') : '').trim().toUpperCase();
      pos = icao ? fieldOf(icao) : null;
    }
    try { return we.qnhNear(wx, pos, now); } catch (e) { return null; }
  }

  function snapshot(now) {
    const t = Number.isFinite(now) ? now : Date.now();
    return { v: 1, at: t, lang: lang(), home: homePart(t), route: routePart(), qnh: qnhPart(t) };
  }

  let lastBody = null;    // the snapshot last sent, without its time, to send only changes
  let lastAt = 0;
  async function sync(force) {
    const P = plugin();
    if (!P || typeof P.update !== 'function') return null;
    // The opening hours are a file of their own, otherwise read only when an airfield panel opens.
    // Offline it fails quietly and the next sync asks again.
    const AH = window.NavAid && NavAid.airfieldHours;
    await Promise.all([refreshWx(), AH && AH.load()]);
    await refreshForecast(Date.now());
    const s = snapshot();
    const body = JSON.stringify(Object.assign({}, s, { at: 0 }));
    // A change goes at once; the same picture is refreshed (for its "updated" time) every 15 min.
    if (!force && body === lastBody && s.at - lastAt < 15 * 60000) return s;
    try {
      const json = JSON.stringify(s);
      await P.update({ json });
      const W = watchPlugin();
      if (W) await W.publishHome({ json }).catch(() => { /* no watch: nothing to do */ });
      lastBody = body; lastAt = s.at;
    } catch (e) { /* plugin gone: the next sync tries again */ }
    return s;
  }

  setInterval(() => { sync(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(); });
  setTimeout(() => { sync(); }, 3000);

  window.NavAid = window.NavAid || {};
  window.NavAid.homeWidget = { sync, snapshot, _nearestCurrent: nearestCurrent, _qnhOf: qnhOf, _closedEnds: closedEnds };
})();
