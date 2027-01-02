'use strict';

// A field a NOTAM closes ("AD CLSD TO ALL FLT, EXC PPR FLT ...", "AIRSTRIP CLSD"): the banner on
// its panel, the cross over it on the map and the hatching of its control zone. The flight plan, the route check and the in-flight
// alert ask at() too. What closes a field is in runway-rules.js.
(function () {
  const rules = () => window.NavAid && NavAid.runwayRules;
  const list = () => (typeof notams !== 'undefined' && Array.isArray(notams) ? notams : []);
  const ms = (v) => { const x = Date.parse(v || ''); return Number.isFinite(x) ? x : null; };
  // Prior permission as the exception to the closure, in its own sentence.
  const PPR = /\b(?:EXC|EXCEPT|UNLESS)\b[^.]*\b(?:PPR|PRIOR PERMISSION)\b/;

  // The closure in force at `icao` at the time `at` (ms), the longest one when there are several:
  // { n, from, until (null = until cancelled), ppr }, or null.
  function at(icao, when) {
    const R = rules(), code = String(icao || '').toUpperCase(), t = Number(when);
    if (!R || !code || !Number.isFinite(t)) return null;
    let best = null;
    for (const n of list()) {
      if (!n || String(n.icao || '').toUpperCase() !== code || !R.fieldShut(n, t)) continue;
      const c = { n, from: ms(n.start), until: ms(n.end), ppr: PPR.test(String(n.text || '').toUpperCase()) };
      if (!best || (best.until !== null && (c.until === null || c.until > best.until))) best = c;
    }
    return best;
  }
  // The closure at a route point's field.
  function atWaypoint(wp, when) {
    const af = wp && typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wp) : null;
    return af && when ? at(af.name, +when) : null;
  }
  // Whether the next "HH:MM" on Israel's clock after `when` falls in a closure: an opening by the
  // published hours that the NOTAM cancels.
  function shutAtClock(icao, when, hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
    if (!m) return false;
    const [h, mi] = new Date(when).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).split(':').map(Number);
    const ahead = (m[1] * 60 + +m[2] - h * 60 - mi + 1440) % 1440;
    return !!at(icao, +when + ahead * 60e3);
  }

  // The panel's first line. paint(when) shows or hides it for that moment.
  function banner(body, af) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'af-closed-banner af-closed-notam';
    el.hidden = true;
    const head = document.createElement('span'), text = document.createElement('span');
    text.className = 'af-closed-notam-text';
    text.dir = 'ltr';
    el.append(head, text);
    body.insertBefore(el, body.firstChild);
    return function paint(when) {
      const c = at(af.name, when);
      el.hidden = !c;
      if (!c) return null;
      // Seen ahead with the time slider: when it starts as well.
      const stamp = (t) => notamStamp(t).replace(' ', '\u00a0');      // day and time on one line
      head.textContent = S.afClosedNotam(c.n.id || '', c.from !== null && c.from > Date.now() ? stamp(c.from) : '',
        c.until === null ? '' : stamp(c.until), c.ppr);
      text.textContent = (c.n.sched ? c.n.sched + ' UTC\n' : '') + String(c.n.text || '').trim();
      el.onclick = () => { if (typeof showNotamModal === 'function') showNotamModal([c.n]); };
      return c;
    };
  }

  // Every closed field the map shows, at the map time: with the airfields or the NOTAMs on, and the
  // route's own fields always. disc: its waypoint on the route, or undefined.
  function closedOnMap() {
    if (tune('featureClosedFields') === false || !Array.isArray(airfields)) return [];
    const when = notamViewNow(), R = rules();
    if (!R) return [];
    const codes = new Set(list().filter(n => n && R.fieldShut(n, when)).map(n => String(n.icao || '').toUpperCase()));
    if (!codes.size) return [];
    const discs = new Map();
    if (!window.routeHidden) state.waypoints.forEach((w, i) => { const af = airfieldAtWaypoint(w); if (af) discs.set(af.name, i); });
    const shown = window.showNotam || (showAirfields && layerShownAtZoom('airfieldMinZoom'));
    return [...codes].map(code => ({ code, af: airfieldByIcao(code), disc: discs.get(code) }))
      .filter(f => f.af && Number.isFinite(f.af.lat) && Number.isFinite(f.af.lng) && (shown || f.disc !== undefined));
  }

  // The control zone of each of them, hatched, under everything else on the map: the Airspace layer
  // need not be on. The NOTAM closes the aerodrome and not the airspace, so the label says "AD
  // closed". A field with no published zone has its cross alone.
  let marked = [];
  function drawZones() {
    marked = [];
    if (tune('featureClosedCtr') === false) return;
    const fields = closedOnMap();
    if (!fields.length) return;
    if (!Array.isArray(airspace)) { loadAirspace(); return; }      // draws again when it is in
    const col = tune('closedCtrColor'), W = vw(), H = vh();
    octx.save();
    octx.setLineDash([]);
    for (const { code } of fields) {
      const rings = airspace.filter(a => a.kind === 'ctr' && a.id.startsWith(code + '-CTR'))
        .map(a => a.ring.map(c => proj({ lat: c[0], lng: c[1] })));
      if (!rings.length) continue;
      const c = at(code, notamViewNow());
      const xs = rings.flat().map(p => p.x), top = Math.min(...rings.flat().map(p => p.y));
      for (const ring of rings) {
        octx.save();
        octx.beginPath();
        ring.forEach((p, i) => (i ? octx.lineTo(p.x, p.y) : octx.moveTo(p.x, p.y)));
        octx.closePath();
        octx.fillStyle = colorWithAlpha(col, tune('closedCtrFillAlpha'));
        octx.fill();
        octx.strokeStyle = col;
        octx.lineWidth = tune('closedCtrLineWidthPx');
        octx.stroke();
        // Only the part on screen: zoomed in, a zone is many screens wide. Counted from a corner of
        // the zone, so the lines move with the chart.
        const rx = ring.map(p => p.x), ry = ring.map(p => p.y), step = Math.max(4, tune('closedCtrHatchGapPx')) * Math.SQRT2;
        const x0 = Math.max(0, Math.min(...rx)), x1 = Math.min(W, Math.max(...rx));
        const y0 = Math.max(0, Math.min(...ry)), y1 = Math.min(H, Math.max(...ry));
        if (x0 < x1 && y0 < y1) {
          octx.clip();
          octx.beginPath();
          const from = ring[0].x + ring[0].y;
          for (let s = from + Math.ceil((x0 + y0 - from) / step) * step; s <= x1 + y1; s += step) {
            octx.moveTo(s - y0, y0);
            octx.lineTo(s - y1, y1);
          }
          octx.strokeStyle = colorWithAlpha(col, tune('closedCtrHatchAlpha'));
          octx.lineWidth = tune('closedCtrHatchWidthPx');
          octx.stroke();
        }
        octx.restore();
      }
      const lines = S.closedCtrLabel(code, c && c.until !== null ? notamStamp(c.until) : '', !!(c && c.ppr));
      marked.push({ code, n: c && c.n, rings: rings.length, lines, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: top, box: null });
    }
    octx.restore();
  }
  // Just above the zone, clear of the field, over the route.
  function drawZoneLabels() {
    if (!marked.length || map.getZoom() < tune('closedCtrLabelMinZoom')) return;
    const px = mapTextPx('closedCtrLabelFontPx'), lh = px + 2;
    octx.save();
    octx.font = 'bold ' + px + 'px sans-serif';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    octx.lineWidth = tune('closedCtrLabelBorderPx');
    octx.strokeStyle = tune('closedCtrColor');
    for (const z of marked) {
      const pad = px / 3, w = Math.max(...z.lines.map(t => octx.measureText(t).width)) + 2 * pad, h = z.lines.length * lh + pad;
      z.box = { x: z.x - w / 2, y: z.y - h - 2 * tune('closedCtrLineWidthPx'), w, h };
      octx.beginPath();
      if (octx.roundRect) octx.roundRect(z.box.x, z.box.y, w, h, pad); else octx.rect(z.box.x, z.box.y, w, h);
      octx.fillStyle = colorWithAlpha(tune('closedCtrLabelBgColor'), tune('closedCtrLabelBgAlpha'));
      octx.fill();
      octx.stroke();
      octx.fillStyle = tune('closedCtrLabelColor');
      z.lines.forEach((t, i) => octx.fillText(t, z.x, z.box.y + pad / 2 + (i + 0.5) * lh));
    }
    octx.restore();
  }
  // The closure whose label is under a tap, for its NOTAMs. Not the whole zone: it
  // covers other airfields and many waypoints, and a tap there is for what is under it.
  function labelAt(latlng) {
    const p = proj(latlng), m = tune('closedCtrLabelTapPx');
    const z = marked.find(x => x.box && x.n && p.x >= x.box.x - m && p.x <= x.box.x + x.box.w + m
      && p.y >= x.box.y - m && p.y <= x.box.y + x.box.h + m);
    return z ? z.n : null;
  }

  // The cross over each. Around a waypoint's disc, whose text stays readable.
  let last = [];
  function draw() {
    last = [];
    const fields = closedOnMap();
    drawZoneLabels();
    if (!fields.length) return;
    octx.save();
    octx.lineCap = 'round';
    for (const { code, af, disc } of fields) {
      const onRoute = disc !== undefined;
      const p = proj(onRoute ? state.waypoints[disc] : af), size = tune('closedFieldCrossPx');
      const from = onRoute ? waypointGeom(disc).r : 0, to = onRoute ? from + size * 0.7 : size;
      octx.beginPath();
      for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        octx.moveTo(p.x + x * from * Math.SQRT1_2, p.y + y * from * Math.SQRT1_2);
        octx.lineTo(p.x + x * to * Math.SQRT1_2, p.y + y * to * Math.SQRT1_2);
      }
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('metLabelHaloAlpha'));
      octx.lineWidth = tune('closedFieldWidthPx') + 2 * tune('closedFieldHaloPx');
      octx.stroke();
      octx.strokeStyle = tune('closedFieldColor');
      octx.lineWidth = tune('closedFieldWidthPx');
      octx.stroke();
      last.push(code);
    }
    octx.restore();
  }

  window.NavAid = window.NavAid || {};
  NavAid.fieldClosed = { at, atWaypoint, shutAtClock, banner, draw, drawZones, labelAt,
    drawn: () => last.slice(), zones: () => marked.slice() };
  // The NOTAMs may have come in, and the map been drawn, before this file did.
  if (list().length && typeof window.draw === 'function') window.draw();
})();
