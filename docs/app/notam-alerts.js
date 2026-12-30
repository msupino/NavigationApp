'use strict';

// NOTAM alerts with the app closed (#3225, the local-only version). The installed app's
// background runner (@capacitor/background-runner, mobile/shell/runners/notam-alerts.js) wakes
// when iOS / Android allow, downloads the NOTAM feed and posts ONE notification for NOTAMs
// that it has not seen and that touch the pilot's route -- crossing it, or at its
// departure or destination field. The same for up to SAVED_MAX saved routes the pilot marked
// ("Notify me" in Saved routes). The mark is on the library entry, `notify: {on, at}`, and goes
// with it through Drive (gdrive.js merges it by `at`), so it can be set in a browser; whether a
// phone notifies is still its own switch.
//
// This side tells the runner what to watch: whether alerts are on, the loaded route, its first
// and last fields, the interface language, and every NOTAM the app already has (never announced:
// the pilot could see them in the list). Sent whenever any of that changes, and on going to the
// background. Opt-in in Settings, off by default, per device (navaid.notamAlerts). In a browser
// the switch is dimmed with the reason; the gist's featureNotamAlerts removes it and tells the
// runner to stay quiet.
//
// Off by default: the phone asks for the permission once, so it is asked for when the pilot has
// said yes, not at the first launch. Nothing else pointed at the switch, so it is offered ONE
// time (offerTick), once a route or a home base is there; the gist's featureNotamAlertsOffer
// turns the offer off.
(function () {
  const KEY = 'navaid.notamAlerts';
  const LABEL = 'org.supino.navaid.notamcheck';
  const ASKED_KEY = 'navaid.notamAlertsAsked';
  const REMIND_KEY = 'navaid.notamStartAlerts';   // '0': no reminders 24 and 12 hours before a start
  const REFRESH_MS = 30000;
  const SAVED_ASKED_KEY = 'navaid.savedAlertsAsked';
  const SAVED_MAX = 10;          // as the push server's MAX_SAVED
  const SAVED_POINTS = 100;      // as its MAX_ROUTE: a longer one is thinned, ends kept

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

  const points = (wps) => wps.filter(w => w && Number.isFinite(w.lat) && Number.isFinite(w.lng))
    .map(w => [w.lat, w.lng]);
  // The names of the first and last fields.
  function endsOf(wps) {
    const ends = [];
    for (const wp of [wps[0], wps[wps.length - 1]]) {
      for (const v of [wp && wp.name, wp && wp.icao]) {
        const s = String(v || '').trim().toUpperCase();
        if (s && !ends.includes(s)) ends.push(s);
      }
    }
    return ends;
  }

  // --- saved routes marked "Notify me" -------------------------------------------------------
  const isMarked = (e) => !!(e && !e.deleted && e.notify && e.notify.on === true && e.data && Array.isArray(e.data.waypoints));
  // Two devices can mark more than SAVED_MAX between them: the first marked count.
  function savedEntries() {
    if (typeof loadRouteLibrary !== 'function') return [];
    return loadRouteLibrary().filter(isMarked)
      .sort((a, b) => String(a.notify.at || '').localeCompare(String(b.notify.at || ''))).slice(0, SAVED_MAX);
  }
  function savedPayload() {
    return savedEntries().map((e) => {
      let route = points(e.data.waypoints);
      const n = route.length;
      if (n > SAVED_POINTS) route = Array.from({ length: SAVED_POINTS }, (_, i) => route[Math.round(i * (n - 1) / (SAVED_POINTS - 1))]);
      return { name: String(e.name || '').slice(0, 60), ends: endsOf(e.data.waypoints), route };
    }).filter(r => r.route.length >= 2);
  }
  // The runner ships inside the store app: before SAVED_APP_VERSION it ignores saved routes, and
  // only the push server can watch them.
  const SAVED_APP_VERSION = 75;   // "1.75"
  function savedReason() {
    const T = typeof S !== 'undefined' ? S : {};
    const app = /^1\.(\d+)/.exec(NavAid.storeVersion || '');
    if ((app && Number(app[1]) >= SAVED_APP_VERSION) || (NavAid.pushAlerts && NavAid.pushAlerts.registered())) return '';
    return T.savedAlertNeedsApp || '';
  }
  // How a row's button looks: marked or not; dim, with the reason, when this phone will not notify.
  // A browser never does: there the mark is for the phones.
  function savedState(entry) {
    const T = typeof S !== 'undefined' ? S : {};
    const on = isMarked(entry);
    const why = !runner() ? '' : savedReason() || (on && !chosen() ? T.savedAlertPhoneOff : '');
    return { on, dim: !!why, title: why || T.savedAlertTitle };
  }
  // A press on the button: marks or unmarks, and says what now happens.
  async function toggleSaved(id) {
    const T = typeof S !== 'undefined' ? S : {};
    const say = (m) => { if (m && typeof showToast === 'function') showToast(m); };
    const all = loadRouteLibrary();
    const entry = all.find(e => e && String(e.id) === String(id));
    if (!entry) return;
    const phone = !!runner(), on = isMarked(entry), why = phone ? savedReason() : '';
    const pushes = NavAid.pushAlerts;
    // Marked elsewhere, alerts off on this phone: the press turns them on here.
    if (on && phone && !why && !chosen()) {
      say(await choose(true) ? T.savedAlertOn(entry.name) : T.savedAlertDenied);
      return;
    }
    if (!on && why) { say(why); return; }
    if (!on && savedEntries().length >= SAVED_MAX) { say(T.savedAlertMax(SAVED_MAX)); return; }
    entry.notify = { on: !on, at: new Date().toISOString() };
    if (!persistRouteLibrary(all)) return;
    const auto = typeof gdriveConnected === 'function' && gdriveConnected();   // sent by itself
    if (on) say(T.savedAlertOff(entry.name) + (phone ? '' : ' ' + (auto ? T.savedAlertSyncPhone : T.savedAlertSyncBoth)));
    else if (!phone) say(T.savedAlertMarked(entry.name) + ' ' + (auto ? T.savedAlertSyncPhone : T.savedAlertSyncBoth));
    else {
      const allowed = chosen() || await choose(true);
      say(!allowed ? T.savedAlertDenied : T.savedAlertOn(entry.name) + (pushes && pushes.active() ? ' ' + T.savedAlertServer : ''));
    }
    sync();
    if (pushes) pushes.sync(false);
  }

  // Reminders before a NOTAM starts: on unless switched off.
  const remind = () => { try { return localStorage.getItem(REMIND_KEY) !== '0'; } catch (e) { return true; } };

  function payload() {
    const wps = (typeof state !== 'undefined' && Array.isArray(state.waypoints)) ? state.waypoints : [];
    const route = points(wps);
    const ends = endsOf(wps);
    const saved = savedPayload();
    // Not loaded yet: nothing is known, so every NOTAM on the route would look new. Quiet
    // until the list is here (the next sync sends it).
    const loaded = typeof notams !== 'undefined' && Array.isArray(notams);
    const list = loaded ? notams : [];
    // Those that have not started go apart: the runner in older store apps announces a NOTAM only
    // once it is in force and never one it was told is known, so a renewal loaded here days ahead
    // was never announced. It ignores `upcoming` and speaks up at the start; the current runner
    // and the push worker announce at publication and take both lists as known.
    const now = Date.now();
    const notStarted = (n) => Date.parse(n.start || '') > now;
    const ids = (l) => l.map(n => String(n.id));
    const listed = list.filter(n => n && n.id);
    const known = ids(listed.filter(n => !notStarted(n)));
    const upcoming = ids(listed.filter(notStarted));
    // The pilot's home base (Pilot info): its NOTAMs are watched with or without a route.
    const home = (typeof pilotRead === 'function' ? String(pilotRead().homeBase || '') : '').trim().toUpperCase();
    return {
      on: featureOn() && chosen() && loaded && (route.length >= 2 || !!home || saved.length > 0),
      route,
      ends,
      saved,
      home,
      known,
      upcoming,
      remind: remind(),
      lang: document.documentElement.lang === 'he' ? 'he' : 'en',
      dateFormat: navDateFormat(),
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
  const startCb = document.getElementById('notam-start-cb');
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
    if (!startCb) return;
    // Needs the switch above, and someone who can send them: the runner of 1.75, or the server.
    const why = !app ? T.tbNotamAlertsAppOnly : !chosen() ? T.tbPushAlertsNeedsAlerts : savedReason();
    const row = startCb.closest('label');
    row.hidden = !featureOn();
    row.classList.toggle('navtoggle-disabled', !!why);
    row.title = why || T.tbNotamStartTitle || '';
    startCb.disabled = !!why;
    startCb.checked = !why && remind();
  }
  if (cb) {
    cb.addEventListener('change', () => choose(cb.checked));
  }
  if (startCb) {
    startCb.addEventListener('change', () => {
      try { localStorage.setItem(REMIND_KEY, startCb.checked ? '1' : '0'); } catch (e) { /* storage unavailable */ }
      sync();
      if (window.NavAid.pushAlerts) NavAid.pushAlerts.sync(false);
    });
  }
  // The pilot's choice. Resolves false when the phone refused the permission just asked for.
  async function choose(want) {
    try { localStorage.setItem(KEY, want ? '1' : '0'); } catch (e) { /* storage unavailable */ }
    const R = runner();
    let allowed = true;
    if (want && R && typeof R.requestPermissions === 'function') {
      // The runner posts the notification; it needs the phone's permission to.
      try {
        const res = await R.requestPermissions({ apis: ['notifications'] });
        allowed = !(res && res.notifications === 'denied');
      } catch (e) { allowed = false; }
    }
    sync();
    return allowed;
  }

  // --- the one-time offer --------------------------------------------------------------------
  // Only when nothing else is going on: no map tool, no other dialog, not in flight.
  function calm() {
    if (!featureOn() || !runner() || typeof askYesNo !== 'function') return false;
    if (typeof tune === 'function' && tune('featureNotamAlertsOffer') === false) return false;
    if (document.visibilityState === 'hidden' || (typeof state !== 'undefined' && state.mode)) return false;
    if (typeof window.editLockAutoNow === 'function' && window.editLockAutoNow()) return false;
    return !document.querySelector('.modal-back, .disclaimer-back, #map-tour');
  }
  function offerDue() {
    try {
      // Any answer already given, here or in Settings, stands.
      return localStorage.getItem(KEY) === null && localStorage.getItem(ASKED_KEY) === null && calm();
    } catch (e) { return false; }      // could not remember the answer: do not ask
  }
  // Routes marked on another device reached a phone whose alerts are off: said once.
  async function savedOffer() {
    try {
      if (chosen() || localStorage.getItem(SAVED_ASKED_KEY) !== null || !calm() || savedReason() || !savedEntries().length) return;
      localStorage.setItem(SAVED_ASKED_KEY, '1');
    } catch (e) { return; }
    if (await askYesNo(S.tbNotamAlerts, S.savedAlertOffer, S.offerTurnOn, S.offerNotNow)) choose(true);
  }
  let settled = '';      // the route and home base at the last look: asked only once they rest
  async function offerTick() {
    if (!offerDue()) { settled = ''; savedOffer(); return; }
    const p = payload();
    const now = p.route.length >= 2 || p.home ? JSON.stringify([p.route, p.home]) : '';
    const rested = now && now === settled;
    settled = now;
    if (!rested) return;
    try { localStorage.setItem(ASKED_KEY, '1'); } catch (e) { return; }
    const T = typeof S !== 'undefined' ? S : {};
    const ask = (title, text) => askYesNo(title, text, T.offerTurnOn || 'Turn on', T.offerNotNow || 'Not now');
    if (!await ask(T.tbNotamAlerts, T.notamAlertsOffer)) return;
    const allowed = await choose(true);
    // The instant alerts send the route to a server: a question of their own.
    const P = window.NavAid.pushAlerts;
    if (allowed && P && P.offerable() && await ask(T.tbPushAlerts, T.tbPushAlertsTitle)) P.choose(true);
  }

  refreshControl();
  sync();
  setInterval(() => { sync(); offerTick(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(); });

  window.NavAid = window.NavAid || {};
  window.NavAid.notamAlerts = { sync, payload, offerTick, LABEL, featureOn, savedReason, savedState, toggleSaved };
}());
