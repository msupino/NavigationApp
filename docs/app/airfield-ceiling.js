// Airfield cloud ceiling + a plain-language VFR look.
//
// The surface-wind layer draws what the windsock will do on arrival; this draws the other
// number that decides a VFR arrival: how low the cloud is, and whether that still allows
// CVFR. For each airfield it resolves a ceiling two ways -- the lowest BKN/OVC base from a
// real METAR at the five fields that publish one (labelled "reported"), and an Open-Meteo
// forecast estimate everywhere else (labelled "estimated", every time) -- then reads it
// against the CVFR rule the route check already encodes: 1,000 ft of clearance under a lid.
//
// The estimate is the SAME helper the route-check cloud-base finding uses
// (routeCheckCloudBaseAglFt + ROUTE_CHECK_CEILING_COVER_PCT), so a field's dot cannot
// disagree with the route's own cloud finding. One batched request covers every field, and
// the shared look-ahead slider re-samples what was fetched without touching the network.
//
// This is WEATHER suitability only. Whether a field is actually open is its published hours
// and its NOTAMs -- both already in the app, and deliberately not folded in here: "the
// weather is below CVFR minima" and "the field is closed" are different claims.
(function () {
  'use strict';
  const NS = (window.NavAid = window.NavAid || {});

  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))
    ? null : Number(v));
  const tn = (k, d) => {
    if (typeof tune !== 'function') return d;
    const v = tune(k);
    return v === undefined || v === null ? d : v;
  };
  const fieldKey = (af) => (af && (af.name || af.en || (af.lat + ',' + af.lng))) || '';

  // --- cover threshold --------------------------------------------------------
  // A ceiling is a LID: BKN or OVC. Few and scattered are not. The estimate has only a low-
  // cloud-cover percentage, so the same percentage the route check calls a ceiling is the
  // one used here, so the two never split on what counts as a lid.
  function ceilingCoverPct() {
    return tn('afCeilingCoverPct',
      (typeof ROUTE_CHECK_CEILING_COVER_PCT === 'number') ? ROUTE_CHECK_CEILING_COVER_PCT : 62);
  }

  // Does this field sit in a control zone? CTR fields carry a stricter cloud rule (below). The
  // list is the app's own CTR boundary data (data/ctr-boundaries.json), keyed by ICAO; never a
  // second copy here. Not yet loaded: kick the load and answer "no CTR" for now -- the redraw
  // that the load schedules re-runs the look with the real answer.
  function fieldHasCtr(af) {
    const icao = String((af && af.name) || '').toUpperCase();
    if (typeof ctrBoundaries === 'object' && ctrBoundaries) return !!ctrBoundaries[icao];
    if (typeof loadCtrBoundaries === 'function') loadCtrBoundaries();
    return false;
  }

  // --- the VFR look -----------------------------------------------------------
  // From a resolved ceiling to one of four words. No cloud lid (cover below BKN) is fine for
  // VFR whatever the base; a lid is judged against the rule that applies to the field, in
  // tunable bands. Nothing resolved is "nodata", never a false green.
  //
  // Inside a CONTROL ZONE the AIP is stricter and citable: ENR 1.2 1.2 bars a VFR take-off,
  // landing or circuit at a CTR aerodrome when the ceiling is below 1,500 ft (or ground
  // visibility below 5 km). So a CTR field reads "below" under 1,500 ft, with a thin marginal
  // band just above it. Outside a CTR the general CVFR rule stands: 1,000 ft of clearance under
  // the lid, "likely OK" from 1,500 ft.
  function look(res, af) {
    if (!res) return 'nodata';
    if (res.noCeiling) return 'ok';
    const c = num(res.ceilingFtAgl);
    if (c === null) return 'nodata';
    if (fieldHasCtr(af)) {
      if (c < tn('afCeilingCtrBelowFtAgl', 1500)) return 'below';
      if (c < tn('afCeilingCtrMarginFtAgl', 1700)) return 'marginal';
      return 'ok';
    }
    if (c >= tn('afCeilingOkFtAgl', 1500)) return 'ok';
    if (c >= tn('afCeilingMarginFtAgl', 1000)) return 'marginal';
    return 'below';
  }

  // --- fetch (one batched request for every field) ----------------------------
  const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
  let store = null;          // { times:[ms], keys:[], temp:[[]], dew:[[]], cover:[[]] }
  let inflight = null;

  function dedupe(afs) {
    const keys = [], use = [];
    for (const af of (afs || [])) {
      if (!af || !Number.isFinite(af.lat) || !Number.isFinite(af.lng)) continue;
      const k = fieldKey(af);
      if (keys.indexOf(k) >= 0) continue;
      keys.push(k); use.push(af);
    }
    return { keys, use };
  }

  function fetchCeilings(afs, opts) {
    if (inflight) return inflight;
    const o = opts || {};
    const doFetch = o.fetch || (typeof fetch === 'function' ? fetch : null);
    const { keys, use } = dedupe(afs);
    if (!doFetch || !use.length) return Promise.resolve(null);
    const lat = use.map(a => a.lat.toFixed(3)).join(',');
    const lng = use.map(a => a.lng.toFixed(3)).join(',');
    const url = OPEN_METEO + '?latitude=' + lat + '&longitude=' + lng
      + '&hourly=temperature_2m,dew_point_2m,cloud_cover_low&timezone=UTC&forecast_days=2';
    inflight = (async () => {
      try {
        const r = await doFetch(url);
        if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
        const j = await r.json();
        const locs = Array.isArray(j) ? j : [j];
        const h0 = locs[0] && locs[0].hourly;
        const times = (h0 && h0.time) || [];
        if (!times.length) throw new Error('no hourly data');
        const ms = times.map(t => Date.parse(String(t).length <= 16 ? t + ':00Z' : t));
        const temp = [], dew = [], cover = [];
        for (let i = 0; i < use.length; i++) {
          const h = (locs[i] && locs[i].hourly) || {};
          temp.push((h.temperature_2m || []).map(num));
          dew.push((h.dew_point_2m || []).map(num));
          cover.push((h.cloud_cover_low || []).map(num));
        }
        store = { at: Date.now(), times: ms, keys, temp, dew, cover };
        return store;
      } catch (e) {
        return null;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  // --- observed ceiling (the five METAR fields) -------------------------------
  // The lowest BKN/OVC base from the field's own report, while that report is current. A
  // measurement beats a model, and says so: the inspector and the dot both key off `observed`.
  let obs = null;            // ICAO -> { ceilingFtAgl|null, noCeiling, at }
  async function loadObserved(opts) {
    const o = opts || {};
    const load = o.loadWxFile || (typeof loadWxFile === 'function' ? loadWxFile : null);
    if (!load) { obs = obs || {}; return obs; }
    try {
      const file = await load();
      const out = {};
      for (const icao of Object.keys((file && file.stations) || {})) {
        const m = file.stations[icao] && file.stations[icao].metar;
        if (!m || !Array.isArray(m.clouds)) continue;
        const ceil = (typeof routeCheckCeilingFt === 'function') ? routeCheckCeilingFt(m.clouds) : null;
        const at = (typeof wxIssuedAt === 'function') ? wxIssuedAt(m) : null;
        out[icao.toUpperCase()] = {
          ceilingFtAgl: Number.isFinite(ceil) ? ceil : null,
          noCeiling: !Number.isFinite(ceil),       // a report with no BKN/OVC layer = no lid
          at,
        };
      }
      obs = out;
    } catch (e) { obs = obs || {}; }
    return obs;
  }
  function observedFor(af) {
    const icao = String((af && af.name) || '').toUpperCase();
    const o = obs && obs[icao];
    if (!o) return null;
    const maxAge = tn('afCeilingObsMaxAgeMin', 0) || tn('wxStaleAfterMin', 75);
    if (o.at !== null && o.at !== undefined && Date.now() - o.at > maxAge * 60e3) return null;
    return o;
  }

  // --- sampling by look-ahead -------------------------------------------------
  function sampleAt(idx, hoursAhead, nowMs) {
    if (!store || !store.times.length) return null;
    const want = (Number.isFinite(nowMs) ? nowMs : Date.now()) + (Number(hoursAhead) || 0) * 3600e3;
    let best = -1, bestGap = Infinity;
    for (let i = 0; i < store.times.length; i++) {
      const gap = Math.abs(store.times[i] - want);
      if (gap < bestGap) { best = i; bestGap = gap; }
    }
    if (best < 0 || bestGap > tn('afCeilingSampleToleranceMin', 90) * 60e3) return null;
    const t = store.temp[idx] && store.temp[idx][best];
    const d = store.dew[idx] && store.dew[idx][best];
    const c = store.cover[idx] && store.cover[idx][best];
    if (!Number.isFinite(t) || !Number.isFinite(d)) return null;
    return { t: store.times[best], tempC: t, dewC: d, coverPct: Number.isFinite(c) ? c : null };
  }

  // The estimate: a cloud BASE from the temperature/dew-point spread (the route check's own
  // helper), counted as a ceiling only when the low cloud is broken or worse. Below that it is
  // not a lid -- VFR has a way through -- so there is no ceiling to judge.
  function estimateFrom(s) {
    if (!s) return null;
    const baseAgl = (typeof routeCheckCloudBaseAglFt === 'function')
      ? routeCheckCloudBaseAglFt(s.tempC, s.dewC) : null;
    const isLid = Number.isFinite(s.coverPct) && s.coverPct >= ceilingCoverPct();
    return {
      estimated: true, observed: false,
      coverPct: Number.isFinite(s.coverPct) ? Math.round(s.coverPct) : null,
      noCeiling: !isLid,
      ceilingFtAgl: isLid && Number.isFinite(baseAgl) ? baseAgl : null,
      t: s.t,
    };
  }

  // What to show for one field at one look-ahead: its own report at live when current, the
  // estimate otherwise. The resolved object is what `look`, the dot and the inspector all read.
  function resolvedFor(af, hoursAhead, nowMs) {
    const hrs = Number(hoursAhead) || 0;
    if (hrs === 0) {
      const o = observedFor(af);
      if (o) return { observed: true, estimated: false, noCeiling: !!o.noCeiling, ceilingFtAgl: o.ceilingFtAgl, t: o.at };
    }
    const i = store ? store.keys.indexOf(fieldKey(af)) : -1;
    if (i < 0) return null;
    return estimateFrom(sampleAt(i, hrs, nowMs));
  }

  function lookaheadHours() {
    const el = document.getElementById('airfield-ceiling-time');
    return el ? (parseInt(el.value, 10) || 0) : 0;
  }

  // --- rendering --------------------------------------------------------------
  // A small disc at each field, green/amber/red for the three looks (grey ring for no data),
  // on the overlay canvas through the same proj() as the airfield triangles.
  const DOT_COLORS = {
    ok: () => tn('afCeilingDotOk', '#2e9b4f'),
    marginal: () => tn('afCeilingDotMarginal', '#d9951f'),
    below: () => tn('afCeilingDotBelow', '#cc3b36'),
    nodata: () => tn('afCeilingDotNoData', '#8a8a8a'),
  };
  function drawAirfieldCeiling() {
    if (!window.showAirfieldCeiling) return;
    if (typeof airfields === 'undefined' || !airfields || !airfields.length) return;
    if (typeof octx === 'undefined' || !octx || typeof proj !== 'function') return;
    const zoom = (typeof map !== 'undefined' && map.getZoom) ? map.getZoom() : 99;
    if (zoom < tn('afCeilingMinZoom', 8)) return;
    const hrs = lookaheadHours();
    const r = tn('afCeilingDotRadiusPx', 4);
    const off = tn('afCeilingDotOffsetPx', 11);     // beside the triangle, clear of the wind barb
    octx.save();
    for (const af of airfields) {
      const res = resolvedFor(af, hrs);
      const kind = look(res, af);
      const p = proj(af);
      const x = p.x - off, y = p.y - off;
      octx.beginPath();
      octx.arc(x, y, r + 1.4, 0, Math.PI * 2);        // halo, like every symbol on this chart
      octx.fillStyle = tn('overlayLabelHaloColor', '#ffffff');
      octx.fill();
      octx.beginPath();
      octx.arc(x, y, r, 0, Math.PI * 2);
      if (kind === 'nodata') {
        octx.fillStyle = tn('overlayLabelHaloColor', '#ffffff');
        octx.fill();
        octx.lineWidth = tn('afCeilingDotRingWidthPx', 1.4); octx.strokeStyle = DOT_COLORS.nodata();
        octx.stroke();
      } else {
        octx.fillStyle = DOT_COLORS[kind]();
        octx.fill();
      }
    }
    octx.restore();
  }

  async function enable(opts) {
    const list = (typeof airfields !== 'undefined' && airfields) || [];
    if (typeof loadCtrBoundaries === 'function') loadCtrBoundaries();   // for the stricter CTR rule
    const [got] = await Promise.all([fetchCeilings(list, opts), loadObserved(opts)]);
    if (typeof draw === 'function') draw();
    return !!got;
  }
  function clear() { store = null; obs = null; }

  // --- inspector row ----------------------------------------------------------
  // The airfield inspector's Ceiling row. It lives here, in the deferred layer file, not in the
  // boot bundle: by the time a field can be tapped the second loader phase has run. interact.js
  // keeps only a one-line hook. Figure - reported/estimated - the rule that applies (CTR or
  // CVFR) - the coloured VFR look. Fills the store on demand if the layer was never switched on.
  function appendInspectorRow(body, af) {
    if (!af) return;
    if (typeof tune === 'function' && tune('featureAirfieldCeiling') === false) return;
    const row = document.createElement('div');
    row.className = 'row airfield-ceiling-row';
    const lbl = document.createElement('label');
    lbl.textContent = S.afCeilingRow || 'Ceiling';
    const val = document.createElement('span');
    val.className = 'val airfield-ceiling-val';
    // The page's direction, not a forced LTR: in Hebrew a forced-LTR row read its phrases
    // backwards and took the CTR rule -- a Hebrew sentence that opens with "CTR:" -- for an
    // English one, scattering its parentheses across the lines (reported from a phone). Each
    // phrase is an isolate in that same direction; the Latin runs inside order themselves.
    const pageDir = getComputedStyle(document.documentElement).direction === 'rtl' ? 'rtl' : 'ltr';
    row.appendChild(lbl);
    row.appendChild(val);
    body.appendChild(row);
    // Below the VFR minimum: said at the TOP of the card as well, as the hours banner does. A
    // pilot opening Herzliya on a phone saw its runways and a satellite photo first, and the red
    // verdict only on the third line of a row further down (reported: "there should be a
    // significant indicator that the field is probably closed").
    const banner = document.createElement('div');
    banner.className = 'af-closed-banner af-closed-wx';
    banner.setAttribute('role', 'status');
    banner.hidden = true;
    // Under the line for a field a NOTAM closes, which comes first.
    const shut = body.querySelector('.af-closed-notam');
    body.insertBefore(banner, shut ? shut.nextSibling : body.firstChild);

    const fmtFt = (n) => Math.round(n / 100) * 100;
    const lookColor = (k) => (typeof tune === 'function' ? tune({
      ok: 'afCeilingDotOk', marginal: 'afCeilingDotMarginal', below: 'afCeilingDotBelow',
    }[k]) : null);
    const lookWord = (k) => ({
      ok: S.afCeilingLookOk || 'VFR look: likely OK',
      marginal: S.afCeilingLookMarginal || 'VFR look: marginal',
      below: S.afCeilingLookBelow || 'VFR look: below CVFR minima',
    }[k] || '');

    const render = () => {
      val.textContent = '';
      banner.hidden = true;
      // The inspector can outlive its airfield (switched away while the fetch was out); a stale
      // async render just writes to a row no longer in the document -- guarded here, harmless.
      if (!row.isConnected) return;
      const res = resolvedFor(af, lookaheadHours());
      const kind = look(res, af);
      const inCtr = fieldHasCtr(af);
      const add = (text, cls) => {
        const bdi = document.createElement('bdi');
        bdi.dir = pageDir;
        if (cls) bdi.className = cls;
        bdi.textContent = text;
        val.appendChild(bdi);
      };
      const sep = () => val.appendChild(document.createTextNode(' · '));
      if (kind === 'nodata') { add(S.afCeilingNoData || 'no data'); return; }
      const src = res.observed ? (S.afCeilingReported || 'reported') : (S.afCeilingEstimated || 'estimated');
      if (res.noCeiling) {
        add(S.afCeilingNoLid || 'No cloud ceiling');
        sep(); add('(' + src + ')');
      } else {
        add('~' + fmtFt(res.ceilingFtAgl).toLocaleString('en-US') + ' ft ' + (S.afCeilingAgl || 'AGL'));
        sep(); add('(' + src + ')');
        sep(); add(inCtr ? (S.afCeilingRuleCtr || 'CTR: VFR needs a 1,500 ft ceiling (AIP ENR 1.2)')
          : (S.afCeilingRule || 'CVFR: 1,000 ft below cloud'));
      }
      sep();
      const el = document.createElement('bdi');
      el.dir = pageDir;
      el.textContent = lookWord(kind);
      const col = lookColor(kind);
      if (col) { el.style.color = col; el.style.fontWeight = '600'; }
      val.appendChild(el);
      if (kind === 'below' && !res.noCeiling && typeof S.afClosedWxBanner === 'function') {
        banner.textContent = S.afClosedWxBanner(fmtFt(res.ceilingFtAgl).toLocaleString('en-US'), src, inCtr);
        banner.hidden = false;
      }
    };

    render();
    // No store yet (layer off): one batched fetch fills it, then re-render -- without turning the
    // dots on. Forecast in but reports not (never enabled this session): load just those; never
    // re-fetch what is cached, which would clobber a report with a failed refresh.
    if (!store) {
      Promise.resolve(enable()).then(render).catch(() => render());
    } else if (!obs) {
      Promise.resolve(loadObserved()).then(render).catch(() => { /* keep estimate */ });
    }
  }

  // --- flight-plan finding ----------------------------------------------------
  // From route airfields (each {label, af, whenMs}) to the amber flight-plan caption: the fields
  // whose ceiling may be below (or marginal for) CVFR minima at the time they are reached. Lives
  // here with the rest of the ceiling logic and strings; io.js keeps only the wiring (which
  // waypoints, their labels and times) and sets the element.
  function fplFindingText(entries) {
    if (typeof tune === 'function' && tune('featureAirfieldCeiling') === false) return '';
    const parts = [], seen = new Set();
    for (const e of (entries || [])) {
      if (!e || !e.af) continue;
      const key = e.af.name || e.label;
      if (seen.has(key)) continue;
      seen.add(key);
      const hrs = Number.isFinite(e.whenMs) ? (e.whenMs - Date.now()) / 3600000 : 0;
      const res = resolvedFor(e.af, hrs, Date.now());
      const kind = look(res, e.af);
      if (kind !== 'below' && kind !== 'marginal') continue;
      const src = res && res.observed ? (S.afCeilingReported || 'reported') : (S.afCeilingFplEst || 'est.');
      const phrase = kind === 'below'
        ? (S.afCeilingFplBelow || 'may be below CVFR minima')
        : (S.afCeilingFplMarginal || 'ceiling marginal for VFR');
      parts.push(e.label + ' ' + phrase + ' (' + src + ')');
    }
    return parts.join(' · ');
  }

  NS.afCeiling = {
    look,
    fieldHasCtr,
    appendInspectorRow,
    fplFindingText,
    ceilingCoverPct,
    fetchCeilings,
    loadObserved,
    observedFor,
    sampleAt,
    estimateFrom,
    resolvedFor,
    lookaheadHours,
    enable,
    clear,
    _store: () => store,
    _obs: () => obs,
  };
  window.drawAirfieldCeiling = drawAirfieldCeiling;
}());
