// Surface weather: what the air is doing at the ground, on a grid over the chart.
//
// Asked for: "a dew point layer, and weather at MSL ... now and forecast". The wind field
// draws the air the aeroplane flies through; the airfield wind, the windsock at each field.
// This layer draws the surface itself, one field at a time, chosen under its switch:
//   - dew point spread (T - Td), the default: how close the air is to fog and low cloud;
//   - dew point, and temperature, at 2 m;
//   - sea-level pressure, as isobars every 2 hPa with H / L at the centres;
//   - an estimated cloud base, (T - Td) x 400 ft above the ground -- the rule Route check uses.
// Each grid point gets a dot and its number: the colour is the warning, the number the value,
// so nothing depends on telling red from amber (or either from the chart under them).
//
// Source is Open-Meteo, as for the wind field, the airfield wind and density altitude: one
// batched request (comma-joined points) on switch-on, every hour of the next two days. The
// shared look-ahead slider then re-samples it -- dragging never touches the network -- which
// is the "now and forecast" in one control the pilot already knows.
(function () {
  'use strict';
  const NS = (window.NavAid = window.NavAid || {});

  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))
    ? null : Number(v));
  const tn = (k, d) => {
    if (typeof tune !== 'function') return d;
    // tune() answers 0 for a key it does not know: only a registered tunable overrides the
    // default here, so a missing one never zeroes the grid or the time tolerance.
    const defs = window.NavAid && NavAid.tuningDefaults;
    if (!defs || !Object.prototype.hasOwnProperty.call(defs, k)) return d;
    const v = tune(k);
    return v === undefined || v === null ? d : v;
  };
  // A label's px times the pilot's Display -> Map text size (mapTextPx), when the app has it.
  const mtp = (k, d) => {
    const v = tn(k, d);
    return typeof mapTextPx === 'function' && window.NavAid && NavAid.tuningDefaults
      && Object.prototype.hasOwnProperty.call(NavAid.tuningDefaults, k) ? mapTextPx(k) : v;
  };
  // The same scale for the room around a label (the gap above / below a station dot, the
  // spacing between stations): the slider and the zoom growth, 1 in a print.
  const textScale = () => (typeof mapTextFactor === 'function' ? mapTextFactor() : 1);
  const str = (k, d) => ((typeof S === 'object' && S && S[k]) || d);

  // What the layer shows, as a surface chart does: a point style at each grid point, and the
  // isobars under it on their own switch. Points: a met station plot (temperature above, dew
  // point below, the dot coloured by their spread), the spread alone, the cloud base, or none.
  const POINTS = ['station', 'spread', 'base', 'none'];
  const FIELDS = ['spread', 'dew', 'temp', 'msl', 'base'];     // the values valueAt() knows
  const POINTS_KEY = 'navaid.surfaceWxPoints';
  const ISOBARS_KEY = 'navaid.surfaceWxIsobars';
  const OLD_FIELD_KEY = 'navaid.surfaceWxField';                 // one field at a time (before)
  const lsRead = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsWrite = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } };
  function points() {
    const p = lsRead(POINTS_KEY);
    if (POINTS.includes(p)) return p;
    // A pilot who picked one field before keeps what it showed.
    const old = lsRead(OLD_FIELD_KEY);
    if (old === 'msl') return 'none';
    if (old === 'dew' || old === 'temp') return 'station';
    if (old === 'spread' || old === 'base') return old;
    return 'station';
  }
  function setPoints(v) { if (POINTS.includes(v)) lsWrite(POINTS_KEY, v); }
  function isobars() {
    const v = lsRead(ISOBARS_KEY);
    if (v === '1' || v === '0') return v === '1';
    return lsRead(OLD_FIELD_KEY) === 'msl';
  }
  function setIsobars(on) { lsWrite(ISOBARS_KEY, on ? '1' : '0'); }
  // The single value a point style colours by (and labels, for spread / base).
  const field = () => (points() === 'base' ? 'base' : 'spread');
  // The pilot's pressure unit (Settings -> Pressure unit), as the rest of the app reads it.
  const HPA_PER_IN = 33.8639;
  const pressureInches = () => typeof pressureUnit === 'function' && pressureUnit() === 'inHg';
  const pressureUnitText = () => (pressureInches() ? 'inHg' : 'hPa');
  // The spacing that shows the day's pattern: the chart standard (2 hPa / 0.05 inch) when the
  // pressure varies enough for three lines, finer on a flat day -- Israel often spans only 2-3 hPa,
  // which at 2 hPa is one line, easily off screen ("I don't see any isobars").
  function isobarStepHpa(lo, hi) {
    const steps = pressureInches() ? [0.05, 0.02, 0.01].map(x => x * HPA_PER_IN) : [2, 1, 0.5];
    for (const st of steps) if (Math.floor(hi / st) - Math.ceil(lo / st) + 1 >= tn('swxIsobarMinLines', 3)) return st;
    return steps[steps.length - 1];
  }
  // The spacing in use at an hour, in the pilot's unit (for the legend): '2 hPa', '0.02″'.
  function isobarStepText(hi) {
    if (!store || hi < 0) return '';
    let lo = Infinity, mx = -Infinity;
    for (let k = 0; k < store.grid.pts.length; k++) { const v = valueAt(k, hi, 'msl'); if (v !== null) { lo = Math.min(lo, v); mx = Math.max(mx, v); } }
    if (!Number.isFinite(lo)) return '';
    const st = isobarStepHpa(lo, mx);
    return pressureInches() ? (st / HPA_PER_IN).toFixed(2) + '\u2033' : (st >= 1 ? String(Math.round(st)) : st.toFixed(1)) + ' hPa';
  }
  function isobarStep() { return isobarStepText(hourIndex(lookaheadHours())); }

  // --- the grid -----------------------------------------------------------------
  // Over Israel and its approaches, the area the Israeli charts cover. A fixed grid, not the
  // view: one request serves every pan and zoom, and the isobars need neighbours to draw.
  function gridPoints() {
    const s = tn('swxGridSouth', 29.4), n = tn('swxGridNorth', 33.4);
    const w = tn('swxGridWest', 34.2), e = tn('swxGridEast', 35.9);
    const step = Math.max(0.1, tn('swxGridStepDeg', 0.25));
    const lats = [], lngs = [];
    for (let la = s; la <= n + 1e-9; la += step) lats.push(+la.toFixed(3));
    for (let lo = w; lo <= e + 1e-9; lo += step) lngs.push(+lo.toFixed(3));
    const pts = [];
    for (let i = 0; i < lats.length; i++) for (let j = 0; j < lngs.length; j++) pts.push({ lat: lats[i], lng: lngs[j], i, j });
    return { lats, lngs, pts };
  }

  let store = null;          // { at, times: [ms], grid, t: [[..]], td: [[..]], p: [[..]] } per point
  let inflight = null;
  const ttlMs = () => tn('swxCacheMin', 60) * 60e3;

  async function fetchGrid(opts) {
    const o = opts || {};
    if (store && !o.force && Date.now() - store.at < ttlMs()) return store;
    if (inflight) return inflight;
    const grid = gridPoints();
    const url = 'https://api.open-meteo.com/v1/forecast'
      + '?latitude=' + grid.pts.map(p => p.lat).join(',')
      + '&longitude=' + grid.pts.map(p => p.lng).join(',')
      + '&hourly=temperature_2m,dew_point_2m,pressure_msl'
      + '&timezone=UTC&forecast_days=' + tn('swxForecastDays', 2);
    const doFetch = o.fetch || window.fetch.bind(window);
    inflight = (async () => {
      try {
        const r = await doFetch(url);
        if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
        const j = await r.json();
        const locs = Array.isArray(j) ? j : [j];
        const h0 = locs[0] && locs[0].hourly;
        const times = (h0 && h0.time) || [];
        if (!times.length || locs.length < grid.pts.length) throw new Error('no grid data');
        const ms = times.map(t => Date.parse(String(t).length <= 16 ? t + ':00Z' : t));
        // The model's own ground height at each point (metres): a cloud base above the ground
        // there plus this is the base above sea level.
        const t = [], td = [], p = [], elev = [];
        for (let k = 0; k < grid.pts.length; k++) {
          const h = (locs[k] && locs[k].hourly) || {};
          t.push((h.temperature_2m || []).map(num));
          td.push((h.dew_point_2m || []).map(num));
          p.push((h.pressure_msl || []).map(num));
          elev.push(num(locs[k] && locs[k].elevation));
        }
        store = { at: Date.now(), times: ms, grid, t, td, p, elev };
        return store;
      } catch (e) {
        return null;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  function hourIndex(hoursAhead, nowMs) {
    if (!store || !store.times.length) return -1;
    const want = (Number.isFinite(nowMs) ? nowMs : Date.now()) + (Number(hoursAhead) || 0) * 3600e3;
    let best = -1, gap = Infinity;
    for (let i = 0; i < store.times.length; i++) {
      const g = Math.abs(store.times[i] - want);
      if (g < gap) { best = i; gap = g; }
    }
    return gap > tn('swxSampleToleranceMin', 90) * 60e3 ? -1 : best;
  }
  // The value of one field at one grid point and hour (null when the model has none).
  function valueAt(k, hi, f) {
    if (!store || hi < 0) return null;
    const t = store.t[k] && store.t[k][hi], td = store.td[k] && store.td[k][hi];
    const p = store.p[k] && store.p[k][hi];
    switch (f) {
      case 'temp': return Number.isFinite(t) ? t : null;
      case 'dew': return Number.isFinite(td) ? td : null;
      case 'msl': return Number.isFinite(p) ? p : null;
      case 'spread': return Number.isFinite(t) && Number.isFinite(td) ? Math.max(0, t - td) : null;
      case 'base': return Number.isFinite(t) && Number.isFinite(td) ? Math.max(0, t - td) * tn('swxBaseFtPerC', 400) : null;
      default: return null;
    }
  }
  // Everything at the grid point nearest a place: for the inspector's "Surface" row.
  function sampleNear(lat, lng, hoursAhead, nowMs) {
    if (!store) return null;
    const hi = hourIndex(hoursAhead, nowMs);
    if (hi < 0) return null;
    const g = store.grid;
    const step = Math.max(0.1, tn('swxGridStepDeg', 0.25));
    if (lat < g.lats[0] - step || lat > g.lats[g.lats.length - 1] + step
      || lng < g.lngs[0] - step || lng > g.lngs[g.lngs.length - 1] + step) return null;
    let best = -1, bd = Infinity;
    for (let k = 0; k < g.pts.length; k++) {
      const d = (g.pts[k].lat - lat) ** 2 + (g.pts[k].lng - lng) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    const t = valueAt(best, hi, 'temp'), td = valueAt(best, hi, 'dew'), p = valueAt(best, hi, 'msl');
    if (t === null && td === null && p === null) return null;
    const base = valueAt(best, hi, 'base');
    const em = store.elev ? store.elev[best] : null;
    const elevFt = Number.isFinite(em) ? em * 3.28084 : null;
    return { t, td, spread: valueAt(best, hi, 'spread'), p, base, elevFt,
      baseAmsl: base !== null && elevFt !== null ? base + elevFt : null, at: store.times[hi] };
  }

  // --- how each field reads ---------------------------------------------------------
  // Warning colours only where there is something to warn about; everything else one quiet
  // ink, so the chart under the layer still reads.
  const WARN = () => tn('swxWarnColor', '#c62828');
  // Amber text must read on its white halo: #e07b00 was 3.0:1, this is 5.0:1 (WCAG AA).
  const CAUTION = () => tn('swxCautionColor', '#b45309');
  const QUIET = () => tn('swxQuietColor', '#1f4e79');
  function colorFor(f, v) {
    if (v === null) return null;
    if (f === 'spread') return v <= tn('swxSpreadWarnC', 2) ? WARN() : v <= tn('swxSpreadCautionC', 4) ? CAUTION() : QUIET();
    if (f === 'base') return v <= tn('swxBaseWarnFt', 1000) ? WARN() : v <= tn('swxBaseCautionFt', 2000) ? CAUTION() : QUIET();
    if (f === 'temp') return tn('swxTempColor', '#9a3d00');
    return QUIET();
  }
  function label(f, v) {
    if (v === null) return '';
    if (f === 'base') return v >= 10000 ? '10k+' : (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v / 100) * 100));
    if (f === 'msl') return String(Math.round(v));
    return String(Math.round(v)) + '°';
  }
  function unitText(f) {
    if (f === 'msl') return pressureUnitText();
    if (f === 'base') return str('swxBaseUnit', 'ft above ground');
    return '°C';
  }

  function lookaheadHours() {
    const el = document.getElementById('surface-wx-time');
    return el ? (parseInt(el.value, 10) || 0) : 0;
  }

  // --- drawing ------------------------------------------------------------------------
  function haloText(ctx, txt, x, y, color) {
    ctx.lineWidth = tn('swxLabelHaloPx', 3);
    ctx.strokeStyle = tn('overlayLabelHaloColor', '#ffffff');
    ctx.strokeText(txt, x, y);
    ctx.fillStyle = color;
    ctx.fillText(txt, x, y);
  }
  // A point is drawn only when it is far enough from the last one drawn in its row and column,
  // so a zoomed-out map shows every 2nd or 4th point rather than a smear of numbers.
  function strideFor(pxPerStep) {
    const min = tn('swxMinSpacingPx', 46) * textScale();
    let s = 1;
    while (pxPerStep * s < min && s < 16) s *= 2;
    return s;
  }
  function drawPoints(ctx, f, hi, station) {
    const g = store.grid;
    if (g.lats.length < 2 || g.lngs.length < 2) return;
    const a = proj({ lat: g.lats[0], lng: g.lngs[0] }), b = proj({ lat: g.lats[0], lng: g.lngs[1] });
    // A station plot is two lines tall: it needs more room between points than one number.
    const stride = strideFor(Math.hypot(b.x - a.x, b.y - a.y) * (station ? tn('swxStationSpacingFactor', 0.8) : 1));
    const r = tn('swxDotRadiusPx', 4.5);
    const w = ctx.canvas.width / (window.devicePixelRatio || 1), h = ctx.canvas.height / (window.devicePixelRatio || 1);
    ctx.font = 'bold ' + mtp('swxLabelFontPx', 12) + 'px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let k = 0; k < g.pts.length; k++) {
      const pt = g.pts[k];
      if (pt.i % stride || pt.j % stride) continue;
      const v = valueAt(k, hi, f);
      if (v === null) continue;
      const p = proj(pt);
      if (p.x < -20 || p.y < -20 || p.x > w + 20 || p.y > h + 20) continue;
      const c = colorFor(f, v);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.lineWidth = tn('swxDotRingWidthPx', 1.5);
      ctx.strokeStyle = tn('overlayLabelHaloColor', '#ffffff');
      ctx.stroke();
      if (station) {
        // The met convention: temperature above-left of the station, dew point below-left; the
        // dot between them already says how close they are. The dew point takes the dot's colour,
        // so a red pair reads as "fog" without looking at the dot.
        const t = valueAt(k, hi, 'temp'), td = valueAt(k, hi, 'dew');
        const gap = tn('swxStationGapPx', 8) * textScale();
        if (t !== null) haloText(ctx, String(Math.round(t)), p.x + r + 3, p.y - gap, tn('swxTempColor', '#9a3d00'));
        if (td !== null) haloText(ctx, String(Math.round(td)), p.x + r + 3, p.y + gap, c);
      } else {
        haloText(ctx, label(f, v), p.x + r + 3, p.y, c);
      }
    }
  }
  // Isobars by marching squares over the grid, every 2 hPa, each line labelled once in view;
  // H / L where a point is the highest / lowest of its eight neighbours.
  function drawIsobars(ctx, hi) {
    const g = store.grid, R = g.lats.length, C = g.lngs.length;
    const P = (i, j) => valueAt(i * C + j, hi, 'msl');
    let lo = Infinity, hiP = -Infinity;
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { const v = P(i, j); if (v !== null) { lo = Math.min(lo, v); hiP = Math.max(hiP, v); } }
    if (!Number.isFinite(lo)) return;
    // In the pilot's pressure unit (Settings): every 2 hPa, or every 0.05 inch, labelled as it is
    // written on the altimeter -- 1013, or 29.92.
    const inch = pressureInches();
    const step = isobarStepHpa(lo, hiP);
    const color = tn('swxIsobarColor', '#5b2a86');
    const w = ctx.canvas.width / (window.devicePixelRatio || 1), h = ctx.canvas.height / (window.devicePixelRatio || 1);
    const pt = (i, j) => proj({ lat: g.lats[i], lng: g.lngs[j] });
    const lerp = (a, b, va, vb, L) => { const t = (L - va) / ((vb - va) || 1e-9); return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; };
    ctx.lineCap = 'round';
    ctx.font = 'bold ' + mtp('swxLabelFontPx', 12) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let L = Math.ceil(lo / step) * step; L <= hiP; L += step) {
      const segs = [];
      for (let i = 0; i < R - 1; i++) for (let j = 0; j < C - 1; j++) {
        const v = [P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)];
        if (v.some(x => x === null)) continue;
        const c = [pt(i, j), pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j)];
        const cross = [];
        for (let e = 0; e < 4; e++) {
          const a = v[e], b = v[(e + 1) % 4];
          if ((a < L) !== (b < L)) cross.push(lerp(c[e], c[(e + 1) % 4], a, b, L));
        }
        if (cross.length === 2) segs.push(cross);
        else if (cross.length === 4) { segs.push([cross[0], cross[1]]); segs.push([cross[2], cross[3]]); }
      }
      if (!segs.length) continue;
      for (const pass of [0, 1]) {
        ctx.beginPath();
        for (const [a, b] of segs) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
        ctx.strokeStyle = pass ? color : tn('overlayLabelHaloColor', '#ffffff');
        ctx.lineWidth = pass ? tn('swxIsobarWidthPx', 1.6) : tn('swxIsobarWidthPx', 1.6) + 2.5;
        ctx.stroke();
      }
      // One label per line, on the segment nearest the middle of the screen.
      let best = null, bd = Infinity;
      for (const [a, b] of segs) {
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (m.x < 30 || m.y < 30 || m.x > w - 30 || m.y > h - 30) continue;
        const d = (m.x - w / 2) ** 2 + (m.y - h / 2) ** 2;
        if (d < bd) { bd = d; best = m; }
      }
      if (best) haloText(ctx, inch ? (L / HPA_PER_IN).toFixed(2) : (step < 1 ? L.toFixed(1) : String(Math.round(L))), best.x, best.y, color);
    }
    // Centres: H / L only where the pressure really peaks. A point counts when it is the
    // highest (lowest) within two grid steps every way -- about 60 km -- and stands out from
    // the ring around it by swxCentreMinHpa. Tested on the 3x3 neighbours alone, a nearly
    // flat day put an H on every small bump (three in one view, live).
    ctx.font = 'bold ' + mtp('swxCentreFontPx', 18) + 'px sans-serif';
    for (const c of pressureCentres(hi)) {
      const p = pt(c.i, c.j);
      if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) continue;
      haloText(ctx, c.high ? 'H' : 'L', p.x, p.y, c.high ? tn('swxHighColor', '#1f4e79') : tn('swxLowColor', '#c62828'));
    }
  }
  // The real highs and lows of the pressure field at an hour: [{ i, j, high, p }].
  function pressureCentres(hi) {
    if (!store) return [];
    const g = store.grid, R = g.lats.length, C = g.lngs.length;
    const P = (i, j) => valueAt(i * C + j, hi, 'msl');
    const rad = tn('swxCentreRadiusSteps', 2), min = tn('swxCentreMinHpa', 1.5);
    const out = [];
    for (let i = rad; i < R - rad; i++) for (let j = rad; j < C - rad; j++) {
      const v = P(i, j);
      if (v === null) continue;
      let isHi = true, isLo = true, ring = 0, n = 0, ok = true;
      for (let di = -rad; di <= rad && ok; di++) for (let dj = -rad; dj <= rad; dj++) {
        if (!di && !dj) continue;
        const q = P(i + di, j + dj);
        if (q === null) { ok = false; break; }
        if (q >= v) isHi = false;
        if (q <= v) isLo = false;
        if (Math.max(Math.abs(di), Math.abs(dj)) === rad) { ring += q; n++; }
      }
      if (!ok || (!isHi && !isLo) || !n) continue;
      if (Math.abs(v - ring / n) < min) continue;           // a bump, not a centre
      out.push({ i, j, high: isHi, p: v });
    }
    return out;
  }

  // A forecast older than its cache life is fetched again the next time the layer draws, so a
  // map left open for a day does not run off the end of the 48 hours it was given and go blank.
  let refreshing = false, lastTry = 0;
  function refreshIfStale() {
    if (!store || refreshing || Date.now() - store.at < ttlMs()) return;
    // Offline the refetch fails and the forecast stays old: one attempt per few minutes, not one
    // per redraw (every pan draws).
    if (Date.now() - lastTry < tn('swxRetryMin', 5) * 60e3) return;
    lastTry = Date.now();
    refreshing = true;
    // The old forecast stays on the map while the new one loads; offline, it simply stays.
    fetchGrid({ force: true }).then(() => {
      refreshing = false;
      if (typeof draw === 'function') draw();
      if (typeof window.refreshSurfaceWxRows === 'function') window.refreshSurfaceWxRows(true);
    });
  }
  function drawSurfaceWx() {
    if (!window.showSurfaceWx || !store) return;
    refreshIfStale();
    if (typeof octx === 'undefined' || !octx || typeof proj !== 'function') return;
    const zoom = (typeof map !== 'undefined' && map.getZoom) ? map.getZoom() : 99;
    if (zoom < tn('swxMinZoom', 7)) return;
    const hi = hourIndex(lookaheadHours());
    if (hi < 0) return;
    const pts = points();
    octx.save();
    if (isobars()) drawIsobars(octx, hi);            // under the points
    if (pts !== 'none') drawPoints(octx, field(), hi, pts === 'station');
    octx.restore();
  }

  // The hour the map shows, in words: "T / Td + isobars · +3 h · 15:00Z".
  function caption() {
    if (!store) return '';
    const hrs = lookaheadHours();
    const hi = hourIndex(hrs);
    if (hi < 0) return '';
    const pts = points();
    const names = { station: str('swxCapStation', 'T / Td'), spread: str('swxFieldSpread', 'Dew point spread'),
      base: str('swxFieldBase', 'Cloud base (estimate)') };
    const parts = [];
    if (pts !== 'none') parts.push(names[pts] + (pts === 'base' ? ' (' + unitText('base') + ')' : ' (°C)'));
    if (isobars()) parts.push(str('swxCapIsobars', 'isobars') + ' (' + pressureUnitText() + ')');
    if (!parts.length) return '';
    const t = new Date(store.times[hi]);
    const z = String(t.getUTCHours()).padStart(2, '0') + ':00Z';
    const when = hrs ? '+' + hrs + ' h · ' + z : str('swxNow', 'now') + ' · ' + z;
    // Each part isolated: in Hebrew "°C" and "16:00Z" keep their own order inside the line.
    return parts.map(x => '\u2068' + x + '\u2069').join(' + ') + ' · \u2068' + when + '\u2069';
  }

  async function enable(opts) {
    const got = await fetchGrid(opts);
    if (typeof draw === 'function') draw();
    return !!got;
  }
  function clear() { store = null; }

  NS.surfaceWx = {
    POINTS, FIELDS, points, setPoints, isobars, setIsobars, isobarStep, field, gridPoints, fetchGrid, hourIndex, valueAt, sampleNear,
    colorFor, label, caption, lookaheadHours, enable, clear, pressureCentres, _store: () => store,
  };
  window.drawSurfaceWx = drawSurfaceWx;
}());
