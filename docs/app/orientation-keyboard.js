'use strict';

// The orientation lock and the keyboard (moved out of device-extras.js, to keep the first
// download small: neither is needed before the chart draws).
//   featureOrientationLock   Settings -> Screen orientation: Auto / Portrait / Landscape (app only)
//   featureKeyboardScroll    the field being typed in scrolls above the keyboard; a map tap closes it
(function () {
  const feat = (k) => typeof tune !== 'function' || tune(k) === true;
  const str = (k, d) => (typeof S === 'object' && S && S[k]) || d;
  const native = (name) => {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins && C.Plugins[name]) || null;
  };
  const call = (p, fn, arg) => { try { const r = p && p[fn] && p[fn](arg); if (r && r.catch) r.catch(() => {}); } catch (e) { /* plugin gone */ } };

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

  applyOrientation();

  window.NavAid = window.NavAid || {};
  NavAid.orientationKeyboard = { setOrientation, applyOrientation, keyboardShown };
}());
