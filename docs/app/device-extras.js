'use strict';

// The phone's own hardware, in the Android app: each piece behind its own gist switch, so they
// can be chosen one by one. In a browser most of them fall back to the web's own version or do
// nothing; none of them is needed for the app to work.
//
//   featureKeepAwake         the screen stays on while a position shows (native; the web Wake
//                            Lock in gps.js covers browsers)
//   featureHaptics           the phone vibrates with every in-flight alert
//   featureBrightness        Settings -> Screen brightness, for the cockpit at night
//   featureBarometer         the pressure sensor: pressure altitude and vertical speed
//   featureBatteryWarn       a warning when the battery runs low in flight (off by default)
//   featureFullscreenFlight  the Android status bar hidden while a position shows (off by default)
//   featureOrientationLock   Settings -> Screen orientation: Auto / Portrait / Landscape (app only)
//   featureKeyboardScroll    the field being typed in scrolls above the keyboard; a map tap closes it
//
// The ADS-B receiver (gdl90.js) and the Bluetooth GPS (ble-gps.js) have their own files.
(function () {
  const feat = (k) => typeof tune !== 'function' || tune(k) === true;
  const str = (k, d) => (typeof S === 'object' && S && S[k]) || d;
  const native = (name) => {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins && C.Plugins[name]) || null;
  };
  // A connected simulator counts: it is a position source like the GPS ("sim is like gps").
  const flying = () => typeof gpsLiveOn !== 'undefined' &&
    !!(gpsLiveOn || gpsRecording || (typeof simOn !== 'undefined' && simOn));
  const call = (p, fn, arg) => { try { const r = p && p[fn] && p[fn](arg); if (r && r.catch) r.catch(() => {}); } catch (e) { /* plugin gone */ } };

  // --- keep awake ---------------------------------------------------------------------
  let awake = false;
  function syncAwake() {
    const want = feat('featureKeepAwake') && flying();
    if (want === awake) return;
    awake = want;
    call(native('KeepAwake'), want ? 'keepAwake' : 'allowSleep');
  }

  // --- haptics ------------------------------------------------------------------------
  // A warning pattern for an alert: felt in a pocket, or over engine noise that drowns the voice.
  function haptic(kind) {
    if (!feat('featureHaptics')) return false;
    const h = native('Haptics');
    if (h) { call(h, 'notification', { type: kind === 'alert' ? 'WARNING' : 'SUCCESS' }); return true; }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { return navigator.vibrate(kind === 'alert' ? [180, 90, 180] : 60); } catch (e) { return false; }
    }
    return false;
  }

  // --- brightness ---------------------------------------------------------------------
  // The pilot's own setting, kept on this device: null = the phone's own (system) brightness.
  // Native sets the screen itself; a browser cannot, so there a dark veil over the page does
  // the same job -- and it also goes below the screen's own minimum, which is what a night
  // cockpit wants.
  const BRIGHT_KEY = 'navaid.brightness';
  function brightness() {
    try { const v = localStorage.getItem(BRIGHT_KEY); return v === null ? null : Math.max(0, Math.min(1, Number(v) / 100)); } catch (e) { return null; }
  }
  function veil(v) {
    let el = document.getElementById('dim-veil');
    const op = v == null ? 0 : (1 - v) * 0.8;
    if (!op) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'dim-veil'; el.setAttribute('aria-hidden', 'true'); document.body.appendChild(el); }
    el.style.opacity = op.toFixed(2);
  }
  // "System" is -1 to the plugin, and only on Android: there it hands the screen back to the
  // phone. iOS takes the number as it is -- the screen at its very lowest, at every start of
  // the app (reported on iPhone). There, System leaves the screen alone, and gives back the
  // level the phone had only if the app changed it, read just before it first did.
  const ios = () => { const C = window.Capacitor; return !!(C && typeof C.getPlatform === 'function' && C.getPlatform() === 'ios'); };
  // The phone's own level is kept on the device while the app holds the screen, so a restart at
  // the app's level does not read that back as the phone's own (and System then restore it).
  const OWN_KEY = 'navaid.brightnessOwn';
  const ownStored = () => { try { const v = localStorage.getItem(OWN_KEY); return v === null ? null : Number(v); } catch (e) { return null; } };
  let iosOwnLevel = ownStored(), iosChanged = iosOwnLevel != null, iosGen = 0;
  async function setScreen(sb, v) {
    if (!ios()) { call(sb, 'setBrightness', { brightness: v == null ? -1 : Math.max(0.01, v) }); return; }
    // The newest setting wins: System chosen while the first change still waits on the phone's
    // own level must not be overtaken by that change landing afterwards (review).
    const gen = ++iosGen;
    if (v == null) {
      if (iosChanged && iosOwnLevel != null) call(sb, 'setBrightness', { brightness: iosOwnLevel });
      iosChanged = false;
      iosOwnLevel = null;
      try { localStorage.removeItem(OWN_KEY); } catch (e) { /* storage off */ }
      return;
    }
    if (!iosChanged) {
      let own = null;
      try {
        const r = await sb.getBrightness();
        own = r && Number.isFinite(r.brightness) && r.brightness >= 0 ? r.brightness : null;
      } catch (e) { own = null; }
      if (gen !== iosGen) return;                   // overtaken while it was asked
      iosOwnLevel = own;
      try { if (own != null) localStorage.setItem(OWN_KEY, String(own)); } catch (e) { /* storage off */ }
    }
    iosChanged = true;
    call(sb, 'setBrightness', { brightness: Math.max(0.01, v) });
  }
  function applyBrightness() {
    const on = feat('featureBrightness');
    const v = on ? brightness() : null;
    const sb = native('ScreenBrightness');
    if (sb) {
      setScreen(sb, v);
      veil(v != null && v < 0.05 ? v / 0.05 * 0.3 + 0.7 : null);   // below the screen's floor: a light veil on top
    } else veil(v);
    const range = document.getElementById('brightness-range');
    const out = document.getElementById('brightness-val');
    // On System the slider is dimmed, and sits where it would set the screen next (the last level
    // the pilot chose) -- not at a 100% that read as the app holding the screen at full.
    if (range) range.value = String(Math.round((v == null ? lastManual : v) * 100));
    if (out) out.textContent = v == null ? str('tbBrightnessAuto', 'System') : Math.round(v * 100) + '%';
    const row = document.getElementById('brightness-row'), sysRow = document.getElementById('brightness-system-row');
    const sys = document.getElementById('brightness-system');
    if (sys) sys.checked = v == null;
    if (row) { row.hidden = !on; row.classList.toggle('brightness-dimmed', v == null); }
    if (sysRow) sysRow.hidden = !on;
  }
  // The level the slider comes back to when the phone's own brightness is switched off.
  let lastManual = 0.6;
  try { const m = Number(localStorage.getItem(BRIGHT_KEY)); if (m > 0) lastManual = m / 100; } catch (e) { /* storage off */ }
  function setBrightness(pct) {
    if (pct != null) lastManual = Math.max(0, Math.min(1, pct / 100));
    try {
      if (pct == null) localStorage.removeItem(BRIGHT_KEY);
      else localStorage.setItem(BRIGHT_KEY, String(Math.round(pct)));
    } catch (e) { /* storage off: applies until reload */ }
    applyBrightness();
  }
  const range = document.getElementById('brightness-range');
  if (range) range.addEventListener('input', () => setBrightness(Number(range.value)));
  // Moving the dimmed slider is choosing a level: it switches the phone's own brightness off.
  const sysCb = document.getElementById('brightness-system');
  if (sysCb) sysCb.addEventListener('change', () => setBrightness(sysCb.checked ? null : Math.round(lastManual * 100)));

  // --- battery ------------------------------------------------------------------------
  let warnedAt = 1;                 // the lowest level already warned about this flight
  let batteryAt = 0;
  async function batteryLevel() {
    const d = native('Device');
    if (d) { const b = await d.getBatteryInfo(); return { level: b.batteryLevel, charging: !!b.isCharging }; }
    if (navigator.getBattery) { const b = await navigator.getBattery(); return { level: b.level, charging: b.charging }; }
    return null;
  }
  async function checkBattery() {
    if (!feat('featureBatteryWarn') || !flying()) { warnedAt = 1; return; }
    if (Date.now() - batteryAt < 60000) return;
    batteryAt = Date.now();
    let b = null;
    try { b = await batteryLevel(); } catch (e) { b = null; }
    if (!b || !Number.isFinite(b.level) || b.charging) return;
    for (const step of [0.1, 0.2]) {
      if (b.level <= step && warnedAt > step) {
        warnedAt = step;
        const msg = typeof S.batteryLow === 'function' ? S.batteryLow(Math.round(b.level * 100)) : 'Battery ' + Math.round(b.level * 100) + '%: plug the phone in';
        if (typeof showToast === 'function') showToast(msg, { warn: true });
        haptic('alert');
        break;
      }
    }
  }

  // --- full screen in flight ----------------------------------------------------------
  let barHidden = false;
  function syncStatusBar() {
    const want = feat('featureFullscreenFlight') && flying();
    if (want === barHidden) return;
    barHidden = want;
    call(native('StatusBar'), want ? 'hide' : 'show');
  }

  // --- barometer ----------------------------------------------------------------------
  // Pressure altitude from the standard atmosphere, and vertical speed as the slope of the last
  // ten seconds of it (a least-squares fit, so one noisy reading does not swing the needle).
  const baro = { hPa: null, pAltFt: null, vsFpm: null, at: 0, available: null };
  const hist = [];
  let baroOn = false, baroListener = null;
  const pressureAltFt = (hPa) => 145366.45 * (1 - Math.pow(hPa / 1013.25, 0.190284));
  function notePressure(hPa, t) {
    if (!Number.isFinite(hPa) || hPa <= 0) return;
    const at = Number.isFinite(t) ? t : Date.now();
    baro.hPa = hPa; baro.pAltFt = pressureAltFt(hPa); baro.at = at;
    hist.push({ t: at, ft: baro.pAltFt });
    while (hist.length && at - hist[0].t > 10000) hist.shift();
    if (hist.length >= 3) {
      const n = hist.length, mt = hist.reduce((a, p) => a + p.t, 0) / n, mf = hist.reduce((a, p) => a + p.ft, 0) / n;
      let num = 0, den = 0;
      for (const p of hist) { num += (p.t - mt) * (p.ft - mf); den += (p.t - mt) * (p.t - mt); }
      baro.vsFpm = den > 0 ? num / den * 60000 : null;
    }
  }
  async function syncBaro() {
    const want = feat('featureBarometer') && flying();
    const p = native('Barometer');
    if (want === baroOn || !p) { if (!p) baroOn = false; return; }
    baroOn = want;
    if (want) {
      try {
        const a = await p.isAvailable();
        baro.available = !!(a && a.available);
        if (!baro.available) return;
        baroListener = await p.addListener('pressure', (e) => notePressure(e && e.hPa, e && e.t));
        await p.start();
      } catch (e) { baro.available = false; }
    } else {
      if (baroListener && baroListener.remove) { try { baroListener.remove(); } catch (e) { /* gone */ } }
      baroListener = null;
      call(p, 'stop');
      baro.hPa = baro.pAltFt = baro.vsFpm = null; hist.length = 0;
    }
  }

  // --- orientation lock ---------------------------------------------------------------
  // A phone on a kneeboard flips between portrait and landscape in turbulence: the pilot can
  // lock it. Kept on this device only (navaid.orientationLock). The installed app only: a browser
  // can lock the screen only in full screen, so there the row is dimmed with the reason.
  const ORIENT_KEY = 'navaid.orientationLock';
  const ORIENTS = ['auto', 'portrait', 'landscape'];
  function orientation() {
    try { const v = localStorage.getItem(ORIENT_KEY); return ORIENTS.includes(v) ? v : 'auto'; } catch (e) { return 'auto'; }
  }
  function applyOrientation() {
    const row = document.getElementById('orientation-row');
    const sel = document.getElementById('orientation-lock');
    const on = feat('featureOrientationLock');
    const P = native('ScreenOrientation');
    if (row) {
      row.hidden = !on;
      row.classList.toggle('orientation-dimmed', !P);
      row.title = P ? str('tbOrientationTitle', '') : str('tbOrientationAppOnly', 'In the NavAid app only');
    }
    if (sel) { sel.value = orientation(); sel.disabled = !P; }
    if (!on || !P) return;
    const v = orientation();
    if (v === 'auto') call(P, 'unlock');
    else call(P, 'lock', { orientation: v });
  }
  function setOrientation(v) {
    if (!ORIENTS.includes(v)) return;
    try { if (v === 'auto') localStorage.removeItem(ORIENT_KEY); else localStorage.setItem(ORIENT_KEY, v); } catch (e) { /* storage off */ }
    applyOrientation();
  }
  const orientSel = document.getElementById('orientation-lock');
  if (orientSel) orientSel.addEventListener('change', () => setOrientation(orientSel.value));

  // --- keyboard -------------------------------------------------------------------------
  // On a small phone the keyboard covered the route field and the flight plan's lower fields:
  // when it opens, the field being typed in scrolls to the middle of what is left. A tap on the
  // map closes the keyboard (the pilot is done typing). The web view is not resized (resize:
  // none in capacitor.config.json), so the map never jumps.
  const typing = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  function keyboardShown() {
    if (!feat('featureKeyboardScroll')) return;
    const el = document.activeElement;
    if (typing(el) && el.scrollIntoView) { try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) { /* old engine */ } }
  }
  const kb = native('Keyboard');
  if (kb && typeof kb.addListener === 'function') {
    try { const r = kb.addListener('keyboardDidShow', keyboardShown); if (r && r.catch) r.catch(() => {}); } catch (e) { /* plugin gone */ }
  }
  document.addEventListener('pointerdown', (e) => {
    if (!feat('featureKeyboardScroll')) return;
    const t = e.target;
    if (!t || !t.closest || !t.closest('#map')) return;
    const el = document.activeElement;
    if (typing(el) && !el.closest('#map')) {
      el.blur();
      if (kb) call(kb, 'hide');
    }
  }, true);

  // --- the clock ----------------------------------------------------------------------
  function tick() {
    syncAwake();
    syncStatusBar();
    syncBaro();
    checkBattery();
  }
  setInterval(tick, 2000);
  applyBrightness();
  applyOrientation();

  window.NavAid = window.NavAid || {};
  NavAid.device = { haptic, baro, notePressure, pressureAltFt, setBrightness, applyBrightness, setOrientation, applyOrientation, keyboardShown, tick, checkBattery };
}());
