// Instructor station: change the connected simulator while someone flies it.
//
// Asked: "professional simulators have an app to place plane on specific place on the map, set
// weather / wind etc, can we do something like this for x-plane", then "i want instructor-style
// changes during a flight" -- for a pilot practising alone and for an instructor on a second
// device -- and "all when 'connect to simulator' active".
//
// It talks to the same bridge Connect to simulator polls (simUrl, the X-Plane plugin or the
// Python bridge, msupino/navaid-sim-bridge), through its control API (that repo's README, "Control
// API"): GET <bridge>/control says what this simulator can change and what is changed now;
// POST <bridge>/control changes one thing -- put the aircraft somewhere, set the weather or the
// time, fail a system, or reset. The panel is an inspector (state.selected = { type: 'sim' }),
// so it can sit beside the map the instructor is watching. Everything in it is dimmed, with the
// reason, until a simulator is connected and its bridge allows control.
//
// Changes can also be ARMED: "when the aircraft reaches FRDIS, set this weather" (or fail an
// engine), so a pilot practising alone is surprised by it. Armed changes live for this session.
(function () {
  'use strict';

  const sc = {
    status: null,        // GET /control, or { old: true } (a bridge from before the control API)
    statusErr: '',       // why the last status read failed
    statusAt: 0,
    pose: null,          // the last pose _simFetch read
    armed: [],           // { id, wp, action, payload, label }
    nextArmId: 1,
    form: null,          // the weather form's values, kept across re-renders
    place: { target: '0', altFt: null, hdgM: null, kt: null },
    els: null,           // live elements of the open panel, updated in place
  };

  const t = (k, fb) => (typeof S === 'object' && S && S[k]) || fb;
  const tn = (k, fb) => {
    const v = typeof tune === 'function' ? Number(tune(k)) : NaN;
    return Number.isFinite(v) ? v : fb;
  };

  function connected() {
    return typeof simOn !== 'undefined' && !!simOn &&
      typeof _simLastOk !== 'undefined' && _simLastOk === true;
  }
  function baseUrl() {
    const u = (typeof simUrl === 'string' && simUrl.trim()) || 'http://localhost:2020';
    return u.replace(/\/+$/, '');
  }

  // --- the bridge ----------------------------------------------------------------------------
  // In the apps an http:// bridge is reached through the native HTTP plugin (as _simFetch
  // does): a WebView page cannot fetch plain http. In a browser, a text/plain POST is a
  // "simple" request, so most browsers send it without a preflight; the bridges answer the
  // preflight anyway (CORS + private network) for those that do.
  async function request(method, path, body) {
    const url = baseUrl() + path;
    const cap = window.Capacitor;
    const platform = cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() &&
      typeof cap.getPlatform === 'function' ? cap.getPlatform() : '';
    const nativeHttp = cap && cap.Plugins && cap.Plugins.CapacitorHttp;
    if ((platform === 'ios' || platform === 'android') && /^http:\/\//i.test(url) &&
        nativeHttp && typeof nativeHttp.request === 'function') {
      const res = await nativeHttp.request({
        url, method, connectTimeout: 2000, readTimeout: 2000, responseType: 'json',
        headers: { 'Content-Type': 'text/plain' },
        data: body ? JSON.stringify(body) : undefined,
      });
      const data = typeof res.data === 'string' ? safeJson(res.data) : res.data;
      return { status: Number(res.status) || 0, data: data || {} };
    }
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 2500) : null;
    try {
      const res = await fetch(url, {
        method, signal: ctl ? ctl.signal : undefined, cache: 'no-store',
        headers: body ? { 'Content-Type': 'text/plain' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      let data = {};
      try { data = await res.json(); } catch (e) { data = {}; }
      return { status: res.status, data: data || {} };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  function safeJson(s) { try { return JSON.parse(s); } catch (e) { return null; } }

  async function refreshStatus() {
    if (!connected()) { sc.status = null; sc.statusErr = ''; updatePanel(); return null; }
    sc.statusAt = Date.now();
    try {
      const r = await request('GET', '/control');
      // A bridge from before the control API answers every GET with the pose.
      sc.status = r.data && typeof r.data.control === 'boolean' ? r.data
        : (r.data && typeof r.data.latitude === 'number' ? { old: true } : null);
      sc.statusErr = sc.status ? '' : t('simCtlNoAnswer', 'No answer from the bridge');
    } catch (e) {
      sc.status = null;
      sc.statusErr = t('simCtlNoAnswer', 'No answer from the bridge');
    }
    updatePanel();
    return sc.status;
  }

  // Why nothing can be changed right now, or '' when it can.
  function blockedReason() {
    if (!connected()) return t('simCtlNotConnected', 'Connect to a simulator first: Simulator at the foot of the page.');
    if (!sc.status) return sc.statusErr || t('simCtlChecking', 'Asking the bridge what it can change…');
    if (sc.status.old) return t('simCtlOldBridge', 'This bridge cannot take changes. Update navaid-sim-bridge (the X-Plane plugin) to the latest version.');
    if (!sc.status.control) {
      return sc.status.backend === 'python'
        ? t('simCtlOffPython', 'Control is off. Start the Python bridge with:\n--allow-control')
        : t('simCtlOffPlugin', 'Control is off. In X-Plane, tick:\nPlugins > navaid-sim-bridge > Allow NavAid to control the sim');
    }
    return '';
  }
  function can(what) {
    if (blockedReason()) return false;
    const caps = sc.status.caps || {};
    if (what.startsWith('fail:')) return Array.isArray(caps.fail) && caps.fail.includes(what.slice(5));
    return caps[what] === true;
  }
  function cantReason(what) {
    return blockedReason() || (can(what) ? '' : (what === 'weather'
      ? t('simCtlNoWeather', 'This simulator cannot take weather from NavAid (X-Plane 12.3 or later, with the plugin).')
      : t('simCtlUnsupported', 'This simulator bridge cannot do this.')));
  }

  async function send(cmd, doneMsg) {
    const why = blockedReason();
    if (why) { toast(why, true); return false; }
    try {
      const r = await request('POST', '/control', cmd);
      if (r.status >= 200 && r.status < 300) {
        if (doneMsg) toast(doneMsg);
        setTimeout(refreshStatus, 400);
        return true;
      }
      const err = r.data && r.data.error;
      toast(err === 'control-off' ? blockedReasonFor({ control: false, backend: (sc.status || {}).backend })
        : err === 'unsupported' ? t('simCtlUnsupported', 'This simulator bridge cannot do this.')
        : t('simCtlRefused', 'The simulator did not take it') + (err ? ' (' + err + ')' : ''), true);
      refreshStatus();
    } catch (e) {
      toast(t('simCtlNoAnswer', 'No answer from the bridge'), true);
    }
    return false;
  }
  function blockedReasonFor(st) {
    const keep = sc.status;
    sc.status = Object.assign({ caps: {} }, st);
    const r = blockedReason();
    sc.status = keep;
    return r;
  }
  // A reason on one line (a toast, a title): the menu path / flag isolated left to right.
  function flat(why) {
    const cut = (why || '').indexOf('\n');
    return cut < 0 ? (why || '') : why.slice(0, cut) + ' \u2066' + why.slice(cut + 1).trim() + '\u2069';
  }
  function toast(msg, warn) {
    msg = flat(msg);
    if (typeof showToast === 'function') showToast(msg, warn ? { warn: true } : undefined);
  }

  // --- geometry and units --------------------------------------------------------------------
  const R = Math.PI / 180;
  function bearingTrue(a, b) {
    const y = Math.sin((b.lng - a.lng) * R) * Math.cos(b.lat * R);
    const x = Math.cos(a.lat * R) * Math.sin(b.lat * R) -
      Math.sin(a.lat * R) * Math.cos(b.lat * R) * Math.cos((b.lng - a.lng) * R);
    return ((Math.atan2(y, x) / R) + 360) % 360;
  }
  function distNm(a, b) {
    const d = Math.sin((b.lat - a.lat) * R / 2) ** 2 +
      Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((b.lng - a.lng) * R / 2) ** 2;
    return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(d)));
  }
  const mag = (tru) => typeof toMagnetic === 'function' ? toMagnetic(tru) : Math.round(tru);
  const tru = (m) => typeof fromMagnetic === 'function' ? fromMagnetic(m) : Math.round(m);
  const HPA = typeof HPA_PER_INHG === 'number' ? HPA_PER_INHG : 33.8639;
  const inHgUnit = () => typeof pressureUnit === 'function' && pressureUnit() !== 'hPa';
  const pad3 = (d) => String(Math.round(d) % 360).padStart(3, '0');

  // The airfield a waypoint stands on, if any (its ICAO is what X-Plane places at).
  function airfieldAt(wp) {
    if (!wp || typeof airfields === 'undefined' || !Array.isArray(airfields)) return null;
    const name = String(wp.name || '').toUpperCase();
    return airfields.find(a => a && /^[A-Z]{4}$/.test(a.name) &&
      (a.name === name || distNm(wp, { lat: a.lat, lng: a.lng !== undefined ? a.lng : a.lon }) < 0.5)) || null;
  }

  // Where "Put aircraft here" puts it, with the leg's heading, altitude and speed.
  function placeDefaults(target) {
    const wps = (state && state.waypoints) || [];
    if (target === 'map') {
      const c = typeof map === 'object' && map && map.getCenter ? map.getCenter() : null;
      const p = sc.pose;
      return { lat: c ? c.lat : NaN, lng: c ? c.lng : NaN,
        altFt: p ? p.altitude : 3000, hdgM: p ? Math.round(p.heading) : 0, kt: p && p.ias > 40 ? Math.round(p.ias) : 90 };
    }
    const i = Number(target);
    const wp = wps[i];
    if (!wp) return null;
    const legs = state.legs || [];
    // Out along the leg that leaves this point; at the last point, on along the leg that came in.
    const from = i < wps.length - 1 ? wp : wps[i - 1];
    const to = i < wps.length - 1 ? wps[i + 1] : wp;
    const hdgT = from && to && from !== to ? bearingTrue(from, to) : 0;
    const legIdx = Math.min(i, Math.max(0, legs.length - 1));
    const alt = typeof routeExportAltitudeFt === 'function' && legs.length
      ? routeExportAltitudeFt(legIdx).ft : 3000;
    const leg = legs[legIdx];
    const kt = leg && Number.isFinite(leg.flightSpeed) && leg.flightSpeed > 0 ? leg.flightSpeed : 90;
    return { lat: wp.lat, lng: wp.lng, altFt: Math.round(alt), hdgM: mag(hdgT), kt: Math.round(kt) };
  }

  // The weather form's starting values: what the simulator reports now.
  function defaultForm() {
    const p = sc.pose;
    const qnhHpa = p && Number.isFinite(p.qnh) && p.qnh > 0 ? p.qnh * HPA : 1013;
    return {
      windDirM: p && Number.isFinite(p.wind_dir) ? Math.round(p.wind_dir) % 360 : 0,
      windKt: p && Number.isFinite(p.wind_speed) ? Math.round(p.wind_speed) : 0,
      gustKt: 0, visKm: 10, cover: 'none', baseFt: 2500, tempC: 15,
      qnhHpa: Math.round(qnhHpa),
    };
  }
  const COVER = { none: 0, FEW: 0.2, SCT: 0.45, BKN: 0.75, OVC: 1 };
  function weatherCmd(f) {
    const cover = COVER[f.cover] || 0;
    return {
      op: 'weather', wind_dir_true: tru(f.windDirM), wind_kt: Math.max(0, f.windKt),
      gust_kt: Math.max(0, f.gustKt), vis_m: Math.round(Math.max(0, f.visKm) * 1000),
      qnh_hpa: f.qnhHpa, temp_c: f.tempC, cloud_cover: cover,
      cloud_base_ft: cover ? f.baseFt : 0, cloud_top_ft: cover ? f.baseFt + (cover >= 0.75 ? 3000 : 2000) : 0,
    };
  }
  // Readings with units, times and codes are left-to-right runs (U+2066..2069), so in Hebrew
  // "88 ft, 107 kt" never turns into "ft, 107 kt 88". A name that may be Hebrew or Latin (a
  // waypoint) gets a first-strong isolate instead.
  const ltr = x => '\u2066' + x + '\u2069';
  const iso = x => '\u2068' + x + '\u2069';
  function weatherLabel(f) {
    let s = pad3(f.windDirM) + '°M/' + Math.round(f.windKt) + (f.gustKt > f.windKt ? 'G' + Math.round(f.gustKt) : '') + ' kt';
    s += ' · ' + (f.visKm >= 10 ? '10+ km' : f.visKm + ' km');
    if (f.cover !== 'none') s += ' · ' + f.cover + ' ' + f.baseFt + ' ft';
    return ltr(s);
  }

  // Live weather at the departure field, from the METAR NavAid already reads.
  async function metarForm(icao) {
    if (typeof loadWxFile !== 'function') return null;
    const file = await loadWxFile();
    const m = file && file.stations && file.stations[icao] && file.stations[icao].metar;
    if (!m) return null;
    const f = Object.assign({}, sc.form || defaultForm());
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
    if (num(m.wdir) !== null) f.windDirM = mag(num(m.wdir));
    if (num(m.wspd) !== null) f.windKt = Math.round(num(m.wspd));
    f.gustKt = num(m.wgst) !== null ? Math.round(num(m.wgst)) : 0;
    const vis = String(m.visib == null ? '' : m.visib).trim();
    if (vis) f.visKm = vis === '10+' ? 10 : (num(vis) !== null ? num(vis) : f.visKm);
    if (num(m.temp) !== null) f.tempC = Math.round(num(m.temp));
    if (num(m.altim) !== null) f.qnhHpa = Math.round(num(m.altim) < 900 ? num(m.altim) * HPA : num(m.altim));
    const layer = Array.isArray(m.clouds) ? m.clouds.find(c => c && COVER[c.cover] !== undefined && Number.isFinite(c.base)) : null;
    f.cover = layer ? layer.cover : 'none';
    if (layer) f.baseFt = layer.base;
    return f;
  }

  // --- armed changes -------------------------------------------------------------------------
  function checkArmed() {
    const p = sc.pose;
    if (!p || !sc.armed.length || blockedReason()) return;
    const here = { lat: p.latitude, lng: p.longitude };
    const radius = tn('simArmRadiusNm', 1);
    for (const a of sc.armed.slice()) {
      const wp = state.waypoints && state.waypoints[a.wp];
      if (!wp || distNm(here, wp) > radius) continue;
      sc.armed = sc.armed.filter(x => x.id !== a.id);
      const at = (S.simCtlArmFired ? S.simCtlArmFired(iso(wp.name || ''), a.label) : 'At ' + iso(wp.name || '') + ': ' + a.label);
      send(a.payload, at);
      renderArmed();
      updatePanel();
    }
  }

  // --- the panel -----------------------------------------------------------------------------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function row(label, ...vals) {
    const r = el('div', 'row sim-ctl-row');
    const l = el('label', '', label);
    const v = el('span', 'val sim-ctl-val');
    v.append(...vals);
    r.append(l, v);
    return r;
  }
  function numInput(id, value, opts) {
    const i = el('input', 'sim-ctl-input');
    i.type = 'number';
    i.id = id;
    i.inputMode = opts && opts.decimal ? 'decimal' : 'numeric';
    if (opts && opts.min !== undefined) i.min = opts.min;
    if (opts && opts.max !== undefined) i.max = opts.max;
    if (opts && opts.step !== undefined) i.step = opts.step;
    i.value = value;
    i.dir = 'ltr';
    if (opts && opts.aria) i.setAttribute('aria-label', opts.aria);
    return i;
  }
  // Units read left to right in Hebrew too ("°C", not "C°").
  function unit(s) { const u = el('span', 'sim-ctl-unit', s); u.dir = 'ltr'; return u; }
  function btn(id, text, onclick, cls) {
    // insp-btn-safe: the panel buttons' plain look; only Reset keeps the red danger outline.
    const b = el('button', 'insp-btn ' + (cls || 'insp-btn-safe'), text);
    b.type = 'button';
    b.id = id;
    b.onclick = onclick;
    return b;
  }
  function heading(text) { return el('div', 'sim-ctl-head', text); }
  function dim(node, reason) {
    node.disabled = !!reason;
    node.title = flat(reason);
    node.classList.toggle('sim-ctl-dim', !!reason);
  }
  function readForm() {
    const v = (id, fb) => { const n = Number((document.getElementById(id) || {}).value); return Number.isFinite(n) ? n : fb; };
    const f = sc.form || defaultForm();
    const qnhIn = v('sim-ctl-qnh', NaN);
    return {
      windDirM: ((Math.round(v('sim-ctl-wdir', f.windDirM)) % 360) + 360) % 360,
      windKt: v('sim-ctl-wkt', f.windKt), gustKt: v('sim-ctl-gust', f.gustKt),
      visKm: v('sim-ctl-vis', f.visKm),
      cover: (document.getElementById('sim-ctl-cover') || {}).value || f.cover,
      baseFt: v('sim-ctl-base', f.baseFt), tempC: v('sim-ctl-temp', f.tempC),
      qnhHpa: Number.isFinite(qnhIn) ? Math.round(inHgUnit() ? qnhIn * HPA : qnhIn) : f.qnhHpa,
    };
  }
  function writeForm(f) {
    sc.form = f;
    const set = (id, val) => { const i = document.getElementById(id); if (i) i.value = val; };
    set('sim-ctl-wdir', f.windDirM); set('sim-ctl-wkt', f.windKt); set('sim-ctl-gust', f.gustKt);
    set('sim-ctl-vis', f.visKm); set('sim-ctl-cover', f.cover); set('sim-ctl-base', f.baseFt);
    set('sim-ctl-temp', f.tempC); set('sim-ctl-qnh', inHgUnit() ? (f.qnhHpa / HPA).toFixed(2) : f.qnhHpa);
  }

  const FAIL_LABEL = () => ({
    engine: t('simCtlFailEngine', 'Engine'), vacuum: t('simCtlFailVacuum', 'Vacuum'),
    pitot: t('simCtlFailPitot', 'Pitot'), static: t('simCtlFailStatic', 'Static port'),
    gps: t('simCtlFailGps', 'GPS'), radios: t('simCtlFailRadios', 'Radios'),
    electrical: t('simCtlFailElectrical', 'Alternator'),
  });
  const FAIL_ORDER = ['engine', 'vacuum', 'pitot', 'static', 'gps', 'radios', 'electrical'];

  function build(body, title) {
    title.value = t('simCtlTitle', 'Instructor station');
    title.readOnly = true;
    title.placeholder = '';
    title.oninput = null;
    if (!sc.form) sc.form = defaultForm();
    const els = { body };

    // What is set now, and why nothing can be changed (when it can't).
    els.why = el('p', 'sim-ctl-why');
    els.why.setAttribute('role', 'status');
    body.appendChild(els.why);
    els.now = el('span', 'val sim-ctl-now', '—');
    els.now.dir = 'auto';
    const nowRow = row(t('simCtlNow', 'In the simulator now'));
    nowRow.querySelector('.val').replaceWith(els.now);
    body.appendChild(nowRow);

    // Weather.
    body.appendChild(heading(t('simCtlWeather', 'Weather')));
    const f = sc.form;
    body.appendChild(row(t('simCtlWind', 'Wind'),
      numInput('sim-ctl-wdir', f.windDirM, { min: 0, max: 359, aria: t('simCtlWindDir', 'Wind direction (°M)') }), unit('°M'),
      numInput('sim-ctl-wkt', f.windKt, { min: 0, max: 99, aria: t('simCtlWindKt', 'Wind speed (kt)') }), unit('kt')));
    body.appendChild(row(t('simCtlGust', 'Gusts (kt)'),
      numInput('sim-ctl-gust', f.gustKt, { min: 0, max: 99, aria: t('simCtlGust', 'Gusts (kt)') }), unit('kt')));
    body.appendChild(row(t('simCtlVis', 'Visibility'),
      numInput('sim-ctl-vis', f.visKm, { min: 0, max: 50, step: 0.5, decimal: true, aria: t('simCtlVis', 'Visibility') }), unit('km')));
    const cover = el('select', 'sim-ctl-select');
    cover.id = 'sim-ctl-cover';
    cover.setAttribute('aria-label', t('simCtlCloud', 'Cloud'));
    for (const [v, label] of [['none', t('simCtlCloudNone', 'None')], ['FEW', 'FEW'], ['SCT', 'SCT'], ['BKN', 'BKN'], ['OVC', 'OVC']]) {
      const o = el('option', '', label); o.value = v; cover.appendChild(o);
    }
    cover.value = f.cover;
    body.appendChild(row(t('simCtlCloud', 'Cloud'), cover));
    body.appendChild(row(t('simCtlCloudBase', 'Cloud base'),
      numInput('sim-ctl-base', f.baseFt, { min: 0, max: 30000, step: 100, aria: t('simCtlCloudBase', 'Cloud base') }), unit('ft')));
    body.appendChild(row(t('simCtlQnh', 'QNH'),
      numInput('sim-ctl-qnh', inHgUnit() ? (f.qnhHpa / HPA).toFixed(2) : f.qnhHpa,
        { min: inHgUnit() ? 25 : 850, max: inHgUnit() ? 32.5 : 1100, step: inHgUnit() ? 0.01 : 1, decimal: inHgUnit(), aria: t('simCtlQnh', 'QNH') }),
      unit(inHgUnit() ? 'inHg' : 'hPa')));
    body.appendChild(row(t('simCtlTemp', 'Temperature'),
      numInput('sim-ctl-temp', f.tempC, { min: -40, max: 50, aria: t('simCtlTemp', 'Temperature') }), unit('°C')));

    const wxActs = el('div', 'sim-ctl-acts');
    els.applyWx = btn('sim-ctl-apply-wx', t('simCtlApplyWx', 'Set this weather'), () => {
      const nf = readForm();
      sc.form = nf;
      send(weatherCmd(nf), (t('simCtlSentWx', 'Weather sent') + ': ' + weatherLabel(nf)));
    });
    els.calm = btn('sim-ctl-calm', t('simCtlCalm', 'Calm, clear'), () => {
      writeForm(Object.assign(readForm(), { windKt: 0, gustKt: 0, visKm: 10, cover: 'none' }));
    });
    const plannedWind = state && state.wind && Number.isFinite(state.wind.speed) && state.wind.speed > 0 ? state.wind : null;
    els.planned = btn('sim-ctl-planned', t('simCtlPlanned', 'Planned wind'), () => {
      if (!plannedWind) return;
      writeForm(Object.assign(readForm(), { windDirM: mag(plannedWind.dir), windKt: Math.round(plannedWind.speed), gustKt: 0 }));
    });
    els.plannedWhy = plannedWind ? '' : t('simCtlNoPlanned', 'The route has no wind set (Flight plan > Wind).');
    const dep = airfieldAt(state && state.waypoints && state.waypoints[0]);
    els.metar = btn('sim-ctl-metar', (S.simCtlMetar ? S.simCtlMetar(dep ? ltr(dep.name) : '') : 'Live weather at ' + (dep ? dep.name : '')), async () => {
      const mf = dep ? await metarForm(dep.name) : null;
      if (mf) writeForm(mf);
      else toast(t('simCtlNoMetar', 'No current report for that field'), true);
    });
    els.metarWhy = dep ? '' : t('simCtlNoDep', 'The route does not start at an airfield.');
    wxActs.append(els.calm, els.planned, els.metar, els.applyWx);
    body.appendChild(wxActs);

    // Time of day, as a local clock time on this device.
    body.appendChild(heading(t('simCtlTime', 'Time')));
    const now = new Date();
    const time = el('input', 'sim-ctl-input sim-ctl-time');
    time.type = 'time';
    time.id = 'sim-ctl-time';
    time.dir = 'ltr';
    time.value = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    time.setAttribute('aria-label', t('simCtlTimeLocal', 'Local time'));
    els.applyTime = btn('sim-ctl-apply-time', t('simCtlApplyTime', 'Set the time'), () => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(time.value || '');
      if (!m) return;
      const d = new Date();
      d.setHours(Number(m[1]), Number(m[2]), 0, 0);
      const zulu = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60;
      send({ op: 'time', zulu_sec: zulu }, t('simCtlSentTime', 'Time sent') + ': ' + ltr(time.value));
    });
    body.appendChild(row(t('simCtlTimeLocal', 'Local time'), time));
    const timeActs = el('div', 'sim-ctl-acts');
    timeActs.append(els.applyTime);
    body.appendChild(timeActs);

    // Failures: one toggle each; pressed while failed.
    body.appendChild(heading(t('simCtlFailures', 'Failures')));
    const failWrap = el('div', 'sim-ctl-acts sim-ctl-fails');
    els.fails = {};
    const labels = FAIL_LABEL();
    for (const item of FAIL_ORDER) {
      const b = btn('sim-ctl-fail-' + item, labels[item], () => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        send({ op: 'fail', item, on }, (on ? t('simCtlFailedNow', 'Failed') : t('simCtlRestored', 'Working again')) + ': ' + labels[item]);
      });
      b.setAttribute('aria-pressed', 'false');
      els.fails[item] = b;
      failWrap.appendChild(b);
    }
    body.appendChild(failWrap);

    // Put the aircraft somewhere.
    body.appendChild(heading(t('simCtlPosition', 'Position')));
    const target = el('select', 'sim-ctl-select sim-ctl-target');
    target.id = 'sim-ctl-target';
    target.setAttribute('aria-label', t('simCtlWhere', 'Where'));
    (state.waypoints || []).forEach((wp, i) => {
      const o = el('option', '', (i + 1) + '. ' + (wp.name || '')); o.value = String(i); target.appendChild(o);
    });
    const oMap = el('option', '', t('simCtlMapCentre', 'Centre of the map')); oMap.value = 'map'; target.appendChild(oMap);
    if (![...target.options].some(o => o.value === sc.place.target)) sc.place.target = target.options[0].value;
    target.value = sc.place.target;
    body.appendChild(row(t('simCtlWhere', 'Where'), target));
    const pd = placeDefaults(target.value) || { altFt: 3000, hdgM: 0, kt: 90 };
    const altI = numInput('sim-ctl-alt', pd.altFt, { min: 0, max: 30000, step: 100, aria: t('simCtlAlt', 'Altitude (ft)') });
    const hdgI = numInput('sim-ctl-hdg', pd.hdgM, { min: 0, max: 359, aria: t('simCtlHdg', 'Heading (°M)') });
    const ktI = numInput('sim-ctl-kt', pd.kt, { min: 0, max: 300, aria: t('simCtlSpeed', 'Speed (kt)') });
    body.appendChild(row(t('simCtlAlt', 'Altitude (ft)'), altI, unit('ft')));
    body.appendChild(row(t('simCtlHdg', 'Heading (°M)'), hdgI, unit('°M')));
    body.appendChild(row(t('simCtlSpeed', 'Speed (kt)'), ktI, unit('kt')));
    const placeActs = el('div', 'sim-ctl-acts');
    els.place = btn('sim-ctl-place', t('simCtlPlace', 'Put the aircraft here'), () => {
      const d = placeDefaults(target.value);
      if (!d || !Number.isFinite(d.lat)) return;
      const hdgM = Number(hdgI.value);
      send({ op: 'place', lat: d.lat, lon: d.lng, alt_ft: Number(altI.value) || 0,
        hdg_true: tru(Number.isFinite(hdgM) ? hdgM : 0), kt: Number(ktI.value) || 0 },
      t('simCtlSentPlace', 'Aircraft moved') + ': ' + iso(target.options[target.selectedIndex].textContent));
    });
    els.runway = btn('sim-ctl-runway', '', () => {
      const wp = state.waypoints[Number(target.value)];
      const af = airfieldAt(wp);
      if (af) send({ op: 'airport', icao: af.name }, (S.simCtlOnRunway ? S.simCtlOnRunway(ltr(af.name)) : 'On the runway at ' + af.name));
    });
    const syncRunway = () => {
      const af = target.value === 'map' ? null : airfieldAt(state.waypoints[Number(target.value)]);
      els.runway.textContent = S.simCtlOnRunway ? S.simCtlOnRunway(af ? ltr(af.name) : '') : 'On the runway at ' + (af ? af.name : '');
      els.runwayWhy = af ? '' : t('simCtlNotAirfield', 'Pick a waypoint at an airfield.');
      updatePanel();
    };
    target.onchange = () => {
      sc.place.target = target.value;
      const d = placeDefaults(target.value);
      if (d) { altI.value = d.altFt; hdgI.value = d.hdgM; ktI.value = d.kt; }
      syncRunway();
    };
    placeActs.append(els.runway, els.place);
    body.appendChild(placeActs);

    // Armed: a change that happens when the aircraft reaches a waypoint.
    body.appendChild(heading(t('simCtlArm', 'When the aircraft reaches…')));
    const armWp = el('select', 'sim-ctl-select');
    armWp.id = 'sim-ctl-arm-wp';
    armWp.setAttribute('aria-label', t('simCtlArmAt', 'Waypoint'));
    (state.waypoints || []).forEach((wp, i) => {
      const o = el('option', '', (i + 1) + '. ' + (wp.name || '')); o.value = String(i); armWp.appendChild(o);
    });
    const armWhat = el('select', 'sim-ctl-select');
    armWhat.id = 'sim-ctl-arm-what';
    armWhat.setAttribute('aria-label', t('simCtlArmWhat', 'Change'));
    const oWx = el('option', '', t('simCtlArmWeather', 'the weather above')); oWx.value = 'weather'; armWhat.appendChild(oWx);
    for (const item of FAIL_ORDER) {
      const o = el('option', '', (S.simCtlArmFail ? S.simCtlArmFail(labels[item]) : labels[item] + ' fails'));
      o.value = 'fail:' + item; armWhat.appendChild(o);
    }
    body.appendChild(row(t('simCtlArmAt', 'Waypoint'), armWp));
    body.appendChild(row(t('simCtlArmWhat', 'Change'), armWhat));
    const armActs = el('div', 'sim-ctl-acts');
    els.arm = btn('sim-ctl-arm-add', t('simCtlArmAdd', 'Arm'), () => {
      const wpI = Number(armWp.value);
      if (!state.waypoints[wpI]) return;
      const what = armWhat.value;
      let payload, label;
      if (what === 'weather') {
        const nf = readForm();
        sc.form = nf;
        payload = weatherCmd(nf);
        label = weatherLabel(nf);
      } else {
        const item = what.slice(5);
        payload = { op: 'fail', item, on: true };
        label = S.simCtlArmFail ? S.simCtlArmFail(labels[item]) : labels[item] + ' fails';
      }
      sc.armed.push({ id: sc.nextArmId++, wp: wpI, action: what, payload, label });
      renderArmed();
      updatePanel();
    });
    armActs.append(els.arm);
    body.appendChild(armActs);
    els.armedList = el('ul', 'sim-ctl-armed');
    body.appendChild(els.armedList);

    // Reset: every failure cleared, NavAid's weather taken away.
    const resetActs = el('div', 'sim-ctl-acts');
    els.reset = btn('sim-ctl-reset', t('simCtlReset', 'Reset: clear failures and weather'), () => {
      sc.armed = [];
      renderArmed();
      send({ op: 'reset' }, t('simCtlSentReset', 'Failures cleared, the simulator’s own weather is back'));
    }, 'insp-btn-danger');
    resetActs.append(els.reset);
    body.appendChild(resetActs);

    sc.els = els;
    syncRunway();
    renderArmed();
    updatePanel();
    if (!sc.statusAt || Date.now() - sc.statusAt > 2000) refreshStatus();
  }

  function renderArmed() {
    const ul = sc.els && sc.els.armedList;
    if (!ul) return;
    ul.textContent = '';
    for (const a of sc.armed) {
      const wp = state.waypoints && state.waypoints[a.wp];
      const li = el('li', 'sim-ctl-armed-item');
      li.appendChild(el('span', '', (wp ? wp.name : '?') + ' → ' + a.label));
      const x = el('button', 'commchange-freq-reset sim-ctl-disarm', '✕');
      x.type = 'button';
      x.setAttribute('aria-label', t('simCtlDisarm', 'Cancel this change'));
      x.title = t('simCtlDisarm', 'Cancel this change');
      x.onclick = () => { sc.armed = sc.armed.filter(y => y.id !== a.id); renderArmed(); };
      li.appendChild(x);
      ul.appendChild(li);
    }
  }

  // A reason with a line break ends with something to type or tick in the simulator (a menu path,
  // a flag): that part goes on its own left-to-right line, so in Hebrew it is never broken into
  // the sentence around it.
  function setWhy(node, why) {
    const cut = (why || '').indexOf('\n');
    if (cut < 0) { node.textContent = why || ''; return; }
    node.textContent = why.slice(0, cut);
    const path = document.createElement('span');
    path.className = 'sim-ctl-path';
    path.dir = 'ltr';
    path.textContent = why.slice(cut + 1).trim();
    node.appendChild(path);
  }

  // Refresh what the open panel shows, without rebuilding it (typing keeps its focus).
  function updatePanel() {
    const e = sc.els;
    if (!e || !e.body || !e.body.isConnected) { sc.els = null; return; }
    const why = blockedReason();
    setWhy(e.why, why);
    e.why.hidden = !why;
    const p = sc.pose;
    const parts = [];
    if (connected() && p) {
      parts.push(ltr(pad3(p.wind_dir) + '°M/' + Math.round(p.wind_speed) + ' kt'));
      if (Number.isFinite(p.qnh) && p.qnh > 0) {
        parts.push(ltr('QNH ' + (inHgUnit() ? p.qnh.toFixed(2) + ' inHg' : Math.round(p.qnh * HPA) + ' hPa')));
      }
      const st = sc.status;
      if (st && Number.isFinite(st.zulu_sec)) {
        const d = new Date();
        d.setUTCHours(0, 0, 0, 0);
        d.setUTCSeconds(st.zulu_sec);
        parts.push(ltr(String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')));
      }
      if (st && Array.isArray(st.failed) && st.failed.length) {
        const L = FAIL_LABEL();
        parts.push(t('simCtlFailedNow', 'Failed') + ': ' + st.failed.map(f => L[f] || f).join(', '));
      }
    }
    e.now.textContent = parts.length ? parts.join(' · ') : '—';
    dim(e.applyWx, cantReason('weather'));
    dim(e.calm, cantReason('weather'));
    dim(e.planned, cantReason('weather') || e.plannedWhy);
    dim(e.metar, cantReason('weather') || e.metarWhy);
    dim(e.applyTime, cantReason('time'));
    const failed = (sc.status && Array.isArray(sc.status.failed)) ? sc.status.failed : [];
    for (const [item, b] of Object.entries(e.fails)) {
      dim(b, cantReason('fail:' + item));
      const on = failed.includes(item);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.classList.toggle('insp-btn-on', on);
    }
    dim(e.place, cantReason('place'));
    dim(e.runway, cantReason('airport') || e.runwayWhy);
    dim(e.arm, blockedReason() || (state.waypoints && state.waypoints.length ? '' : t('simCtlNoRoute', 'Plan a route first.')));
    dim(e.reset, blockedReason());
  }

  // --- wiring --------------------------------------------------------------------------------
  // Every good poll of the simulator (io.js _simFetch): the pose, for the readout and the
  // armed changes; the bridge's own state every few seconds while the panel is open.
  window.simControlOnPose = function (d) {
    sc.pose = d;
    refreshMapButton();
    checkArmed();
    if (sc.els) {
      if (Date.now() - sc.statusAt > tn('simCtlStatusEveryS', 4) * 1000) refreshStatus();
      else updatePanel();
    }
  };
  // The connection came or went (io.js _simSetStatus / simStop).
  window.simControlOnConnection = function () {
    // Armed changes belong to this session with the simulator: a disconnect drops them.
    if (!connected()) { sc.status = null; sc.pose = null; sc.armed = []; renderArmed(); }
    sc.statusAt = 0;
    if (sc.els) refreshStatus();
    refreshMapButton();
  };
  // The way in: a button at the top of the map's edit column, above Quick layers, there only
  // while a simulator is connected and answering -- hidden, not dimmed, the rest of the time
  // (asked: "the instructor button can be above the layers buttons, hide when no sim, not
  // dimmed"). The plane button at the foot disconnects once connected, so the Simulator window
  // is no way in. Lit while the panel is open; a tap closes it again.
  const SLIDERS = '<path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/>'
    + '<circle cx="15" cy="7" r="2" fill="currentColor" fill-opacity=".18"/>'
    + '<circle cx="9" cy="12" r="2" fill="currentColor" fill-opacity=".18"/>'
    + '<circle cx="17" cy="17" r="2" fill="currentColor" fill-opacity=".18"/>';
  let mapBtn = null;
  function makeMapButton() {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'sim-ctl-map';
    const open = typeof MAP_ICON_OPEN === 'string' ? MAP_ICON_OPEN
      : '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
    b.innerHTML = open + SLIDERS + '</svg>';
    b.onclick = () => {
      if (state.selected && state.selected.type === 'sim') {
        state.selected = null;
        if (typeof showInspector === 'function') showInspector();
      } else {
        window.openSimControl();
      }
      refreshMapButton();
    };
    return b;
  }
  function refreshMapButton() {
    // Leaflet rebuilds the edit column when it changes corner (placeEditColumn): put the button
    // back whenever it is missing. It sits beside Quick layers, out of the column's flow (CSS),
    // so the column never moves; without a simulator it is not there at all.
    const col = document.querySelector('.edit-col-ctrl');
    if (!connected()) { if (mapBtn) mapBtn.remove(); return; }
    if (!col) return;
    if (!mapBtn) mapBtn = makeMapButton();
    if (col.firstElementChild !== mapBtn) col.insertBefore(mapBtn, col.firstElementChild);
    const open = !!(state.selected && state.selected.type === 'sim');
    mapBtn.classList.toggle('edit-col-on', open);
    mapBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
    const label = open ? t('simCtlMapClose', 'Instructor station open \u2014 tap to close')
                       : t('simCtlOpen', 'Instructor station');
    mapBtn.title = label;
    mapBtn.setAttribute('aria-label', label);
  }
  window.simControlRefreshMapButton = refreshMapButton;

  // "Put the sim aircraft here", for a spot on the chart: the point details (a long press on a
  // phone) and, mirrored, the right-click menu (asked: "how do i place a plane in a specific
  // location ? right click map menu ?"). Only while a simulator is connected. The aircraft keeps
  // its altitude, heading and speed -- moved, still flying as it was; one sitting on the ground
  // is put in the air at simPlaceGroundAltFt and simPlaceGroundKt instead.
  window.appendSimPlaceButton = function (body, pt) {
    if (!connected() || !pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'insp-btn';
    b.id = 'insp-sim-place';
    b.textContent = t('simCtlPlaceHere', 'Put the sim aircraft here');
    if (!sc.status || !sc.statusAt) refreshStatus();
    const why = sc.status ? flat(cantReason('place')) : '';
    if (typeof setButtonWhy === 'function') setButtonWhy(b, why || null);
    b.onclick = () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      const p = sc.pose || {};
      const flying = Number.isFinite(p.ias) && p.ias >= tn('simPlaceFlyingKt', 40);
      const altFt = flying && Number.isFinite(p.altitude) ? Math.round(p.altitude) : tn('simPlaceGroundAltFt', 3000);
      const kt = flying ? Math.round(p.ias) : tn('simPlaceGroundKt', 90);
      const hdgT = Number.isFinite(p.heading) ? tru(p.heading) : 0;
      send({ op: 'place', lat: pt.lat, lon: pt.lng, alt_ft: altFt, hdg_true: hdgT, kt },
        t('simCtlSentPlace', 'Aircraft moved') + ': ' + ltr(altFt + ' ft, ' + kt + ' kt'));
    };
    body.appendChild(b);
  };
  window.buildSimControlInspector = function (body, title) {
    build(body, title);
    // The panel closes without telling anyone (another selection, its ✕): the button follows.
    setTimeout(refreshMapButton, 0);
  };
  window.openSimControl = function () {
    state.selected = { type: 'sim' };
    if (typeof showInspector === 'function') showInspector();
  };
  // A connection resumed at boot happened before this file loaded.
  refreshMapButton();
  // For tests.
  window.__simControl = sc;
})();
