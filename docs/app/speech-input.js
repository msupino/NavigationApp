'use strict';

// Speak a route instead of typing it on a bumpy flight: the mic beside the waypoint search.
// Tap it to listen; tap it again while it listens to stop.
// "lima lima hotel zulu bazra deror" -> LLHZ BAZRA DEROR; "one two two decimal eight" -> 122.8.
// What was heard goes into the search box, where the pilot sees it and presses Enter (or fixes
// it) -- nothing is applied unseen. A question ("next waypoint") is answered instead: voice-questions.js.
//
// The installed app: the phone's own recogniser (@capacitor-community/speech-recognition; on
// iOS it asks for the microphone and speech recognition the first time). A browser: the Web
// Speech API where there is one. Neither: the mic is dimmed with the reason (dim, never hide).
// Gist switch featureSpeechInput.
(function () {
  const on = () => typeof tune !== 'function' || tune('featureSpeechInput') !== false;
  const str = (k, d) => (typeof S === 'object' && S && S[k] != null) ? S[k] : d;

  const PHONETIC = {
    alpha: 'A', alfa: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G',
    hotel: 'H', india: 'I', juliet: 'J', juliett: 'J', kilo: 'K', lima: 'L', mike: 'M', november: 'N',
    oscar: 'O', papa: 'P', quebec: 'Q', romeo: 'R', sierra: 'S', tango: 'T', uniform: 'U',
    victor: 'V', whiskey: 'W', whisky: 'W', xray: 'X', 'x-ray': 'X', yankee: 'Y', zulu: 'Z',
  };
  const DIGITS = {
    zero: '0', one: '1', two: '2', three: '3', tree: '3', four: '4', five: '5', fife: '5', six: '6',
    seven: '7', eight: '8', nine: '9', niner: '9',
    'אפס': '0', 'אחת': '1', 'אחד': '1', 'שתיים': '2', 'שתים': '2', 'שניים': '2', 'שלוש': '3', 'שלש': '3',
    'ארבע': '4', 'חמש': '5', 'שש': '6', 'שבע': '7', 'שמונה': '8', 'תשע': '9',
  };
  const POINT = new Set(['decimal', 'point', 'dot', 'נקודה', 'דצימל']);

  // The recogniser's words -> what the search box understands.
  function spokenToQuery(text) {
    const toks = String(text || '').toLowerCase().replace(/[,;:!?]/g, ' ').split(/\s+/).filter(Boolean);
    const out = [];
    let letters = '', number = '';
    const flush = () => {
      if (letters) { out.push(letters); letters = ''; }
      if (number) { out.push(number.replace(/\.$/, '')); number = ''; }
    };
    for (const t of toks) {
      if (PHONETIC[t]) { if (number) flush(); letters += PHONETIC[t]; continue; }
      if (DIGITS[t] != null) { if (letters) flush(); number += DIGITS[t]; continue; }
      if (POINT.has(t) && number && !number.includes('.')) { number += '.'; continue; }
      if (/^\d+([.,]\d+)?$/.test(t)) { if (letters) flush(); number += t.replace(',', '.'); continue; }
      flush();
      out.push(/[a-z]/.test(t) ? t.toUpperCase() : t);
    }
    flush();
    return out.join(' ');
  }

  function nativeRec() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.SpeechRecognition) || null;
  }
  const WebRec = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const lang = () => (document.documentElement.lang === 'he' ? 'he-IL' : 'en-US');

  // A second tap on the mic while it listens stops it: set while listening, cleared after.
  let cancel = null;

  // -> the words heard, or null.
  async function listenNative(P) {
    try {
      const a = typeof P.available === 'function' ? await P.available() : { available: true };
      if (!a || !a.available) return null;
      if (typeof P.requestPermissions === 'function') {
        const p = await P.requestPermissions();
        if (p && p.speechRecognition && p.speechRecognition !== 'granted') return null;
      }
      if (cancelled) return null; // stopped while the permission prompt was up
      // Stopping resolves at once: a recogniser that never answers stop() can't hold the mic on.
      const stopped = new Promise((resolve) => {
        cancel = () => {
          try { if (typeof P.stop === 'function') Promise.resolve(P.stop()).catch(() => {}); } catch (e) { /* */ }
          resolve(null);
        };
      });
      const r = await Promise.race([P.start({ language: lang(), maxResults: 1, partialResults: false, popup: false }), stopped]);
      return (r && r.matches && r.matches[0]) || null;
    } catch (e) { return null; }
  }
  function listenWeb(R) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      try {
        const rec = new R();
        rec.lang = lang();
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = (e) => finish(e.results && e.results[0] && e.results[0][0] ? e.results[0][0].transcript : null);
        rec.onerror = () => finish(null);
        rec.onend = () => finish(null);
        cancel = () => { try { rec.abort(); } catch (e) { /* */ } finish(null); };
        rec.start();
      } catch (e) { finish(null); }
    });
  }

  let busy = false, cancelled = false;
  function stop() {
    if (!busy) return;
    cancelled = true;
    const c = cancel;
    cancel = null;
    if (c) c();
  }
  // One listen: the words, null when nothing was heard, undefined when it was stopped by hand.
  async function hear() {
    if (busy) { stop(); return undefined; }
    const btn = document.getElementById('search-mic');
    const P = nativeRec(), R = WebRec();
    if (!P && !R) return null;
    busy = true;
    cancelled = false;
    if (btn) {
      btn.setAttribute('aria-pressed', 'true'); btn.classList.add('listening');
      const t = str('searchMicStop', 'Listening. Tap again to stop');
      btn.title = t; btn.setAttribute('aria-label', t);
    }
    let heard = null;
    try { heard = P ? await listenNative(P) : await listenWeb(R); } finally {
      busy = false;
      cancel = null;
      if (btn) { btn.setAttribute('aria-pressed', 'false'); btn.classList.remove('listening'); }
      sync();
    }
    return cancelled ? undefined : heard;
  }
  async function listen() {
    const heard = await hear();
    if (heard === undefined) return null;
    // A question ("nearest airfield") is answered (voice-questions.js); anything else is a route to type.
    const V = window.NavAid && NavAid.voice, ask = V && heard ? V.parse(heard) : null;
    if (ask && (typeof tune !== 'function' || tune('featureVoiceQuestions') !== false)) { V.ask(ask.kind, ask.place); return heard; }
    const q = heard ? spokenToQuery(heard) : '';
    const input = document.getElementById('wp-search');
    if (q && input) {
      input.value = q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    } else if (typeof showToast === 'function') {
      showToast(str('searchMicNothing', 'Nothing heard. Try again, or type.'));
    }
    return q || null;
  }

  function sync() {
    const btn = document.getElementById('search-mic');
    if (!btn) return;
    btn.hidden = !on();
    const can = !!(nativeRec() || WebRec());
    btn.classList.toggle('search-mic-dimmed', !can);
    btn.setAttribute('aria-disabled', can ? 'false' : 'true');
    const t = can ? str('searchMicTitle', 'Speak the route') : str('searchMicUnavailable', 'Speech input is not available on this device');
    btn.title = t;
    btn.setAttribute('aria-label', t);
  }
  const btn = document.getElementById('search-mic');
  if (btn) {
    btn.addEventListener('click', () => {
      if (btn.getAttribute('aria-disabled') === 'true') { if (typeof showToast === 'function') showToast(btn.title); return; }
      listen();
    });
  }
  sync();

  window.NavAid = window.NavAid || {};
  window.NavAid.speechInput = { spokenToQuery, listen, hear, stop, sync, available: () => !!(nativeRec() || WebRec()) };
})();
