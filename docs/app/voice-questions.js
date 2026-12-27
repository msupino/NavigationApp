'use strict';

// Questions asked by voice in flight (#3227): "nearest airfield", "next waypoint", "time to
// destination", "frequency for Haifa". One place works out the answer, whoever asks:
//   - Siri, Shortcuts and the iPhone's Action button (App/VoiceIntents.swift calls answer());
//   - Android's app shortcuts and a Bluetooth headset's voice button (NavAidVoicePlugin.java);
//   - the mic beside the waypoint search (speech-input.js): a question is answered, a route is typed.
// The answer is written on the screen and spoken by the voice the alerts use. It reads what the app
// already shows (the watch's figures, the Divert list, the airfield panel's frequency) and changes
// nothing. The words are here in both languages, not in S: they are sentences to be heard.
// Gist switch featureVoiceQuestions.
(function () {
  const on = () => typeof tune !== 'function' || tune('featureVoiceQuestions') !== false;
  const he = () => document.documentElement.lang === 'he';
  const W = () => (he() ? HE : EN);

  const EN = {
    listening: 'Listening. Ask: nearest airfield, next waypoint, time to destination, or the frequency for a field.',
    noPosition: 'No position yet. Switch Location on.', noRoute: 'No route is loaded.', offRoute: 'You are off the route.',
    notHeard: 'Nothing heard. Try again.', notUnderstood: (t) => `Not understood: ${t}`,
    noFields: 'The airfields are not loaded yet.', noField: (t) => (t ? `No airfield called ${t}.` : 'Which airfield?'),
    noFreq: (n) => `No published frequency for ${n}.`, noMic: 'Speech input is not available on this device',
    miles: (d) => (d === '1' ? '1 mile' : `${d} miles`), minutes: (m) => (m < 1 ? 'less than a minute' : m === 1 ? '1 minute' : m < 60 ? `${m} minutes` : `${Math.floor(m / 60)} hours ${m % 60} minutes`.replace(/^1 hours/, '1 hour').replace(' 0 minutes', '').replace(/ 1 minutes$/, ' 1 minute')),
    nearest: (n, d, h, t) => `Nearest airfield: ${n}, ${d}, heading ${h}${t ? ', ' + t : ''}.`,
    next: (n, d, h, t) => `Next: ${n}, ${d}, heading ${h}${t ? ', ' + t : ''}.`,
    dest: (n, d, t) => (t ? `${n} in ${t}, ${d}.` : `${n}, ${d}. No time while standing still.`),
    freq: (n, f) => `${n}, ${f}.`,
    headset: 'Headset voice button asks NavAid',
    headsetTitle: 'The voice button of a Bluetooth headset (one press on a Bose A30) starts a question to NavAid instead of the phone\'s assistant. Android asks once which app to use',
    headsetWhy: 'Android app only. On iPhone the button starts Siri: ask "Nearest airfield in NavAid"',
  };
  const HE = {
    listening: 'מקשיב. אפשר לשאול: שדה קרוב, הנקודה הבאה, זמן ליעד, או תדר של שדה.',
    noPosition: 'אין עדיין מיקום. הפעילו את המיקום.', noRoute: 'לא נטען מסלול.', offRoute: 'אתם מחוץ למסלול.',
    notHeard: 'לא נשמע דבר. נסו שוב.', notUnderstood: (t) => `לא הובן: ${t}`,
    noFields: 'שדות התעופה עוד לא נטענו.', noField: (t) => (t ? `אין שדה בשם ${t}.` : 'איזה שדה?'),
    noFreq: (n) => `אין תדר מפורסם עבור ${n}.`, noMic: 'קלט קולי אינו זמין במכשיר זה',
    miles: (d) => (d === '1' ? 'מייל אחד' : `${d} מייל`), minutes: (m) => (m < 1 ? 'פחות מדקה' : m === 1 ? 'דקה אחת' : m < 60 ? `${m} דקות` : `${m < 120 ? 'שעה' : m < 180 ? 'שעתיים' : Math.floor(m / 60) + ' שעות'}${m % 60 ? ' ו-' + m % 60 + ' דקות' : ''}`),
    nearest: (n, d, h, t) => `השדה הקרוב: ${n}, ${d}, כיוון ${h}${t ? ', ' + t : ''}.`,
    next: (n, d, h, t) => `הנקודה הבאה: ${n}, ${d}, כיוון ${h}${t ? ', ' + t : ''}.`,
    dest: (n, d, t) => (t ? `${n} בעוד ${t}, ${d}.` : `${n}, ${d}. אין זמן כשעומדים.`),
    freq: (n, f) => `${n}, ${f}.`,
    headset: 'כפתור הקול באוזניות שואל את NavAid',
    headsetTitle: 'כפתור הקול של אוזניות Bluetooth (לחיצה אחת ב-Bose A30) פותח שאלה ל-NavAid במקום לעוזר של הטלפון. Android שואל פעם אחת באיזו אפליקציה להשתמש',
    headsetWhy: 'באפליקציית Android בלבד. ב-iPhone הכפתור מפעיל את Siri: שאלו "Nearest airfield in NavAid"',
  };

  const finite = Number.isFinite;
  const lang = () => (he() ? 'he' : 'en');
  // Written and spoken: a heading and a frequency are said digit by digit, a code letter by letter.
  const hdg = (deg) => (typeof pad3 === 'function' ? pad3(deg) : String(deg).padStart(3, '0'));
  const digits = (s) => (typeof gpsSpokenCode === 'function' ? gpsSpokenCode(s, lang()) : s);
  const nmText = (d) => String(d < 10 ? Math.round(d * 10) / 10 : Math.round(d));
  const ltr = (s) => (he() ? '⁦' + s + '⁩' : s);
  const both = (make, name, spokenName, deg, ...rest) => ({ text: make(name, rest[0], ltr(hdg(deg) + '°'), rest[1]), speech: make(spokenName, rest[0], digits(hdg(deg)), rest[1]) });
  const same = (s) => ({ text: s, speech: s });
  const fail = (s) => Object.assign(same(s), { ok: false });

  function position() {
    const own = typeof gpsOwn !== 'undefined' ? gpsOwn : null;
    const running = window.NavAid && NavAid.wear ? NavAid.wear._live() : true;
    return running && own && finite(own.lat) && finite(own.lng) ? own : null;
  }
  const speedKt = () => (typeof gpsLastGS !== 'undefined' && finite(gpsLastGS) && gpsLastGS >= 20 ? gpsLastGS : null);
  const nameOf = (af) => (he() ? af.he : af.en) || af.name;

  function nearest() {
    const w = W(), pos = position();
    if (!pos) return fail(w.noPosition);
    const row = NavAid.divert && NavAid.divert.nearest(pos, 1)[0];
    if (!row) return fail(w.noFields);
    const kt = speedKt(), deg = typeof toMagnetic === 'function' ? toMagnetic(row.brgTrue) : Math.round(row.brgTrue);
    return both(w.nearest, nameOf(row.af) + ' (' + ltr(row.af.name) + ')', nameOf(row.af), deg,
      w.miles(nmText(row.dist)), kt ? w.minutes(Math.round(row.dist / kt * 60)) : '');
  }

  // The watch's own figures, so the answer is what the watch and the lock screen say.
  function flight() {
    const w = W(), wps = (typeof state !== 'undefined' && state.waypoints) || [];
    if (wps.length < 2) return { why: w.noRoute };
    if (!position()) return { why: w.noPosition };
    const m = NavAid.wear._navMessage(wps, Date.now());
    return !m.fix ? { why: w.noPosition } : m.offRoute ? { why: w.offRoute } : { m, wps };
  }
  const spokenPoint = (wp, label) => (typeof gpsSpokenWaypoint === 'function' ? gpsSpokenWaypoint(wp, label, lang()) : label);
  const mins = (sec) => (sec == null ? '' : W().minutes(Math.round(sec / 60)));
  function next() {
    const f = flight(), n = f.m && f.m.next;
    if (!n) return fail(f.why || W().noRoute);
    return both(W().next, n.name, spokenPoint(f.wps[n.idx], n.name), n.brgMag, W().miles(nmText(n.distNm)), mins(n.eteSec));
  }
  function destination() {
    const f = flight(), d = f.m && f.m.dest;
    if (!d) return fail(f.why || W().noRoute);
    const say = (name) => W().dest(name, W().miles(nmText(d.distNm)), mins(d.eteSec));
    return { text: say(d.name), speech: say(spokenPoint(f.wps[f.wps.length - 1], d.name)) };
  }

  // "Haifa", "חיפה", "לחיפה", "LLHA", "lima lima hotel alpha", "Rosh Pinna": the airfield meant.
  const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9א-ת ]/g, ' ').replace(/([a-z])\1/g, '$1').replace(/\s+/g, ' ').trim();
  function fieldNamed(said) {
    const list = Array.isArray(window.airfields) ? window.airfields : [];
    const spelled = NavAid.speechInput ? NavAid.speechInput.spokenToQuery(said).replace(/ /g, '') : '';
    const byCode = list.find((a) => a.name === String(said).trim().toUpperCase() || a.name === spelled);
    if (byCode) return byCode;
    const q = plain(said), bare = q.replace(/^[בלהמ](?=[א-ת]{3})/, '');
    if (!q) return null;
    const names = (a) => [a.en, a.he].filter(Boolean).map(plain);
    return list.find((a) => names(a).some((n) => n === q || n === bare)) ||
      list.find((a) => names(a).some((n) => (' ' + q + ' ').includes(' ' + n + ' ') || (' ' + bare + ' ').includes(' ' + n + ' '))) ||
      (q.length > 3 ? list.find((a) => names(a).some((n) => n.startsWith(q) || n.startsWith(bare))) : null) || null;
  }
  function frequency(place) {
    const w = W();
    if (!Array.isArray(window.airfields) || !window.airfields.length) return fail(w.noFields);
    const af = fieldNamed(place);
    if (!af) return fail(w.noField(String(place || '').trim()));
    // As the airfield panel shows it: the pilot's own correction, a NOTAM's change, else the published one.
    const change = typeof airfieldFreqChangeFor === 'function' ? airfieldFreqChangeFor(af, 'tower') : null;
    const f = change ? change.freq : freqClean(typeof airfieldPrimaryText === 'function' ? airfieldPrimaryText(af) : '');
    if (!f) return fail(w.noFreq(nameOf(af)));
    return { text: w.freq(nameOf(af) + ' (' + ltr(af.name) + ')', ltr(f)), speech: w.freq(nameOf(af), gpsSpokenFreq(f, lang())) };
  }

  // What was asked, or null when it was no question (a route to type). Frequency first: "frequency for
  // the nearest field" names a frequency.
  function parse(said) {
    const t = ' ' + String(said || '').toLowerCase().replace(/[?.,!]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
    const f = /\b(?:frequency|frequencies|freq)\b(.*)$/.exec(t) || /\sתדר(?:ים)?\s(.*)$/.exec(t);
    if (f) {
      const after = f[1].replace(/^\s*(?:for|of|at|in|to|the|של|עבור|ב|ל)\s+/, ' ').replace(/^\s*(?:the|שדה)\s+/, ' ').trim();
      const before = t.slice(0, f.index).replace(/\b(?:what|what's|whats|is|the|give|me|tell)\b|\sמה\s/g, ' ').trim();
      const place = after || before;
      return /^(?:the )?(?:nearest|closest)\b|קרוב/.test(place) ? { kind: 'nearestFrequency' } : { kind: 'frequency', place };
    }
    if (/\b(?:nearest|closest)\b|\s(?:ה?שדה )?ה?קרוב(?:ה|ים)?\s/.test(t)) return { kind: 'nearest' };
    if (/\bnext (?:waypoint|way point|point|turn)\b|\bwhat(?:'s| is) next\b|\sה?נקודה ה?באה\s|\sה?נקודת ציון ה?באה\s/.test(t)) return { kind: 'next' };
    if (/\b(?:time|how long|how far|distance)\b.*\bdestination\b|\bdestination\b|\bwhen do (?:we|i) (?:arrive|land)\b|\bhow long to go\b|\sה?יעד\s|\sליעד\s|\sמתי (?:מגיעים|נגיע|אגיע|נוחתים|ננחת)\s|\sכמה (?:זמן )?(?:נשאר|נותר)\s/.test(t)) return { kind: 'destination' };
    return null;
  }

  function answer(kind, place) {
    try {
      if (kind === 'nearest') return Object.assign({ ok: true }, nearest());
      if (kind === 'next') return Object.assign({ ok: true }, next());
      if (kind === 'destination') return Object.assign({ ok: true }, destination());
      if (kind === 'frequency') return Object.assign({ ok: true }, frequency(place));
      if (kind === 'nearestFrequency') {
        const pos = position(), row = pos && NavAid.divert.nearest(pos, 1)[0];
        return Object.assign({ ok: true }, row ? frequency(row.af.name) : fail(W().noPosition));
      }
    } catch (e) { /* a figure missing: said as not understood below */ }
    return fail(W().notUnderstood(String(place || kind || '')));
  }
  // On the screen and aloud. The question was the wish to hear it: also with the voice alerts off.
  function tell(a) {
    if (typeof showToast === 'function') showToast(a.text, a.ok ? { ms: 9000 } : undefined);
    if (typeof speakOnDemand === 'function') return speakOnDemand(a.speech);
    return Promise.resolve();
  }
  function ask(kind, place) { const a = answer(kind, place); tell(a); return a; }

  const plugin = () => {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins && C.Plugins.NavAidVoice) || null;
  };
  // Listen once and answer, through the headset's microphone when one is connected.
  async function listen() {
    const I = NavAid.speechInput, w = W(), P = plugin();
    if (!on() || !I) return null;
    if (!I.available()) { tell(fail(w.noMic)); return null; }
    if (typeof speakOnDemandStop === 'function') speakOnDemandStop();
    if (typeof showToast === 'function') showToast(w.listening, { ms: 7000 });
    const mic = (use) => (P && P.headsetMic ? P.headsetMic({ on: use }).catch(() => {}) : Promise.resolve());
    await mic(true);
    let said;
    try { said = await I.hear(); } finally { await mic(false); }
    if (said === undefined) return null;            // stopped by hand
    if (!said) { tell(fail(w.notHeard)); return null; }
    const q = parse(said);
    // A bare airfield name is a question for its frequency.
    if (!q && fieldNamed(said)) return ask('frequency', said);
    if (!q) { tell(fail(w.notUnderstood(said))); return null; }
    return ask(q.kind, q.place);
  }

  // Android: a shortcut or the headset's button (NavAidVoicePlugin.java), also the one that started the app.
  const KINDS = ['nearest', 'next', 'destination'];
  function fromPhone(e) {
    const q = e && e.q;
    if (!on()) return;
    if (KINDS.includes(q)) ask(q); else if (q === 'listen') listen();
  }

  // Settings: the headset's button. Off until the pilot wants it, as the press is the assistant's.
  async function headsetRow() {
    const after = document.getElementById('voice-headset-slot');
    if (!after || document.getElementById('voice-headset')) return;
    const P = plugin(), w = W();
    const row = document.createElement('label');
    row.className = 'navtoggle';
    row.title = P ? w.headsetTitle : w.headsetWhy;
    const box = document.createElement('input');
    box.type = 'checkbox'; box.id = 'voice-headset';
    const text = document.createElement('span');
    text.textContent = w.headset;
    row.append(box, text);
    after.replaceWith(row);
    if (!P || !P.headsetButton) {
      box.setAttribute('aria-disabled', 'true');
      row.classList.add('navtoggle-disabled');
      box.addEventListener('click', (ev) => { ev.preventDefault(); if (typeof showToast === 'function') showToast(w.headsetWhy); });
      return;
    }
    const show = (r) => { box.checked = !!(r && r.on); };
    P.headsetButton({}).then(show).catch(() => {});
    box.addEventListener('change', () => { P.headsetButton({ on: box.checked }).then(show).catch(() => { box.checked = !box.checked; }); });
  }

  window.NavAid = window.NavAid || {};
  window.NavAid.voice = { answer, ask, parse, listen, fieldNamed, _fromPhone: fromPhone };
  const P = plugin();
  if (P && typeof P.addListener === 'function') { try { P.addListener('ask', fromPhone); } catch (e) { /* an older app */ } }
  headsetRow();
})();
