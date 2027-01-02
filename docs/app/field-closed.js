'use strict';

// A field a NOTAM closes ("AD CLSD TO ALL FLT, EXC PPR FLT ...", "AIRSTRIP CLSD"): the banner on
// its panel and the cross over it on the map. The flight plan, the route check and the in-flight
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

  // A cross over every closed field the map shows: with the airfields or the NOTAMs on, and the
  // route's own fields always. Around a waypoint's disc, whose text stays readable.
  let last = [];
  function draw() {
    last = [];
    if (tune('featureClosedFields') === false || !Array.isArray(airfields)) return;
    const when = notamViewNow(), R = rules();
    if (!R) return;
    const codes = new Set(list().filter(n => n && R.fieldShut(n, when)).map(n => String(n.icao || '').toUpperCase()));
    if (!codes.size) return;
    const discs = new Map();
    if (!window.routeHidden) state.waypoints.forEach((w, i) => { const af = airfieldAtWaypoint(w); if (af) discs.set(af.name, i); });
    const shown = window.showNotam || (showAirfields && layerShownAtZoom('airfieldMinZoom'));
    octx.save();
    octx.lineCap = 'round';
    for (const code of codes) {
      const af = airfieldByIcao(code), onRoute = discs.has(code);
      if (!af || !Number.isFinite(af.lat) || !Number.isFinite(af.lng) || !(shown || onRoute)) continue;
      const p = proj(onRoute ? state.waypoints[discs.get(code)] : af), size = tune('closedFieldCrossPx');
      const from = onRoute ? waypointGeom(discs.get(code)).r : 0, to = onRoute ? from + size * 0.7 : size;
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
  NavAid.fieldClosed = { at, atWaypoint, shutAtClock, banner, draw, drawn: () => last.slice() };
  // The NOTAMs may have come in, and the map been drawn, before this file did.
  if (list().length && typeof window.draw === 'function') window.draw();
})();
