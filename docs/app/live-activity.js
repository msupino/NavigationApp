// The iPhone's in-flight Live Activity: the lock screen and the Dynamic Island show the next
// waypoint, distance, bearing, time to go, the destination and a small sketch of the route with
// the aircraft on it, without unlocking (iOS allows no app's own map over its lock screen;
// Android shows the real map instead: LockScreenPlugin). Drawn by the widget extension
// (mobile/ios/App/NavAidWidgets), started and updated by NavAidLiveActivityPlugin.
//
// The figures are the watch's (wear.js navMessage), so lock screen, wrist and map agree. Updated
// at most every UPDATE_MS while Location, a recording or the simulator runs -- with or without a
// watch -- and ended when they stop. A browser, an older app or the gist switch off: nothing.
(function () {
  const UPDATE_MS = 5000;   // ActivityKit throttles faster updates; the times count down by themselves
  const on = () => typeof tune !== 'function' || tune('featureLiveActivity') !== false;
  function plugin() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.NavAidLiveActivity) || null;
  }
  const r5 = (x) => Math.round(x * 1e5) / 1e5;

  let active = false, lastAt = 0;

  // force: past the UPDATE_MS limit (a stop). now: the clock, for tests.
  // Returns what it did: 'none' | 'ended' | 'idle' | 'wait' | 'sent'.
  async function tick(force, now) {
    const P = plugin();
    if (!P || typeof P.update !== 'function' || !NavAid.wear) return 'none';
    now = now || Date.now();
    if (!on() || !NavAid.wear._live()) {
      if (!active) return 'idle';
      active = false; lastAt = 0;
      try { await P.end(); } catch (e) { /* gone */ }
      return 'ended';
    }
    if (!force && active && now - lastAt < UPDATE_MS) return 'wait';
    lastAt = now; active = true;
    try {
      const wps = (typeof state !== 'undefined' && state.waypoints) || [];
      const nav = NavAid.wear._navMessage(wps, now);
      const route = { v: 1, pts: wps.filter(w => Number.isFinite(w.lat) && Number.isFinite(w.lng)).map(w => [r5(w.lat), r5(w.lng)]) };
      await P.update({ nav: JSON.stringify(nav), route: JSON.stringify(route) });
    } catch (e) { /* never let the lock screen break a position fix */ }
    return 'sent';
  }

  window.NavAid = window.NavAid || {};
  window.NavAid.liveActivity = { tick, UPDATE_MS };
})();
