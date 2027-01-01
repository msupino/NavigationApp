'use strict';

// Route sync: the route open on the computer is the route open on the phone, both ways, and the
// phone's watch follows by itself (wear.js). Asked: "can computer sync to watch and phone ? a
// live route".
//
// Paired once with a 12-character code: one device makes it, the other is given it. The code
// gives both the same pair id and AES-GCM key. The server (relay/live, a Cloudflare Worker) gets
// the id and the encrypted route, never the code or the key.
//
// Only a pilot's own edit is sent. Each device also touches a route by itself (its default speed,
// its frequency callouts), and sending those would have two devices correcting each other for ever.
//
// The Display menu's sizes, widths, opacities and colours go with it (asked: "make all display
// settings affect in sync phone"), setting by setting, and apply at once. On the first meeting the
// phone takes the computer's. The chart itself is not one of them: in flight it must not change
// under the pilot.
//
// Never replaces a route by itself while a position is live: the new one waits behind Load. When
// both devices changed the route, the pilot picks one. Undo brings the earlier route back.
(function () {
  const KEY = 'navaid.liveRoute';          // {code, rev, base, dirty, met, view, google}: device-local, holds the code
  const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // no I, L, O, U
  const CODE_LEN = 12;                     // 60 bits, behind PBKDF2
  const ITERATIONS = 210000;
  const SEND_MS = 700;
  const PING_MS = 25000, PONG_MS = 10000;
  const RETRY_MS = [1000, 2000, 5000, 15000, 30000, 60000];
  const JOIN_KEY = 'navaid.liveRouteJoin';  // sessionStorage: a code the QR page handed over
  const LINK = 'https://navaid.supino.org/pair';
  const HOLD_MAX_MS = 20000;               // a field being typed in holds a new route this long

  const GRACE_MS = 6000;                   // a break shorter than this is not shown
  // Setting -> its control in the Display menu.
  const VIEW = {
    mapTextScale: 'map-text-size', mapTextZoom: 'map-text-zoom-cb', wpSize: 'wp-size', wpLineWidth: 'wp-line-width',
    yellowAlpha: 'yellow-alpha', waypointColor: 'waypoint-color', legArrowSize: 'leg-arrow-size', legArrowAlpha: 'kite-alpha',
    legArrowColor: 'leg-arrow-color', returnArrowColor: 'return-arrow-color', rpLineWidth: 'rp-line-width', rpAlpha: 'rp-alpha',
    rpColor: 'rp-color', vorFixColor: 'vor-fix-color', minuteMarkerSize: 'minute-size', minuteToColor: 'minute-to-color',
    minuteFromColor: 'minute-from-color', legLineWidth3: 'leg-line-width', vorTextScale: 'vor-text-size', driftLineWidth2: 'drift-line-width',
  };

  const T = (k, d) => (typeof S !== 'undefined' && S[k]) || d || '';
  const url = () => (typeof tune === 'function' ? String(tune('liveRouteUrl') || '') : '').trim().replace(/\/+$/, '');
  const inFlight = () => typeof gpsPositionLive === 'function' && !!gpsPositionLive();

  let st = null;                 // the pairing, or null
  let keys = null;               // {id, key}
  let ws = null, up = false, peers = 0, tries = 0, retryTimer = 0, pingTimer = 0, pongTimer = 0;
  let inflight = null;           // the hash of the route on its way
  let inflightView = null;
  let pingAt = 0, graceTimer = 0;
  let pending = null;            // {rev, route}: arrived, waiting for the pilot
  let asking = false;
  let touched = false;           // the pilot did something here since the route last arrived
  let sendTimer = 0;
  let panel = null, offer = null;
  let googling = false, googleErr = false;
  let fromGoogle = null;         // the code just taken from Drive, until the server answers for it

  // --- the pairing ----------------------------------------------------------
  function cleanCode(text) {
    const c = String(text || '').toUpperCase().replace(/[\s\-\u2010-\u2015\u2066-\u2069\u200e\u200f]/g, '')
      .replace(/O/g, '0').replace(/[IL]/g, '1');
    return c.length === CODE_LEN && [...c].every(ch => ALPHABET.includes(ch)) ? c : null;
  }
  const showCode = (c) => c.replace(/(.{4})(?=.)/g, '$1-');
  const newCode = () => [...crypto.getRandomValues(new Uint8Array(CODE_LEN))].map(b => ALPHABET[b & 31]).join('');
  const b64 = {
    from(bytes) {
      let s = '';
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
    to: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)),
  };
  async function derive(code) {
    const enc = new TextEncoder();
    const raw = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('navaid-live-route-v1'), iterations: ITERATIONS }, raw, 384));
    const key = await crypto.subtle.importKey('raw', bits.subarray(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { id: b64.from(bits.subarray(32)), key };
  }
  async function seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keys.key, new TextEncoder().encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return b64.from(out);
  }
  async function unseal(text) {
    try {
      const b = b64.to(text);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, keys.key, b.subarray(12));
      const m = JSON.parse(new TextDecoder().decode(pt));
      return m && m.route && validateRoute(m.route) === null ? m : null;
    } catch (e) { return null; }
  }
  function load() {
    try {
      const o = JSON.parse(localStorage.getItem(KEY));
      if (o && cleanCode(o.code)) return { code: o.code, rev: Number(o.rev) || 0, base: String(o.base || ''), dirty: o.dirty === true, met: o.met !== false, google: o.google === true,
        view: o.view && typeof o.view === 'object' ? o.view : null };
    } catch (e) { /* none */ }
    return null;
  }
  function save() {
    try { if (st) localStorage.setItem(KEY, JSON.stringify(st)); else localStorage.removeItem(KEY); } catch (e) { /* private mode */ }
  }

  // --- the route ------------------------------------------------------------
  // Turning the map is this screen's business, not the route's.
  function current() {
    const d = serializeRoute();
    delete d.bearing;
    if (routeAltPrefix) d.altPin = routeAltPrefix;
    return d;
  }
  // A leg on the default speed has this device's default: not a difference between the routes.
  function hash(d) {
    const s = JSON.stringify({ ...d, legs: (d.legs || []).map(l => {
      const c = { ...l };
      if (c.speedAuto) delete c.flightSpeed;
      if (c.retSpeedAuto) delete c.outboundSpeed;
      return c;
    }) });
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(36) + (a >>> 0).toString(36);
  }
  const isEmpty = (d) => !d.waypoints.length && !d.notes.length;

  // --- the display settings ---------------------------------------------------
  // As stored: a setting the pilot left alone is not there, and is not there on the other device.
  function view() {
    const v = {};
    for (const k in VIEW) {
      try { const s = localStorage.getItem('navaid.' + k); if (s !== null) v[k] = s; } catch (e) { /* none */ }
    }
    return v;
  }
  const viewChanged = () => { const v = view(), b = st.view || {}; return !st.view || Object.keys(VIEW).some(k => v[k] !== b[k]); };
  // Through its own control, which checks nothing it could not have shown -> false when it cannot.
  function setView(k, val) {
    const e = document.getElementById(VIEW[k]);
    if (!e) return false;
    if (val === undefined) {
      const reset = e.parentElement.querySelector('.slider-reset');
      if (reset) reset.click(); else { e.checked = e.defaultChecked; e.dispatchEvent(new Event('change', { bubbles: true })); }
    } else if (e.type === 'checkbox') {
      if (!/^[01]$/.test(val)) return false;
      e.checked = val === '1'; e.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (e.type === 'color') {
      if (!/^#[0-9a-f]{6}$/i.test(val)) return false;
      e.value = val; e.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      const n = Number(val) * (e.max === '100' ? 100 : 1);
      if (!val.trim() || !(n >= Number(e.min) - 1e-9 && n <= Number(e.max) + 1e-9)) return false;
      e.value = String(n); e.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // Kept to the letter, so the two devices agree on what is the same.
    try { if (val === undefined) localStorage.removeItem('navaid.' + k); else localStorage.setItem('navaid.' + k, val); } catch (err) { /* full */ }
    return true;
  }
  const onComputer = () => !document.body.classList.contains('deck-on');
  // Setting by setting: one changed here and not sent yet stays, and goes out next.
  function takeView(m) {
    const theirs = m.view;
    if (!theirs || typeof theirs !== 'object') return;           // an older version sent it
    const mine = view(), base = st.view;
    if (base || !onComputer() || m.computer) {
      for (const k in VIEW) {
        const t = typeof theirs[k] === 'string' ? theirs[k] : undefined;
        if (t !== mine[k] && (!base || mine[k] === base[k])) setView(k, t);
      }
    }
    st.view = {};
    for (const k in VIEW) if (typeof theirs[k] === 'string') st.view[k] = theirs[k];
    save();
  }

  // Every change of the route comes here (io.js persist).
  function routeChanged() {
    if (!st || sendTimer) return;
    sendTimer = setTimeout(() => { sendTimer = 0; check(); }, SEND_MS);
  }
  function check() {
    if (!st) return;
    if (liveDragging) { routeChanged(); return; }
    const h = hash(current());
    if (h === st.base) { if (st.dirty && !inflight) { st.dirty = false; save(); } }
    else if (!touched && !st.dirty) { st.base = h; save(); }        // this device's own doing
    else if (!st.dirty) { st.dirty = true; save(); }
    send();
  }
  async function send() {
    if (!st || !up || inflight || pending || asking || !(st.dirty || viewChanged())) return;
    const d = current(), h = hash(d), v = view(), sock = ws, rev = st.rev;
    inflight = h; inflightView = v;
    let data;
    try { data = await seal({ v: 1, route: d, view: v, computer: onComputer() }); } catch (e) { inflight = null; return; }
    if (sock !== ws || !up || !st || st.rev !== rev || pending) { inflight = null; return; }
    ws.send(JSON.stringify({ t: 'put', base: rev, data }));
  }

  function apply(rev, route) {
    pending = null; hideOffer();
    inflight = null;
    applyRouteData(route, { keepView: state.waypoints.length > 0, altPin: route.altPin });
    persist();
    st.rev = rev; st.dirty = false; st.base = hash(current());
    touched = false;
    save(); paint();
    send();                                     // a display setting changed here meanwhile
  }
  // Not under the pilot's hand: a waypoint being dragged, a field of the route being typed in.
  const busy = () => {
    if (liveDragging) return true;
    const a = document.activeElement;
    return !!(a && a.matches('input, textarea, select') && a.closest('#inspector, .flight-plan'));
  };
  let holdSince = 0;
  function settle() {
    if (!pending || asking || !st) return;
    if (busy() && (!holdSince || Date.now() - holdSince < HOLD_MAX_MS)) {
      if (!holdSince) holdSince = Date.now();
      setTimeout(settle, 500);
      return;
    }
    holdSince = 0;
    check();                                    // an edit of the last moment counts
    const mine = current();
    if (hash(mine) === hash(pending.route)) {
      st.rev = pending.rev; st.dirty = false; st.base = hash(mine); pending = null; save(); paint();
      return;
    }
    // Just paired, only a route of its own is something to lose; after that, only an unsent edit.
    if (!st.base && isEmpty(pending.route)) {   // the other one has no route: this one goes there
      st.rev = pending.rev; st.dirty = true; pending = null; save(); paint(); send();
      return;
    }
    if (st.base ? st.dirty : !isEmpty(mine)) { choose(); return; }
    if (inFlight() && !isEmpty(mine)) { showOffer(); return; }
    apply(pending.rev, pending.route);
  }

  async function onState(m) {
    fromGoogle = null;
    if (m.stale) inflight = null;
    if (!m.rev || !m.data) {                    // nothing there yet, or it was dropped as unused
      st.rev = 0; inflight = null;
      if (!isEmpty(current())) st.dirty = true;
      save(); paint(); send();
      return;
    }
    if (m.rev === st.rev && !m.stale) { paint(); check(); send(); return; }
    const got = await unseal(m.data);
    if (!got || !st) return;
    inflight = null;
    takeView(got);
    // Only the display settings are new: a route already waiting for the pilot is not offered again.
    const again = pending && hash(pending.route) === hash(got.route);
    pending = { rev: m.rev, route: got.route };
    if (!again) settle();
    if (!pending) send();
    paint();
  }

  // --- the connection -------------------------------------------------------
  function connect() {
    clearTimeout(retryTimer); retryTimer = 0;
    if (!st || !keys || ws || !url()) return;
    let sock;
    try { sock = new WebSocket(url().replace(/^http/, 'ws') + '/v1/pair/' + keys.id); } catch (e) { retry(); return; }
    ws = sock;
    // One at a time, in the order they came: decrypting is asynchronous.
    let queue = Promise.resolve();
    sock.onmessage = (ev) => {
      clearTimeout(pongTimer); pongTimer = 0;
      if (ev.data === 'pong') return;
      queue = queue.then(() => (sock === ws ? onMessage(ev.data) : null)).catch(() => {});
    };
    sock.onopen = () => {
      if (sock !== ws) return;
      up = true; tries = 0;
      clearInterval(pingTimer);
      pingTimer = setInterval(ping, PING_MS);
      paint();
    };
    sock.onclose = () => { if (sock === ws) { drop(); retry(); } };
    sock.onerror = () => { /* onclose follows */ };
  }
  function ping() {
    if (!up) return;
    try { ws.send('ping'); } catch (e) { /* closing */ }
    if (!pongTimer) { pingAt = Date.now(); pongTimer = setTimeout(noPong, PONG_MS); }
  }
  // Fired late, the device was asleep: the answer may be here and not read yet. Asked again.
  function noPong() {
    pongTimer = 0;
    if (Date.now() - pingAt > PONG_MS + 2000) { ping(); return; }
    drop(); retry();
  }
  // A short break (a phone changing network, a glance at another app) is not worth a word.
  function lost() {
    if (up && peers > 1 && !graceTimer) graceTimer = setTimeout(() => { graceTimer = 0; paint(); }, GRACE_MS);
  }
  function drop() {
    clearInterval(pingTimer); clearTimeout(pongTimer); pongTimer = 0;
    const old = ws;
    lost();
    ws = null; up = false; peers = 0; inflight = null;
    if (old) { old.onclose = null; try { old.close(); } catch (e) { /* closed */ } }
    paint();
  }
  function retry() {
    if (!st || retryTimer) return;
    retryTimer = setTimeout(connect, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
  }
  function wake() {
    if (!st) return;
    if (up) { clearTimeout(pongTimer); pongTimer = 0; ping(); return; }
    if (!ws) { tries = 0; connect(); }
  }
  async function onMessage(text) {
    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (!st || !m) return;
    if (m.t === 'state') await onState(m);
    else if (m.t === 'ok') {
      st.rev = m.rev; st.base = inflight || st.base; st.view = inflightView || st.view; inflight = inflightView = null;
      st.dirty = hash(current()) !== st.base; save(); paint(); send();
    } else if (m.t === 'peers') { if (m.n < 2) lost(); peers = m.n; paint(); if (peers > 1 && !st.met) met(); }
    else if (m.t === 'refused') { inflight = null; st.dirty = false; save(); showToast(T('liveRouteTooBig'), { warn: true }); }
    else if (m.t === 'gone') {
      // The code waiting in Drive is of a pairing stopped since: a new one takes its place.
      const dead = fromGoogle === st.code && fromGoogle;
      fromGoogle = null;
      forget();
      if (dead) google({ dead }); else showToast(T('liveRouteStopped'));
    }
  }

  // The QR code's link, given to the app by the phone (file-open.js) -> true when it is one. The
  // launch link comes again after every reload of the page: asked once.
  function follow(link, launch) {
    let u;
    try { u = new URL(String(link)); } catch (e) { return false; }
    if (u.origin + u.pathname !== LINK) return false;
    const c = cleanCode(u.hash.slice(1));
    if (c && !(launch && handed() === 'asked:' + c)) offerJoin(c);
    return true;
  }
  function handed(v) {
    try { if (v) sessionStorage.setItem(JOIN_KEY, v); return sessionStorage.getItem(JOIN_KEY) || ''; } catch (e) { return ''; }
  }
  // One tap, never by itself: a link from someone else would tie this route to their device.
  function offerJoin(c) {
    handed('asked:' + c);
    if (!url()) { refuse(T('liveRouteUnavailable')); return; }
    if (st && st.code === c) { open(); return; }
    askJoin(c, T('liveRouteJoinAsk'), () => pair(c));
  }
  // `fresh`, when given: the third answer, a new code in place of this one.
  function askJoin(c, text, join, fresh) {
    if (panel) panel.close();
    const modal = createDraggableModal(T('liveRouteTitle'), 'modal follow-me-ask-modal live-route-modal live-route-ask');
    const box = el('div', 'live-route-body'), code = el('bdi', 'live-route-code', showCode(c)), row = el('div', 'follow-me-ask-actions');
    code.dir = 'ltr';
    const button = (cls, label, act) => {
      const b = el('button', cls, label);
      b.onclick = () => { modal.close(); if (act) { act(); open(); } };
      row.append(b);
      return b;
    };
    button('', T('cancel', 'Cancel'));
    if (fresh) button('', T('liveRouteGoogleNew'), fresh);
    const yes = button('follow-me-ask-ok', T('liveRouteJoin'), join);
    box.append(el('p', 'follow-me-ask-text', text), code);
    if (fresh) box.append(el('p', 'live-route-hint', T('liveRouteGoogleNewHint')));
    box.append(row);
    modal.box.appendChild(box);
    modal.show();
    yes.focus();
  }

  // The two devices found each other for the first time: the window has done its job, on both.
  // Opened later, to look or to stop, it stays.
  function met() {
    st.met = true; save();
    if (panel) panel.close();
    if (!pending) showToast(T('liveRouteLive'));
  }

  async function pair(code, google) {
    if (st) forget();
    st = { code, rev: 0, base: '', dirty: false, met: false, view: null, google: !!google };
    const k = await derive(code);
    if (!st || st.code !== code) return;         // stopped, or another code, meanwhile
    keys = k;
    save(); paint(); connect();
  }
  // The same Google account on both devices: the code goes through the pilot's own Drive
  // (gdrive.js). Paired already, this device's code is saved there for the next one.
  const canGoogle = () => typeof gdrivePairCode === 'function' && gdriveConfigured();
  // dead: the code from Drive that turned out to be stopped. fresh: a new code, whatever Drive has.
  async function google({ dead, fresh } = {}) {
    if (googling) return;
    const had = st && st.code;
    googling = true; googleErr = false; paint();
    let got = null;
    try { got = await gdrivePairCode(had || newCode(), { replace: !!had || !!fresh, dead }); } catch (e) { googleErr = true; }
    googling = false;
    if ((st ? st.code : null) !== (had || null)) { paint(); return; }   // stopped, or paired by code, meanwhile
    if (!got) { if (!panel) showToast(T('liveRouteGoogleFailed'), { warn: true }); paint(); return; }
    if (had) { st.google = true; save(); paint(); return; }
    if (got.found) { askGoogle(got); return; }
    if (dead) showToast(T('liveRouteGoogleDead'));
    await pair(got.code, true);
  }
  // A code was waiting in Drive: the pilot hears of it, and since when, before this device uses it.
  function askGoogle({ code, found }) {
    const at = new Date(found), zulu = etaZulu();
    const when = isNaN(at) ? '' : (zulu ? fmtDateUtc(at) : fmtDate(at)) + ' ' + etaClock(at, zulu);
    askJoin(code, T('liveRouteGoogleFound').replace('{when}', when),
      () => { fromGoogle = code; pair(code, true); }, () => google({ fresh: true }));
  }
  function forget() {
    st = null; keys = null; pending = null; asking = false;
    clearTimeout(graceTimer); graceTimer = 0;
    clearTimeout(retryTimer); retryTimer = 0; clearTimeout(sendTimer); sendTimer = 0;
    hideOffer(); drop(); save(); paint();
  }
  function stop() {
    if (up) { try { ws.send(JSON.stringify({ t: 'bye' })); } catch (e) { /* closing */ } }
    const last = ws;
    if (last) { ws = null; last.onclose = null; setTimeout(() => { try { last.close(); } catch (e) { /* closed */ } }, 1000); }
    forget();
  }

  // --- what the pilot sees --------------------------------------------------
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    if (tag === 'button') e.type = 'button';
    return e;
  };
  function status() {
    if (!st) return 'off';
    if (pending) return 'waiting';
    if (graceTimer) return 'live';
    if (!up) return 'offline';
    return peers > 1 ? 'live' : 'alone';
  }
  const statusText = () => ({
    waiting: T('liveRouteWaiting'), offline: T('liveRouteOffline'), live: T('liveRouteLive'), alone: T(st && st.met ? 'liveRouteApart' : 'liveRouteAlone'),
  }[status()] || '');

  // The waiting route, asked for. An edit made here since is asked about, not dropped.
  function loadPending() {
    if (!pending) return;
    check();
    if (st.dirty) { hideOffer(); if (panel) panel.close(); choose(); } else apply(pending.rev, pending.route);
  }
  function hideOffer() { if (offer) { offer.remove(); offer = null; } }
  // Stays until answered: in flight a message that fades is a message missed.
  function showOffer() {
    if (offer) return;
    offer = el('div', 'live-route-offer');
    offer.setAttribute('role', 'status');
    const text = el('span', '', T('liveRouteOffer'));
    const go = el('button', 'follow-me-ask-ok', T('routeLibraryLoad', 'Load'));
    go.onclick = loadPending;
    const later = el('button', 'live-route-later', T('liveRouteLater'));
    later.onclick = hideOffer;                  // still waiting in the Route sync window
    offer.append(text, go, later);
    document.body.appendChild(offer);
  }

  // Both changed: neither is thrown away without being asked.
  function choose() {
    if (asking) return;
    asking = true;
    const modal = createDraggableModal(T('liveRouteTitle'), 'modal follow-me-ask-modal live-route-choose', () => { asking = false; paint(); });
    const row = el('div', 'follow-me-ask-actions');
    const mine = el('button', '', T('liveRouteKeepMine')), theirs = el('button', '', T('liveRouteTakeTheirs'));
    mine.onclick = () => {
      if (pending) { st.rev = pending.rev; pending = null; }
      st.dirty = true; save(); asking = false; modal.close(); send(); paint();
    };
    theirs.onclick = () => { asking = false; const p = pending; modal.close(); if (p) apply(p.rev, p.route); };
    row.append(mine, theirs);
    modal.box.append(el('p', 'follow-me-ask-text', T('liveRouteBoth')), row);
    modal.show();
  }

  function paint() {
    const b = document.getElementById('live-route');
    if (b) {
      b.dataset.live = status();
      const state = b.querySelector('.live-route-state');
      if (state) state.textContent = st ? T({ live: 'liveRouteTagOn', waiting: 'liveRouteTagNew' }[status()] || (st.met ? 'liveRouteTagOff' : 'liveRouteTagWait')) : '';
    }
    if (panel) fill();
  }
  function googlePart() {
    const b = el('button', 'live-route-google', T(googling ? 'liveRouteGoogleBusy' : st ? 'liveRouteGoogleAdd' : 'liveRouteGoogle'));
    b.disabled = googling;
    b.onclick = () => google();
    const err = el('p', 'follow-me-ask-err', googleErr ? T('liveRouteGoogleFailed') : '');
    err.setAttribute('role', 'alert');
    return [b, el('p', 'live-route-hint', T('liveRouteGoogleHint')), err];
  }
  function fill() {
    const typed = panel.body.querySelector('input');
    if (typed && !st) {                         // the code being typed stays
      const at = panel.body.querySelector('.live-route-by-google');
      if (at) at.replaceChildren(...googlePart());
      return;
    }
    panel.body.textContent = '';
    if (!st) {
      const make = el('button', 'follow-me-ask-ok', T('liveRouteMake'));
      make.onclick = async () => { make.disabled = true; await pair(newCode()); };
      const form = el('form', 'live-route-join');
      const label = el('label', '', T('liveRouteHaveCode'));
      const input = el('input', 'follow-me-ask-input');
      Object.assign(input, { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'XXXX-XXXX-XXXX', dir: 'ltr', maxLength: 20 });
      input.setAttribute('autocapitalize', 'characters');
      const err = el('p', 'follow-me-ask-err');
      err.setAttribute('role', 'alert');
      const join = el('button', '', T('liveRouteJoin'));
      join.type = 'submit';
      form.onsubmit = async (e) => {
        e.preventDefault();
        const c = cleanCode(input.value);
        if (!c) { err.textContent = T('liveRouteBadCode'); input.focus(); return; }
        join.disabled = true;
        input.remove();
        await pair(c);
      };
      label.appendChild(input);
      form.append(label, err, join);
      panel.body.append(el('p', 'follow-me-ask-text', T('liveRouteAbout')), make);
      if (canGoogle()) { const box = el('div', 'live-route-by-google'); box.append(...googlePart()); panel.body.append(box); }
      panel.body.append(form);
      return;
    }
    const line = el('p', 'live-route-status', statusText());
    line.dataset.live = status();
    line.setAttribute('role', 'status');
    const code = el('bdi', 'live-route-code', showCode(st.code));
    code.dir = 'ltr';
    const copy = el('button', '', T('liveRouteCopy'));
    copy.onclick = () => navCopyText(showCode(st.code)).then(() => showToast(T('liveRouteCopied'))).catch(() => {});
    const row = el('div', 'follow-me-ask-actions');
    const end = el('button', '', T('liveRouteStop'));
    end.onclick = stop;
    row.append(end, copy);
    if (pending) {
      const go = el('button', 'follow-me-ask-ok', T('liveRouteLoadNew'));
      go.onclick = loadPending;
      row.append(go);
    }
    const qr = !st.met && peers < 2 && NavAid.pairQr && NavAid.pairQr.svg(LINK + '?lang=' + (document.documentElement.lang === 'en' ? 'en' : 'he') + '#' + st.code, T('liveRouteQr'));
    panel.body.append(line);
    if (st.google && !st.met && peers < 2) panel.body.append(el('p', 'live-route-hint live-route-google-next', T('liveRouteGoogleNext')));
    if (qr) { qr.classList.add('live-route-qr'); panel.body.append(el('p', 'live-route-hint', T('liveRouteScan')), qr); }
    panel.body.append(el('p', 'live-route-hint', T(st.met || peers > 1 ? 'liveRouteCodeMore' : 'liveRouteCodeHint')), code, row);
    if (canGoogle() && !st.google) { const box = el('div', 'live-route-by-google'); box.append(...googlePart()); panel.body.append(box); }
  }
  function open() {
    if (!url()) { refuse(T('liveRouteUnavailable')); return; }
    if (panel) return;
    googleErr = false;
    const modal = createDraggableModal(T('liveRouteTitle'), 'modal follow-me-ask-modal live-route-modal', () => { panel = null; });
    panel = { body: el('div', 'live-route-body'), close: () => modal.close() };
    modal.box.appendChild(panel.body);
    fill();
    modal.show();
  }

  // --- start ----------------------------------------------------------------
  for (const t of ['pointerdown', 'keydown', 'drop']) {
    window.addEventListener(t, () => { touched = true; }, { capture: true, passive: true });
  }
  // The Display menu, by hand or through its reset buttons. Not every control ends in a new draw.
  for (const t of ['input', 'change', 'click']) {
    window.addEventListener(t, (e) => { if (e.target instanceof Element && e.target.closest('[data-sec="display"]')) routeChanged(); });
  }
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  window.addEventListener('pagehide', () => { if (sendTimer) { clearTimeout(sendTimer); sendTimer = 0; check(); } });

  const button = document.getElementById('live-route');
  if (button) {
    button.addEventListener('click', open);
    if (!url()) button.classList.add('live-route-off');
  }

  st = load();
  // What the app corrected while starting (a point moved to its published place) is no edit. One
  // made and not sent before the app closed is: it was marked dirty then.
  if (st && st.base && !st.dirty) { st.base = hash(current()); save(); }
  const started = st && url() ? derive(st.code).then(k => { keys = k; check(); connect(); }) : Promise.resolve();
  paint();
  const fromPage = cleanCode(handed());
  if (fromPage) offerJoin(fromPage);

  window.NavAid = window.NavAid || {};
  NavAid.liveRoute = {
    open, follow, routeChanged, started, status, pair, stop,
    _cleanCode: cleanCode, _derive: derive, _busy: busy,
    _state: () => ({ st: st && { ...st }, up, peers, pending: !!pending, inflight: !!inflight }),
  };
})();
