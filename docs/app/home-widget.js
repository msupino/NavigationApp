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
//              rwyClosed: [{ ends, from, to, day }] its runway ends closed for take-off by NOTAM and when
//              (ms, null: open-ended), so the widget never calls a closed runway preferred,
//              check: what the phone widget needs to read the weather and NOTAM feeds itself with
//              the app closed -- { magVar, ends (runway headings), minCeilFt, minVisKm, maxXwKt,
//              wxMaxAgeMin, runways ("10/28"), calmKt and startMin (for the runway the wind favours, drawn on
//              the phone widget, and shown closed until startMin before the field opens), qnhUnit ('inHg' or 'hPa', the pilot's), near (the other stations, nearest first), seen (NOTAM ids there already
//              read; null: count none) } },
//     others: [home, ...] the same for the other airfields of WIDGET_FIELDS, nearest to home first,
//             one of which the phone widget can show for a while instead (asked: "select airfield ?
//             and restore to home after a while"). Not sent to the watch,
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
    return typeof activeNotams === 'function' ? activeNotams({ allCharts: true, now: Date.now() }) : notams;     // now, wherever the map's time slider is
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

  // Closed runways: runway-rules.js, for take-off.
  const RR = () => NavAid.runwayRules;

  // The opening hours ahead: the verdict at each change over HOURS_AHEAD, found by stepping
  // through the panel's own rules and narrowing each change to its minute. The span ends on a
  // six-hour mark, so an unchanged picture stays the same text; worked out once per span.
  const HOURS_AHEAD = 72 * 3600e3, STEP = 15 * 60e3, MARK = 6 * 3600e3;
  const aheadOf = new Map();       // by airfield
  // The rules name an opening later the same day only: after the last closing a field was "Closed" with no
  // word of when it opens (reported). From the hours ahead: the clock time within a day of it, the day of
  // the week with it before that. Nothing past hours that are not known.
  const DAY_MS = 24 * 3600e3;
  // shutAt(t): every runway closed by NOTAM then -- no opening is promised.
  function withOpening(hours, now, shutAt) {
    // Israel's clock, as the rules' own times, wherever the phone is set.
    const il = (d, l, o) => d.toLocaleString(l, Object.assign({ timeZone: 'Asia/Jerusalem' }, o)), out = [];
    hours.forEach((h, i) => {
      let j = i;
      while (j < hours.length && hours[j].state === 'closed') j++;
      if (j > i && hours[j] && shutAt && shutAt(hours[j].t)) { out.push(Object.assign({}, h, { opens: null })); return; }
      if (j === i || h.opens || !hours[j] || hours[j].state !== 'open') { out.push(h); return; }
      const t = hours[j].t, d = new Date(t), clock = il(d, 'en-GB', { hour: '2-digit', minute: '2-digit' }), dayBefore = t - DAY_MS;
      const end = hours[i + 1].t, from = Math.max(h.t, now);
      if (from < dayBefore) out.push(Object.assign({}, h, { opens: il(d, lang() === 'he' ? 'he-IL' : 'en-GB', { weekday: 'short' }) + ' ' + clock }));
      if (end > dayBefore) out.push(Object.assign({}, h, { t: from < dayBefore ? dayBefore : h.t, opens: clock }));
    });
    return out;
  }
  function hoursAhead(icao, af, now, shut, ends) {
    const AH = window.NavAid && NavAid.airfieldHours;
    if (!AH || !af) return { hours: [], hoursTo: null };
    const entry = typeof AH.entryFor === 'function' ? AH.entryFor(icao) : null;   // null until the file is in
    const to = Math.ceil(now / MARK) * MARK + HOURS_AHEAD;
    const at = (t) => {
      const st = AH.status(icao, af, new Date(t), k => fieldOf(k));
      const known = st && (st.state === 'open' || st.state === 'closed');
      return { state: known ? st.state : null, until: (known && st.until) || null, opens: (known && st.opens) || null };
    };
    const shutKey = JSON.stringify(shut);
    const shutAt = (t) => ends.length > 0 && ends.every(e => shut.some(c => c.ends.includes(e) && (!c.from || c.from <= t) && (!c.to || c.to >= t) && RR().inDay(c.day, t)));
    const same = (a, b) => a.state === b.state && a.until === b.until && a.opens === b.opens;
    try {
      const first = at(now), ahead = aheadOf.get(icao);
      if (ahead && ahead.entry === entry && ahead.to === to && ahead.lang === lang() && ahead.shutKey === shutKey && same(first, ahead.pick(now))) return ahead.out;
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
      const out = { hours: withOpening(hours, now, shutAt), hoursTo: to };
      aheadOf.set(icao, { entry, to, lang: lang(), shutKey, pick, out });
      return out;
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
  function hasMetar(icao, now) {
    const s = wx && wx.stations && wx.stations[icao], at = obsAt(s && s.metar);
    return !!at && now < at + (typeof tune === 'function' ? Number(tune('wxStaleAfterMin')) || 90 : 90) * 60e3;
  }
  async function refreshForecast(now) {
    const icao = homeIcao(), aw = window.NavAid && NavAid.afWind;
    fcReady = false;
    if (!icao || [icao, ...otherIcaos()].every(k => hasMetar(k, now)) || !aw || typeof aw.fetchWinds !== 'function') return;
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
    const runways = RR().pairs(af), ends = runways.flatMap(p => p.split('/')).map(e => (parseInt(e, 10) * 10) % 360);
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
  // The airfields the widget can show instead of the home base, the nearest to it first. A list the user gave:
  // the rest of the file is military fields and strips nobody would look up there.
  const WIDGET_FIELDS = ['LLHZ', 'LLHA', 'LLIB', 'LLBS', 'LLBG', 'LLMZ', 'LLMG', 'LLER'];
  function otherIcaos() {
    const home = homeIcao(), af = fieldOf(home);
    if (!af || typeof geo !== 'function') return [];
    return WIDGET_FIELDS.filter(k => k !== home && fieldOf(k)).map(k => ({ k, d: geo(af, fieldOf(k)).dist })).sort((a, b) => a.d - b.d).map(x => x.k);
  }
  function homePart(now, icao = homeIcao()) {
    if (!icao) return null;
    const af = fieldOf(icao);
    const out = { icao, name: af ? ((lang() === 'he' ? af.he : af.en) || icao) : icao,
      state: null, until: null, opens: null, wind: null, ceilFt: null, below: false, wxAt: null, qnh: null, notams: newAt(icao),
      check: checkPart(icao, af) };
    out.near = nearPart(out.check, now);
    out.fc = hasMetar(icao, now) ? null : forecastPart(af, now);
    out.rwyClosed = RR().closures(icao, out.check.runways);
    const AH = window.NavAid && NavAid.airfieldHours;
    if (AH && af) {
      try {
        const st = AH.status(icao, af, new Date(now), k => fieldOf(k));
        if (st && (st.state === 'open' || st.state === 'closed')) {
          out.state = st.state; out.until = st.until || null; out.opens = st.opens || null;
        }
      } catch (e) { /* rules could not decide */ }
    }
    Object.assign(out, hoursAhead(icao, af, now, out.rwyClosed || [], out.check.runways.flatMap(p => p.split('/'))));
    if (out.state === 'closed' && !out.opens && out.hours.length && out.hours[0].state === 'closed') out.opens = out.hours[0].opens;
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
    return { v: 1, at: t, lang: lang(), pressureUnit: pressureUnit(), dateFormat: navDateFormat(), home: homePart(t), others: otherIcaos().map(k => homePart(t, k)), route: routePart(), qnh: qnhPart(t) };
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
      if (W) await W.publishHome({ json: JSON.stringify(Object.assign({}, s, { others: undefined })) }).catch(() => { /* no watch: nothing to do */ });
      lastBody = body; lastAt = s.at;
    } catch (e) { /* plugin gone: the next sync tries again */ }
    return s;
  }

  // A tap on the widget's NOTAM line (asked: "how can I tell which it is?"): the list of that airfield, or
  // of them all from the route's line, with the new ones first. The feed is read again before: the widget
  // reads it by itself, and may know of one the app does not yet. A slow one fills the open list when it
  // comes; with nothing held yet there is no list to open before it ("No active NOTAMs" would be untrue).
  const LINK = /^navaid:\/\/notams\/([a-z]{4}|route)$/i, LINK_KEY = 'navaid.widgetLink', FEED_WAIT_MS = 4000;
  let linkAt = 0, linkUrl = '', opening = null, waiting = 0;
  // The safety notice covers a list opened under it, and Back would close that list unread.
  const noticeGone = () => new Promise((r) => { if (NavAid.disclaimerDone) r(); else window.addEventListener('navaid-disclaimer-done', () => r(), { once: true }); });
  function openLink(url) {
    const m = LINK.exec(String(url || ''));
    if (!m) return Promise.resolve(false);
    return openFrom(url, (late, fresh) => {
      showNotamModal(null, { filterIcao: m[1].toLowerCase() === 'route' ? '' : m[1], newFirst: true, fresh: late ? fresh : null });
      try { sessionStorage.setItem(LINK_KEY, JSON.stringify([...new Set([...followed(), url])])); } catch (e) { /* no storage */ }
    });
  }
  // A tap on an alert (push-alerts.js): the NOTAMs it told of and no others, or the list of all when
  // none of them is in the feed any more.
  function openNotams(ids) {
    return openFrom('ids:' + ids.join(), async (late, fresh) => {
      const told = () => notams.filter(n => ids.includes(String(n.id)));
      if (late && told().length < ids.length) await fresh;      // the app's own copy is older than the alert
      showNotamModal(told());
    });
  }
  function openFrom(url, show) {
    if (typeof showNotamModal !== 'function') return Promise.resolve(false);
    if (opening && url === linkUrl && Date.now() - linkAt < 3000) return opening;      // told twice when it starts the app
    linkAt = Date.now(); linkUrl = url;
    waiting++;
    opening = (async () => {
      let late = true;
      const fresh = (async () => { try { await loadNotam(true); await ensureNotams(); draw(); } catch (e) { /* what there is */ } late = false; })();
      await Promise.race([fresh, new Promise(r => setTimeout(r, FEED_WAIT_MS))]);
      if (notams === null) await fresh;
      await noticeGone();
      if (linkUrl !== url) return false;                             // another line was tapped meanwhile
      // Offline with nothing held: that is not "no active NOTAMs".
      if (!notams.length && !(notamMeta && notamMeta.generatedAt)) { showToast(S.notamUnavailable); return false; }
      await show(late, fresh);
      return true;
    })().finally(() => { waiting--; });
    return opening;
  }
  // file-open.js hears of every link to the app and passes ours on. `launch`: the one the app says it was
  // started by, told again after the page reloads (an update): followed until its list was shown, not again.
  const followed = () => { try { return JSON.parse(sessionStorage.getItem(LINK_KEY)) || []; } catch (e) { return []; } };
  function follow(url, launch) {
    if (!LINK.test(String(url || ''))) return false;
    if (!launch || !followed().includes(url)) openLink(url);
    return true;
  }

  setInterval(() => { sync(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(); });
  setTimeout(() => { sync(); }, 3000);

  window.NavAid = window.NavAid || {};
  window.NavAid.homeWidget = { sync, snapshot, openLink, openNotams, noticeGone, follow, opening: () => waiting > 0, _withOpening: withOpening, _nearestCurrent: nearestCurrent, _qnhOf: qnhOf, _closedEnds: (n, icao, runways) => RR().closedEnds(n, icao, runways) };
})();
