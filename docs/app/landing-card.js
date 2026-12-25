'use strict';

// The landing card. In flight, near the destination, a line at the bottom of the map says which
// runway the wind favours for landing and the crosswind; a tap opens the card: the runway as seen
// on final, wind, QNH, runway size, elevation, tower, NOTAMs. Asked for: the home-screen widget
// draws the take-off runway, this is its landing counterpart.
//
// It shows by itself, never speaks, and picks nothing for the pilot: "favours" is the wind's
// answer, the tower's runway is a tap away. Everything is judged for the arrival time, so a field
// or runway that closes before then is shown closed.
//
//   destination of the route: within landingCardNm along the route, or landingCardMin to go
//   no route (or off it):     the nearest field within landingApproachNm, getting closer and
//                             descending -- a field merely passed on the way does not count.
//
// gps.js / io.js tick it with every fix through wear.js publish().
(function () {
  const finite = Number.isFinite;
  const str = (k, d) => (typeof S === 'object' && S && S[k] !== undefined ? S[k] : d);
  const tn = (k, d) => { const v = typeof tune === 'function' ? Number(tune(k)) : NaN; return finite(v) ? v : d; };
  const on = () => typeof tune !== 'function' || tune('featureLandingCard') !== false;
  const rules = () => window.NavAid && NavAid.runwayRules;
  const he = () => window.__navLang === 'he';
  const fieldOf = (icao) => (Array.isArray(window.airfields) ? window.airfields : (typeof airfields !== 'undefined' && airfields) || []).find(a => a && a.name === icao) || null;

  // --- in the air --------------------------------------------------------------------------
  let flying = false, slowSince = null;
  function trackAir(gs, now) {
    if (!finite(gs)) return;
    if (gs >= tn('watchTakeoffKt', 40)) { flying = true; slowSince = null; return; }
    if (!flying || gs >= tn('watchLandingKt', 30)) { slowSince = null; return; }
    if (slowSince === null) slowSince = now;
    if (now - slowSince >= tn('watchLandingSec', 30) * 1000) { flying = false; slowSince = null; }
  }

  // --- which field -------------------------------------------------------------------------
  const samples = [];           // { t, alt, lat, lng } over the last APPROACH_MS
  const APPROACH_MS = 60e3, DESCENT_FT = 150;
  let approach = null;          // the field a flight with no route is coming down to
  function trackApproach(own, alt, now) {
    samples.push({ t: now, alt, lat: own.lat, lng: own.lng });
    while (samples.length > 1 && now - samples[1].t >= APPROACH_MS) samples.shift();
    const max = tn('landingApproachNm', 5);
    if (approach) {
      const d = geo(own, approach).dist;
      if (d > max + 2) approach = null;                 // went away again
      return;
    }
    const was = samples[0];
    if (now - was.t < APPROACH_MS * 0.75 || !finite(alt) || !finite(was.alt) || was.alt - alt < DESCENT_FT) return;
    let best = null;
    for (const af of (typeof airfields !== 'undefined' && airfields) || []) {
      if (!af || af.type === 'military' || !rules().pairs(af).length) continue;
      const d = geo(own, af).dist;
      if (d <= max && geo(was, af).dist - d > 0.3 && (!best || d < best.d)) best = { d, af };
    }
    if (best) approach = best.af;
  }
  // { af, distNm } or null.
  function target(own, gs) {
    const wps = (typeof state !== 'undefined' && state.waypoints) || [];
    const lost = typeof gpsRouteUnknown !== 'undefined' && gpsRouteUnknown;
    if (wps.length >= 2 && !lost) {
      const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wps[wps.length - 1]) : null;
      const i = typeof gpsAlertLegIndex !== 'undefined' && Number.isInteger(gpsAlertLegIndex) ? gpsAlertLegIndex : 0;
      const d = typeof gpsDistanceToDestinationNm === 'function' ? gpsDistanceToDestinationNm(own, i) : null;
      if (!af || !finite(d)) return null;
      const min = finite(gs) && gs >= 40 ? d / gs * 60 : Infinity;
      return d <= tn('landingCardNm', 10) || min <= tn('landingCardMin', 5) ? { af, distNm: d } : null;
    }
    return approach ? { af: approach, distNm: geo(own, approach).dist } : null;
  }

  // --- the field at the arrival time -------------------------------------------------------
  let wx = null, fetchedAt = 0;
  function refresh(now) {
    if (now - fetchedAt < 5 * 60e3) return;
    fetchedAt = now;
    if (typeof loadWxFile === 'function') Promise.resolve(loadWxFile()).then(f => { wx = f; again(); }).catch(() => {});
    if (window.NavAid && NavAid.airfieldHours) Promise.resolve(NavAid.airfieldHours.load()).then(again).catch(() => {});
    const aw = window.NavAid && NavAid.afWind;           // all fields at once, as the wind layer asks
    if (aw && typeof airfields !== 'undefined' && airfields) Promise.resolve(aw.fetchWinds(airfields)).then(again).catch(() => {});
  }
  function windAt(af, now, eta) {
    const m = wx && wx.stations && wx.stations[af.name] && wx.stations[af.name].metar;
    const at = m && Number(m.obsTime) * 1000;
    const X = window.NavAid && NavAid.watchExtras;
    if (at > 0 && now - at < tn('wxStaleAfterMin', 90) * 60e3 && X) {
      const w = X.wxOf(m, null, now);
      if (w && w.kt !== null) return { dir: w.dirMag, kt: w.kt, gust: w.gust, forecast: false };
    }
    const aw = window.NavAid && NavAid.afWind, s = aw && aw.sampleFor(af, 0, eta);
    if (!s) return null;
    return { dir: typeof toMagnetic === 'function' ? toMagnetic(s.dirTrue) : s.dirTrue, kt: s.kt,
      gust: s.gustKt !== null && s.gustKt >= s.kt + 5 ? s.gustKt : null, forecast: true };
  }

  // Everything the card says, for a landing at `eta`. given: the end the tower gave, or null.
  //   shut:  'field' | 'runway' | 'banned' | null -- crossed out, no runway offered
  //   ppr:   'notam' (landing only with prior permission) | 'field' (the field always asks) | null
  //   end:   the runway, null in calm or unknown wind; marks: what is painted on it
  function model(af, now, eta, given) {
    const R = rules(), icao = af.name, runways = R.pairs(af), ends = runways.flatMap(p => p.split('/'));
    const closed = R.shutAt(icao, runways, 'ldg', eta), ban = R.landingBanAt(icao, eta);
    const AH = window.NavAid && NavAid.airfieldHours;
    let st = null, entry = null;
    try {
      if (AH) { st = AH.status(icao, af, new Date(eta), fieldOf); entry = AH.entryFor(icao); }
    } catch (e) { /* the rules could not decide */ }
    const w = windAt(af, now, eta), kt = w ? Math.max(w.kt, w.gust || 0) : null;
    const blows = !!w && w.dir !== null && w.kt > tn('afWindCalmMaxKt', 2);
    const g = given && ends.includes(given) ? given : null;
    let run = null;
    if (g) run = Object.assign({ crossKt: 0, crossSide: '' }, blows ? NavAid.afWind.endComponents(g, w.dir, kt) : null, { end: g, shut: closed.has(g) });
    else if (blows) run = R.favoured(runways, w.dir, kt, closed);
    const open = ends.filter(e => !closed.has(e));
    if (!run && open.length === 1) run = { end: open[0], crossKt: 0, crossSide: '', shut: false };
    const allShut = ends.length > 0 && !open.length;
    const shut = (st && st.state === 'closed') || allShut ? 'field' : ban === 'no' ? 'banned' : run && run.shut ? 'runway' : null;
    const xw = run && run.crossSide ? Math.round(run.crossKt) : 0;
    const d = run ? R.dims(af, run.end) : (runways.length === 1 ? R.dims(af, ends[0]) : null);
    const X = window.NavAid && NavAid.watchExtras;
    const f = X && X.destFreq ? X.destFreq(af) : null;
    const wp = { name: icao, lat: af.lat, lng: af.lng }, when = new Date(eta);
    const ll = typeof lastLandingRelevant === 'function' && lastLandingRelevant(wp, when) && typeof lastLandingAt === 'function' ? lastLandingAt(wp, when) : null;
    return {
      icao, name: (he() ? af.he : af.en) || icao, ends, given: g, end: run ? run.end : null,
      marks: run ? run.end : (runways.length === 1 ? runways[0] : ''),
      shut, opens: shut === 'field' && !allShut && st ? st.opens || null : null,
      ppr: ban === 'ppr' ? 'notam' : (entry && entry.ppr) || (st && st.reason === 'ppr') ? 'field' : null,
      wind: w, calm: !!w && !blows, xwKt: xw, xwSide: xw ? run.crossSide : '', strong: xw > tn('watchMaxCrosswindKt', 15),
      qnh: X && X.qnhNear ? X.qnhNear(wx, af, now) : null,
      dims: d, elevFt: finite(af.elev_ft) ? af.elev_ft : null, twr: (f && f.twr) || '',
      lastLanding: ll, eta,
      notams: ((typeof notams !== 'undefined' && Array.isArray(notams)) ? notams : []).filter(n => n && String(n.icao || '').toUpperCase() === icao && R.inForce(n, eta)).length,
    };
  }

  // --- the picture: the runway from the cockpit on final ------------------------------------
  // Colours are in style.css. The crosswind comes from the side the pilot feels it.
  function picture(m) {
    const line = (a, b, c, d, w) => `<path d="M${a},${b}L${c},${d}" class="lc-white" stroke-width="${w}"/>`;
    const cross = (p, q, w) => {
      const half = (y) => 0.6 * (6 + (y - 46) / 60 * 25), a = half(p), b = half(q);
      return line(90 - a, p, 90 + b, q, w) + line(90 + a, p, 90 - b, q, w);
    };
    const left = m.xwSide === 'L', tail = left ? 22 : 158, tip = left ? 52 : 128, s = left ? 1 : -1;
    const wide = m.marks.length > 3;
    return '<svg class="lc-pic" viewBox="0 0 180 140" direction="ltr" aria-hidden="true">'
      + '<rect width="180" height="38" class="lc-sky"/><rect y="38" width="180" height="102" class="lc-land"/><path d="M0,38H180" class="lc-horizon"/>'
      + '<polygon points="84,46 96,46 121,106 59,106" class="lc-rwy"/>'
      + [-26, -21, -16, 13, 18, 23].map(x => `<rect x="${90 + x}" y="101.5" width="3" height="3.4" class="lc-mark"/>`).join('')
      + (m.shut ? cross(80, 98, 4.4) + cross(50, 60, 2)
        : `<text transform="translate(90,99) scale(${wide ? 0.72 : 1.2},.82)" text-anchor="middle" font-size="19" class="lc-num">${m.marks}</text>`
          + (m.end ? '<polygon points="90,51 97,63 92.6,63 93.6,80 86.4,80 87.4,63 83,63" class="lc-arrow"/>' : ''))
      + '<path d="M82,110H98" class="lc-lights"/><path d="M80,114.5H100" class="lc-lights"/>'
      + (m.xwKt >= 1 && !m.shut ? `<g class="lc-xw${m.strong ? ' lc-strong' : ''}"><path d="M${tail},62H${tip}M${tip - s * 7},56L${tip},62L${tip - s * 7},68"/>`
        + `<text x="${tail}" y="83" text-anchor="${left ? 'start' : 'end'}">${m.xwKt} kt</text></g>` : '')
      + '<path d="M0,140V124C40,113 140,113 180,124V140Z" class="lc-panel"/><path d="M6,0L15,124M174,0L165,124" class="lc-post"/></svg>';
  }

  // --- words -------------------------------------------------------------------------------
  function caption(m, short) {
    if (m.shut === 'field') return str('landingClosed', 'Closed when you arrive');
    if (m.shut === 'banned') return str('landingBanned', 'Landing prohibited');
    if (m.shut === 'runway') return str('landingRunwayClosed', 'Runway closed');
    if (m.ppr === 'notam') return str('landingPprOnly', 'Landing by prior permission only');
    if (m.end) return (m.given || short || !m.wind || m.calm ? str('landingOn', e => 'Landing: ' + e) : str('landingFavours', e => 'Landing: wind favours ' + e))(m.end);
    if (m.calm) return m.wind.dir === null && m.wind.kt > 2 ? str('landingVariable', 'Variable wind') : str('landingCalm', 'Calm wind');
    return str('landingNoWind', 'No wind report');
  }
  const bad = (m) => !!m.shut || m.ppr === 'notam';
  // Isolated left to right, a figure and its unit on one line.
  const ltr = (s) => '\u2066' + String(s).replace(/ /g, '\u00a0') + '\u2069';
  const ete = (sec) => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
  function lines(m) {
    const out = [], add = (text, cls) => out.push({ text, cls: cls || '' });
    const clock = (d) => (typeof etaClock === 'function' ? etaClock(d, false) : '');
    if (m.opens) add(str('landingOpens', t => 'Opens ' + t)(ltr(m.opens)), 'lc-red');
    if (bad(m)) add(str('landingArrival', t => 'Arrival ' + t)(ltr(clock(new Date(m.eta)))));
    if (m.ppr === 'field') add(str('landingPprField', 'Prior approval required'), 'lc-amber');
    if (m.wind) {
      const w = m.wind, v = w.kt + (w.gust ? 'G' + w.gust : '') + ' kt';
      const dir = w.dir === null ? (m.calm && w.kt <= 2 ? '' : 'VRB ') : String(w.dir || 360).padStart(3, '0') + '° ';
      add(str('landingWind', (t, fc) => 'Wind ' + t + (fc ? ' (forecast)' : ''))(ltr(dir + v), w.forecast));
    }
    if (m.qnh) add((m.qnh.icao !== m.icao ? ltr(m.qnh.icao) + ': ' : '') + ltr('QNH ' + (typeof fmtPressure === 'function' ? fmtPressure(m.qnh.hPa) : m.qnh.hPa)));
    if (m.dims) add(str('landingRunwaySize', t => 'Runway ' + t)(ltr(m.dims.lengthM + ' × ' + m.dims.widthM + ' m')));
    if (m.elevFt !== null) add(str('landingElevation', t => 'Elevation ' + t)(ltr(m.elevFt + ' ft')));
    if (m.twr) add(str('landingTower', t => 'TWR ' + t)(ltr(m.twr)));
    if (m.lastLanding) add(str('fpFieldLastLandingShort', t => 'Last landing ' + t)(ltr(clock(m.lastLanding.at)), m.lastLanding.approx));
    return out;
  }

  // --- the line and the card ----------------------------------------------------------------
  let el = null, open = false, hiddenFor = null, given = null, shownFor = null, lastKey = '', lastEta = null, cur = null;
  function button(cls, label, fn) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls;
    if (label) { b.setAttribute('aria-label', label); b.title = label; }
    b.addEventListener('click', fn);
    return b;
  }
  const X_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const text = (tag, cls, t) => { const e = document.createElement(tag); e.className = cls; e.textContent = t; return e; };

  function hide() { if (el) { el.remove(); el = null; } lastKey = ''; }
  function render(m, distNm, sec) {
    const near = finite(distNm) ? [ltr(distNm.toFixed(1) + ' NM')] : [];
    if (finite(sec)) near.push(str('landingIn', t => 'in ' + t)(ltr(ete(sec))));
    const key = JSON.stringify([m, open, near, window.__navLang]);
    if (el && key === lastKey) return;
    // Only the countdown moved: change its text, and leave the buttons under the finger alone.
    const body = JSON.stringify([m, open, window.__navLang].map(x => (x === m ? Object.assign({}, m, { eta: Math.floor(m.eta / 60e3) }) : x)));
    const head = [ltr(m.icao)].concat(m.name !== m.icao ? [m.name] : [], near).join(' · ');
    lastKey = key;
    if (el && el.dataset.body === body) { const h = el.querySelector('.lc-head-text'); if (h) h.textContent = head; return; }
    const keep = el && el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    if (!el) { el = document.createElement('section'); el.id = 'landing-card'; document.body.appendChild(el); }
    el.dataset.body = body;
    el.dir = he() ? 'rtl' : 'ltr';
    el.className = open ? 'lc-open' : 'lc-line';
    el.setAttribute('aria-label', str('landingTitle', 'Landing'));
    el.replaceChildren();
    const cap = caption(m, !open);
    if (!open) {
      const b = button('lc-strip' + (bad(m) ? ' lc-bad' : ''), '', () => { open = true; again(); });
      b.setAttribute('aria-expanded', 'false');
      b.title = str('landingShow', 'Show the landing card');
      b.dataset.k = 'open';
      b.appendChild(text('span', 'lc-strip-text', (bad(m) || !m.end ? ltr(m.icao) + ' · ' : '') + cap));
      if (!m.shut && m.xwKt >= 1) b.appendChild(text('span', 'lc-strip-xw' + (m.strong ? ' lc-red' : ''), str('landingCrosswind', t => 'crosswind ' + t)(ltr(m.xwKt + ' kt'))));
      const x = button('lc-x', str('landingHide', 'Hide for this landing'), () => { hiddenFor = m.icao; hide(); });
      x.innerHTML = X_ICON; x.dataset.k = 'hide';
      el.append(b, x);
    } else {
      const h = text('div', 'lc-head', '');
      const x = button('lc-x', str('landingShrink', 'Shrink to a line'), () => { open = false; again(); });
      x.innerHTML = X_ICON; x.dataset.k = 'shrink';
      h.append(text('strong', 'lc-head-text', head), x);
      const main = text('div', 'lc-main', ''), pic = text('div', 'lc-side', ''), info = text('div', 'lc-info', '');
      if (m.ends.length) pic.innerHTML = picture(m);     // numbers and our own shapes only
      const c = text('div', 'lc-cap' + (bad(m) ? ' lc-red' : ''), cap);
      pic.appendChild(c);
      if (!m.shut && m.xwKt >= 1) pic.appendChild(text('span', 'lc-sr', str('landingCrosswindFrom', (t, r) => 'Crosswind ' + t + ' from the ' + (r ? 'right' : 'left'))(m.xwKt + ' kt', m.xwSide === 'R')));
      for (const l of lines(m)) info.appendChild(text('div', l.cls, l.text));
      if (m.notams && typeof showNotamModal === 'function') {
        const b = button('lc-notams', '', () => showNotamModal(null, { filterIcao: m.icao }));
        b.textContent = str('landingNotams', k => k + (k === 1 ? ' NOTAM' : ' NOTAMs'))(m.notams); b.dataset.k = 'notams';
        info.appendChild(b);
      }
      main.append(pic, info);
      el.append(h, main);
      if (m.ends.length) {
        const row = text('div', 'lc-given', ''); row.setAttribute('role', 'group');
        const label = str('landingGiven', 'Runway given:'); row.setAttribute('aria-label', label);
        row.appendChild(text('span', '', label));
        for (const e of [null].concat(m.ends)) {
          const b = button('lc-end', '', () => { given = e; again(); });
          b.textContent = e || str('landingByWind', 'By wind'); b.dataset.k = 'end-' + e;
          b.setAttribute('aria-pressed', String(m.given === e));
          row.appendChild(b);
        }
        el.appendChild(row);
      }
    }
    if (keep) { const f = el.querySelector('[data-k="' + keep + '"]') || el.querySelector('button'); if (f) f.focus(); }
  }

  // With every fix. now: the clock, for tests. Returns the field shown, or null.
  function tick(now) {
    now = now || Date.now();
    const live = typeof gpsPositionLive === 'function' && gpsPositionLive();
    const own = typeof gpsOwn !== 'undefined' ? gpsOwn : null;
    if (!on() || !live || !rules() || typeof geo !== 'function' || typeof airfields === 'undefined' || !airfields) { reset(); return null; }
    if (!own || !finite(own.lat) || !finite(own.lng)) return shownFor;
    const gs = typeof gpsLastGS !== 'undefined' && finite(gpsLastGS) ? gpsLastGS : null;
    const alt = typeof gpsLastAlt !== 'undefined' && finite(gpsLastAlt) ? gpsLastAlt : null;
    trackAir(gs, now);
    if (!flying) { reset(true); return null; }
    trackApproach(own, alt, now);
    refresh(now);
    const t = target(own, gs);
    if (!t) { shownFor = null; hiddenFor = null; given = null; open = false; lastEta = null; cur = null; hide(); return null; }
    if (t.af.name !== shownFor) { shownFor = t.af.name; hiddenFor = null; given = null; open = false; lastEta = null; }
    if (hiddenFor === shownFor) return null;
    // Fixes stopped: the last arrival time stands, but no distance or countdown that is not moving.
    const stale = finite(own.t) && now - own.t > tn('gpsStaleSec', 20) * 1000;
    const sec = !stale && finite(gs) && gs >= 40 ? t.distNm / gs * 3600 : null;
    if (sec !== null) lastEta = now + sec * 1000;
    cur = { af: t.af, distNm: stale ? null : t.distNm, sec };
    render(model(t.af, now, lastEta || now, given), cur.distNm, sec);
    return shownFor;
  }
  function reset(landed) {
    if (!landed) { flying = false; slowSince = null; }
    samples.length = 0; approach = null; shownFor = null; hiddenFor = null; given = null; open = false; lastEta = null; cur = null;
    hide();
  }
  let clock = null;               // the test's clock, so a tap redraws at the same moment
  function again() { if (cur || shownFor) tick(clock); }
  setInterval(() => { if (shownFor && clock === null) tick(); }, 5000);

  window.NavAid = window.NavAid || {};
  NavAid.landingCard = { tick, _model: model, _picture: picture, _state: () => ({ flying, shownFor, open, given }),
    _setWx: (f) => { wx = f; fetchedAt = Infinity; }, _clock: (t) => { clock = t; }, _reset: () => reset() };
})();
