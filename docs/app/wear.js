// The watch companion's feed. On each position fix the Android app hands the live navigation
// picture to the NavAid watch app (mobile/android/wear) through the NavAidWear native plugin,
// which puts it on the Wear OS Data Layer. The watch works nothing out for itself: every figure
// here is one the phone app already uses (geo, gpsAlertLegIndex, gpsLastGS, the magnetic
// variation), so the wrist and the phone never disagree.
//
// Two messages, both small JSON strings:
//   nav   -- every fix, at most once a second: position, track, GS, altitude, the next waypoint
//            (name, bearing, distance, ETE) and the destination (name, distance, ETE).
//   route -- the route's points, only when they change (the watch draws its little map from it).
// A browser, an APK built before the plugin, or the gist switch off: nothing is sent.
(function () {
  const on = () => typeof tune !== 'function' || tune('featureWear') !== false;
  function plugin() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.NavAidWear) || null;
  }

  const MIN_INTERVAL_MS = 1000;   // the watch's figures change no faster than a second matters
  let lastAt = 0;
  let lastRouteKey = null;

  const r1 = (x) => Math.round(x * 10) / 10;
  const finite = (x) => typeof x === 'number' && Number.isFinite(x);

  function label(wp, i) {
    if (typeof waypointDisplayLabel === 'function') {
      try { return String(waypointDisplayLabel(wp, i) || ''); } catch (e) { /* fall through */ }
    }
    return String((wp && wp.name) || ('WP' + (i + 1)));
  }

  function magVar() {
    return typeof currentMagVar === 'function' ? Number(currentMagVar()) || 0 : 0;
  }
  function mag(trueDeg) {
    if (!finite(trueDeg)) return null;
    return typeof toMagnetic === 'function' ? toMagnetic(trueDeg) : Math.round(trueDeg);
  }
  function eteSec(distNm, gsKt) {
    // Below a taxi speed an ETE means nothing (and divides toward infinity).
    return finite(distNm) && finite(gsKt) && gsKt >= 5 ? Math.round(distNm / gsKt * 3600) : null;
  }

  function routeMessage(wps) {
    return { v: 1, pts: wps.map((w, i) => [Math.round(w.lat * 1e5) / 1e5, Math.round(w.lng * 1e5) / 1e5, label(w, i)]) };
  }

  function navMessage(wps) {
    const own = (typeof gpsOwn !== 'undefined') ? gpsOwn : null;
    if (!own || !finite(own.lat) || !finite(own.lng)) return { v: 1, fix: false, t: Date.now() };
    const gs = (typeof gpsLastGS !== 'undefined' && finite(gpsLastGS)) ? Math.round(gpsLastGS) : null;
    const alt = (typeof gpsLastAlt !== 'undefined' && finite(gpsLastAlt)) ? Math.round(gpsLastAlt) : null;
    const msg = {
      v: 1, fix: true, t: own.t || Date.now(),
      lat: own.lat, lng: own.lng,
      trkTrue: finite(own.hdg) ? Math.round(own.hdg) : null,
      trkMag: mag(own.hdg),
      gs, alt, magVar: magVar(),
      next: null, dest: null,
    };
    const legIdx = (typeof gpsAlertLegIndex !== 'undefined' && Number.isInteger(gpsAlertLegIndex)) ? gpsAlertLegIndex : 0;
    const next = wps[legIdx + 1];
    if (next && finite(next.lat) && finite(next.lng) && typeof geo === 'function') {
      const g = geo(own, next);
      msg.next = {
        idx: legIdx + 1, name: label(next, legIdx + 1),
        distNm: r1(g.dist), brgTrue: Math.round(g.brg), brgMag: mag(g.brg),
        eteSec: eteSec(g.dist, gs),
      };
      const last = wps.length - 1;
      const d = (typeof gpsDistanceToDestinationNm === 'function') ? gpsDistanceToDestinationNm(own, legIdx) : null;
      if (finite(d)) msg.dest = { name: label(wps[last], last), distNm: r1(d), eteSec: eteSec(d, gs) };
    }
    return msg;
  }

  // force: send now regardless of the once-a-second limit (a stop, a route change, a test).
  function publish(force) {
    if (!on()) return;
    const P = plugin();
    if (!P || typeof P.publishNav !== 'function') return;
    const now = Date.now();
    if (!force && now - lastAt < MIN_INTERVAL_MS) return;
    lastAt = now;
    // Unfiltered: gpsAlertLegIndex and the watch's next.idx both index state.waypoints as it is.
    const wps = (typeof state !== 'undefined' && state.waypoints) || [];
    try {
      const route = routeMessage(wps);
      const key = JSON.stringify(route.pts);
      if (key !== lastRouteKey && typeof P.publishRoute === 'function') {
        lastRouteKey = key;
        Promise.resolve(P.publishRoute({ json: JSON.stringify(route) })).catch(() => {});
      }
      Promise.resolve(P.publishNav({ json: JSON.stringify(navMessage(wps)) })).catch(() => {});
    } catch (e) { /* never let the watch feed break a position fix */ }
  }

  window.NavAid = window.NavAid || {};
  window.NavAid.wear = { publish, _navMessage: navMessage };
})();
