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
// Never replaces a route by itself while a position is live: the new one waits behind Load. When
// both devices changed the route, the pilot picks one. Undo brings the earlier route back.
(function () {
  const KEY = 'navaid.liveRoute';          // {code, rev, base, dirty, met}: device-local, holds the code
  const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // no I, L, O, U
  const CODE_LEN = 12;                     // 60 bits, behind PBKDF2
  const ITERATIONS = 210000;
  const SEND_MS = 700;
  const PING_MS = 25000, PONG_MS = 10000;
  const RETRY_MS = [1000, 2000, 5000, 15000, 30000, 60000];
  const JOIN_KEY = 'navaid.liveRouteJoin';  // sessionStorage: a code the QR page handed over
  const LINK = 'https://navaid.supino.org/pair';
  const HOLD_MAX_MS = 20000;               // a field being typed in holds a new route this long

  const T = (k, d) => (typeof S !== 'undefined' && S[k]) || d || '';
  const url = () => (typeof tune === 'function' ? String(tune('liveRouteUrl') || '') : '').trim().replace(/\/+$/, '');
  const inFlight = () => typeof gpsPositionLive === 'function' && !!gpsPositionLive();

  let st = null;                 // the pairing, or null
  let keys = null;               // {id, key}
  let ws = null, up = false, peers = 0, tries = 0, retryTimer = 0, pingTimer = 0, pongTimer = 0;
  let inflight = null;           // the hash of the route on its way
  let pending = null;            // {rev, route}: arrived, waiting for the pilot
  let asking = false;
  let touched = false;           // the pilot did something here since the route last arrived
  let sendTimer = 0;
  let panel = null, offer = null;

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
      return m && m.route && validateRoute(m.route) === null ? m.route : null;
    } catch (e) { return null; }
  }
  function load() {
    try {
      const o = JSON.parse(localStorage.getItem(KEY));
      if (o && cleanCode(o.code)) return { code: o.code, rev: Number(o.rev) || 0, base: String(o.base || ''), dirty: o.dirty === true, met: o.met !== false };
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

  // Every change of the route comes here (io.js persist).
  function routeChanged() {
    if (!st || sendTimer) return;
    sendTimer = setTimeout(() => { sendTimer = 0; check(); }, SEND_MS);
  }
  function check() {
    if (!st) return;
    if (liveDragging) { routeChanged(); return; }
    const h = hash(current());
    if (h === st.base) { if (st.dirty && !inflight) { st.dirty = false; save(); } return; }
    if (!touched && !st.dirty) { st.base = h; save(); return; }     // this device's own doing
    if (!st.dirty) { st.dirty = true; save(); }
    send();
  }
  async function send() {
    if (!st || !st.dirty || !up || inflight || pending || asking) return;
    const d = current(), h = hash(d), sock = ws, rev = st.rev;
    inflight = h;
    let data;
    try { data = await seal({ v: 1, route: d }); } catch (e) { inflight = null; return; }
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
    if (st.base ? st.dirty : !isEmpty(mine)) { choose(); return; }
    if (inFlight() && !isEmpty(mine)) { showOffer(); return; }
    apply(pending.rev, pending.route);
  }

  async function onState(m) {
    if (m.stale) inflight = null;
    if (!m.rev || !m.data) {                    // nothing there yet, or it was dropped as unused
      st.rev = 0; inflight = null;
      if (!isEmpty(current())) st.dirty = true;
      save(); paint(); send();
      return;
    }
    if (m.rev === st.rev && !m.stale) { paint(); check(); send(); return; }
    const route = await unseal(m.data);
    if (!route || !st) return;
    inflight = null;
    pending = { rev: m.rev, route };
    settle();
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
    if (!pongTimer) pongTimer = setTimeout(() => { pongTimer = 0; drop(); retry(); }, PONG_MS);
  }
  function drop() {
    clearInterval(pingTimer); clearTimeout(pongTimer); pongTimer = 0;
    const old = ws;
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
    if (up) { ping(); return; }
    if (!ws) { tries = 0; connect(); }
  }
  async function onMessage(text) {
    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (!st || !m) return;
    if (m.t === 'state') await onState(m);
    else if (m.t === 'ok') {
      st.rev = m.rev; st.base = inflight || st.base; inflight = null;
      st.dirty = hash(current()) !== st.base; save(); paint(); send();
    } else if (m.t === 'peers') { peers = m.n; paint(); if (peers > 1 && !st.met) met(); }
    else if (m.t === 'refused') { inflight = null; st.dirty = false; save(); showToast(T('liveRouteTooBig'), { warn: true }); }
    else if (m.t === 'gone') { forget(); showToast(T('liveRouteStopped')); }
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
    if (panel) panel.close();
    const modal = createDraggableModal(T('liveRouteTitle'), 'modal follow-me-ask-modal live-route-modal live-route-ask');
    const box = el('div', 'live-route-body'), code = el('bdi', 'live-route-code', showCode(c)), row = el('div', 'follow-me-ask-actions');
    code.dir = 'ltr';
    const no = el('button', '', T('cancel', 'Cancel')), yes = el('button', 'follow-me-ask-ok', T('liveRouteJoin'));
    no.onclick = () => modal.close();
    yes.onclick = () => { modal.close(); pair(c); open(); };
    row.append(no, yes);
    box.append(el('p', 'follow-me-ask-text', T('liveRouteJoinAsk')), code, row);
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

  async function pair(code) {
    if (st) forget();
    st = { code, rev: 0, base: '', dirty: false, met: false };
    const k = await derive(code);
    if (!st || st.code !== code) return;         // stopped, or another code, meanwhile
    keys = k;
    save(); paint(); connect();
  }
  function forget() {
    st = null; keys = null; pending = null; asking = false;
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
    if (!up) return 'offline';
    return peers > 1 ? 'live' : 'alone';
  }
  const statusText = () => ({
    waiting: T('liveRouteWaiting'), offline: T('liveRouteOffline'), live: T('liveRouteLive'), alone: T('liveRouteAlone'),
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
      if (state) state.textContent = st ? T({ live: 'liveRouteTagOn', waiting: 'liveRouteTagNew' }[status()] || 'liveRouteTagWait') : '';
    }
    if (panel) fill();
  }
  function fill() {
    const typed = panel.body.querySelector('input');
    if (typed && !st) return;                   // the code being typed stays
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
      panel.body.append(el('p', 'follow-me-ask-text', T('liveRouteAbout')), make, form);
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
    const qr = peers < 2 && NavAid.pairQr && NavAid.pairQr.svg(LINK + '?lang=' + (document.documentElement.lang === 'en' ? 'en' : 'he') + '#' + st.code, T('liveRouteQr'));
    panel.body.append(line);
    if (qr) { qr.classList.add('live-route-qr'); panel.body.append(el('p', 'live-route-hint', T('liveRouteScan')), qr); }
    panel.body.append(el('p', 'live-route-hint', T(peers > 1 ? 'liveRouteCodeMore' : 'liveRouteCodeHint')), code, row);
  }
  function open() {
    if (!url()) { refuse(T('liveRouteUnavailable')); return; }
    if (panel) return;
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
