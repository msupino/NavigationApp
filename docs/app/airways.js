// Airways from the AIP (ENR 3.1): the map layer, its tap test and its inspector rows.
// Loaded with the deferred scripts (index.html `later`): the layer is off by default, and
// the first view's download budget (tests/speed-budget.spec.js) has no room for it.

// Airways from the AIP (ENR 3.1): docs/data/ats-airways.json names its points by code, with
// coordinates from the ATS route graph (plus the few, like VORs, only ENR 3.1 prints). Loaded
// lazily like airspace, and like it never "loaded and empty" after a failure -- that would be
// a ticked box over a bare map until reload.
var airways = null;                  // null = not loaded: { routes, segments, points }
var _airwaysWarned = false;
var _airwaysLoad = null;
const AIRWAYS_EMPTY = { routes: {}, segments: [], points: {} };
function airwaysWarningReset() { _airwaysWarned = false; }
function loadAirways() {
  if (airways !== null) return Promise.resolve(airways);
  if (!_airwaysLoad) _airwaysLoad = _fetchAirways();
  return _airwaysLoad;
}
async function _fetchAirways() {
  try {
    const [r, graph] = await Promise.all([fetch('data/ats-airways.json?v=1'), routeGraphData('ats')]);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const points = {};
    for (const [code, n] of Object.entries((graph && graph.nodes) || {})) points[code] = { lat: n.lat, lng: n.lng };
    for (const [code, n] of Object.entries(d.extraPoints || {})) points[code] = { lat: n.lat, lng: n.lng, kind: n.kind };
    const segments = (d.segments || []).filter(s => points[s.from] && points[s.to]);
    airways = { routes: d.routes || {}, segments, points, edition: d.edition || '' };
  } catch (e) {
    console.warn('Failed to load airways:', e);
    airways = null;
    _airwaysLoad = null;
    if (!_airwaysWarned && typeof showToast === 'function') {
      _airwaysWarned = true;
      const why = (e && e.message) || '';
      showToast((S.airwaysUnavailable || 'Airways unavailable') + (why ? ' (' + why + ')' : ''), { warn: true });
    }
    return AIRWAYS_EMPTY;
  }
  _airwaysLoad = null;
  // A stored segment selection waits for this dataset, like every other loader's.
  if (typeof retryPendingInspectorSelection === 'function') retryPendingInspectorSelection();
  return airways;
}
window.loadAirways = loadAirways;

// "6000–FL370", the way the AIP prints a segment's band; MEA added only where it is printed.
function airwayLimitText(s) {
  return ltrRun(s.lower + '–' + s.upper) + (s.mea != null ? ' MEA ' + s.mea : '');
}
const airwayConditional = (s) => [s.forward, s.backward].some(d => d && d.when && d.when !== 'H24');

function drawAirways() {
  if (!showAirways) return;
  if (airways === null) { loadAirways().then(a => { if (a !== AIRWAYS_EMPTY) scheduleDraw(); }); return; }
  const zoom = map.getZoom();
  const col = tune('airwayColor');
  window._airwayArrows = [];        // one-way arrows drawn this frame (read by tests)
  octx.save();
  // Designators and limits are Latin runs ("5000–FL370"): drawn left to right in every
  // language -- a Hebrew canvas is right to left and turned the band round.
  octx.direction = 'ltr';
  octx.strokeStyle = col;
  octx.fillStyle = col;
  octx.lineWidth = tune('airwayLineWidthPx');
  for (const s of airways.segments) {
    const a = proj(airways.points[s.from]), b = proj(airways.points[s.to]);
    octx.setLineDash(airwayConditional(s) ? [tune('airwayConditionalDashPx'), tune('airwayConditionalGapPx')] : []);
    octx.beginPath(); octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); octx.stroke();
    if (s.oneWay) {
      const ang = Math.atan2(b.y - a.y, b.x - a.x), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const L = tune('airwayArrowPx');
      octx.setLineDash([]);
      octx.beginPath();
      octx.moveTo(mx + Math.cos(ang) * L, my + Math.sin(ang) * L);
      octx.lineTo(mx + Math.cos(ang + 2.6) * L, my + Math.sin(ang + 2.6) * L);
      octx.lineTo(mx + Math.cos(ang - 2.6) * L, my + Math.sin(ang - 2.6) * L);
      octx.closePath(); octx.fill();
      window._airwayArrows.push({ route: s.route, from: s.from, to: s.to });
    }
  }
  octx.setLineDash([]);
  if (zoom >= tune('airwayLabelMinZoom')) {
    const px = Math.round(tune('airspaceLabelFontPx'));
    octx.font = 'bold ' + px + 'px sans-serif';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    const limits = zoom >= tune('airwayLimitsMinZoom');
    for (const s of airways.segments) {
      const a = proj(airways.points[s.from]), b = proj(airways.points[s.to]);
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2 + (s.oneWay ? tune('airwayArrowLabelOffsetPx') : 0);
      const lines = limits ? [s.route, airwayLimitText(s)] : [s.route];
      for (let i = 0; i < lines.length; i++) {
        const ly = y + (i - (lines.length - 1) / 2) * (px + 2);
        octx.lineWidth = tune('airspaceLabelHaloWidthPx');
        octx.strokeStyle = colorWithAlpha(tune('airspaceLabelHaloColor'), tune('airspaceLabelHaloAlpha'));
        octx.strokeText(lines[i], x, ly);
        octx.fillStyle = col;
        octx.fillText(lines[i], x, ly);
      }
    }
  }
  octx.restore();
}
window.drawAirways = drawAirways;

// Which segments a tap at latlng lands on, nearest first: within airwayHitPx of the line on
// screen. Gated on the toggle -- a hidden airway is not something anyone tapped.
function airwaysAtLatLng(latlng) {
  if (!showAirways || !airways || !latlng) return [];
  const p = proj(latlng);
  const tol = tune('airwayHitPx');
  const out = [];
  airways.segments.forEach((s, i) => {
    const a = proj(airways.points[s.from]), b = proj(airways.points[s.to]);
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    if (d <= tol) out.push({ i, d });
  });
  return out.sort((x, y) => x.d - y.d).map(h => h.i);
}
window.airwaysAtLatLng = airwaysAtLatLng;

// The inspector's rows for one segment, as ENR 3.1 prints it. Read-only: both directions
// where both may be flown, the band, the levels and their conditions, and who to talk to.
function airwayInspectorRows(s, outer) {
  // Each row keeps a gap between its label and a long value (CSS .row.airway-row): the
  // desktop panel is narrow, and "AIP ENR 3.1 · AIRAC AMDT 001/2025" ran into "Source".
  const body = { appendChild: (row) => { row.classList.add('airway-row'); return outer.appendChild(row); } };
  // First-strong isolates keep each figure left-to-right inside a Hebrew line.
  const fsi = (x) => '\u2068' + x + '\u2069';
  const flText = (d) => (d.fl === 'odd' ? (S.airwayOdd || 'odd') : (S.airwayEven || 'even'))
    + (d.when && d.when !== 'H24' ? ' — ' + fsi(d.when) : '');
  const way = (from, to, trk, d) => body.appendChild(textRow(from + ' → ' + to,
    fsi(trk + '°') + ' · ' + (S.airwayFlSeries || 'Flight levels') + ' ' + flText(d)));
  if (s.forward) way(s.from, s.to, s.trackMag, s.forward);
  if (s.backward) way(s.to, s.from, s.reverseTrackMag, s.backward);
  if (s.oneWay) body.appendChild(textRow(S.airwayOneWay || 'One way', s.from + ' → ' + s.to));
  body.appendChild(textRow(S.airwayDistance || 'Distance', fsi(s.distanceNm) + ' NM'));
  body.appendChild(textRow(S.airwayLimits || 'Limits', ltrRun(s.lower + ' – ' + s.upper)));
  body.appendChild(textRow(S.airwayMea || 'Minimum en-route altitude',
    s.mea != null ? fsi(s.mea) : (S.airwayMeaNone || 'not published')));
  if (s.lateralNm != null) body.appendChild(textRow(S.airwayLateral || 'Lateral limits', fsi(s.lateralNm) + ' NM'));
  if (s.unit) body.appendChild(textRow(S.airwayUnit || 'Controlling unit', s.unit));
  for (const f of s.freq || []) {
    const row = textRow(S.airspaceFreq || 'Frequency', f);
    row.querySelector('.val').dir = 'ltr';
    body.appendChild(row);
  }
  if (s.class) body.appendChild(textRow(S.airwayClass || 'Airspace class', s.class));
  const route = window.airways.routes[s.route] || {};
  if (route.rnp) body.appendChild(textRow('RNP', route.rnp));
  if (route.remarks) body.appendChild(textRow(S.airwayRemarks || 'Remarks', route.remarks));
  body.appendChild(textRow(S.airwaySource || 'Source', 'AIP ENR 3.1 · ' + (window.airways.edition || '')));}
window.airwayInspectorRows = airwayInspectorRows;

// Turned on before this file arrived: draw now that it can.
if (window.showAirways && typeof scheduleDraw === 'function') scheduleDraw();
