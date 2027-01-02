'use strict';

// What closes a runway, and which end the wind favours: one set of rules for the home-screen
// widget (home-widget.js, take-off), the watch's destination weather (watch-extras.js) and the
// landing card (landing-card.js). The phone widgets keep the take-off rules natively, held to
// these by mobile/testdata/home-widget-cases.json.
(function () {
  const PAIR = /^\d{1,2}[LRC]?\/\d{1,2}[LRC]?$/;

  // A field's runways as "10/28". Some fields (Masada, Rishon LeZion) carry only the published
  // dimensions of theirs.
  function pairs(af) {
    const named = (af && Array.isArray(af.runways) ? af.runways : [])
      .map(p => String(typeof p === 'string' ? p : (p && p.name) || '').trim()).filter(p => PAIR.test(p));
    if (named.length) return named;
    return (af && Array.isArray(af.runwayDims) ? af.runwayDims : []).map(d => String((d && d.rwy) || '').trim()).filter(p => PAIR.test(p));
  }
  // The published length and width for landing on `end`: its own (Rosh Pina 15 is longer than 33),
  // else its runway's.
  function dims(af, end) {
    const all = af && Array.isArray(af.runwayDims) ? af.runwayDims : [];
    return all.find(d => d.rwy === end) || all.find(d => String(d.rwy).split('/').includes(end)) || null;
  }

  const TKOF = /TKOF|TAKE-?OFF|DEP/, LDG = /\b(LDG|LANDING)\b/;
  // A NOTAM that closes the whole field, however it calls it: Masada's is an "AIRSTRIP".
  const closesField = (n) => /^FA/.test((n && n.type) || '') &&
    /^\W*(AD|AERODROME|AIRFIELD|AIRSTRIP)\s+(IS\s+)?(CLSD|CLOSED)\b/.test(String(n.text || '').toUpperCase());
  // Plain daily hours within its dates (item D: "0700-0900 1300-1500", UTC), as [from, to] in minutes.
  // Null for none, and for hours with dates in them: not worked out, the closure holds throughout.
  function daily(n) {
    const s = String((n && n.sched) || '').trim(), min = (x) => +x.slice(0, 2) * 60 + +x.slice(2);
    if (!/^(DLY\s+)?\d{4}-\d{4}([\s,]+\d{4}-\d{4})*$/i.test(s)) return null;
    return s.match(/\d{4}-\d{4}/g).map(w => w.split('-').map(min));
  }
  const inDay = (day, at) => {
    const m = Math.floor(at / 60e3) % 1440;
    return !day || day.some(([a, b]) => (a <= b ? m >= a && m < b : m >= a || m < b));
  };
  const shutNow = (n, at) => inForce(n, at) && inDay(daily(n), at);
  // ...in force at `at`.
  const fieldShut = (n, at) => closesField(n) && shutNow(n, at);
  // The runway ends a NOTAM closes, of `runways` ("10/28"), for take-off or, with use 'ldg', for
  // landing. Not one closed only for the other, or to large aircraft only, nor a taxiway beside it.
  function closedEnds(n, icao, runways, use) {
    if (!n || String(n.icao || '').toUpperCase() !== icao) return [];
    const all = runways.flatMap(p => p.split('/')), t = String(n.text || '').toUpperCase();
    if (closesField(n)) return all;
    const mine = use === 'ldg' ? LDG : TKOF, other = use === 'ldg' ? TKOF : LDG;
    const out = [];
    const re = /(\S+\s+)?\bRWY\s*(\d{2}[LRC]?)(?:\s*\/\s*(\d{2}[LRC]?))?\s+(?:IS\s+)?(?:CLSD|CLOSED)\b([^.]*)/g;
    for (let m; (m = re.exec(t));) {
      if (/^OF\s/.test(m[1] || '')) continue;                          // "TWY A S OF RWY 10/28 CLSD"
      if (/\bACFT\b|WINGSPAN|MTOW/.test(m[4])) continue;
      if (other.test(m[4]) && !mine.test(m[4])) continue;
      for (const e of [m[2], m[3]]) if (e && all.includes(e) && !out.includes(e)) out.push(e);
    }
    return out;
  }
  const ms = (v) => { const x = Date.parse(v || ''); return Number.isFinite(x) ? x : null; };
  const list = () => (typeof notams !== 'undefined' && Array.isArray(notams) ? notams : []);
  const inForce = (n, at) => { const a = ms(n && n.start), b = ms(n && n.end); return (a === null || a <= at) && (b === null || b >= at); };
  function closures(icao, runways, use) {
    return list().map(n => ({ ends: closedEnds(n, icao, runways, use), from: ms(n && n.start), to: ms(n && n.end), day: daily(n) })).filter(c => c.ends.length);
  }
  // The ends closed at the time `at`.
  function shutAt(icao, runways, use, at) {
    return new Set(list().filter(n => shutNow(n, at)).flatMap(n => closedEnds(n, icao, runways, use)));
  }

  // Landing banned with the runway open: "LDG PROHIBITED EXC PPR FLT..." (Haifa). 'ppr' when prior
  // permission or ATC lifts it, 'no' when nothing does, null when it is not banned (or only for
  // some aircraft).
  function landingBan(n, icao) {
    if (!n || String(n.icao || '').toUpperCase() !== icao) return null;
    const m = /(?:^|[.;,]\s*)(?:LDG|LANDINGS?)\s+(?:IS\s+|ARE\s+)?(?:PROHIBITED|NOT\s+(?:AVBL|PERMITTED|ALLOWED))\b([^.]*)/.exec(String(n.text || '').toUpperCase());
    if (!m || /^\s*(?:FOR|TO)\b/.test(m[1])) return null;
    return /\bPPR\b|\bPERMISSION\b|\bATC\b|\bAPPROVAL\b|\bCOOR/.test(m[1]) ? 'ppr' : 'no';
  }
  function landingBanAt(icao, at) {
    const all = list().filter(n => inForce(n, at)).map(n => landingBan(n, icao));
    return all.includes('no') ? 'no' : all.includes('ppr') ? 'ppr' : null;
  }

  // The end with the most headwind; one that is shut gives way to another into the wind, never to
  // one with a tailwind. Null when there is none. { end, headKt, crossKt, crossSide, shut }
  function favoured(runways, dirMag, kt, shut) {
    const aw = window.NavAid && NavAid.afWind;
    if (!aw) return null;
    let any = null, open = null;
    for (const e of runways.flatMap(p => p.split('/'))) {
      const c = aw.endComponents(e, dirMag, kt);
      if (!c) continue;
      c.shut = !!(shut && shut.has(e));
      if (!any || c.headKt > any.headKt) any = c;
      if (!c.shut && c.headKt > 0.01 && (!open || c.headKt > open.headKt)) open = c;
    }
    return any && any.shut && open ? open : any;
  }

  window.NavAid = window.NavAid || {};
  NavAid.runwayRules = { pairs, dims, closesField, fieldShut, daily, inDay, closedEnds, closures, shutAt, landingBan, landingBanAt, inForce, favoured };
})();
