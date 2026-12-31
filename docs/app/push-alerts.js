'use strict';

// Instant alerts (spec: .ai/specs/2026-12-22-push-alerts-design.md). The same NOTAM / SIGMET
// alerts as notam-alerts.js, but sent by the NavAid push server (relay/push, a Cloudflare
// Worker) within minutes of a feed being published, instead of whenever the phone lets its own
// background check run.
//
// Opt-in, off by default, per device (navaid.pushAlerts), and only on top of "Notify me of new
// NOTAMs on my route". Turned on, it gets this phone's push token (@capacitor/push-notifications:
// FCM on Android, APNs on iOS) and registers it with the server together with the home base, the
// loaded route, its first / last fields, the departure time, the saved routes marked "Notify me"
// (name, fields, points) and the language -- again whenever
// any of those change (debounced) and once a day. Turned off, it tells the runner to take over
// at once and deletes the registration.
//
// While a registration succeeded in the last 36 hours, registered() is true and the on-device
// runner is told push:true, so a NOTAM is not announced twice. Should the server stop answering,
// the registration lapses and the runner takes over again by itself.
//
// Dimmed (never hidden) with the reason: in a browser, while the tuning gist has no
// pushWorkerUrl, or while NOTAM alerts are off. The gist's featureNotamAlerts removes both.
(function () {
  const KEY = 'navaid.pushAlerts';
  const AT_KEY = 'navaid.pushAlertsAt';
  const TOKEN_KEY = 'navaid.pushToken';
  const DELETE_KEY = 'navaid.pushDelete';   // a token whose DELETE has not reached the server yet
  const LAPSE_MS = 36 * 3600e3;      // registered() goes false; the runner takes over
  const DAILY_MS = 24 * 3600e3;      // re-registered at least this often (keeps it alive)
  const DEBOUNCE_MS = 2000;
  const REFRESH_MS = 60000;

  const read = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const write = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* private mode */ } };

  const featureOn = () => typeof tune !== 'function' || tune('featureNotamAlerts') !== false;
  const workerUrl = () => (typeof tune === 'function' ? String(tune('pushWorkerUrl') || '') : '').trim().replace(/\/+$/, '');
  function plugin() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.PushNotifications) || null;
  }
  const platform = () => (window.Capacitor && typeof Capacitor.getPlatform === 'function' ? Capacitor.getPlatform() : '');
  const alertsOn = () => read('navaid.notamAlerts') === '1';
  const chosen = () => read(KEY) === '1';
  const token = () => read(TOKEN_KEY) || '';

  // When the server last said it can deliver to this phone (0: never / not now).
  function confirmedAt() {
    const at = Number(read(AT_KEY));
    return Number.isFinite(at) && at > 0 ? at : 0;
  }
  function registered() {
    const at = confirmedAt();
    return chosen() && at > 0 && Date.now() - at < LAPSE_MS;
  }

  // Why the switch cannot be used now, or '' when it can.
  function reason() {
    const T = typeof S !== 'undefined' ? S : {};
    if (!featureOn()) return T.tbPushAlertsUnavailable || '';
    if (!plugin()) return T.tbNotamAlertsAppOnly || '';
    if (!workerUrl()) return T.tbPushAlertsUnavailable || '';
    if (!alertsOn()) return T.tbPushAlertsNeedsAlerts || '';
    return '';
  }

  function payload() {
    const base = window.NavAid && NavAid.notamAlerts ? NavAid.notamAlerts.payload() : {};
    const when = typeof etdInstant === 'function' ? etdInstant() : null;
    return {
      token: token(),
      platform: platform(),
      lang: base.lang || 'en',
      dateFormat: base.dateFormat || 'dmy',
      home: base.home || '',
      ends: (base.ends || []).slice(0, 4),
      route: base.route || [],
      etd: when ? when.getTime() : null,
      saved: base.saved || [],
      remind: base.remind !== false,
      known: (base.known || []).concat(base.upcoming || []),
    };
  }
  // What a re-registration is for: the known list changes with every NOTAM refresh and is not.
  const fingerprint = (p) => JSON.stringify([p.token, p.platform, p.lang, p.dateFormat, p.home, p.ends, p.route, p.etd, p.saved, p.remind]);

  let lastSent = null;
  let timer = null;
  async function register() {
    const url = workerUrl();
    const p = payload();
    if (!url || !p.token || (p.platform !== 'android' && p.platform !== 'ios')) return false;
    try {
      const res = await fetch(url + '/v1/devices', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p),
      });
      if (!res.ok) return false;
      lastSent = fingerprint(p);
      // Registered is not delivered: the server says whether it can reach this phone (it holds
      // the platform's credentials, and recent sends got through). Only then does the phone's
      // own check stand down.
      const answer = await res.json().catch(() => ({}));
      write(AT_KEY, answer && answer.deliverable === true ? String(Date.now()) : null);
    } catch (e) { return false; }   // offline: the next sync tries again
    if (window.NavAid && NavAid.notamAlerts) NavAid.notamAlerts.sync();
    return true;
  }

  // A DELETE that has not reached the server is sent again until it does.
  let deleting = null;
  function sendDelete() {
    const url = workerUrl(), t = read(DELETE_KEY);
    if (!url || !t || deleting) return deleting;
    deleting = fetch(url + '/v1/devices', {
      method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t }),
    }).then((res) => { if (res.ok && read(DELETE_KEY) === t) write(DELETE_KEY, null); })
      .catch(() => { /* offline: the next sync tries again */ })
      .finally(() => { deleting = null; });
    return deleting;
  }

  // Re-register when something the server matches on changed, or a day has passed.
  function sync(force) {
    refreshControl();
    sendDelete();
    // No longer usable (NOTAM alerts turned off, the gist's switch, no server): the server must
    // stop sending, and the runner takes over at once. The pilot's choice is kept for later.
    if (reason() && token() && (read(AT_KEY) || lastSent)) { forget(); return; }
    if (!chosen() || reason() || !token()) return;
    const stale = Date.now() - Number(read(AT_KEY) || 0) > DAILY_MS;
    if (!force && !stale && fingerprint(payload()) === lastSent) return;
    clearTimeout(timer);
    timer = setTimeout(register, force ? 0 : DEBOUNCE_MS);
  }

  let listening = false;
  async function getToken() {
    const P = plugin();
    if (!P) return;
    if (!listening) {
      listening = true;
      try {
        await P.addListener('registration', (t) => {
          const v = t && t.value ? String(t.value) : '';
          if (!v) return;
          const changed = v !== token();
          write(TOKEN_KEY, v);
          if (chosen()) sync(changed);
        });
      } catch (e) { listening = false; }
    }
    try { await P.register(); } catch (e) { /* no push service: stays unregistered */ }
  }

  async function forget() {
    write(AT_KEY, null);
    lastSent = null;
    clearTimeout(timer);
    // The runner first: it must not wait on the network to take over.
    if (window.NavAid && NavAid.notamAlerts) await NavAid.notamAlerts.sync();
    if (token()) { write(DELETE_KEY, token()); sendDelete(); }
  }
  const turnOff = forget;

  // --- a tap on an alert ---------------------------------------------------------------------
  // Opens what it told of; it used to open the app and no more (reported). The plugin keeps a tap
  // that started the app until this listens. Kept for the tab until its list is shown: an update
  // taken at the start reloads the page, and the plugin tells a tap once.
  const TAP_KEY = 'navaid.alertTap';
  async function openTap() {
    let tap = null;
    try { tap = JSON.parse(sessionStorage.getItem(TAP_KEY)); } catch (e) { /* no storage */ }
    if (!tap) return;
    const W = NavAid.homeWidget;
    if (!W) { setTimeout(openTap, 200); return; }        // loaded after this file
    if (tap.kind === 'sigmet' || tap.kind === 'airmet') {
      const load = tap.kind === 'sigmet' ? loadSigmets : loadAirmets;
      try { await load(true); } catch (e) { /* what there is */ }
      await W.noticeGone();
      document.getElementById(tap.kind + '-btn').onclick();
    } else if (tap.ids.length) await W.openNotams(tap.ids);
    else await W.openLink('navaid://notams/route');      // an alert sent before they carried numbers
    // Another alert tapped meanwhile is its own.
    try { if (sessionStorage.getItem(TAP_KEY) === JSON.stringify(tap)) sessionStorage.removeItem(TAP_KEY); } catch (e) { /* no storage */ }
  }
  function tapped(e) {
    const d = (e && e.notification && e.notification.data) || {};
    if (!d.kind) return;
    const tap = { kind: String(d.kind), ids: String(d.notams || '').split(',').filter(Boolean) };
    try { sessionStorage.setItem(TAP_KEY, JSON.stringify(tap)); } catch (err) { return; }
    openTap();
  }
  async function listenForTaps() {
    const P = plugin();
    try { if (P) await P.addListener('pushNotificationActionPerformed', tapped); } catch (e) { /* plugin gone */ }
  }

  // --- the Settings switch -------------------------------------------------------------------
  const cb = document.getElementById('push-alerts-cb');
  const label = cb && cb.closest('label');
  function refreshControl() {
    if (!cb) return;
    const T = typeof S !== 'undefined' ? S : {};
    const why = reason();
    if (label) {
      label.hidden = !featureOn();
      label.classList.toggle('navtoggle-disabled', !!why);
      label.title = why || T.tbPushAlertsTitle || '';
    }
    cb.disabled = !!why;
    cb.checked = !why && chosen();
  }
  if (cb) {
    cb.addEventListener('change', () => choose(cb.checked));
    // The NOTAM alerts switch decides whether this one can be used.
    const alertsCb = document.getElementById('notam-alerts-cb');
    if (alertsCb) alertsCb.addEventListener('change', () => setTimeout(refreshControl, 0));
  }
  async function choose(want) {
    if (want) {
      write(KEY, '1');
      write(DELETE_KEY, null);   // a delete still pending would undo this registration
      const P = plugin();
      if (P) {
        try { await P.requestPermissions(); } catch (e) { /* refused: no token comes */ }
        await getToken();
        sync(true);
      }
    } else {
      write(KEY, '0');
      await turnOff();
    }
    refreshControl();
  }
  // Worth offering (notam-alerts.js offerTick): it can be used, and was never answered.
  // Chosen and usable: what the app watches goes to the server.
  const active = () => chosen() && !reason();
  const offerable = () => !reason() && read(KEY) === null;

  refreshControl();
  if (chosen() && !reason()) getToken();
  openTap();
  listenForTaps();
  sendDelete();
  setInterval(() => sync(false), REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(false); });
  window.addEventListener('online', () => sync(false));

  window.NavAid = window.NavAid || {};
  window.NavAid.pushAlerts = { sync, registered, confirmedAt, payload, choose, offerable, active };
  // Saved routes reopened by a reload (a language change) was drawn before this file: its
  // "Notify me" buttons come now.
  if (typeof window.refreshRouteLibrary === 'function') window.refreshRouteLibrary();
}());
