// The watch companion's feed. On each position fix the app hands the live navigation picture to
// the NavAid watch app through the NavAidWear native plugin: on Android to the Wear OS app
// (mobile/android/wear) over the Data Layer, on iOS to the Apple Watch app
// (mobile/ios/App/NavAidWatch) over WatchConnectivity. The watch works nothing out for itself: every figure
// here is one the phone app already uses (geo, gpsAlertLegIndex, gpsLastGS, the magnetic
// variation), so the wrist and the phone never disagree.
//
// Two messages, both small JSON strings:
//   nav   -- position, track, GS, altitude (and the planned one), the next waypoint (name, n of m,
//            bearing, distance, ETE, ETA), the destination, when the current leg began, or "off
//            route" when the app cannot tell which leg the aircraft is on.
//            Plus the watch's extra pages and alerts (watch-extras.js extend).
//   route -- the route's points and the chart layer shown, only when they change (the watch map).
//            Sent whether or not Location is on (reported: with the phone's Location off the
//            watch map had no route): at start-up, the moment the route is created, changed or
//            deleted (every edit runs persist(), which calls routeChanged), and when the chart
//            changes.
// nav is sent only while Location, a recording or the simulator runs (and once more when they
// stop, as "no fix"), at most once a second, and only when a figure the watch shows changed -- or
// every 15 s, so the watch can tell a quiet picture from a dead one. Both only with a watch
// connected.
// A browser, an APK built before the plugin, or the gist switch off: nothing is sent.
// (First designed in #2926; carried over here.)
(function () {
  const on = () => typeof tune !== 'function' || tune('featureWear') !== false;
  function plugin() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.NavAidWear) || null;
  }

  const MIN_INTERVAL_MS = 1000;   // the watch's figures change no faster than a second matters
  const KEEPALIVE_MS = 15000;     // a quiet picture is re-sent this often, so it never looks dead
  const NODES_EVERY_MS = 30000;   // how often to ask whether a watch is connected
  const MIN_ETE_KT = 20;          // slower than this (taxiing) an ETE is a guess, not an estimate
  let lastAt = 0;
  let lastRouteKey = null;
  let lastKey = '', lastSentAt = 0;
  let nodes = 1, nodesAt = 0;
  let wasLive = false;
  let legIdx = -1, legStartAt = 0;

  const live = () => !!((typeof gpsLiveOn !== 'undefined' && gpsLiveOn) ||
    (typeof gpsRecording !== 'undefined' && gpsRecording) || (typeof simOn !== 'undefined' && simOn));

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
    return finite(distNm) && finite(gsKt) && gsKt >= MIN_ETE_KT ? Math.round(distNm / gsKt * 3600) : null;
  }

  // The layers the watch can draw (mobile/android/wear ChartLayer): the app's own charts, and
  // satellite / OpenStreetMap from their servers.
  const WATCH_CHARTS = ['CVFR', 'Navigation', 'Low Alt', 'Helicopters', 'Satellite', 'OpenStreetMap'];
  // The chart the pilot picked: the layer ON the map (core.js `layers`). baseLayerName is only the
  // floor drawn under it (OpenFlightMaps by default) -- sending that, the watch never followed the
  // pick. A pick the watch cannot draw (ATS, OpenFlightMaps): the floor if the watch has it, else
  // CVFR.
  function chartShown() {
    let cur = null;
    try {
      if (typeof layers !== 'undefined' && typeof map !== 'undefined' && map) {
        for (const n in layers) if (map.hasLayer(layers[n])) cur = n;
      }
    } catch (e) { /* no map yet */ }
    if (cur && WATCH_CHARTS.includes(cur)) return cur;
    const floor = window.baseLayerName;
    return WATCH_CHARTS.includes(floor) ? floor : 'CVFR';
  }

  // layer: the chart the pilot picked (chartShown), for the watch's map.
  // style: how the watch map draws (the gist's watch* tunables), so changing it needs no watch
  // build. A value that is not a #rrggbb colour or a number in range goes as its default; a watch
  // app keeps its own default for anything it cannot read. Sizes are watch screen pixels.
  const STYLE = {
    routeColor: ['watchRouteColor', '#00ff00'], routeWidthPx: ['watchRouteWidthPx', 5, 1, 16],
    waypointColor: ['watchWaypointColor', '#00ff00'], waypointRadiusPx: ['watchWaypointRadiusPx', 6, 2, 20],
    waypointOutlineColor: ['watchWaypointOutlineColor', '#000000'], waypointOutlinePx: ['watchWaypointOutlinePx', 3, 0, 10],
    nextWaypointColor: ['watchNextWaypointColor', '#ffffff'], nextWaypointRadiusPx: ['watchNextWaypointRadiusPx', 9, 2, 24],
    nextRingColor: ['watchNextRingColor', '#00ff00'], ownshipColor: ['watchOwnshipColor', '#0b62d6'],
    chartDim: ['watchChartDim', 0.25, 0, 0.9],
  };
  function routeStyle() {
    const out = {};
    for (const k in STYLE) {
      const [key, def, min, max] = STYLE[k];
      let v = null;
      try { v = typeof tune === 'function' ? tune(key) : null; } catch (e) { v = null; }
      if (typeof def === 'string') {
        out[k] = (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) ? v.toLowerCase() : def;
      } else {
        out[k] = (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) ? v : def;
      }
    }
    return out;
  }
  // Plus what the watch needs to navigate on its own GPS (watch-extras.js routeExtras).
  function routeMessage(wps) {
    const X = window.NavAid && NavAid.watchExtras;
    return Object.assign({ v: 1, layer: chartShown(), style: routeStyle(),
      pts: wps.map((w, i) => [Math.round(w.lat * 1e5) / 1e5, Math.round(w.lng * 1e5) / 1e5, label(w, i)]) },
    X && typeof X.routeExtras === 'function' ? X.routeExtras(wps) : {});
  }

  function navMessage(wps, now) {
    now = now || Date.now();
    const own = (typeof gpsOwn !== 'undefined') ? gpsOwn : null;
    if (!own || !finite(own.lat) || !finite(own.lng)) return { v: 1, fix: false, t: Date.now() };
    const gs = (typeof gpsLastGS !== 'undefined' && finite(gpsLastGS)) ? Math.round(gpsLastGS) : null;
    const alt = (typeof gpsLastAlt !== 'undefined' && finite(gpsLastAlt)) ? Math.round(gpsLastAlt) : null;
    const msg = {
      v: 1, fix: true, t: own.t || now,
      lat: own.lat, lng: own.lng,
      trkTrue: finite(own.hdg) ? Math.round(own.hdg) : null,
      trkMag: mag(own.hdg),
      gs, alt, magVar: magVar(),
      count: Math.max(0, wps.length - 1),
      altPlan: null, legStartAt: null, offRoute: false,
      next: null, dest: null,
    };
    // Outside every leg's cone the app does not know which waypoint is next: say so, rather than
    // pointing at one that may be behind.
    if (wps.length >= 2 && typeof gpsRouteUnknown !== 'undefined' && gpsRouteUnknown) {
      msg.offRoute = true;
      return extras(msg, wps, -1, now);
    }
    const i = (typeof gpsAlertLegIndex !== 'undefined' && Number.isInteger(gpsAlertLegIndex)) ? gpsAlertLegIndex : 0;
    if (i !== legIdx) { legIdx = i; legStartAt = now; }
    const next = wps[i + 1];
    if (next && finite(next.lat) && finite(next.lng) && typeof geo === 'function') {
      const g = geo(own, next);
      const ete = eteSec(g.dist, gs);
      msg.next = {
        idx: i + 1, name: label(next, i + 1),
        distNm: r1(g.dist), brgTrue: Math.round(g.brg), brgMag: mag(g.brg),
        eteSec: ete, etaUtc: ete == null ? null : msg.t + ete * 1000,
      };
      msg.legStartAt = legStartAt;
      const legs = (typeof state !== 'undefined' && state.legs) || [];
      if (legs[i] && finite(legs[i].inboundAltitude)) msg.altPlan = Math.round(legs[i].inboundAltitude);
      const last = wps.length - 1;
      const d = (typeof gpsDistanceToDestinationNm === 'function') ? gpsDistanceToDestinationNm(own, i) : null;
      if (finite(d)) {
        const dEte = eteSec(d, gs);
        msg.dest = { name: label(wps[last], last), distNm: r1(d), eteSec: dEte,
          etaUtc: dEte == null ? null : msg.t + dEte * 1000 };
      }
    }
    return extras(msg, wps, i, now);
  }
  // The watch's extra pages and alerts (watch-extras.js): course needle, frequencies, weather,
  // nearest fields, flight times, fuel, airspace ahead.
  function extras(msg, wps, i, now) {
    const X = window.NavAid && NavAid.watchExtras;
    return X ? X.extend(msg, wps, i, now) : msg;
  }

  // What the watch would show differently: the figures, not the fix time (ETA to the minute).
  function shownKey(m) {
    const k = Object.assign({}, m, { t: 0 });
    if (k.next) k.next = Object.assign({}, k.next, { etaUtc: k.next.etaUtc ? Math.round(k.next.etaUtc / 60000) : 0 });
    if (k.dest) k.dest = Object.assign({}, k.dest, { etaUtc: k.dest.etaUtc ? Math.round(k.dest.etaUtc / 60000) : 0 });
    return JSON.stringify(k);
  }

  async function watchConnected(P, now) {
    if (typeof P.nodes !== 'function') return true;      // an APK without the check: assume one
    if (now - nodesAt > NODES_EVERY_MS) {
      nodesAt = now;
      try { const r = await P.nodes(); nodes = (r && r.count) || 0; } catch (e) { nodes = 0; }
    }
    return nodes > 0;
  }

  // The route, whenever what the watch draws (points, names, chart) differs from what it was last
  // sent -- Location on or off. Coalesced: a burst of edits in one task sends once.
  let routeQueued = false;
  async function syncRoute() {
    if (!on()) return;
    const P = plugin();
    if (!P || typeof P.publishRoute !== 'function') return;
    try {
      const wps = (typeof state !== 'undefined' && state.waypoints) || [];
      const route = routeMessage(wps);
      // All of it: a new METAR, a leg's altitude or frequency also go to the watch.
      const rKey = JSON.stringify(route);
      if (rKey === lastRouteKey) return;
      if (!(await watchConnected(P, Date.now()))) return;
      if (rKey === lastRouteKey) return;            // sent while the check was out
      lastRouteKey = rKey;
      await Promise.resolve(P.publishRoute({ json: JSON.stringify(route) })).catch(() => {});
    } catch (e) { /* never let the watch feed break an edit */ }
  }
  function routeChanged() {
    if (routeQueued) return;
    routeQueued = true;
    setTimeout(() => { routeQueued = false; syncRoute(); }, 0);
  }
  // Start-up (the saved route) and a chart picked on the map. And every NODES_EVERY_MS: a watch
  // that connects after the last edit, with Location off, gets the route without waiting for the
  // next one (syncRoute returns at once when the route was already sent).
  window.addEventListener('load', () => {
    routeChanged();
    // Commands from the watch (its Nearest page's "go direct"): the native plugin hands them on.
    const P = plugin();
    if (P && typeof P.addListener === 'function') {
      try {
        P.addListener('command', (e) => {
          if (!on()) return;
          let cmd = null;
          try { cmd = JSON.parse((e && e.json) || 'null'); } catch (err) { cmd = null; }
          const X = window.NavAid && NavAid.watchExtras;
          if (X && X.handle(cmd)) publish(true);
        });
      } catch (err) { /* an APK without the listener: no commands */ }
    }
    if (plugin()) setInterval(routeChanged, NODES_EVERY_MS);
    try { if (typeof map !== 'undefined' && map) map.on('layeradd layerremove', routeChanged); } catch (e) { /* no map */ }
  });

  // force: send now, past the once-a-second limit and the send-on-change rule (a stop, a route
  // change). now: the clock, for tests.
  async function publish(force, now) {
    // The iPhone's lock screen hears every fix too, watch or no watch (live-activity.js).
    if (window.NavAid.liveActivity) window.NavAid.liveActivity.tick(force, now);
    // The landing card, in any browser too. An error in it never stops the watch feed.
    try { if (window.NavAid.landingCard) window.NavAid.landingCard.tick(now); } catch (e) { /* the next fix */ }
    if (!on()) return;
    const P = plugin();
    if (!P || typeof P.publishNav !== 'function') return;
    now = now || Date.now();
    // Nothing running: nothing to say -- except once, right after it stops ("no fix").
    const isLive = live();
    if (!isLive && !wasLive) return;
    if (!force && now - lastAt < MIN_INTERVAL_MS) return;
    try {
      if (!(await watchConnected(P, now))) return;
      lastAt = now;
      wasLive = isLive;
      // Unfiltered: gpsAlertLegIndex and the watch's next.idx both index state.waypoints as it is.
      const wps = (typeof state !== 'undefined' && state.waypoints) || [];
      syncRoute();
      const msg = isLive ? navMessage(wps, now) : { v: 1, fix: false, t: now };
      const key = shownKey(msg);
      if (!force && key === lastKey && now - lastSentAt < KEEPALIVE_MS) return;
      lastKey = key; lastSentAt = now;
      await Promise.resolve(P.publishNav({ json: JSON.stringify(msg) })).catch(() => {});
    } catch (e) { /* never let the watch feed break a position fix */ }
  }

  window.NavAid = window.NavAid || {};
  window.NavAid.wear = { publish, routeChanged, _navMessage: navMessage, _routeMessage: routeMessage, _live: live };
})();
