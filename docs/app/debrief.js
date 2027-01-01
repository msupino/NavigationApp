'use strict';
// Flight debrief: a recording played back on the map. Its altitude, speed and climb against time,
// coloured by the phase of the flight, the figures worth knowing, and the route it was flown
// against. Everything is worked out on the device from the recording's own fixes.
(function () {
  const KT = 1.943844, NM = 1852;
  const MAX_SAMPLES = 5000;
  const RATES = [1, 5, 10, 30, 60];
  const PHASES = ['stop', 'taxi', 'takeoff', 'climb', 'cruise', 'descent', 'manoeuvre', 'landing'];
  const T = (k, d) => (typeof S === 'object' && S && S[k] !== undefined ? S[k] : d || '');

  // --- what the recording says ------------------------------------------------
  // One sample a second (fewer on a very long flight), between the fixes that were kept. Speed,
  // climb and heading are measured over a few seconds: two neighbouring fixes are mostly noise.
  function sample(track) {
    const p = [];
    for (const f of track) {
      if (f && Number.isFinite(f.t) && Number.isFinite(f.lat) && Number.isFinite(f.lng) && (!p.length || f.t > p[p.length - 1].t)) p.push(f);
    }
    if (p.length < 2) return null;
    const t0 = p[0].t, dur = p[p.length - 1].t - t0;
    const step = Math.max(1000, dur / MAX_SAMPLES), n = Math.floor(dur / step) + 1;
    if (n < 10) return null;
    const ft = p.map(f => trackAltFt(f.alt, f.msl));
    const s = [];
    for (let i = 0, k = 1; i < n; i++) {
      const t = t0 + i * step;
      while (k < p.length - 1 && p[k].t < t) k++;
      const a = p[k - 1], b = p[k], f = Math.min(1, (t - a.t) / (b.t - a.t));
      s.push({ t, lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f,
        ft: ft[k] == null || ft[k - 1] == null ? null : ft[k - 1] + (ft[k] - ft[k - 1]) * f });
    }
    const w = (sec) => Math.max(1, Math.round(sec * 1000 / step));
    const at = (i) => s[Math.min(n - 1, Math.max(0, i))];
    let hdg = null;
    for (let i = 0; i < n; i++) {
      const a = at(i - w(3)), b = at(i + w(3)), c = at(i - w(8)), d = at(i + w(8));
      const g = geo(a, b);
      s[i].kt = g.dist * NM / ((b.t - a.t) / 1000) * KT;
      if (s[i].kt > 3) hdg = g.brg;
      s[i].hdg = hdg;
      s[i].fpm = c.ft == null || d.ft == null ? null : (d.ft - c.ft) / ((d.t - c.t) / 60000);
    }
    return { s, step, w };
  }

  // In the air: a flying speed held for a while. On the ground again: slow and not climbing or
  // descending, so a strong headwind is not a landing. A fast stretch that never gained height is
  // a car.
  function airborne(s, w) {
    const n = s.length, up = tune('debriefAirKt'), down = up * 0.75, out = [];
    let from = s[0].kt > up && s[Math.min(n - 1, w(10))].kt > up ? 0 : -1;
    const held = (i, sec, test) => { const e = Math.min(n, i + w(sec)); for (let k = i; k < e; k++) if (!test(s[k])) return false; return true; };
    for (let i = 0; i < n; i++) {
      if (from < 0) { if (s[i].kt >= up && held(i, 10, q => q.kt >= down)) from = i; }
      else if (s[i].kt < down && held(i, 5, q => q.kt < down && Math.abs(q.fpm || 0) < 300)) { out.push([from, i]); from = -1; }
    }
    if (from >= 0) out.push([from, n - 1]);
    return out.filter(([a, b]) => {
      const h = s.slice(a, b + 1).map(q => q.ft).filter(v => v != null);
      return !h.length || Math.max(...h) - Math.min(...h) > 150;
    });
  }

  function phases(s, w) {
    const n = s.length, lab = s.map(q => (q.kt < 2 ? 'stop' : 'taxi')), flights = airborne(s, w);
    for (const [a, b] of flights) {
      const turn = [0];
      for (let i = a + 1; i <= b; i++) turn.push(turn[i - a - 1] + Math.abs(((s[i].hdg - s[i - 1].hdg + 540) % 360) - 180 || 0));
      for (let i = a; i <= b; i++) {
        const v = s[i].fpm == null ? 0 : s[i].fpm;
        const turned = turn[Math.min(b, i + w(45)) - a] - turn[Math.max(a, i - w(45)) - a];
        lab[i] = turned >= 225 ? 'manoeuvre' : v > 200 ? 'climb' : v < -200 ? 'descent' : 'cruise';
      }
      // The run and the first 300 ft; the last 300 ft and the roll-out. Not where the recording
      // itself begins or ends in the air.
      if (a > 0) {
        let i = a; while (i > 0 && s[i].kt > 20) i--;
        let e = a; while (e < b && e - a < w(60) && (s[e].ft == null ? e - a < w(20) : s[e].ft < s[a].ft + 300)) e++;
        for (; i < e; i++) lab[i] = 'takeoff';
      }
      if (b < n - 1) {
        let i = b; while (i > a && b - i < w(90) && (s[i].ft == null ? b - i < w(30) : s[i].ft < s[b].ft + 300)) i--;
        let e = b; while (e < n - 1 && s[e].kt > 20) e++;
        for (i++; i <= e; i++) lab[i] = 'landing';
      }
    }
    // A few seconds of something else are part of what is around them.
    const runs = [];
    for (let i = 0; i < n; i++) {
      const last = runs[runs.length - 1];
      if (last && last.phase === lab[i]) last.to = i; else runs.push({ phase: lab[i], from: i, to: i });
    }
    const out = [];
    for (const r of runs) {
      const last = out[out.length - 1];
      const brief = r.to - r.from < w(20) && r.phase !== 'takeoff' && r.phase !== 'landing';
      if (last && (last.phase === r.phase || (brief && last.phase !== 'takeoff' && last.phase !== 'landing'))) last.to = r.to;
      else out.push(Object.assign({}, r));
    }
    return { phases: out, flights };
  }

  // Where each moment of the flight belongs on the plan. The nearest leg alone would jump to the
  // way home where the route crosses or retraces itself, so how far the flight has come counts too.
  function againstPlan(s, plan, flights) {
    const wps = plan && plan.waypoints, legs = plan && plan.legs;
    if (!Array.isArray(wps) || wps.length < 2 || !Array.isArray(legs) || !legs.length || !flights.length) return null;
    const prof = routeProfile(undefined, null, { waypoints: wps, legs });
    const k = Math.cos(wps[0].lat * Math.PI / 180) * 60;
    const xy = (q) => [q.lng * k, q.lat * 60];
    const P = wps.map(xy), cum = prof.wpCum;
    const altAt = (d) => {
      for (let i = 1; i < prof.pts.length; i++) {
        const a = prof.pts[i - 1], b = prof.pts[i];
        if (d <= b.d && b.d > a.d) return a.assumed || b.assumed ? null : a.alt + (b.alt - a.alt) * (d - a.d) / (b.d - a.d);
      }
      return null;
    };
    const off = new Array(s.length).fill(null), alt = new Array(s.length).fill(null);
    let along = null, prev = null, near = Infinity;
    for (const [a, b] of flights) for (let i = a; i <= b; i++) {
      const c = xy(s[i]), moved = prev ? Math.hypot(c[0] - prev[0], c[1] - prev[1]) : 0;
      let best = null;
      for (let j = 1; j < P.length && j < cum.length; j++) {
        const A = P[j - 1], dx = P[j][0] - A[0], dy = P[j][1] - A[1], L2 = dx * dx + dy * dy;
        const f = L2 ? Math.min(1, Math.max(0, ((c[0] - A[0]) * dx + (c[1] - A[1]) * dy) / L2)) : 0;
        const x = Math.hypot(c[0] - A[0] - dx * f, c[1] - A[1] - dy * f), d = cum[j - 1] + (cum[j] - cum[j - 1]) * f;
        const cost = x + 0.15 * Math.abs(d - (along == null ? 0 : along + moved));
        if (!best || cost < best.cost) best = { cost, x, d };
      }
      along = best.d; prev = c;
      off[i] = best.x; alt[i] = altAt(best.d); near = Math.min(near, best.x);
    }
    return near > 5 ? null : { off, alt };       // never came near it: another day's route
  }

  function analyse(track, plan) {
    const r = sample(track || []);
    if (!r) return null;
    const { s, step, w } = r, ph = phases(s, w), vs = againstPlan(s, plan, ph.flights);
    const best = (f, from, to) => {
      let at = -1;
      for (let i = from; i <= to; i++) { const v = f(i); if (v != null && (at < 0 || v > f(at))) at = i; }
      return at < 0 ? null : { i: at, v: f(at) };
    };
    const last = s.length - 1, first = ph.flights[0], end = ph.flights[ph.flights.length - 1];
    let a = 0, b = last;
    while (a < last && ph.phases.length && s[a].kt < 2) a++;
    while (b > a && s[b].kt < 2) b--;
    let nm = 0;
    for (let i = a + 1; i <= b; i++) nm += geo(s[i - 1], s[i]).dist;
    return { s, step, phases: ph.phases, flights: ph.flights, plan: vs,
      blockMs: s[b].t - s[a].t, airMs: ph.flights.reduce((m, [x, y]) => m + s[y].t - s[x].t, 0), nm,
      off: first ? s[first[0]].t : null, on: end && end[1] < last ? s[end[1]].t : null,
      maxFt: best(i => s[i].ft, 0, last), maxKt: best(i => s[i].kt, 0, last),
      maxOff: vs && first ? best(i => vs.off[i], first[0], end[1]) : null };
  }

  // --- the window ---------------------------------------------------------------
  let cur = null;                     // { entry, a, at, playing, rate, tab, view, ui... }
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    if (tag === 'button') e.type = 'button';
    return e;
  };
  const clock = (t, sec) => {
    const d = new Date(t), z = etaZulu(), h = etaClock(d, z);
    return sec ? h.replace('Z', '') + ':' + String(d.getSeconds()).padStart(2, '0') + (z ? 'Z' : '') : h;
  };
  const span = (ms) => { const m = Math.round(ms / 60000); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
  const deg = (h) => (h == null ? '—' : String(Math.round(toMagnetic(h)) % 360 || 360).padStart(3, '0') + '°M');
  const phaseName = (p) => T('debriefPhase_' + p, p);
  const phaseColor = (p) => {
    const c = String(tune('debriefPhaseColors')).split(',');
    return (c[PHASES.indexOf(p)] || c[0]).trim();
  };
  const phaseAt = (i) => cur.a.phases.find(p => i <= p.to) || cur.a.phases[cur.a.phases.length - 1];
  // A replayed aircraft must never be taken for the pilot's own.
  const live = () => !!((typeof gpsLiveOn !== 'undefined' && gpsLiveOn) || (typeof gpsRecording !== 'undefined' && gpsRecording)
    || (typeof simOn !== 'undefined' && simOn));

  function plans() {
    const ok = (r) => r && Array.isArray(r.waypoints) && r.waypoints.length > 1 && Array.isArray(r.legs) && r.legs.length;
    const out = [];
    if (ok(cur.entry.plan)) out.push(['own', T('debriefPlanOwn'), cur.entry.plan]);
    if (ok(state)) out.push(['map', T('trackProfileCompareMap'), { waypoints: state.waypoints.slice(), legs: state.legs.slice() }]);
    for (const e of loadRouteLibrary()) if (e && !e.deleted && e.kind !== 'gps' && ok(e.data)) out.push([e.id, e.name, e.data]);
    return out;
  }

  function open(entry) {
    if (live()) { refuse(T('debriefNotLive')); return false; }
    const a = analyse(trackPointsFromEntry(entry), entry && entry.plan);
    if (!a) { refuse(T('debriefNoTimes')); return false; }
    close();
    closeInspectorIfOpen(true);
    if (NavAid.closeDeckSheet) NavAid.closeDeckSheet();
    if (!isTrackShown(entry.id)) { shownTracks = []; _addTrackOverlay(entry); persistShownTrackIds(); }
    cur = { entry, a, at: 0, playing: false, rate: 10, tab: 'ft', view: [0, a.s.length - 1], follow: true,
      choice: entry.plan ? 'own' : '', plan: entry.plan || null };
    build();
    document.body.classList.add('debrief-open');
    fit();
    seek(0);
    return true;
  }
  function close() {
    if (!cur) return;
    cancelAnimationFrame(cur.raf);
    if (cur.ro) cur.ro.disconnect();
    if (cur.stopDrag) cur.stopDrag();
    window.removeEventListener('resize', keepOnScreen);
    map.off('dragstart', unfollow);
    cur.box.remove();
    cur = null;
    document.body.classList.remove('debrief-open');
    scheduleDraw();
  }
  const unfollow = () => { if (cur) cur.follow = false; };

  // The part of the map that is not under the window: above it, or below it once it was moved up.
  function clear() {
    const m = map.getContainer().getBoundingClientRect(), b = cur.box.getBoundingClientRect();
    const above = b.top - m.top, below = m.bottom - b.bottom;
    return above >= below ? { top: 0, bottom: Math.max(120, above), w: m.width, h: m.height }
      : { top: Math.min(m.height - 120, b.bottom - m.top), bottom: m.height, w: m.width, h: m.height };
  }
  function fit() {
    const ll = L.latLngBounds(cur.a.s.map(q => [q.lat, q.lng])), m = clear();
    map.fitBounds(ll, { paddingTopLeft: [60, Math.min(m.h * 0.7, Math.max(70, m.top + 20))],
      paddingBottomRight: [60, Math.max(30, Math.min(m.h * 0.7, m.h - m.bottom + 20))],
      maxZoom: tune('fitTrackMaxZoom'), animate: false });
  }
  function follow() {
    if (!cur.follow) return;
    const q = cur.a.s[Math.round(cur.at)], p = map.latLngToContainerPoint([q.lat, q.lng]);
    const m = clear(), top = Math.max(50, m.top);
    if (p.x > 70 && p.x < m.w - 70 && p.y > top + 30 && p.y < m.bottom - 30) return;
    map.panBy([p.x - m.w / 2, p.y - (m.bottom + top) / 2], { animate: false });
  }

  // The window's size and place, kept on this device. Its top edge changes the height everywhere.
  // On a computer it also moves by its title and resizes by its corner, like the other windows;
  // on the phone layout it stays on the deck (style.css holds it there).
  const SIZE_KEY = 'navaid.debriefSize', POS_KEY = 'navaid.debriefPos', MIN_H = 200, MIN_W = 320;
  const onDeck = () => document.body.classList.contains('deck-on');
  function freeze() {                         // from here on the size is the pilot's, not the content's
    const b = cur.box;
    b.style.height = b.offsetHeight + 'px';
    b.classList.add('is-sized');
  }
  function saveSize() {
    const b = cur.box;
    try {
      const was = JSON.parse(localStorage.getItem(SIZE_KEY) || '{}') || {};
      localStorage.setItem(SIZE_KEY, JSON.stringify({ w: onDeck() ? was.w : b.offsetWidth, h: b.offsetHeight }));
      if (b.classList.contains('is-placed') && !onDeck()) {
        const r = b.getBoundingClientRect();
        localStorage.setItem(navLangPosKey(POS_KEY), JSON.stringify({ x: r.left, y: r.top }));
      }
    } catch (e) { /* storage unavailable */ }
    show();
  }
  function setHeight(h) {
    const b = cur.box, foot = b.getBoundingClientRect().bottom;
    const strip = onDeck() && document.querySelector('.deck-strip');
    const roof = (strip ? strip.getBoundingClientRect().bottom : typeof menuFloorY === 'function' ? menuFloorY() : 0) + 8;
    const want = Math.round(Math.max(Math.min(MIN_H, foot - roof), Math.min(foot - roof, h)));
    b.classList.add('is-sized');
    b.style.height = want + 'px';
    if (b.classList.contains('is-placed')) b.style.top = (foot - want) + 'px';
  }
  function resetWindow() {
    const b = cur.box;
    b.classList.remove('is-sized', 'is-placed');
    for (const k of ['left', 'top', 'right', 'width', 'height', 'maxHeight', 'margin']) b.style[k] = '';
    try { for (const k of [SIZE_KEY, POS_KEY, navLangPosKey(POS_KEY)]) localStorage.removeItem(k); } catch (e) { /* */ }
    show();
  }
  // The browser window made smaller must not leave a moved debrief outside it.
  function keepOnScreen() {
    const b = cur && cur.box;
    if (!b || onDeck() || !b.classList.contains('is-placed')) return;
    const roof = typeof menuFloorY === 'function' ? menuFloorY() : 0;
    b.style.maxHeight = (window.innerHeight - roof - 8) + 'px';
    const r = b.getBoundingClientRect();
    b.style.left = Math.max(0, Math.min(window.innerWidth - r.width, r.left)) + 'px';
    b.style.top = Math.max(roof, Math.min(window.innerHeight - r.height, r.top)) + 'px';
  }
  function windowControls(edge, title) {
    const c = cur, b = c.box;
    try {
      const was = JSON.parse(localStorage.getItem(SIZE_KEY) || 'null');
      if (was && was.w >= MIN_W) b.style.width = was.w + 'px';
      if (was && was.h > 0) { b.style.height = was.h + 'px'; b.classList.add('is-sized'); }
    } catch (e) { /* nothing stored */ }
    let from = null;
    edge.onpointerdown = (e) => { e.preventDefault(); edge.setPointerCapture(e.pointerId); from = { y: e.clientY, h: b.offsetHeight, moved: false }; };
    edge.onpointermove = (e) => {
      if (!from || (!from.moved && Math.abs(e.clientY - from.y) < 3)) return;
      from.moved = true;
      setHeight(from.h + from.y - e.clientY);
    };
    edge.onpointerup = edge.onpointercancel = () => { const did = from && from.moved; from = null; if (did) saveSize(); };
    edge.ondblclick = resetWindow;
    edge.onkeydown = (e) => {
      const d = { ArrowUp: 40, ArrowDown: -40 }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      setHeight(b.offsetHeight + d); saveSize();
    };
    if (onDeck()) return;
    const place = () => b.classList.add('is-placed');
    c.stopDrag = makeModalDraggable(b, title, POS_KEY);
    if (b.style.top) { place(); keepOnScreen(); }
    window.addEventListener('resize', keepOnScreen);
    // After the shared helpers' own listeners: they measure the window where it stands first.
    for (const t of ['mousedown', 'touchstart']) title.addEventListener(t, place, { passive: true });
    attachResizeGrip(b, { className: 'debrief-grip', minW: MIN_W, minH: MIN_H, onEnd: saveSize })
      .addEventListener('pointerdown', () => { freeze(); place(); });
  }

  function build() {
    const c = cur, a = c.a, last = a.s.length - 1;
    const box = c.box = el('section', 'debrief');
    box.id = 'debrief';
    box.setAttribute('aria-label', T('debriefTitle'));
    const head = el('header', 'debrief-head'), title = el('div', 'debrief-title');
    const sub = el('bdi', 'debrief-sub', fmtDate(a.s[0].t) + ' · ' + clock(a.s[0].t) + '–' + clock(a.s[last].t));
    const name = el('strong');
    name.append(el('bdi', '', c.entry.name || T('debriefTitle')));
    sub.dir = 'ltr';
    title.append(name, sub);
    const fold = el('button', 'debrief-fold'), x = el('button', 'debrief-close', '✕');
    const setFold = (on) => {
      box.classList.toggle('is-folded', on);
      fold.innerHTML = navIconSvg(on ? 'up' : 'down', 18);
      fold.setAttribute('aria-expanded', String(!on));
      fold.title = T(on ? 'debriefMore' : 'debriefLess'); fold.setAttribute('aria-label', fold.title);
      paint();
    };
    fold.onclick = () => setFold(!box.classList.contains('is-folded'));
    x.title = T('modalCloseTitle'); x.setAttribute('aria-label', x.title);
    x.onclick = close;
    head.append(title, fold, x);
    const edge = el('div', 'debrief-edge');
    edge.tabIndex = 0;
    edge.setAttribute('role', 'separator'); edge.setAttribute('aria-orientation', 'horizontal');
    edge.title = T('debriefResize'); edge.setAttribute('aria-label', edge.title);

    const bar = el('div', 'debrief-play');
    bar.dir = 'ltr';                       // time runs left to right, as on every player
    c.btn = el('button', 'debrief-btn');
    c.btn.onclick = () => play(!c.playing);
    c.range = el('input');
    Object.assign(c.range, { type: 'range', min: 0, max: last, step: 1 });
    c.range.setAttribute('aria-label', T('debriefTime'));
    c.range.oninput = () => seek(+c.range.value);
    const rate = el('select');
    rate.setAttribute('aria-label', T('debriefRate'));
    for (const r of RATES) { const o = el('option', '', r + '×'); o.value = r; rate.append(o); }
    rate.value = c.rate;
    rate.onchange = () => { c.rate = +rate.value; };
    bar.append(c.btn, c.range, rate);
    c.now = el('div', 'debrief-now');
    c.now.dir = 'ltr';

    const more = el('div', 'debrief-more'), tabs = el('div', 'debrief-tabs');
    for (const [k, t] of [['ft', 'debriefTabAlt'], ['kt', 'debriefTabSpeed'], ['fpm', 'debriefTabClimb']]) {
      const b = el('button', '', T(t));
      b.setAttribute('aria-pressed', String(k === c.tab));
      b.onclick = () => { c.tab = k; tabs.querySelectorAll('[aria-pressed]').forEach(q => q.setAttribute('aria-pressed', String(q === b))); paint(); };
      tabs.append(b);
    }
    for (const [cls, f, t] of [['out', 2, 'debriefZoomOut'], ['in', 0.5, 'debriefZoomIn']]) {
      const b = el('button', 'debrief-zoom ' + cls, f < 1 ? '+' : '−');
      b.title = T(t); b.setAttribute('aria-label', b.title);
      b.onclick = () => zoom(f, c.at);
      c[cls] = b;
      tabs.append(b);
    }
    c.canvas = el('canvas', 'debrief-chart');
    c.canvas.setAttribute('aria-hidden', 'true');          // the slider and the figures say it
    const at = (e) => { const r = c.canvas.getBoundingClientRect(); return c.view[0] + (c.view[1] - c.view[0]) * Math.min(1, Math.max(0, (e.clientX - r.left - c.left) / (r.width - c.left))); };
    c.canvas.onpointerdown = (e) => { c.canvas.setPointerCapture(e.pointerId); c.drag = true; seek(at(e)); };
    c.canvas.onpointermove = (e) => { if (c.drag) seek(at(e)); };
    c.canvas.onpointerup = c.canvas.onpointercancel = () => { c.drag = false; };
    c.canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.25 : 0.8, at(e)); }, { passive: false });
    c.cards = el('div', 'debrief-cards');
    c.list = el('div', 'debrief-phases');
    more.append(tabs, c.canvas, c.cards);
    const all = plans();
    if (all.length) {
      const row = el('label', 'debrief-plan'), sel = el('select');
      for (const [v, t] of [['', T('trackProfileCompareNone')]].concat(all)) { const o = el('option', '', t); o.value = v; sel.append(o); }
      sel.value = c.choice;
      sel.onchange = () => {
        const hit = all.find(q => q[0] === sel.value);
        c.choice = sel.value; c.plan = hit ? hit[2] : null;
        c.a = analyse(trackPointsFromEntry(c.entry), c.plan);
        cards(); paint(); scheduleDraw();
      };
      row.append(el('span', '', T('trackProfileCompareWith')), sel);
      more.append(row);
    }
    c.planNote = el('p', 'debrief-note');
    more.append(c.planNote, c.list);
    if (c.entry.detail !== 1) more.append(el('p', 'debrief-note', T('debriefCoarse')));
    box.append(edge, head, bar, c.now, more);
    document.body.append(box);
    windowControls(edge, title);
    for (const t of ['pointerdown', 'wheel', 'dblclick']) box.addEventListener(t, e => e.stopPropagation());
    map.on('dragstart', unfollow);
    setFold(false);
    cards();
    // Faded at its foot while there is more to scroll to.
    const cue = () => more.classList.toggle('has-more', more.scrollHeight - more.clientHeight - more.scrollTop > 4);
    more.addEventListener('scroll', cue, { passive: true });
    if (typeof ResizeObserver === 'function') {
      c.ro = new ResizeObserver(() => { paint(); cue(); });
      for (const q of [more, ...more.children]) c.ro.observe(q);
    }
  }

  function cards() {
    const c = cur, a = c.a;
    c.cards.textContent = ''; c.list.textContent = '';
    const card = (label, value, i) => {
      const b = el(i == null ? 'div' : 'button', 'debrief-card');
      const v = el('bdi', '', value);
      v.dir = 'ltr';
      b.append(el('span', '', T(label)), v);
      if (i != null) { b.title = T('debriefGoTo'); b.onclick = () => seek(i, true); }
      c.cards.append(b);
    };
    card('debriefBlock', span(a.blockMs));
    card('debriefAir', a.flights.length ? span(a.airMs) : '—');
    card('debriefDistance', a.nm.toFixed(1) + ' NM');
    if (a.maxFt) card('debriefMaxAlt', Math.round(a.maxFt.v / 10) * 10 + ' ft', a.maxFt.i);
    if (a.maxKt) card('debriefMaxKt', Math.round(a.maxKt.v) + ' kt', a.maxKt.i);
    if (a.maxOff) card('debriefMaxOff', a.maxOff.v.toFixed(1) + ' NM', a.maxOff.i);
    c.planNote.textContent = c.plan && !a.plan ? T('debriefPlanElsewhere') : '';
    for (const p of a.phases) {
      const b = el('button', ''), dot = el('i'), t = el('bdi', '', clock(a.s[p.from].t));
      dot.style.background = phaseColor(p.phase); t.dir = 'ltr';
      b.append(dot, el('span', '', phaseName(p.phase)), t);
      b.onclick = () => seek(p.from, true);
      b.dataset.phase = p.phase;
      c.list.append(b);
    }
  }

  function zoom(f, mid) {
    const c = cur, last = c.a.s.length - 1, [a, b] = c.view;
    const w = Math.min(last, Math.max(Math.min(last, 30), (b - a) * f)), k = (mid - a) / (b - a || 1);
    const from = Math.min(last - w, Math.max(0, mid - w * Math.min(1, Math.max(0, k))));
    c.view = [from, from + w];
    paint();
  }
  function play(on) {
    const c = cur;
    if (on && c.at >= c.a.s.length - 1) seek(0);
    c.playing = on; c.follow = true;
    cancelAnimationFrame(c.raf);
    let was = performance.now(), drawn = 0;
    const tick = (now) => {
      if (cur !== c || !c.playing) return;
      if (live()) { close(); return; }
      c.at = Math.min(c.a.s.length - 1, c.at + Math.min(1000, now - was) * c.rate / c.a.step);
      was = now;
      if (c.at >= c.a.s.length - 1) c.playing = false;
      // The whole map overlay is drawn again for each step: some 15 a second are smooth enough.
      if (now - drawn > 66 || !c.playing) { drawn = now; show(); }
      if (c.playing) c.raf = requestAnimationFrame(tick);
    };
    if (on) c.raf = requestAnimationFrame(tick);
    show();
  }
  function seek(i, look) {
    const c = cur;
    c.at = Math.min(c.a.s.length - 1, Math.max(0, i));
    if (look) { c.follow = true; }
    show();
  }
  function show() {
    const c = cur, i = Math.round(c.at), q = c.a.s[i], w = c.view[1] - c.view[0];
    if (c.at < c.view[0] || c.at > c.view[1]) {
      const from = Math.min(c.a.s.length - 1 - w, Math.max(0, c.at - w * 0.1));
      c.view = [from, from + w];
    }
    c.btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="'
      + (c.playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z') + '"/></svg>';
    c.btn.setAttribute('aria-label', T(c.playing ? 'debriefPause' : 'debriefPlay'));
    c.range.value = i;
    c.range.setAttribute('aria-valuetext', clock(q.t, true));
    const ph = phaseAt(i).phase, climb = q.fpm == null ? null : Math.round(q.fpm / 50) * 50 || 0;
    const parts = [clock(q.t, true), q.ft == null ? '— ft' : Math.round(q.ft / 10) * 10 + ' ft', Math.round(q.kt) + ' kt', deg(q.hdg),
      climb == null ? '' : (climb > 0 ? '+' : '') + climb + ' fpm'];
    c.now.replaceChildren(...parts.filter(Boolean).map(t => el('bdi', '', t)), el('bdi', 'debrief-phase', phaseName(ph)));
    c.list.querySelectorAll('button').forEach((b, k) => b.classList.toggle('is-now', c.a.phases[k] === phaseAt(i)));
    paint(); follow(); scheduleDraw();
  }

  function paint() {
    const c = cur;
    if (!c || !c.canvas || !c.canvas.clientWidth) return;
    const W = c.canvas.clientWidth, H = c.canvas.clientHeight, dpr = Math.min(3, window.devicePixelRatio || 1);
    if (c.canvas.width !== Math.round(W * dpr) || c.canvas.height !== Math.round(H * dpr)) {
      c.canvas.width = Math.round(W * dpr); c.canvas.height = Math.round(H * dpr);
    }
    const g = c.canvas.getContext('2d'), a = c.a, [v0, v1] = c.view, left = c.left = 42, foot = 16;
    const px = (i) => left + (i - v0) / (v1 - v0 || 1) * (W - left), h = H - foot;
    c.out.disabled = v1 - v0 >= a.s.length - 1.5; c.in.disabled = v1 - v0 <= 30.5;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = tune('profileBgColor'); g.fillRect(0, 0, W, H);
    const from = Math.max(0, Math.floor(v0)), to = Math.min(a.s.length - 1, Math.ceil(v1)), hop = Math.max(1, Math.floor((to - from) / (W * 2)));
    const planned = c.tab === 'ft' && a.plan ? a.plan.alt : null;
    let lo = c.tab === 'fpm' ? -500 : 0, hi = c.tab === 'ft' ? 500 : c.tab === 'kt' ? 60 : 500, any = false;
    for (let i = from; i <= to; i++) for (const v of [a.s[i][c.tab], planned && planned[i]]) if (v != null) { any = true; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    hi += (hi - lo) * (planned ? 0.2 : 0.08);           // the legend's row above the line
    const py = (v) => h - (v - lo) / (hi - lo) * (h - 4);
    g.save(); g.beginPath(); g.rect(left, 0, W - left, h); g.clip();
    for (const p of a.phases) {
      if (p.to < from || p.from > to) continue;
      g.fillStyle = colorWithAlpha(phaseColor(p.phase), tune('debriefPhaseAlpha'));
      g.fillRect(px(p.from), 0, px(p.to + 1) - px(p.from), h);
    }
    g.restore();
    g.font = Math.max(11, tune('profileFontPx')) + 'px sans-serif'; g.textBaseline = 'middle';
    const stepV = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find(q => (hi - lo) / q <= 5) || 20000;
    for (let v = Math.ceil(lo / stepV) * stepV; v <= hi; v += stepV) {
      g.strokeStyle = colorWithAlpha(tune('profileGridColor'), tune('profileGridAlpha'));
      g.beginPath(); g.moveTo(left, py(v)); g.lineTo(W, py(v)); g.stroke();
      g.fillStyle = tune('profileTextColor'); g.textAlign = 'right';
      if (py(v) > 6) g.fillText(String(v), left - 5, Math.min(h - 5, py(v)));
    }
    // Times on round minutes.
    const ms = (v1 - v0) * a.step, every = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].find(q => ms / (q * 1000) * 52 <= W - left) || 14400;
    g.textAlign = 'center';
    for (let t = Math.ceil((a.s[0].t + v0 * a.step) / (every * 1000)) * every * 1000; t <= a.s[0].t + v1 * a.step; t += every * 1000) {
      const x = px((t - a.s[0].t) / a.step);
      if (x > left + 18 && x < W - 24) g.fillText(clock(t, every < 60), x, H - foot / 2 + 1);
    }
    g.save(); g.beginPath(); g.rect(left, 0, W - left, h); g.clip();
    const line = (get, color, width, dash) => {
      g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash || []); g.lineJoin = 'round';
      g.beginPath();
      let pen = false;
      for (let i = from; i <= to; i += hop) { const v = get(i); if (v == null) { pen = false; continue; } if (pen) g.lineTo(px(i), py(v)); else g.moveTo(px(i), py(v)); pen = true; }
      g.stroke(); g.setLineDash([]);
    };
    if (planned) line(i => planned[i], tune('profilePlanColor'), tune('profilePlanWidthPx'), [tune('profilePlanDashOnPx'), tune('profilePlanDashOffPx')]);
    line(i => a.s[i][c.tab], tune(c.tab === 'kt' ? 'profileSpeedColor' : 'profileLineColor'), tune('profileLineWidthPx'));
    g.strokeStyle = tune('profileTextColor'); g.lineWidth = tune('debriefCursorWidthPx');
    g.beginPath(); g.moveTo(px(c.at), 0); g.lineTo(px(c.at), h); g.stroke();
    g.restore();
    if (!any) { g.textAlign = 'center'; g.fillStyle = tune('profileTextColor'); g.fillText(T('trackProfileNoAlt'), left + (W - left) / 2, h / 2); }
    if (planned) drawProfileLegend(g, left, 4, W - left - 6, [
      { color: tune('profileLineColor'), text: T('profileLegendFlown') },
      { color: tune('profilePlanColor'), dash: [tune('profilePlanDashOnPx'), tune('profilePlanDashOffPx')], width: tune('profilePlanWidthPx'), text: T('profileLegendPlanned') }]);
  }

  // On the map's own overlay, after the recorded line: the plan (when it is not the route already
  // on the map) and the aircraft where it was.
  function drawOnMap() {
    if (!cur) return;
    if (live()) { setTimeout(close, 0); return; }
    const c = cur, q = c.a.s[Math.round(c.at)];
    octx.save();
    octx.lineJoin = 'round';
    if (c.plan && c.a.plan && c.choice !== 'map') {
      octx.strokeStyle = tune('profilePlanColor'); octx.lineWidth = tune('gpsBreadcrumbWidthPx');
      octx.setLineDash([tune('profilePlanDashOnPx') * 2, tune('profilePlanDashOffPx') * 2]);
      octx.beginPath();
      c.plan.waypoints.forEach((w, i) => { const p = proj(w); if (i) octx.lineTo(p.x, p.y); else octx.moveTo(p.x, p.y); });
      octx.stroke(); octx.setLineDash([]);
    }
    const p = proj(q), h = (q.hdg || 0) * Math.PI / 180, e = 0.02;
    const n = proj({ lat: q.lat + Math.cos(h) * e, lng: q.lng + Math.sin(h) * e / Math.cos(q.lat * Math.PI / 180) });
    const k = tune('liveAircraftRadiusPx') / 13.5, shown = shownTracks.find(t => t.id === c.entry.id);
    octx.translate(p.x, p.y); octx.rotate(Math.atan2(n.y - p.y, n.x - p.x) + Math.PI / 2); octx.scale(k, k);
    octx.lineWidth = tune('ownShipHaloWidthPx'); octx.strokeStyle = tune('ownShipHaloColor');
    octx.stroke(OWN_SHIP_PATH);
    octx.fillStyle = (shown && shown.color) || trackColors()[0];   // the recording's colour, not the live aircraft's
    octx.fill(OWN_SHIP_PATH);
    octx.restore();
  }

  document.addEventListener('keydown', (e) => {
    if (cur && e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.modal-back')) close();
  });

  window.NavAid = window.NavAid || {};
  NavAid.debrief = { open, close, drawOnMap, analyse, isOpen: () => !!cur, _cur: () => cur, _play: (on) => play(on), _seek: (i) => seek(i) };
})();
