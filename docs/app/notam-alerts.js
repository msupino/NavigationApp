'use strict';

// NOTAM alerts with the app closed (#3225, the local-only version). The installed app's
// background runner (@capacitor/background-runner, mobile/shell/runners/notam-alerts.js) wakes
// when iOS / Android allow, downloads the NOTAM feed and posts ONE notification for NOTAMs in
// force that it has not seen and that touch the pilot's route -- crossing it, or at its
// departure or destination field.
//
// This side tells the runner what to watch: whether alerts are on, the loaded route, its first
// and last fields, the interface language, and every NOTAM the app already has (never announced:
// the pilot could see them in the list). Sent whenever any of that changes, and on going to the
// background. Opt-in in Settings, off by default, per device (navaid.notamAlerts). In a browser
// the switch is dimmed with the reason; the gist's featureNotamAlerts removes it and tells the
// runner to stay quiet.
(function () {
  const KEY = 'navaid.notamAlerts';
  const LABEL = 'org.supino.navaid.notamcheck';
  const REFRESH_MS = 30000;

  const featureOn = () => typeof tune !== 'function' || tune('featureNotamAlerts') !== false;
  // The plugin registers as CapacitorBackgroundRunner on both platforms (its Android
  // @CapacitorPlugin name and its iOS jsName), not BackgroundRunner -- that is only its key in
  // capacitor.config. Looking for the config key kept the switch dimmed in the store apps.
  function runner() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.CapacitorBackgroundRunner) || null;
  }
  function chosen() {
    try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }

  function payload() {
    const wps = (typeof state !== 'undefined' && Array.isArray(state.waypoints)) ? state.waypoints : [];
    const route = wps.filter(w => w && Number.isFinite(w.lat) && Number.isFinite(w.lng))
      .map(w => [w.lat, w.lng]);
    const ends = [];
    for (const wp of [wps[0], wps[wps.length - 1]]) {
      for (const v of [wp && wp.name, wp && wp.icao]) {
        const s = String(v || '').trim().toUpperCase();
        if (s && !ends.includes(s)) ends.push(s);
      }
    }
    // Not loaded yet: nothing is known, so every NOTAM on the route would look new. Quiet
    // until the list is here (the next sync sends it).
    const loaded = typeof notams !== 'undefined' && Array.isArray(notams);
    const list = loaded ? notams : [];
    const known = list.map(n => n && n.id).filter(Boolean).map(String);
    // The pilot's home base (Pilot info): its NOTAMs are watched with or without a route.
    const home = (typeof pilotRead === 'function' ? String(pilotRead().homeBase || '') : '').trim().toUpperCase();
    return {
      on: featureOn() && chosen() && loaded && (route.length >= 2 || !!home),
      route,
      ends,
      home,
      known,
      lang: document.documentElement.lang === 'he' ? 'he' : 'en',
      // Instant alerts (push-alerts.js) registered: the server sends them, the runner stays quiet.
      push: !!(window.NavAid && NavAid.pushAlerts && NavAid.pushAlerts.registered()),
      pushAt: window.NavAid && NavAid.pushAlerts ? NavAid.pushAlerts.confirmedAt() : 0,
    };
  }

  let lastSent = null;   // the details last handed to the runner (JSON), to send only changes
  async function sync() {
    refreshControl();
    const R = runner();
    if (!R) return null;
    const details = payload();
    const json = JSON.stringify(details);
    if (json === lastSent) return details;
    try {
      await R.dispatchEvent({ label: LABEL, event: 'setWatch', details });
      lastSent = json;
    } catch (e) { /* runner not ready: the next sync tries again */ }
    return details;
  }

  // --- the Settings switch -------------------------------------------------------------------
  const cb = document.getElementById('notam-alerts-cb');
  const label = cb && cb.closest('label');
  function refreshControl() {
    if (!cb) return;
    const T = typeof S !== 'undefined' ? S : {};
    const app = !!runner();
    if (label) {
      label.hidden = !featureOn();
      label.classList.toggle('navtoggle-disabled', !app);
      label.title = app ? (T.tbNotamAlertsTitle || '') : (T.tbNotamAlertsAppOnly || '');
    }
    cb.disabled = !app;
    cb.checked = app && chosen();
  }
  if (cb) {
    cb.addEventListener('change', async () => {
      const want = cb.checked;
      try { localStorage.setItem(KEY, want ? '1' : '0'); } catch (e) { /* storage unavailable */ }
      const R = runner();
      if (want && R && typeof R.requestPermissions === 'function') {
        // The runner posts the notification; it needs the phone's permission to.
        try { await R.requestPermissions({ apis: ['notifications'] }); } catch (e) { /* refused */ }
      }
      sync();
    });
  }

  refreshControl();
  sync();
  setInterval(sync, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(); });

  window.NavAid = window.NavAid || {};
  window.NavAid.notamAlerts = { sync, payload, LABEL };
}());
