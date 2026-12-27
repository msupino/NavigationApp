'use strict';

// The app icon's badge: how many NOTAMs touching the loaded route the pilot has not read yet --
// in force now, crossing the route or at its departure or destination field, and not yet seen
// in the NOTAM list (the same "new" the list marks). Opening and closing the list marks them
// read, and the badge drops. No route, or nothing new: no badge.
//
// Installed app only (@capawesome/capacitor-badge). It never asks for a permission: on an iPhone
// where notifications were not allowed, there is simply no badge. Counted while the app runs
// (every REFRESH_MS and on going to the background); with the app closed it shows the last count.
(function () {
  const REFRESH_MS = 30000;
  const on = () => typeof tune !== 'function' || tune('featureNotamBadge') !== false;
  function plugin() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.Badge) || null;
  }

  function count() {
    if (typeof notams === 'undefined' || !Array.isArray(notams) || typeof notamSeenRead !== 'function') return 0;
    const wps = (typeof state !== 'undefined' && Array.isArray(state.waypoints)) ? state.waypoints : [];
    const route = typeof notamSortRoute === 'function' ? notamSortRoute() : [];
    if (route.length < 2) return 0;
    const ends = new Set();
    for (const wp of [wps[0], wps[wps.length - 1]]) {
      for (const v of [wp && wp.name, wp && wp.icao]) { const s = String(v || '').trim().toUpperCase(); if (s) ends.add(s); }
    }
    const seen = notamSeenRead();
    const firstRun = Object.keys(seen).length === 0;
    const live = typeof activeNotams === 'function' ? activeNotams({ allCharts: true, now: Date.now() }) : notams;
    return live.filter(n => notamIsNew(n, seen, firstRun) && (
      (typeof notamAffectsPlannedRoute === 'function' && notamAffectsPlannedRoute(n, route)) ||
      ends.has(String(n && n.icao || '').toUpperCase()))).length;
  }

  let shown = null;      // the count last put on the icon
  let allowed = null;    // the permission, asked of the plugin once (never requested)
  async function refresh() {
    const P = plugin();
    if (!P) return null;
    const n = on() ? count() : 0;
    if (n === shown) return n;
    try {
      if (allowed === null) {
        const p = typeof P.checkPermissions === 'function' ? await P.checkPermissions() : { display: 'granted' };
        allowed = !!p && p.display === 'granted';
      }
      if (!allowed) return null;
      if (n > 0) await P.set({ count: n }); else await P.clear();
      shown = n;
    } catch (e) { /* plugin gone */ }
    return n;
  }

  setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') refresh(); });

  window.NavAid = window.NavAid || {};
  window.NavAid.notamBadge = { count, refresh };
})();
