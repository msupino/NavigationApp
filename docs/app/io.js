'use strict';

// Shared helper: attach a top-right '✕' close button to a .modal box. The
// inspector's #insp-close already uses this pattern; modals now match it
// (plate viewer, charts modal, flight plan) — see issue thread on toolbar
// cleanup. `onClose` is invoked when the user clicks the X.
// Drag-to-move on a modal's title bar, with the position remembered per UI language
// (navLangPosKey). Returns a cleanup function that detaches the window-level listeners,
// so re-opening a dialog cannot accumulate stale handlers.
function makeModalDraggable(el, handle, key) {
  let dx = 0, dy = 0, dragging = false;
  // `left`/`top` are resolved by the browser against the element's offset parent, which is
  // not always the window. Under the phone deck the flight plan's backdrop is inset -- below
  // the strip, above the deck -- so a position measured in viewport coordinates and written
  // as left/top landed the panel a strip's height too low, and the drift compounded on every
  // open, because closing stored the viewport position it had just been moved to.
  // Everything below works in FRAME coordinates: the offset parent's own box.
  function frame() {
    const p = el.offsetParent;
    if (p && p !== document.body && p !== document.documentElement) {
      const r = p.getBoundingClientRect();
      return { left: r.left, top: r.top, w: p.clientWidth, h: p.clientHeight };
    }
    return { left: 0, top: 0, w: window.innerWidth, h: window.innerHeight };
  }
  // Where the panel may go: the visible frame -- its backdrop, which on a phone is the space
  // between the strip and the deck -- even when the panel is positioned against the window
  // (position: fixed, which a drag sets). Clamped to the window alone, a dragged panel could go
  // up under the strip, or over it, and take its title bar and close button with it.
  function clamp(x, y) {
    const f = frame();
    const back = el.closest && el.closest('.modal-back');
    const b = back ? back.getBoundingClientRect() : { left: f.left, top: f.top, right: f.left + f.w, bottom: f.top + f.h };
    // ...and never up under the desktop menu bar (menuFloorY): the title bar and close button
    // would go with it.
    const floor = typeof menuFloorY === 'function' ? menuFloorY() : 0;
    const minX = b.left - f.left, minY = Math.max(b.top, floor) - f.top;
    return {
      x: Math.max(minX, Math.min(b.right - f.left - el.offsetWidth, x)),
      y: Math.max(minY, Math.min(b.bottom - f.top - el.offsetHeight, y)),
    };
  }
  function setPos(x, y) {
    const c = clamp(x, y);
    el.style.left = c.x + 'px';
    el.style.top = c.y + 'px';
    el.style.margin = '0';
  }
  if (key) {
    try {
      const raw = navLangPosRead(key);
      if (raw) {
        const p = JSON.parse(raw);
        // Pin first: on a flex-centred, position:relative modal (the NOTAM and MET lists)
        // left/top would OFFSET the centred spot, not replace it. Absolute, not fixed, keeps
        // the backdrop as the frame the position was stored in.
        const pos = getComputedStyle(el).position;
        if (pos !== 'fixed' && pos !== 'absolute') el.style.position = 'absolute';
        setPos(p.x, p.y);
      }
    } catch (e) { /* no stored position */ }
  }
  // A panel is placed before it is filled: the flight plan is positioned on its title bar
  // and then grows a profile strip and a leg table under it. Clamped once, while it was two
  // rows tall, it ended with its last rows under the deck -- which is the "I cannot see the
  // buttons" report. Re-clamp whenever the panel's own size changes, but only if it is
  // parked at a position of its own; an unpositioned modal is laid out by the flexbox and
  // must stay that way.
  let sizeWatch = null;
  if (typeof ResizeObserver === 'function') {
    sizeWatch = new ResizeObserver(() => {
      if (dragging || !el.style.top) return;
      setPos(parseFloat(el.style.left) || 0, parseFloat(el.style.top) || 0);
    });
    try { sizeWatch.observe(el); } catch (e) { sizeWatch = null; }
  }
  function start(cx, cy) {
    const r = el.getBoundingClientRect();
    const f = frame();
    // Pin to the frame's coordinates first: a flex-centred modal has no left/top of its
    // own, so writing them mid-drag made the window jump to a different origin.
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') el.style.position = 'fixed';
    el.style.margin = '0';
    el.style.left = (r.left - f.left) + 'px';
    el.style.top = (r.top - f.top) + 'px';
    dx = cx - r.left; dy = cy - r.top;
    dragging = true;
  }
  function move(cx, cy) {
    if (!dragging) return;
    const f = frame();
    setPos(cx - dx - f.left, cy - dy - f.top);
  }
  function end() {
    if (!dragging) return;
    dragging = false;
    if (!key) return;
    const r = el.getBoundingClientRect();
    const f = frame();
    try {
      localStorage.setItem(navLangPosKey(key),
        JSON.stringify({ x: r.left - f.left, y: r.top - f.top }));
    } catch (e) { /* storage unavailable */ }
  }
  function onMouseDown(e) {
    e.preventDefault();
    start(e.clientX, e.clientY);
    const onMove = ev => move(ev.clientX, ev.clientY);
    const onUp = () => {
      end();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }
  function onTouchStart(e) {
    if (e.touches.length !== 1) return;
    e.preventDefault();
    start(e.touches[0].clientX, e.touches[0].clientY);
  }
  function onTouchMove(e) {
    if (!dragging || e.touches.length !== 1) return;
    e.preventDefault();
    move(e.touches[0].clientX, e.touches[0].clientY);
  }
  handle.addEventListener('mousedown', onMouseDown);
  handle.addEventListener('touchstart', onTouchStart, { passive: false });
  window.addEventListener('touchmove', onTouchMove, { passive: false });
  window.addEventListener('touchend', end);
  window.addEventListener('touchcancel', end);
  handle.classList.add('modal-drag-handle');
  return function cleanup() {
    handle.removeEventListener('mousedown', onMouseDown);
    handle.removeEventListener('touchstart', onTouchStart, { passive: false });
    window.removeEventListener('touchmove', onTouchMove, { passive: false });
    window.removeEventListener('touchend', end);
    window.removeEventListener('touchcancel', end);
    if (sizeWatch) { sizeWatch.disconnect(); sizeWatch = null; }
  };
}

// Bottom-right corner grip that resizes `el` 1:1 with the pointer, shared by the inspector and
// the NOTAM / SIGMET / AIRMET lists. CSS `resize` is not used: its handle sits where the writing
// direction puts it, and on a flex-centred modal widening moved both edges, so the corner
// tracked at half the cursor's speed. The grip pins the top-left first, which makes right and
// bottom the free edges in either direction. A modal laid out by the flexbox is taken out of it
// (absolute, inside its backdrop) at that moment.
// opts: className (extra grip class), minW / minH, enabled() (false = the grip does nothing),
// onStart() before pinning, onEnd() after a resize (save the size there).
function attachResizeGrip(el, opts) {
  const o = opts || {};
  const minW = o.minW || 240, minH = o.minH || 180;
  const enabled = typeof o.enabled === 'function' ? o.enabled : () => true;
  const grip = document.createElement('div');
  grip.className = (o.className ? o.className + ' ' : '') + 'resize-grip';
  grip.title = S.inspResize || 'Resize';
  grip.setAttribute('aria-hidden', 'true');   // pointer affordance; the panel is not a widget
  el.appendChild(grip);
  let sx = 0, sy = 0, sw = 0, sh = 0;
  // left/top resolve against the offset parent, which is not always the window: on a phone the
  // list's backdrop is inset between the strip and the deck, and a viewport position written as
  // left/top dropped the box a strip's height the moment the corner was grabbed. Same frame
  // rule as makeModalDraggable.
  const frame = () => {
    const p = el.offsetParent;
    if (getComputedStyle(el).position !== 'fixed' && p && p !== document.body && p !== document.documentElement) {
      const r = p.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.left + p.clientWidth, bottom: r.top + p.clientHeight };
    }
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  };
  const onMove = e => {
    if (!enabled()) return;
    // Clamped to the frame: a box grown past the screen leaves its controls out of reach.
    const r = el.getBoundingClientRect();
    const f = frame();
    const maxW = Math.max(minW, f.right - r.left - 8);
    const maxH = Math.max(minH, f.bottom - r.top - 8);
    el.style.width = Math.min(maxW, Math.max(minW, sw + (e.clientX - sx))) + 'px';
    el.style.height = Math.min(maxH, Math.max(minH, sh + (e.clientY - sy))) + 'px';
  };
  const onUp = e => {
    grip.releasePointerCapture?.(e.pointerId);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    // Only a gesture that changed the size is one to save: a stray click on the corner stored
    // the size the box happened to have as the pilot's own, and it then opened at that size.
    const r = el.getBoundingClientRect();
    const changed = Math.abs(r.width - sw) >= 1 || Math.abs(r.height - sh) >= 1;
    if (changed && enabled() && o.onEnd) o.onEnd();
  };
  grip.addEventListener('pointerdown', e => {
    if (!enabled()) return;
    e.preventDefault();
    e.stopPropagation();          // a title-bar drag and the map must not see this
    if (o.onStart) o.onStart();
    const r = el.getBoundingClientRect();
    const pos = getComputedStyle(el).position;
    if (pos !== 'fixed' && pos !== 'absolute') { el.style.position = 'absolute'; el.style.margin = '0'; }
    const f = frame();
    el.style.left = Math.round(r.left - f.left) + 'px';
    el.style.top = Math.round(r.top - f.top) + 'px';
    el.style.right = 'auto';
    sx = e.clientX; sy = e.clientY; sw = r.width; sh = r.height;
    grip.setPointerCapture?.(e.pointerId);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  return grip;
}

// Makes a hand-built window behave like createDraggableModal's: role="dialog", a name from its
// visible title, focus moved inside on open and handed back when the backdrop leaves the page.
// The restore watches the DOM rather than each window's close(), because these windows have
// several ways out (X, Escape, backdrop, a sibling chart opening) and not all call one function.
// aria-modal only when the backdrop blocks (`modal: false` for a click-through panel).
function makeWindowAccessible(back, box, titleEl, options) {
  const opts = options || {};
  if (!box.getAttribute('role')) box.setAttribute('role', 'dialog');
  if (opts.modal !== false) box.setAttribute('aria-modal', 'true');
  if (titleEl && !box.getAttribute('aria-labelledby')) {
    if (!titleEl.id) titleEl.id = 'win-title-' + (makeWindowAccessible._n = (makeWindowAccessible._n || 0) + 1);
    box.setAttribute('aria-labelledby', titleEl.id);
  }
  const prev = document.activeElement;
  const stop = box.querySelector('.modal-close-x') || box.querySelector('button, input, select, textarea, [href]');
  if (stop) { try { stop.focus({ preventScroll: true }); } catch (e) { /* */ } }
  if (typeof MutationObserver !== 'function') return;
  const mo = new MutationObserver(() => {
    if (back.isConnected) return;
    mo.disconnect();
    if (prev && prev.isConnected) { try { prev.focus({ preventScroll: true }); } catch (e) { /* */ } }
  });
  mo.observe(document.body, { childList: true });
}
window.makeWindowAccessible = makeWindowAccessible;

function addModalCloseX(box, onClose, options = {}) {
  const x = document.createElement('button');
  x.className = 'modal-close-x';
  x.type = 'button';
  x.textContent = '✕';
  x.setAttribute('aria-label', (window.S && S.modalCloseTitle) || 'Close');
  x.title = (window.S && S.modalCloseTitle) || 'Close';
  x.onclick = onClose;
  const actions = Array.isArray(options.actions) ? options.actions.filter(Boolean) : [];
  if (actions.length) {
    const actionWrap = document.createElement('div');
    actionWrap.className = 'modal-close-actions';
    for (const action of actions) actionWrap.appendChild(action);
    actionWrap.appendChild(x);
    box.appendChild(actionWrap);
    return;
  }
  box.appendChild(x);
}

const OPEN_CHART_MODAL_KEY = 'navaid.openChartModal';

function rememberOpenChartModal(kind) {
  if (!kind) return;
  try { sessionStorage.setItem(OPEN_CHART_MODAL_KEY, kind); } catch (e) { /* */ }
}

function readOpenChartModal() {
  try { return sessionStorage.getItem(OPEN_CHART_MODAL_KEY) || ''; }
  catch (e) { return ''; }
}

function clearOpenChartModal(kind) {
  try {
    const current = sessionStorage.getItem(OPEN_CHART_MODAL_KEY);
    if (!kind || current === kind) sessionStorage.removeItem(OPEN_CHART_MODAL_KEY);
  } catch (e) { /* */ }
}

function closeOpenChartModals() {
  for (const back of Array.from(document.querySelectorAll('.modal-back[data-chart-modal]'))) {
    if (typeof back._navaidClose === 'function') back._navaidClose();
    else back.remove();
  }
  // The flight plan is a chart too (non-blocking backdrop, no data-chart-modal);
  // close it as well so only one chart is ever on screen.
  if (typeof fpOpen !== 'undefined' && fpOpen && typeof closeFlightPlan === 'function') {
    closeFlightPlan();
  }
  // ...and so is the planning form, for the same reason and with the same shape: a non-blocking
  // backdrop the generic sweep above cannot see. Two full-width tables of the same route, one
  // over the other, is what "open the flight plan" looked like with the form already up.
  for (const back of Array.from(document.querySelectorAll('.modal-back'))) {
    if (!back.querySelector('.navlog-modal')) continue;
    if (typeof back._navaidClose === 'function') back._navaidClose();
    else back.remove();
  }
}

function isChartModalOpen(kind) {
  if (!kind) return false;
  for (const back of document.querySelectorAll('.modal-back[data-chart-modal]')) {
    if (back.dataset.chartModal === kind) return true;
  }
  return false;
}

function prepareChartModal(kind) {
  if (isChartModalOpen(kind)) return false;
  if (fpOpen) closeFlightPlan();
  closeOpenChartModals();
  rememberOpenChartModal(kind);
  return true;
}

// --- Keyboard-shortcuts cheat-sheet ---------------------------------
// Single source of truth for the visible cheat-sheet rows. Each row's
// `keys` array is rendered as <kbd> chips so the rendering is locale-
// agnostic; the `descKey` is looked up in S so each locale controls the
// wording. Adding a new global shortcut means appending a row here AND
// updating the audit table in .claude/skills/navaid-dev/SKILL.md so the
// docs stay in sync.
const SHORTCUTS_HELP_ROWS = [
  { group: 'shortcutsGroupNavigation',
    rows: [
      { keys: ['F'], descKey: 'shortcutFitRoute' },
      { keys: ['+'], altKeys: ['='], descKey: 'shortcutZoomIn' },
      { keys: ['−'], altKeys: ['-'], descKey: 'shortcutZoomOut' },
      { keys: ['M'], descKey: 'shortcutMagnifier' },
    ] },
  { group: 'shortcutsGroupSearch',
    rows: [{ keys: ['Ctrl', 'F'], altKeys: ['⌘', 'F'], descKey: 'shortcutSearch' }] },
  { group: 'shortcutsGroupEditing',
    rows: [
      { keys: ['A'], descKey: 'shortcutAddWp' },
      { keys: ['N'], descKey: 'shortcutAddNote' },
      { keys: ['C'], descKey: 'shortcutClear' },
      { keys: ['R'], descKey: 'shortcutReverse' },
      { keys: ['B'], descKey: 'shortcutBothDirections', feature: 'featureShowReturn' },
      { keys: ['Ctrl', 'Z'], altKeys: ['⌘', 'Z'], descKey: 'shortcutUndo' },
      { keys: ['Esc'], descKey: 'shortcutEsc' },
      { keys: ['D'], altKeys: ['Delete', 'Backspace'], descKey: 'shortcutDelete' },
    ] },
  { group: 'shortcutsGroupHelp',
    rows: [{ keys: ['?'], descKey: 'shortcutHelp' }] },
];
let _shortcutsHelpBack = null;
let _shortcutsHelpPrevFocus = null;
let _shortcutsHelpOnEsc = null;
let _shortcutsHelpOnFocusTrap = null;

function showShortcutsHelp() {
  if (_shortcutsHelpBack) return;   // already open — idempotent
  if (typeof closeToolbarDesktopMenus === 'function') closeToolbarDesktopMenus();
  _shortcutsHelpPrevFocus = document.activeElement;

  const back = document.createElement('div');
  back.className = 'modal-back shortcuts-help';

  const box = document.createElement('div');
  box.className = 'modal shortcuts-help-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'shortcuts-help-title');

  const title = document.createElement('div');
  title.className = 'modal-title';
  title.id = 'shortcuts-help-title';
  title.textContent = S.shortcutsHelpTitle || 'Keyboard shortcuts';
  // Make the title non-grabbable for this modal — the cheat-sheet is
  // ephemeral, doesn't need positioning, and the cursor: grab on .modal-title
  // would otherwise mislead the user.
  title.style.cursor = 'default';
  box.appendChild(title);

  const list = document.createElement('dl');
  list.className = 'shortcuts-help-list';
  for (const group of SHORTCUTS_HELP_ROWS) {
    const groupTitle = document.createElement('div');
    groupTitle.className = 'shortcuts-help-group';
    groupTitle.textContent = S[group.group] || group.group;
    list.appendChild(groupTitle);
    // Alphabetical within each category (by the primary key combo) so the
    // rows are predictable to scan; the category order itself is curated.
    // A row for a feature that is switched off is a shortcut that does nothing: listing it
    // teaches a key that will not work, which is worse than not mentioning it.
    const rows = [...group.rows]
      .filter(r => !r.feature || (typeof tune !== 'function') || tune(r.feature) !== false)
      .sort((a, b) => a.keys.join('+').localeCompare(b.keys.join('+')));
    if (!rows.length) { list.removeChild(groupTitle); continue; }
    for (const row of rows) {
      const dt = document.createElement('dt');
      dt.className = 'shortcuts-help-keys';
      // Render primary key combo; if `altKeys` is present, render as
      // "Ctrl+F / ⌘+F" so users on either OS see their combo.
      _appendKeyCombo(dt, row.keys);
      if (row.altKeys) {
        const sep = document.createElement('span');
        sep.className = 'shortcuts-help-sep';
        sep.textContent = ' / ';
        dt.appendChild(sep);
        _appendKeyCombo(dt, row.altKeys);
      }
      const dd = document.createElement('dd');
      dd.className = 'shortcuts-help-desc';
      dd.textContent = S[row.descKey] || row.descKey;
      list.appendChild(dt);
      list.appendChild(dd);
    }
  }
  box.appendChild(list);

  addModalCloseX(box, closeShortcutsHelp);

  // Esc: close.
  _shortcutsHelpOnEsc = function (e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeShortcutsHelp();
    }
  };
  document.addEventListener('keydown', _shortcutsHelpOnEsc, true);

  // Focus trap: Tab / Shift-Tab cycles inside the modal so screen-reader
  // users do not escape into the toolbar behind the backdrop.
  _shortcutsHelpOnFocusTrap = function (e) {
    if (e.key !== 'Tab') return;
    const focusables = box.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  box.addEventListener('keydown', _shortcutsHelpOnFocusTrap);

  back.appendChild(box);
  back.addEventListener('click', e => {
    if (e.target === back) closeShortcutsHelp();
  });
  back._navaidClose = closeShortcutsHelp;
  document.body.appendChild(back);
  _shortcutsHelpBack = back;

  // Move focus into the modal so Esc/Tab work without an extra click.
  const closeBtn = box.querySelector('.modal-close-x');
  if (closeBtn) closeBtn.focus();
}

function closeShortcutsHelp() {
  if (!_shortcutsHelpBack) return;
  if (_shortcutsHelpOnEsc) {
    document.removeEventListener('keydown', _shortcutsHelpOnEsc, true);
    _shortcutsHelpOnEsc = null;
  }
  _shortcutsHelpOnFocusTrap = null;
  _shortcutsHelpBack.remove();
  _shortcutsHelpBack = null;
  // Restore focus to whatever was focused before the modal opened so the
  // user can keep working without an extra click. Guard against the
  // previously-focused element having been removed from the DOM.
  if (_shortcutsHelpPrevFocus &&
      typeof _shortcutsHelpPrevFocus.focus === 'function' &&
      document.contains(_shortcutsHelpPrevFocus)) {
    try { _shortcutsHelpPrevFocus.focus(); } catch (e) { /* unfocusable */ }
  }
  _shortcutsHelpPrevFocus = null;
}

function _appendKeyCombo(parent, keys) {
  for (let i = 0; i < keys.length; i++) {
    if (i > 0) {
      const plus = document.createElement('span');
      plus.className = 'shortcuts-help-plus';
      plus.textContent = '+';
      parent.appendChild(plus);
    }
    const kbd = document.createElement('kbd');
    kbd.textContent = keys[i];
    parent.appendChild(kbd);
  }
}

/* NavAid — save/load, page setup, flight plan, PNG export, persistence.
   Shares globals with core.js; loaded after interact.js. */

// --- schema validation ----------------------------------------------
// Strict validation of every documented field on route JSON (file import
// + localStorage restore) and on the nav-waypoints projection of the route graph. A typo like
// `flghtSpeed` used to silently default; now it surfaces an alert that
// names the offending field path so the JSON author can find it. Extra /
// unknown fields at any level are silently allowed for forward-compat
// with future schema additions. Plain JS — no deps.
function _vKind(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  return typeof value;                  // 'number' | 'string' | 'object' | …
}
// Push an error onto `errs` if `obj[key]` is missing or wrong-typed.
// `type` is one of: 'number' | 'string' | 'object' | 'array' | 'shape'.
// 'number' rejects NaN/Infinity; 'shape' includes connector lines.
function _v(obj, key, type, path, errs) {
  if (!obj || typeof obj !== 'object' || !(key in obj)) {
    errs.push(path + '.' + key + ': missing');
    return false;
  }
  const v = obj[key];
  const k = _vKind(v);
  if (type === 'number') {
    if (k !== 'number' || !Number.isFinite(v)) {
      errs.push(path + '.' + key + ': expected number, got ' + k);
      return false;
    }
  } else if (type === 'string') {
    if (k !== 'string') {
      errs.push(path + '.' + key + ': expected string, got ' + k);
      return false;
    }
  } else if (type === 'object') {
    if (k !== 'object') {
      errs.push(path + '.' + key + ': expected object, got ' + k);
      return false;
    }
  } else if (type === 'array') {
    if (k !== 'array') {
      errs.push(path + '.' + key + ': expected array, got ' + k);
      return false;
    }
  } else if (type === 'shape') {
    if (v !== 'rect' && v !== 'oval' && v !== 'arrow' && v !== 'line') {
      errs.push(path + '.' + key + ': expected "rect", "oval", "arrow" or "line", got ' +
                JSON.stringify(v));
      return false;
    }
  }
  return true;
}
function _isRouteAltitude(v) {
  return v === 'NaN' || v === null ||
    (typeof v === 'number' && (Number.isFinite(v) || Number.isNaN(v)));
}
function _vRouteAltitude(obj, key, path, errs) {
  if (!obj || typeof obj !== 'object' || !(key in obj)) {
    errs.push(path + '.' + key + ': missing');
    return false;
  }
  if (!_isRouteAltitude(obj[key])) {
    errs.push(path + '.' + key + ': expected number or "NaN", got ' +
              _vKind(obj[key]));
    return false;
  }
  return true;
}
function validateRoute(d) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    return 'root: expected object, got ' + _vKind(d);
  }
  const wpsOk   = _v(d, 'waypoints', 'array', 'root', errs);
  const legsOk  = _v(d, 'legs',      'array', 'root', errs);
  const notesOk = _v(d, 'notes',     'array', 'root', errs);
  if (Object.prototype.hasOwnProperty.call(d, 'commChangeSuppressions')) {
    if (!Array.isArray(d.commChangeSuppressions)) {
      errs.push('root.commChangeSuppressions: expected array, got ' +
                _vKind(d.commChangeSuppressions));
    } else {
      for (let i = 0; i < d.commChangeSuppressions.length; i++) {
        if (typeof d.commChangeSuppressions[i] !== 'string') {
          errs.push('root.commChangeSuppressions[' + i +
                    ']: expected string, got ' + _vKind(d.commChangeSuppressions[i]));
        }
      }
    }
  }
  // Courses out of a VOR -- optional [{ vor: ident, crs: 0..360 }].
  if (Object.prototype.hasOwnProperty.call(d, 'vorCourses')) {
    if (!Array.isArray(d.vorCourses)) {
      errs.push('root.vorCourses: expected array, got ' + _vKind(d.vorCourses));
    } else {
      d.vorCourses.forEach((c, i) => {
        const p = 'root.vorCourses[' + i + ']';
        if (_vKind(c) !== 'object') { errs.push(p + ': expected object, got ' + _vKind(c)); return; }
        if (typeof c.vor !== 'string' || !c.vor || c.vor.length > 8) errs.push(p + '.vor: expected an ident of at most 8 characters');
        if (typeof c.crs !== 'number' || !(c.crs >= 0 && c.crs <= 360)) errs.push(p + '.crs: expected a course 0..360');
      });
    }
  }
  // Route-wide wind — optional { dir (°true, FROM), speed (kt) }.
  if (Object.prototype.hasOwnProperty.call(d, 'wind')) {
    if (_vKind(d.wind) !== 'object') {
      errs.push('root.wind: expected object, got ' + _vKind(d.wind));
    } else {
      _v(d.wind, 'dir',   'number', 'root.wind', errs);
      _v(d.wind, 'speed', 'number', 'root.wind', errs);
    }
  }
  if (Object.prototype.hasOwnProperty.call(d, 'bearing') && typeof d.bearing !== 'number') {
    errs.push('root.bearing: expected number, got ' + _vKind(d.bearing));
  }
  if (wpsOk) {
    for (let i = 0; i < d.waypoints.length; i++) {
      const p = 'waypoints[' + i + ']';
      const w = d.waypoints[i];
      if (_vKind(w) !== 'object') {
        errs.push(p + ': expected object, got ' + _vKind(w));
        continue;
      }
      _v(w, 'lat',  'number', p, errs);
      _v(w, 'lng',  'number', p, errs);
      // ...and a number that is actually a position. A corrupt share link decodes to
      // coordinates like lat -21474.83648: the type check passed it, the schema gate passed
      // it, and because loading a URL route makes boot SKIP restoreRoute(), the pilot's own
      // saved route was displaced by a point that cannot exist -- on nothing louder than a
      // console warning. Every producer here already works in degrees.
      if (typeof w.lat === 'number' && Number.isFinite(w.lat) && Math.abs(w.lat) > 90) {
        errs.push(p + '.lat: out of range (' + w.lat + ')');
      }
      if (typeof w.lng === 'number' && Number.isFinite(w.lng) && Math.abs(w.lng) > 180) {
        errs.push(p + '.lng: out of range (' + w.lng + ')');
      }
      _v(w, 'name', 'string', p, errs);
      if (Object.prototype.hasOwnProperty.call(w, 'hotspot') && typeof w.hotspot !== 'boolean') {
        errs.push(p + '.hotspot: expected boolean, got ' + _vKind(w.hotspot));
      }
      // The point's own frequency-change id (draw.js ensureWaypointCcId).
      if (Object.prototype.hasOwnProperty.call(w, 'ccId') &&
          (typeof w.ccId !== 'string' || !/^@[a-z0-9]{1,12}$/.test(w.ccId))) {
        errs.push(p + '.ccId: expected "@" and up to 12 letters or digits, got ' + _vKind(w.ccId));
      }
      // The radial/DME arrow: where its end was dragged, and the waypoint's own station.
      if (Object.prototype.hasOwnProperty.call(w, 'vorTail')) {
        const t = w.vorTail;
        if (!t || typeof t !== 'object' || !Number.isFinite(t.dLat) || !Number.isFinite(t.dLng)) {
          errs.push(p + '.vorTail: expected {dLat, dLng} numbers');
        }
      }
      if (Object.prototype.hasOwnProperty.call(w, 'vorFixHide') && w.vorFixHide !== 1) {
        errs.push(p + '.vorFixHide: expected 1, got ' + JSON.stringify(w.vorFixHide));
      }
      if (Object.prototype.hasOwnProperty.call(w, 'vorRef') && (typeof w.vorRef !== 'string' || w.vorRef.length > 8)) {
        errs.push(p + '.vorRef: expected an ident of at most 8 characters');
      }
    }
  }
  if (legsOk) {
    for (let i = 0; i < d.legs.length; i++) {
      const p = 'legs[' + i + ']';
      const l = d.legs[i];
      if (_vKind(l) !== 'object') {
        errs.push(p + ': expected object, got ' + _vKind(l));
        continue;
      }
      _vRouteAltitude(l, 'inboundAltitude', p, errs);
      _vRouteAltitude(l, 'outboundAltitude', p, errs);
      _v(l, 'flightSpeed',      'number', p, errs);
      // Use hasOwnProperty (not 'in') so inherited Object.prototype keys
      // can never satisfy the optional check.
      if (Object.prototype.hasOwnProperty.call(l, 'outboundSpeed')) {
        _v(l, 'outboundSpeed', 'number', p, errs);
      }
      // Per-leg wind override — optional; dir / speed each optional
      // (a partial override falls back to the route wind for the other half).
      if (Object.prototype.hasOwnProperty.call(l, 'wind')) {
        if (_vKind(l.wind) !== 'object') {
          errs.push(p + '.wind: expected object, got ' + _vKind(l.wind));
        } else {
          for (const k of ['dir', 'speed']) {
            if (Object.prototype.hasOwnProperty.call(l.wind, k)) {
              _v(l.wind, k, 'number', p + '.wind', errs);
            }
          }
        }
      }
      // `_default: 1` is the sentinel form written by
      // `_defaultLegLabels()` for an unmodified kite — its perpendicular
      // is computed at render time from the live leg length, so the
      // stored shape has no `p`. Accept either the sentinel form
      // (`a` only) or the user-dragged form (`a` + `p`).
      if (_v(l, 'inLabel',  'object', p, errs)) {
        _v(l.inLabel,  'a', 'number', p + '.inLabel',  errs);
        if (!l.inLabel._default) {
          _v(l.inLabel, 'p', 'number', p + '.inLabel', errs);
        }
      }
      if (_v(l, 'outLabel', 'object', p, errs)) {
        _v(l.outLabel, 'a', 'number', p + '.outLabel', errs);
        if (!l.outLabel._default) {
          _v(l.outLabel, 'p', 'number', p + '.outLabel', errs);
        }
      }
      // The canonical shape grew: the two cumulative-time labels, the per-leg reference
      // VOR, the hidden-kite flag and the speed-auto pins all travel on the wire now, and
      // "strict" validated none of them. `hideKite: "false"` passed the advertised check
      // and then read as TRUE in applyRouteData, and a malformed label became non-finite
      // offsets at render time instead of the promised field-path error.
      for (const k of ['cumLabel', 'cumLabelRet']) {
        if (!Object.prototype.hasOwnProperty.call(l, k)) continue;
        if (_v(l, k, 'object', p, errs)) {
          _v(l[k], 'a', 'number', p + '.' + k, errs);
          if (!l[k]._default) _v(l[k], 'p', 'number', p + '.' + k, errs);
        }
      }
      if (Object.prototype.hasOwnProperty.call(l, 'vorRef2')) {
        if (_vKind(l.vorRef2) !== 'string') {
          errs.push(p + '.vorRef2: expected string, got ' + _vKind(l.vorRef2));
        } else if (l.vorRef2.length > 8) {
          errs.push(p + '.vorRef2: expected an ident of at most 8 characters');
        }
      }
      if (Object.prototype.hasOwnProperty.call(l, 'vorRef')) {
        if (_vKind(l.vorRef) !== 'string') {
          errs.push(p + '.vorRef: expected string, got ' + _vKind(l.vorRef));
        } else if (l.vorRef.length > 8) {
          errs.push(p + '.vorRef: expected an ident of at most 8 characters');
        }
      }
      // Written only as the literal 1, so anything else -- "false", 0, "" -- is a file
      // saying something the app cannot honestly interpret.
      for (const k of ['hideKite', 'showKite', 'hideDrift', 'showDrift', 'speedAuto', 'retSpeedAuto']) {
        if (!Object.prototype.hasOwnProperty.call(l, k)) continue;
        if (l[k] !== 1) errs.push(p + '.' + k + ': expected 1, got ' + JSON.stringify(l[k]));
      }
    }
  }
  if (notesOk) {
    for (let i = 0; i < d.notes.length; i++) {
      const p = 'notes[' + i + ']';
      const n = d.notes[i];
      if (_vKind(n) !== 'object') {
        errs.push(p + ': expected object, got ' + _vKind(n));
        continue;
      }
      _v(n, 'lat',   'number', p, errs);
      _v(n, 'lng',   'number', p, errs);
      _v(n, 'text',  'string', p, errs);
      _v(n, 'color', 'string', p, errs);
      _v(n, 'shape', 'shape',  p, errs);
      if (n.shape === 'line') {
        _v(n, 'endLat', 'number', p, errs);
        _v(n, 'endLng', 'number', p, errs);
        if (typeof n.endLat === 'number' && Math.abs(n.endLat) > 90) {
          errs.push(p + '.endLat: out of range (' + n.endLat + ')');
        }
        if (typeof n.endLng === 'number' && Math.abs(n.endLng) > 180) {
          errs.push(p + '.endLng: out of range (' + n.endLng + ')');
        }
      }
      for (const k of ['cc', 'fs', 'freqName', 'freq']) {
        if (Object.prototype.hasOwnProperty.call(n, k) && typeof n[k] !== 'string') {
          errs.push(p + '.' + k + ': expected string, got ' + _vKind(n[k]));
        }
      }
      if (Object.prototype.hasOwnProperty.call(n, 'freqAuto') &&
          typeof n.freqAuto !== 'boolean') {
        errs.push(p + '.freqAuto: expected boolean, got ' + _vKind(n.freqAuto));
      }
      if (Object.prototype.hasOwnProperty.call(n, 'ret') &&
          n.ret !== 1 && typeof n.ret !== 'boolean') {
        errs.push(p + '.ret: expected 1 or boolean, got ' + _vKind(n.ret));
      }
      if (Object.prototype.hasOwnProperty.call(n, 'size') &&
          typeof n.size !== 'number') {
        errs.push(p + '.size: expected number, got ' + _vKind(n.size));
      }
      // An identification point's radial/DME arrow: as on a waypoint (see waypoints above).
      if (Object.prototype.hasOwnProperty.call(n, 'vorTail')) {
        const t = n.vorTail;
        if (!t || typeof t !== 'object' || !Number.isFinite(t.dLat) || !Number.isFinite(t.dLng)) {
          errs.push(p + '.vorTail: expected {dLat, dLng} numbers');
        }
      }
      if (Object.prototype.hasOwnProperty.call(n, 'fa') && n.fa !== 1) {
        errs.push(p + '.fa: expected 1, got ' + JSON.stringify(n.fa));
      }
      if (Object.prototype.hasOwnProperty.call(n, 'flen') && !(Number.isFinite(n.flen) && n.flen > 0)) {
        errs.push(p + '.flen: expected a positive number');
      }
      if (Object.prototype.hasOwnProperty.call(n, 'noFrame') && n.noFrame !== 1) {
        errs.push(p + '.noFrame: expected 1, got ' + JSON.stringify(n.noFrame));
      }
      if (Object.prototype.hasOwnProperty.call(n, 'alpha') &&
          !(typeof n.alpha === 'number' && n.alpha >= 0 && n.alpha <= 1)) {
        errs.push(p + '.alpha: expected a number 0-1, got ' + JSON.stringify(n.alpha));
      }
      if (Object.prototype.hasOwnProperty.call(n, 'vorFixHide') && n.vorFixHide !== 1) {
        errs.push(p + '.vorFixHide: expected 1, got ' + JSON.stringify(n.vorFixHide));
      }
      if (Object.prototype.hasOwnProperty.call(n, 'vorRef') && (typeof n.vorRef !== 'string' || n.vorRef.length > 8)) {
        errs.push(p + '.vorRef: expected an ident of at most 8 characters');
      }
    }
  }
  if (wpsOk && legsOk) {
    const wlen = d.waypoints.length, llen = d.legs.length;
    const expected = wlen === 0 ? 0 : wlen - 1;
    if (llen !== expected) {
      errs.push('legs: length ' + llen +
                ' does not match waypoints.length - 1 (' + expected + ')');
    }
  }
  return errs.length ? errs.join('; ') : null;
}
function validateNavWaypoints(d) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    return 'root: expected object, got ' + _vKind(d);
  }
  if (!_v(d, 'waypoints', 'array', 'root', errs)) return errs.join('; ');
  for (let i = 0; i < d.waypoints.length; i++) {
    const p = 'waypoints[' + i + ']';
    const w = d.waypoints[i];
    if (_vKind(w) !== 'object') {
      errs.push(p + ': expected object, got ' + _vKind(w));
      continue;
    }
    _v(w, 'name', 'string', p, errs);
    _v(w, 'en',   'string', p, errs);
    _v(w, 'he',   'string', p, errs);
    _v(w, 'lat',  'number', p, errs);
    _v(w, 'lng',  'number', p, errs);
    // `report` is optional (chart reporting class). When present it must be
    // one of the two CVFR classes: 'mandatory' (חובה) or 'onRequest' (דרישה).
    if (Object.prototype.hasOwnProperty.call(w, 'report') &&
        w.report !== 'mandatory' && w.report !== 'onRequest') {
      errs.push(p + '.report: expected "mandatory" or "onRequest", got ' + _vKind(w.report));
    }
  }
  return errs.length ? errs.join('; ') : null;
}
// Strict schema for docs/data/vor.json — { vors:[{ ident, name, freq, lat, lng,
// he?, aipName?, type?, ch?, hours?, elevFt?, coverageNm?, remarks?, dmeOnly? }].
// The optional fields carry the published AIP ENR 4.1 detail (facility type, DME
// channel, hours, antenna elevation, coverage radius and limits). Unknown keys
// tolerated (forward-compat).
function validateVors(d) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    return 'root: expected object, got ' + _vKind(d);
  }
  if (!_v(d, 'vors', 'array', 'root', errs)) return errs.join('; ');
  for (let i = 0; i < d.vors.length; i++) {
    const p = 'vors[' + i + ']';
    const v = d.vors[i];
    if (_vKind(v) !== 'object') {
      errs.push(p + ': expected object, got ' + _vKind(v));
      continue;
    }
    _v(v, 'ident', 'string', p, errs);
    _v(v, 'name',  'string', p, errs);
    _v(v, 'freq',  'string', p, errs);
    _v(v, 'lat',   'number', p, errs);
    _v(v, 'lng',   'number', p, errs);
    // Optional AIP detail — checked only when present.
    for (const k of ['aipName', 'type', 'ch', 'hours', 'remarks']) {
      if (v[k] !== undefined && typeof v[k] !== 'string') {
        errs.push(p + '.' + k + ': expected string, got ' + _vKind(v[k]));
      }
    }
    for (const k of ['elevFt', 'coverageNm']) {
      if (v[k] !== undefined && typeof v[k] !== 'number') {
        errs.push(p + '.' + k + ': expected number, got ' + _vKind(v[k]));
      }
    }
    if (v.dmeOnly !== undefined && typeof v.dmeOnly !== 'boolean') {
      errs.push(p + '.dmeOnly: expected boolean, got ' + _vKind(v.dmeOnly));
    }
  }
  return errs.length ? errs.join('; ') : null;
}
// Strict schema for the comm-change shape projected from cvfr-route-graph.json — { version, source?,
// callSigns?: { ID:{ label?, he?, unit?, primary?, secondary?, alternate?,
// secondaryAlternate?, atis?, atisDeparture?, ground?, groundWest?,
// groundEast?, clearance?, appPrimary?, appSecondary?, tmaPrimary?,
// tmaSecondary?, phone?, source? } }, points:[{ name, commChange,
// callSigns?, routeHints?,
// note?, source? }] }. Optional routeHints entries are
// {before?, after?, callSign}, matching adjacent route waypoint names around
// the comm-change point to a call-sign ID. Only `points[].name` and
// `points[].commChange` are required for the renderer; everything else is
// metadata / inspector content. Unknown keys at any level are tolerated
// (forward-compatible).
function validateCommChange(d) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    return 'root: expected object, got ' + _vKind(d);
  }
  if (Object.prototype.hasOwnProperty.call(d, 'callSigns')) {
    if (_vKind(d.callSigns) !== 'object') {
      errs.push('root.callSigns: expected object, got ' + _vKind(d.callSigns));
    } else {
      for (const [id, cs] of Object.entries(d.callSigns)) {
        const p = 'callSigns.' + id;
        if (_vKind(cs) !== 'object') {
          errs.push(p + ': expected object, got ' + _vKind(cs));
          continue;
        }
        for (const k of ['label', 'he', 'unit', 'primary', 'secondary',
                         'alternate', 'secondaryAlternate', 'atis',
                         'atisDeparture', 'ground', 'groundWest',
                         'groundEast', 'clearance', 'appPrimary',
                         'appSecondary', 'tmaPrimary', 'tmaSecondary',
                         'phone', 'source']) {
          if (k in cs && typeof cs[k] !== 'string') {
            errs.push(p + '.' + k + ': expected string, got ' + _vKind(cs[k]));
          }
        }
      }
    }
  }
  if (!_v(d, 'points', 'array', 'root', errs)) return errs.join('; ');
  for (let i = 0; i < d.points.length; i++) {
    const p = 'points[' + i + ']';
    const pt = d.points[i];
    if (_vKind(pt) !== 'object') {
      errs.push(p + ': expected object, got ' + _vKind(pt));
      continue;
    }
    _v(pt, 'name', 'string', p, errs);
    if ('commChange' in pt && typeof pt.commChange !== 'boolean') {
      errs.push(p + '.commChange: expected boolean, got ' + _vKind(pt.commChange));
    }
    if ('callSigns' in pt) {
      if (!Array.isArray(pt.callSigns)) {
        errs.push(p + '.callSigns: expected array, got ' + _vKind(pt.callSigns));
      } else {
        for (let j = 0; j < pt.callSigns.length; j++) {
          if (typeof pt.callSigns[j] !== 'string') {
            errs.push(p + '.callSigns[' + j + ']: expected string, got ' + _vKind(pt.callSigns[j]));
          }
        }
      }
    }
    if ('routeHints' in pt) {
      if (!Array.isArray(pt.routeHints)) {
        errs.push(p + '.routeHints: expected array, got ' + _vKind(pt.routeHints));
      } else {
        for (let j = 0; j < pt.routeHints.length; j++) {
          const h = pt.routeHints[j];
          const hp = p + '.routeHints[' + j + ']';
          if (_vKind(h) !== 'object') {
            errs.push(hp + ': expected object, got ' + _vKind(h));
            continue;
          }
          for (const k of ['before', 'after', 'callSign']) {
            if (k in h && typeof h[k] !== 'string') {
              errs.push(hp + '.' + k + ': expected string, got ' + _vKind(h[k]));
            }
          }
          if (!h.callSign) {
            errs.push(hp + '.callSign: expected non-empty string, got ' + _vKind(h.callSign));
          }
        }
      }
    }
    for (const k of ['from', 'to', 'note', 'source']) {
      if (k in pt && typeof pt[k] !== 'string') {
        errs.push(p + '.' + k + ': expected string, got ' + _vKind(pt[k]));
      }
    }
  }
  return errs.length ? errs.join('; ') : null;
}

// Strict schema for the leg-altitude shape projected from cvfr-route-graph.json — a reference table of
// green CVFR route-segment altitude pairs. Unknown metadata keys are allowed;
// the map behavior needs from/to + integer/null altitude fields, plus the
// optional directionPool must mirror those pairs when present.
function validateLegAltitudes(d) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    return 'root: expected object, got ' + _vKind(d);
  }
  if (!_v(d, 'segments', 'array', 'root', errs)) return errs.join('; ');
  const seen = new Set();
  for (let i = 0; i < d.segments.length; i++) {
    const p = 'segments[' + i + ']';
    const segment = d.segments[i];
    if (_vKind(segment) !== 'object') {
      errs.push(p + ': expected object, got ' + _vKind(segment));
      continue;
    }
    _v(segment, 'from', 'string', p, errs);
    _v(segment, 'to', 'string', p, errs);
    if (Object.prototype.hasOwnProperty.call(segment, 'oneWay') &&
        typeof segment.oneWay !== 'boolean') {
      errs.push(p + '.oneWay: expected boolean, got ' + _vKind(segment.oneWay));
    }
    for (const key of ['inboundAltitude', 'outboundAltitude']) {
      if (!Object.prototype.hasOwnProperty.call(segment, key)) {
        errs.push(p + '.' + key + ': missing');
      } else if (segment[key] !== null &&
          (!Number.isInteger(segment[key]) || !Number.isFinite(segment[key]))) {
        errs.push(p + '.' + key + ': expected integer or null, got ' +
                  _vKind(segment[key]));
      }
    }
    if (typeof segment.from === 'string' && typeof segment.to === 'string') {
      if (!segment.from.trim() || !segment.to.trim()) {
        errs.push(p + ': from/to must be non-empty');
      } else if (segment.from === segment.to) {
        errs.push(p + ': from and to must differ');
      }
      const k = segment.from + '-' + segment.to;
      if (seen.has(k)) errs.push(p + ': duplicate segment ' + k);
      seen.add(k);
    }
    const nullCount = ['inboundAltitude', 'outboundAltitude']
      .filter(key => segment[key] === null).length;
    const status = typeof segment.status === 'string' ? segment.status : '';
    if (segment.oneWay === true) {
      if (nullCount !== 1) errs.push(p + ': oneWay segment must have exactly one null altitude');
    } else if (status === 'unknown') {
      if (nullCount !== 2) errs.push(p + ': unknown segment must have two null altitudes');
    } else if (nullCount) {
      errs.push(p + ': null altitude requires oneWay=true');
    }
  }
  if (Object.prototype.hasOwnProperty.call(d, 'directionPool')) {
    if (!Array.isArray(d.directionPool)) {
      errs.push('root.directionPool: expected array, got ' + _vKind(d.directionPool));
    } else {
      const expected = legAltitudeDirectionsFromSegments(d.segments || []);
      const expectedKeys = new Set(expected.map(dir =>
        [dir.from, dir.to, dir.altitude, dir.segment, dir.field].join('|')));
      const seenDirections = new Set();
      for (let i = 0; i < d.directionPool.length; i++) {
        const p = 'directionPool[' + i + ']';
        const dir = d.directionPool[i];
        if (_vKind(dir) !== 'object') {
          errs.push(p + ': expected object, got ' + _vKind(dir));
          continue;
        }
        for (const key of ['from', 'to', 'segment', 'field']) {
          _v(dir, key, 'string', p, errs);
        }
        if (!Object.prototype.hasOwnProperty.call(dir, 'altitude')) {
          errs.push(p + '.altitude: missing');
        } else if (!Number.isInteger(dir.altitude) || !Number.isFinite(dir.altitude)) {
          errs.push(p + '.altitude: expected integer, got ' + _vKind(dir.altitude));
        }
        const key = [dir.from, dir.to, dir.altitude, dir.segment, dir.field].join('|');
        if (seenDirections.has(key)) errs.push(p + ': duplicate direction ' + key);
        seenDirections.add(key);
        if (!expectedKeys.has(key)) errs.push(p + ': does not match segment altitude pair');
      }
      if (seenDirections.size !== expectedKeys.size) {
        errs.push('root.directionPool: expected ' + expectedKeys.size +
          ' directed entries, got ' + seenDirections.size);
      }
    }
  }
  return errs.length ? errs.join('; ') : null;
}

// Strict schema for docs/data/airfields.json — { airfields:[{ name, he, lat,
// lng, en?, elev_ft?, atis?, clearance?, plates?:[string], runways?:[string] }] }. Mirrors
// validateNavWaypoints; the loader in draw.js bails out with an alert that
// names the offending field path so the JSON author can find the typo.
// Extras at any level are silently allowed for forward compatibility.
//
// `en`, `elev_ft`, `atis`, `clearance`, `plates`, and `runways` are optional
// per-entry — the chart's published ARP list carries airfields whose
// BYOP plate / elevation / runway enrichment is not yet in the repo, and
// dropping them just because we don't have a plate folder yet would lose
// real waypoints. When present they're still strictly type-checked.
function validateAirfields(d) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    return 'root: expected object, got ' + _vKind(d);
  }
  if (!_v(d, 'airfields', 'array', 'root', errs)) return errs.join('; ');
  for (let i = 0; i < d.airfields.length; i++) {
    const p = 'airfields[' + i + ']';
    const a = d.airfields[i];
    if (_vKind(a) !== 'object') {
      errs.push(p + ': expected object, got ' + _vKind(a));
      continue;
    }
    _v(a, 'name', 'string', p, errs);
    _v(a, 'he',   'string', p, errs);
    _v(a, 'lat',  'number', p, errs);
    _v(a, 'lng',  'number', p, errs);
    if (Object.prototype.hasOwnProperty.call(a, 'en')) {
      _v(a, 'en', 'string', p, errs);
    }
    if (Object.prototype.hasOwnProperty.call(a, 'elev_ft')) {
      _v(a, 'elev_ft', 'number', p, errs);
    }
    if (Object.prototype.hasOwnProperty.call(a, 'chartClass') &&
        ['airport', 'airstrip', 'agricultural'].indexOf(a.chartClass) === -1) {
      errs.push(p + '.chartClass: expected airport|airstrip|agricultural');
    }
    if (Object.prototype.hasOwnProperty.call(a, 'runwayLengthM')) {
      _v(a, 'runwayLengthM', 'number', p, errs);
    }
    if (Object.prototype.hasOwnProperty.call(a, 'runwayDims') && _v(a, 'runwayDims', 'array', p, errs)) {
      a.runwayDims.forEach((r, j) => {
        if (!r || typeof r.rwy !== 'string' || !Number.isFinite(r.lengthM) || !Number.isFinite(r.widthM)) {
          errs.push(p + '.runwayDims[' + j + ']: expected { rwy: string, lengthM: number, widthM: number }');
        }
      });
    }
    if (Object.prototype.hasOwnProperty.call(a, 'atis')) {
      _v(a, 'atis', 'string', p, errs);
    }
    if (Object.prototype.hasOwnProperty.call(a, 'clearance')) {
      _v(a, 'clearance', 'string', p, errs);
    }
    if (Object.prototype.hasOwnProperty.call(a, 'plates')) {
      if (_v(a, 'plates', 'array', p, errs)) {
        for (let j = 0; j < a.plates.length; j++) {
          if (typeof a.plates[j] !== 'string') {
            errs.push(p + '.plates[' + j + ']: expected string, got ' +
                      _vKind(a.plates[j]));
          }
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(a, 'runways')) {
      if (_v(a, 'runways', 'array', p, errs)) {
        for (let j = 0; j < a.runways.length; j++) {
          if (typeof a.runways[j] !== 'string') {
            errs.push(p + '.runways[' + j + ']: expected string, got ' +
                      _vKind(a.runways[j]));
          }
        }
      }
    }
  }
  return errs.length ? errs.join('; ') : null;
}

// --- save / load -----------------------------------------------------
// Per-leg label normaliser used by every route-ingest path (load() file
// import, restoreRoute() localStorage boot, decodeShareUrl() short URL).
// Legacy blobs stored offsets in raw screen pixels at the save-time
// `legArrowSize`; the new render math multiplies stored offsets by
// `legZoomScale() = max(0.35, 2^(zoom-12)) * legArrowSize`, so an
// unmigrated raw value renders at legArrowSize^2 of the intended position.
// We normalise by dividing by `legacyArrowSize` exactly once — `_m: 1`
// stamps the result so re-saved blobs never re-migrate. `legacyArrowSize`
// should be the size the file was *saved* under; if the file does not
// carry that field we fall back to the current `legArrowSize` (which
// matches the user's current display environment — the safest default
// so imported values remain plain data rather than formulas).
function _normalizeLegLabel(raw, legacyArrowSize) {
  if (!raw) return raw;
  if (raw._m) {
    // Already-migrated label. Preserve the `_default: 1` sentinel
    // so the renderer keeps computing the drift-aware
    // perpendicular at draw time; everything else round-trips as the
    // size-independent `{ a, p }` stored-offset pair.
    const out = { a: raw.a, _m: 1 };
    if (raw._default) out._default = 1;
    else out.p = raw.p;
    if (raw._g) out._g = 1;              // in map distance (legLabelUnitPx)
    return out;
  }
  const k = (typeof legacyArrowSize === 'number' && legacyArrowSize > 0)
    ? legacyArrowSize : 1;
  return { a: raw.a / k, p: raw.p / k, _m: 1 };
}
function routeCommChangeSuppressions(raw) {
  if (typeof normalizeCommChangeSuppressions === 'function') {
    return normalizeCommChangeSuppressions(raw).slice();
  }
  return Array.isArray(raw) ? raw.slice() :
    (Array.isArray(state.commChangeSuppressions) ? state.commChangeSuppressions.slice() : []);
}
function storedCommChangeSuppressions(raw) {
  return raw && Object.prototype.hasOwnProperty.call(raw, 'commChangeSuppressions')
    ? routeCommChangeSuppressions(raw.commChangeSuppressions) : [];
}
function encodeRouteAltitude(v) {
  return Number.isNaN(v) ? 'NaN' : v;
}
function decodeRouteAltitude(v) {
  return v === 'NaN' || v === null ? NaN : v;
}
function encodeRouteLegAltitudes(l) {
  return {
    ...l,
    inboundAltitude: encodeRouteAltitude(l.inboundAltitude),
    outboundAltitude: encodeRouteAltitude(l.outboundAltitude),
  };
}
// Field elevation under a waypoint, when it sits on an airfield — the departure
// field is what an unset leg's fallback height is measured from.
function exportFieldElevFt(wp) {
  const af = (typeof airfieldAtWaypoint === 'function') ? airfieldAtWaypoint(wp) : null;
  const ft = af && Number(af.elev_ft);
  return Number.isFinite(ft) ? ft : null;
}
function altitudeMetersForExport(ft, fallbackFt = 0) {
  const v = Number.isFinite(ft) ? ft : fallbackFt;
  return Math.max(0, Math.round(v * 0.3048));
}
// Clean copy of a wind object ({ dir, speed }, both optional) for
// serialization — drops anything non-numeric. Returns undefined when empty.
function encodeWind(w) {
  if (!w || typeof w !== 'object') return undefined;
  const out = {};
  if (Number.isFinite(w.dir))   out.dir   = w.dir;
  if (Number.isFinite(w.speed)) out.speed = w.speed;
  return (out.dir !== undefined || out.speed !== undefined) ? out : undefined;
}
// Route-wide wind from a stored blob — sanitized, with the calm default.
function storedWind(d) {
  const w = d && d.wind;
  if (w && Number.isFinite(w.dir) && Number.isFinite(w.speed) && w.speed >= 0) {
    return { dir: ((Math.round(w.dir) % 360) + 360) % 360,
             speed: Math.round(w.speed) };
  }
  return { dir: 270, speed: 0 };
}
function routeSnapshotForStorage() {
  const wind = encodeWind(state.wind);
  return {
    waypoints: state.waypoints,
    legs: state.legs.map(l => {
      const enc = encodeRouteLegAltitudes(l);     // spreads ...l (incl. wind)
      const w = encodeWind(l.wind);
      if (w) enc.wind = w; else delete enc.wind;  // drop junk overrides
      return enc;
    }),
    notes: state.notes,
    commChangeSuppressions: routeCommChangeSuppressions(),
    ...(routeVorCourses().length ? { vorCourses: routeVorCourses() } : {}),
    ...(wind && wind.speed > 0 ? { wind } : {}),
    // The route's altitude-layer pin travels with undo/session snapshots so
    // an undone or reloaded route keeps deriving from its original layer
    // instead of re-pinning to whichever layer happens to be displayed.
    ...(routeAltPrefix ? { altPin: routeAltPrefix } : {}),
    ...(currentMapBearing() ? { bearing: currentMapBearing() } : {}),
  };
}
// Serializable, schema-clean snapshot of the current route. Shared by the
// JSON file export (save), the route library, and any other route
// persistence — keep this the single source of the on-disk route shape.
// A per-leg reference-VOR override (#... the Radial/DME source for one leg) as it
// travels on the wire: an ident string or nothing. An unknown ident is kept rather
// than dropped -- legVorObj() already falls back to the global VOR when vorByIdent
// cannot resolve it, so a route saved against another nav-data release still loads.
function sanitizeVorRef(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim().toUpperCase();
  return t && t.length <= 8 ? t : null;
}

// The route's courses out of a VOR ({ vor, crs }: an ident, a whole magnetic course 1..360), as
// they travel on the wire -- junk entries dropped, 0 read as 360.
function sanitizeVorCourses(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const c of list) {
    const vor = c && sanitizeVorRef(c.vor);
    const n = c && Number(c.crs);
    if (!vor || !Number.isFinite(n) || n < 0 || n > 360) continue;
    const crs = Math.round(n) % 360 || 360;
    out.push({ vor, crs });
  }
  return out;
}
function routeVorCourses() { return sanitizeVorCourses(state.vorCourses); }

function serializeRoute() {
  const commChangeSuppressions = routeCommChangeSuppressions();
  const data = {
    waypoints: state.waypoints.map(w => ({
      lat: r5(w.lat), lng: r5(w.lng), name: w.name || '',
      // Whether this point's blank name means "NavAid numbered it" rather than "the pilot
      // cleared it". restoreRoute() has always carried this; the wire format dropped it, so
      // a route that went out to a file (or the route library) and came back showed a
      // nearby chart point's name in the inspector where it used to read WP n.
      ...(w._defaultWpName ? { _defaultWpName: 1 } : {}),
    ...(w._bend ? { _bend: 1 } : {}),
      // Only when set: a loop route repeats no waypoint, so nothing in the geometry says
      // where it turns for home -- the pilot does.
      ...(w.turn ? { turn: 1 } : {}),
      ...(w.timerStart ? { timerStart: 1 } : {}),
      // A clock reset, or an override of the automatic one at an airfield: 1 on, 0 off.
      ...(w.timerReset === 1 || w.timerReset === 0 ? { timerReset: w.timerReset } : {}),
      ...(Object.prototype.hasOwnProperty.call(w, 'hotspot') ? { hotspot: w.hotspot === true } : {}),
    ...(sanitizeVorTail(w.vorTail) ? { vorTail: sanitizeVorTail(w.vorTail) } : {}),
    ...(w.vorFixHide ? { vorFixHide: 1 } : {}),
    ...(typeof w.vorRef === 'string' && w.vorRef.length <= 8 ? { vorRef: w.vorRef } : {}),
    ...(typeof w.ccId === 'string' && /^@[a-z0-9]{1,12}$/.test(w.ccId) ? { ccId: w.ccId } : {}),
    })),
    legs: state.legs.map(l => ({
      inboundAltitude: encodeRouteAltitude(l.inboundAltitude),
      outboundAltitude: encodeRouteAltitude(l.outboundAltitude),
      flightSpeed: l.flightSpeed,
      outboundSpeed: l.outboundSpeed,
      inLabel: l.inLabel,
      outLabel: l.outLabel,
      // Which speeds are still following the "Default speed" setting rather than
      // being the pilot's own numbers. Without these on the wire, saving a route
      // to the library and loading it back froze the whole route at the old
      // default -- the same trap restoreRoute() guards against.
      ...(l._legSpeedAuto ? { speedAuto: 1 } : {}),
      ...(l._legSpeedAutoRet ? { retSpeedAuto: 1 } : {}),
      ...(l.cumLabel ? { cumLabel: l.cumLabel } : {}),
      ...(l.cumLabelRet ? { cumLabelRet: l.cumLabelRet } : {}),
      // The leg's own reference VOR. Without it on the wire, a saved route loaded
      // back silently recomputed every Radial/DME against the GLOBAL VOR -- the
      // plan and nav log then showed different navigational values than when saved.
      ...(sanitizeVorRef(l.vorRef) ? { vorRef: sanitizeVorRef(l.vorRef) } : {}),
      ...(sanitizeVorRef(l.vorRef2) ? { vorRef2: sanitizeVorRef(l.vorRef2) } : {}),
      // Whether the pilot hid this leg's nav kite. Same class of state as the dragged
      // label offsets beside it: their own decision about how the chart should read.
      ...(l.hideKite ? { hideKite: 1 } : {}),
      ...(l.showKite ? { showKite: 1 } : {}),
      ...(l.hideDrift ? { hideDrift: 1 } : {}),
      ...(l.showDrift ? { showDrift: 1 } : {}),
      ...(encodeWind(l.wind) ? { wind: encodeWind(l.wind) } : {}),
    })),
    notes: state.notes.map(n => ({
      lat: r5(n.lat), lng: r5(n.lng), text: n.text || '', color: n.color || '',
      shape: n.shape || 'rect',
      ...(n.shape === 'line' && Number.isFinite(n.endLat) && Number.isFinite(n.endLng)
        ? { endLat: r5(n.endLat), endLng: r5(n.endLng) } : {}),
      ...(n.cc ? { cc: n.cc } : {}),   // preserve comm-change seed tag
      ...(n.fa ? { fa: 1, text: freqArrowText(n), ...(n.fs ? { fs: n.fs } : {}),   // a frequency arrow the pilot placed
        ...(n.flen > 0 ? { flen: r5(n.flen) } : {}) } : {}),
      ...(n.freqName ? { freqName: n.freqName } : {}),
      ...(n.freq ? { freq: n.freq } : {}),
      ...(n.freqAuto === true ? { freqAuto: true } : {}),
      ...(n.cc && n.ret ? { ret: 1 } : {}),   // a way-back callout (Show return path)
      ...(Number.isFinite(n.size) && n.size !== 1 ? { size: n.size } : {}),
      ...(Number.isFinite(n.rot) && n.rot ? { rot: n.rot } : {}),   // the note's own angle; 0 is the default and is omitted
      ...(n.rp && Number.isInteger(n.rp.leg) ? { rp: { leg: n.rp.leg, t: r5(n.rp.t) } } : {}),
      ...(n.rp && sanitizeVorTail(n.vorTail) ? { vorTail: sanitizeVorTail(n.vorTail) } : {}),
      ...(n.rp && n.vorFixHide ? { vorFixHide: 1 } : {}),
      ...(!n.rp && n.noFrame ? { noFrame: 1 } : {}),   // the note's frame, switched off in its inspector
      ...(!n.rp && Number.isFinite(n.alpha) ? { alpha: Math.round(n.alpha * 100) / 100 } : {}),   // its own opacity
      ...(n.rp && typeof n.vorRef === 'string' && n.vorRef.length <= 8 ? { vorRef: n.vorRef } : {}),
    })),
  };
  if (commChangeSuppressions.length) data.commChangeSuppressions = commChangeSuppressions;
  const vorCourses = routeVorCourses();
  if (vorCourses.length) data.vorCourses = vorCourses;
  const wind = encodeWind(state.wind);
  if (wind && wind.speed > 0) data.wind = wind;     // calm = omit
  const bearing = currentMapBearing();
  if (bearing) data.bearing = bearing;              // north-up = 0 = omit
  return data;
}
// Map rotation (map-rotate.js), normalised to [0,360) and rounded to a whole
// degree — saved with the route so a loaded route restores its orientation.
function currentMapBearing() {
  if (typeof map === 'undefined' || !map.getBearing) return 0;
  const b = Math.round(map.getBearing() || 0);
  return ((b % 360) + 360) % 360;
}
function applyMapBearing(d) {
  if (typeof map === 'undefined' || !map.setBearing) return;
  const b = d && Number.isFinite(d.bearing) ? (((Math.round(d.bearing) % 360) + 360) % 360) : 0;
  try { map.setBearing(b); } catch (e) { /* rotate plugin absent */ }
}
function save() {
  // An empty route used to export a JSON of empty arrays — a file that looks
  // like a route and imports as nothing. Say so instead.
  if (routeIsEmpty()) {
    refuse(S.errNothingToSave);
    return;
  }
  const data = serializeRoute();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  saveFile(blob, routeFileSlug() + '-' + fileStamp() + '.json');
}

// --- ICAO flight plan (FPL) -------------------------------------------
// Builds the ICAO 2012 FPL message for the drawn route, e.g.
//
//   (FPL-4XHLH-VG
//   -ULAC/L-S/C
//   -LLHZ0800
//   -N0090VFR SFAIM APOLN ARENA
//   -ZZZZ0030
//   -DOF/260804 DEST/ZASHD RMK/PIC A PILOT LICENSE 1 CELL 0
//   -E/0500 P/002)
//
// Shape and field order follow the AIP's own sample (א'-11 נספח א'), including
// N0090VFR with no separator and the closing paren tight against P/nnn.
//
// The route, speed, EET and the two aerodromes come from the route the pilot
// drew; everything else is the pilot/aircraft profile they fill once. This
// only FORMATS a plan -- filing it is the pilot's act, so nothing here sends.
const FPL_PROFILE_FIELDS = [
  'reg', 'type', 'wake', 'equip', 'surv', 'pic', 'license', 'cell',
  'endurance', 'persons', 'kind', 'aisEmail', 'replyTo',
];
// Where a plan is filed, per AIP Israel א'-11 §3.ב: a flight along the published
// routes goes to AIS (or by phone), a cross-country flight is email-only to the
// FPL desk. Both are the published addresses, not a guess -- and the pilot can
// still override the address in the dialog.
const FPL_FILE_TO = { routes: 'ais@iaa.gov.il', crosscountry: 'fpl@iaa.gov.il' };
// א׳-11 §3.ד.1(א): a routes plan is filed no later than this long before departure.
// These are tune keys (group "Flight plan filing"), so an AIP amendment can be followed
// from the gist; the numbers here are only fallbacks.
const _fplTune = (key, fallback) => {
  const v = (typeof tune === 'function') ? Number(tune(key)) : NaN;
  return Number.isFinite(v) && v >= 0 ? v : fallback;
};
const FPL_MIN_LEAD_MIN = () => _fplTune('fplMinLeadMin', 60);
// א'-11 §3.ד.1(ב): there is an EARLIEST time too. A flight departing at or before
// 17:00 may be filed from 18:00 the day before; a later departure must be filed on
// the day of the flight. Both thresholds are local clock times.
const FPL_SAME_DAY_AFTER_MIN = () => _fplTune('fplSameDayAfterMin', 17 * 60);
const FPL_EVE_OPEN_MIN = () => _fplTune('fplEveOpenMin', 18 * 60);
// The earliest instant this plan may be submitted, given its local departure.
function fplEarliestFiling(when) {
  if (!(when instanceof Date)) return null;
  const depMin = when.getHours() * 60 + when.getMinutes();
  const open = new Date(when.getTime());
  if (depMin <= FPL_SAME_DAY_AFTER_MIN()) {
    open.setDate(open.getDate() - 1);                       // the evening before
    const evening = FPL_EVE_OPEN_MIN();
    open.setHours(Math.floor(evening / 60), evening % 60, 0, 0);
  } else {
    open.setHours(0, 0, 0, 0);                              // same day, from midnight
  }
  return open;
}
// Field 16's EET is filed on a grid this many minutes wide.
const FPL_EET_ROUND_MIN = () => _fplTune('fplEetRoundMin', 5) || 5;
// א'-11 §5: valid from 30 min before the filed time until 30 min after -- 60 min
// after for a domestic VFR flight. Past that the plan lapses and must be re-filed.
const FPL_WINDOW_BEFORE_MIN = () => _fplTune('fplWindowBeforeMin', 30);
const FPL_WINDOW_AFTER_VFR_MIN = () => _fplTune('fplWindowAfterVfrMin', 60);
function fplFileTo(kind) {
  return Object.prototype.hasOwnProperty.call(FPL_FILE_TO, kind)
    ? FPL_FILE_TO[kind] : FPL_FILE_TO.routes;
}
// The address a plan is actually filed to: the pilot's override when it is a valid
// address, otherwise the published one for this flight type. This decides where the plan
// goes, so it is deliberately one function -- the ICAO path and the cross-country form
// used to answer it separately, and the form's copy ignored the override entirely.
function fplFilingAddress(profile, kind) {
  const override = String((profile && profile.aisEmail) || '').trim();
  if (override && FPL_EMAIL_RE.test(override)) return override;
  return fplFileTo(kind || (profile && profile.kind));
}
// A typed override that is not an address at all is refused rather than silently ignored --
// the pilot meant to send the plan somewhere. One predicate so both plan paths agree: the
// ICAO path used to refuse it while the cross-country path fell back without a word.
function fplBadFilingOverride(profile) {
  const override = String((profile && profile.aisEmail) || '').trim();
  return !!override && !FPL_EMAIL_RE.test(override);
}
// Is this the published address, or one the pilot set? A redirected plan is worth showing
// before it is sent.
//   With a `kind`, the question is "is this the published address FOR THIS FLIGHT TYPE" --
//     membership of the whole set is not the same question, since a routes plan addressed
//     to the cross-country desk is redirected just as surely as one sent anywhere else.
//   Without one, it is "is this any published address", which is what deciding whether to
//     persist a value as a deliberate override needs.
// Compared case-insensitively: mail domains are, so AIS@iaa.gov.il IS the published
// address and warning about it would only teach the pilot to ignore the warning.
function fplIsPublishedAddress(addr, kind) {
  const a = String(addr || '').trim().toLowerCase();
  if (!a) return false;
  if (kind) return a === String(fplFileTo(kind) || '').toLowerCase();
  return Object.values(FPL_FILE_TO).some(v => String(v).toLowerCase() === a);
}
// Conservative: one address, no display name, no separators. Anything else could smuggle
// extra mailto headers (a "?bcc=" tail) into the URL built from this field.
const FPL_EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const FPL_ATTRIBUTION_URL = 'https://navaid.supino.org';
const FPL_ATTRIBUTION_EMAIL = 'navaid@supino.org';
function fplAttributionText() {
  return (S.fplAttribution || 'Created using NavAid') + ' — ' +
    FPL_ATTRIBUTION_URL + ' — ' +
    (S.fplFeedback || 'comments and feedback:') + ' ' + FPL_ATTRIBUTION_EMAIL;
}
// Encode for a mailto URL, but leave the @ readable: percent-encoding it made some
// clients show a mangled recipient, while ?, & and spaces must not survive.
// Builds the mailto URL for a plan. `replyTo` is the pilot's own address: on a borrowed
// machine the sending account is not theirs, so the approval would land in someone
// else's inbox. RFC 6068 only blesses to/cc/bcc/subject/body, and most clients ignore a
// reply-to parameter -- so the address is CC'd as well, which every client honours and
// which is what actually gets the pilot the thread.
// The plain-language preamble above the ICAO block in a filed mail. The AIS desk reads a
// sentence; the (FPL-...) block stays exactly as ICAO defines it and is never translated --
// its contents are codes, and a localized field 15 would not be a flight plan.
//
// The preamble follows the UI language: a Hebrew session names the points in Hebrew, an
// English one in English. Names come from the datasets already in memory (nav waypoints,
// then airfields), falling back he -> en -> code: a route line that silently skipped a
// point it had no name for would be worse than one carrying a bare code.
function fplPointLabel(code) {
  const he = (typeof window !== 'undefined' && window.__navLang === 'he');
  const pick = (o) => (he ? (o.he || o.en || o.name) : (o.en || o.name || o.he)) || code;
  if (typeof navWP !== 'undefined' && Array.isArray(navWP)) {
    const w = navWP.find(x => x && (x.name === code || x.en === code));
    if (w) return pick(w);
  }
  if (typeof airfieldByIcao === 'function') {
    const a = airfieldByIcao(code);
    if (a) return pick(a);
  }
  return code;
}
// dep local clock + a minute count, as HH:MM, wrapping past midnight. The one shared
// implementation of "add minutes to HH:MM" in this file -- it used to be reimplemented
// inline at each call site (the mail preamble, the XC form's ETA and ETD, the per-point
// nav-log ETA), which is how a wraparound or padding fix could land in two of the three
// and miss the one feeding a pilot-facing clock. 0 minutes is a real value here (arrival
// == departure); callers for whom "no elapsed time" means "nothing to show" guard before
// calling, they don't rely on this function to invent that distinction.
function fplArrivalLocal(depTimeLocal, eetMinutes) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(depTimeLocal || '').trim());
  if (!m || !Number.isFinite(eetMinutes)) return '';
  const t = (Number(m[1]) * 60 + Number(m[2]) + eetMinutes) % (24 * 60);
  return fplPad(Math.floor(t / 60), 2) + ':' + fplPad(t % 60, 2);
}
function fplMailPreamble(res, o) {
  if (!res || !S.fplMailTitle) return '';
  const dep = fplPointLabel(res.dep), dest = fplPointLabel(res.dest);
  const depT = String((o && o.depTimeLocal) || '').trim();
  const arrT = fplArrivalLocal(depT, res.eetMinutes);
  const pts = Array.isArray(res.expandedPoints) ? res.expandedPoints.map(fplPointLabel) : [];
  const lines = [S.fplMailTitle, ''];
  // Whether each end is an airfield: Hebrew names it as one ("משדה תימן", not "מתימן").
  const isField = (code) => !!(typeof airfieldByIcao === 'function' && airfieldByIcao(code));
  if (depT) lines.push(S.fplMailDeparture(dep, depT, isField(res.dep)), '');
  if (pts.length) lines.push(S.fplMailRoute(pts.join(' - ')), '');
  if (arrT) lines.push(S.fplMailArrival(dest, arrT, isField(res.dest)), '');
  return lines.join('\n') + '\n';
}
// --- parking request -----------------------------------------------------------------
// Several Israeli fields require parking to be arranged before departure (AIP): Herzliya for
// anything over an hour, overnight or maintenance; Haifa's helicopter apron; and visiting
// aircraft at Megiddo, Habonim, Ein Yahav and Kiryat Shmona. The rule and the published
// address live in airfields.json beside the field, so this reads the dataset rather than
// hard-coding a list that would drift from the AIP.
function airfieldParkingRule(icao) {
  const code = String(icao || '').trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return null;
  const list = (typeof airfields !== 'undefined' && Array.isArray(airfields)) ? airfields : null;
  if (!list) return null;
  const af = list.find(a => String(a && a.name || '').toUpperCase() === code);
  if (!af || !af.parking) return null;
  // The name in the interface language, as every other airfield label is chosen.
  const preferHe = (typeof S !== 'undefined' && S.airfieldLabelField === 'he');
  const label = (preferHe ? (af.he || af.en) : (af.en || af.he)) || code;
  return Object.assign({ icao: code, label }, af.parking);
}
window.airfieldParkingRule = airfieldParkingRule;

// A parking request built from the plan the pilot has already filled in: registration, type,
// crew, the two aerodromes and the date/time. Nothing is invented -- a detail the profile does
// not carry is left as a blank for the pilot to complete, rather than guessed at.
// Subject and body, built from the plan plus whatever the pilot chose in the dialog. Split
// out from the mailto so the dialog can show exactly what will be sent, and edit it.
// Both ends read the same way: the destination had a name only because the parking lookup
// happened to carry one, so "From: LLHZ / To: LLHA (Haifa)" named one aerodrome and not the
// other. A code with no dataset entry stays a bare code.
function fplAerodromeLabel(icao) {
  const code = String(icao || '').trim().toUpperCase();
  const list = (typeof airfields !== 'undefined' && Array.isArray(airfields)) ? airfields : null;
  const af = list ? list.find(a => String(a && a.name || '').toUpperCase() === code) : null;
  const name = af && (af.en || af.he);
  return name ? code + ' (' + name + ')' : code;
}

function fplParkingText(res, park, opts) {
  const o = opts || {};
  const p = (typeof fplProfileRead === 'function') ? fplProfileRead() : {};
  const reg = (typeof fplRegistration === 'function' ? fplRegistration(p.reg || '') : (p.reg || '')) || '[REG]';
  const dep = String(o.depTimeLocal || '').trim();
  const blank = v => (String(v == null ? '' : v).trim() || '—');
  // A plan with no date of flight yet left the literal string "undefined" in both the
  // subject line and the body of a message addressed to an airfield operations desk. Every
  // other field already went through blank(); these two were concatenating res.dof raw.
  const dofDisp = fplDofToDisplay(res.dof) || (res.dof == null ? '' : String(res.dof).trim());
  const subject = (S.fplParkingSubject || 'Parking request') + ' — ' + reg +
    ' at ' + park.icao + (dofDisp ? ', ' + dofDisp : '');
  // Labels are localised too: a Hebrew intro over English field names read as two messages
  // spliced together, and these go to Israeli operations desks. The values (registration,
  // ICAO codes, times) stay as they are in either language.
  const rows = [
    [S.fplParkingFAircraft || 'Aircraft', reg + ' (' + blank(p.type) + ')'],
    [S.fplParkingFPic || 'Pilot in command',
      blank(p.pic) + (p.license ? ', ' + (S.fplParkingFLicence || 'licence') + ' ' + p.license : '')],
    [S.fplParkingFMobile || 'Mobile', blank(p.cell)],
    [S.fplParkingFPob || 'Persons on board', blank(p.persons)],
    [S.fplParkingFFrom || 'From', fplAerodromeLabel(res.dep)],
    [S.fplParkingFTo || 'To', fplAerodromeLabel(park.icao)],
    // Join what exists rather than concatenating a separator onto a possibly-empty date:
    // a plan with a departure time but no date read "Date of flight:  ,  departure 12:00 LT".
    [S.fplParkingFDof || 'Date of flight',
      blank([dofDisp, dep ? (S.fplParkingFDep || 'departure') + ' ' + fplClockPair(o.depDateIso, dep) : '']
        .filter(Boolean).join(', '))],
    // The blanks the pilot has not filled yet, in the message's own language: an English
    // "[ date / time ]" sat in the middle of a Hebrew mail.
    [S.fplParkingKind || 'Parking', o.kind || (S.fplParkingKindBlank || '[ transit over 1 h / overnight / maintenance ]')],
    [fplParkingUntilLabel(), o.until || (S.fplParkingUntilBlank || '[ date / time ]')],
  ];
  if (o.handling) rows.push([S.fplParkingFHandling || 'Handling', o.handling]);
  // Pad the labels into a column only for a left-to-right message. In Hebrew the padding is
  // laid out from the other side and turns the block into a ragged mess, so the lines are
  // written plainly and the reader's own mail client handles the bidi.
  const rtl = /[\u0590-\u05FF]/.test(rows.map(r => r[0]).join(''));
  const wide = rows.reduce((w, r) => Math.max(w, r[0].length), 0);
  const lines = [
    (S.fplParkingIntro || 'I request parking approval for the following flight:'),
    '',
    ...rows.map(([k, v]) => (rtl ? k + ': ' + v : '  ' + (k + ':').padEnd(wide + 2) + v)),
  ];
  if (o.notes) lines.push('', String(o.notes));
  lines.push(
    '',
    (S.fplParkingAsk || 'Please confirm the assigned stand and any restrictions.'),
    '',
    blank(p.pic) + (p.cell ? ' — ' + p.cell : ''),
    '',
    fplAttributionText(),
  );
  return { subject, body: lines.join('\n'), replyTo: String(p.replyTo || '').trim() };
}

// The parking request as a dialog rather than a straight jump to the mail client: the AIP
// asks for things the plan cannot know -- which kind of parking, until when, whether fuel is
// wanted -- and a pilot who lands in a mail draft full of "[ ... ]" placeholders has to guess
// what the field expects. Pick the answers here, see exactly what will be sent, edit it if
// needed, then hand it to the mail client.
// The plan carries the date of flight as YYMMDD (ICAO field 18 DOF); a date input wants
// ISO. Two-digit years are this century -- the AIP form has no room for another.
// No aerodrome code in this label. Embedded in an RTL line the Latin run reorders to the far
// side -- "LLHZ: 02/09/2026" jumped to the left while the "מ-" it belongs to stayed at the
// right -- and the destination is already named two lines above, so the code was redundant as
// well as fragile.
// A bare "19:30" in a mail to an operations desk is the dangerous kind of time: the pilot
// means the local clock they typed, the desk works in Zulu. Say both when the date is known
// enough to convert, and mark the local one either way.
function fplClockPair(dateIso, timeLocal) {
  const t = String(timeLocal || '').trim();
  if (!t) return '';
  const lt = t + ' ' + (S.fplParkingLT || 'LT');
  const utc = dateIso ? fplUtcFromLocal(dateIso, t) : null;
  if (!utc) return lt;
  const z = utc.eobt.slice(0, 2) + ':' + utc.eobt.slice(2);
  // On a machine already running UTC the two are the same string; printing it twice is noise.
  return z === t ? t + 'Z' : lt + ' (' + z + 'Z)';
}

function fplParkingUntilLabel() {
  return S.fplParkingUntil || 'Expected departure from destination';
}

// YYMMDD -> DD/MM/YYYY. The raw ICAO form belongs in the filed plan, not in a mail a person
// reads: "260902" sat next to a formatted "02/09/2026" in the same message.
function fplDofToDisplay(dof) {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(String(dof || ''));
  if (!m) return '';
  return (typeof fmtDate === 'function') ? fmtDate(new Date(Date.UTC(2000 + +m[1], +m[2] - 1, +m[3]))) : `${m[3]}/${m[2]}/20${m[1]}`;
}

function fplDofToIsoDate(dof) {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(String(dof || ''));
  return m ? `20${m[1]}-${m[2]}-${m[3]}` : '';
}

// A phone number is something the pilot has to write down, and a toast slides away while they
// look for a pen. Say it in a dialog that waits for OK. Also used when nothing is on file, so
// the two answers behave the same way.
// A phone number as a link that dials it. Text the pilot must copy by hand is the one thing a
// parking request should not hand out: the field that publishes no email is the one they have
// to phone, from the phone they are holding. LTR-isolated, because in Hebrew it is a Latin run
// inside RTL prose and the area code can otherwise land at the wrong end.
function telLink(shown) {
  const text = String(shown || '').trim();
  const dial = text.replace(/[^\d+]/g, '');
  if (dial.length < 7) return null;
  const a = document.createElement('a');
  a.className = 'tel-link';
  a.href = 'tel:' + dial;
  a.dir = 'ltr';
  navIconText(a, 'phone', text);
  a.title = (S.callNumber || 'Call') + ' \u2014 ' + text;
  return a;
}
window.telLink = telLink;

function showParkingContactModal(title, body, phone) {
  const back = document.createElement('div');
  back.className = 'modal-back fpl-modal';
  back.dataset.chartModal = 'parking-contact';
  const box = document.createElement('div');
  box.className = 'modal parking-contact-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const close = () => { back.remove(); document.removeEventListener('keydown', onEsc, true); };
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    e.stopImmediatePropagation();       // the dialogs underneath must not close with it
    close();
  }
  back._navaidClose = close;
  const t = document.createElement('div');
  t.className = 'modal-title';
  t.style.cursor = 'default';
  t.dir = 'auto';
  t.textContent = title;
  box.appendChild(t);
  const p = document.createElement('div');
  p.className = 'parking-contact-body';
  p.dir = 'auto';
  // The number is a Latin run inside Hebrew prose: isolate it so the line does not reorder.
  if (typeof fplSetBidiText === 'function') fplSetBidiText(p, body);
  else p.textContent = body;
  box.appendChild(p);
  // The phone is passed apart from the prose so it can be a link rather than a run of text.
  const tel = phone ? telLink(phone) : null;
  if (tel) {
    const line = document.createElement('div');
    line.className = 'parking-contact-phone';
    line.appendChild(tel);
    box.appendChild(line);
  }
  const btns = document.createElement('div');
  btns.className = 'modal-btns fpl-actions';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'fpl-primary';
  ok.textContent = S.ok || 'OK';
  ok.onclick = close;
  btns.appendChild(ok);
  box.appendChild(btns);
  back.appendChild(box);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', onEsc, true);
  document.body.appendChild(back);
  ok.focus();
}
window.showParkingContactModal = showParkingContactModal;

function showParkingRequestModal(res, park, opts) {
  const o = opts || {};
  // NOT closeOpenChartModals(): that deliberately closes the flight plan as well ("only one
  // chart on screen"), and this dialog is opened FROM the plan and sits on top of it -- so it
  // took the plan down on the way up, and Escape then looked like it closed both.
  const back = document.createElement('div');
  // `fpl-modal` on the BACKDROP is what the flight-plan panel looks for: its Escape handler
  // stands down for a dialog opened FROM it (see flightPlanEscape), and without that marker
  // Escape closed this request AND the plan underneath it. The panel's listener is registered
  // first, so stopImmediatePropagation here cannot help -- the panel has to be the one to defer.
  back.className = 'modal-back fpl-modal';
  back.dataset.chartModal = 'parking-request';
  const box = document.createElement('div');
  box.className = 'modal parking-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const close = () => { back.remove(); document.removeEventListener('keydown', onEsc, true); };
  // stopImmediatePropagation, not stopPropagation: the flight-plan panel's own Escape
  // listener sits on `document` too, and stopPropagation does not stop another listener on
  // the SAME node -- so Escape closed this dialog AND the plan underneath it, taking the
  // half-filled request with it. Same trap the cross-country form already documents.
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    e.stopImmediatePropagation();
    close();
  }
  back._navaidClose = close;

  const title = document.createElement('div');
  title.className = 'modal-title';
  title.style.cursor = 'default';
  title.textContent = (S.fplParking || 'Request parking') + ' — ' + park.icao;
  box.appendChild(title);

  // Who it goes to, stated plainly: the pilot is about to send a flight document to a real
  // desk, and an address they cannot see is one they cannot sanity-check.
  const to = document.createElement('div');
  to.className = 'fpl-hint';
  to.dir = 'auto';
  // Addresses and phone numbers are Latin runs inside Hebrew prose: without isolating them the
  // whole tail reorders and the label's colon ends up on the far side (":אל"). fplSetBidiText
  // wraps each run in <bdi>, which is what the filing step already does for the same reason.
  fplSetBidiText(to, (S.fplParkingTo || 'To') + ': ' +
    (park.email || (S.fplParkingNoAddress || 'no published address — you will need to fill it in')) +
    (park.opsEmail ? '  ·  cc ' + park.opsEmail : ''));
  const toTel = park.phone ? telLink(park.phone) : null;
  if (toTel) {
    to.appendChild(document.createTextNode('  \u00b7  '));
    to.appendChild(toTel);
  }
  box.appendChild(to);

  const form = document.createElement('div');
  form.className = 'parking-form';
  const field = (labelText, el) => {
    const row = document.createElement('label');
    row.className = 'parking-row';
    const l = document.createElement('span');
    l.className = 'parking-label';
    l.dir = 'auto';
    l.textContent = labelText;
    row.append(l, el);
    form.appendChild(row);
    return el;
  };
  const kindSel = document.createElement('select');
  for (const [val, label] of [
    ['transit', S.fplParkingTransit || 'Transit (over 1 hour)'],
    ['overnight', S.fplParkingOvernight || 'Overnight'],
    ['maintenance', S.fplParkingMaintenance || 'Maintenance'],
  ]) {
    const op = document.createElement('option');
    op.value = val; op.textContent = label;
    kindSel.appendChild(op);
  }
  field(S.fplParkingKind || 'Parking', kindSel);
  // Native date/time pickers, as the filing step uses: a free-text "03/09 14:00" is a format
  // the pilot has to guess and the desk has to interpret, and on a phone it is a keyboard
  // where a picker belongs. NOT seeded from the plan: when the aircraft leaves again is not
  // in the plan at all -- an overnight stay departs the following day -- so a prefilled date
  // would be a guess presented as an answer. Both are required instead; it is the one thing
  // the field is being asked to reserve.
  const untilWrap = document.createElement('span');
  untilWrap.className = 'parking-when';
  const untilDate = document.createElement('input');
  untilDate.type = 'date';
  untilDate.required = true;
  const untilTime = document.createElement('input');
  untilTime.type = 'time';
  untilTime.required = true;
  for (const f of [untilDate, untilTime]) f.setAttribute('aria-label', fplParkingUntilLabel());
  untilWrap.append(dateFieldShow(untilDate), untilTime);
  field(fplParkingUntilLabel(), untilWrap);
  // What the message prints: the local conventions the desk reads, not the ISO the input holds.
  const untilText = () => {
    const d = untilDate.value, t = untilTime.value;
    if (!d && !t) return '';
    const dd = d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
    // Same clock marking as the departure: the pilot picks a local time, the desk reads Zulu.
    return [dd, t ? fplClockPair(d, t) : ''].filter(Boolean).join(' ');
  };
  const fuelEl = document.createElement('input');
  fuelEl.type = 'checkbox';
  field(S.fplParkingFuel || 'Refuelling requested', fuelEl).parentNode.classList.add('parking-check');
  const notesEl = document.createElement('textarea');
  notesEl.rows = 2;
  notesEl.dir = 'auto';
  notesEl.placeholder = S.fplParkingNotesHint || 'Anything else the field should know';
  field(S.fplParkingNotes || 'Notes', notesEl);
  box.appendChild(form);

  // The message itself, editable. What is shown is what is sent.
  const preview = document.createElement('textarea');
  preview.className = 'parking-preview';
  preview.rows = 12;
  // The message is written in the interface language, so the box that shows it follows the
  // content: forcing LTR laid Hebrew lines out backwards (the colon jumping to the far side).
  preview.dir = 'auto';
  preview.setAttribute('aria-label', S.fplParkingPreview || 'Message');
  let edited = false;
  preview.addEventListener('input', () => { edited = true; });
  const compose = () => fplParkingText(res, park, {
    depTimeLocal: o.depTimeLocal,
    depDateIso: fplDofToIsoDate(res.dof),
    kind: kindSel.options[kindSel.selectedIndex].textContent,
    until: untilText(),
    handling: fuelEl.checked ? (S.fplParkingFuel || 'Refuelling requested') : '',
    notes: notesEl.value.trim(),
  });
  const refresh = () => {
    // An edited message is the pilot's; the options stop rewriting it under them.
    if (edited) return;
    preview.value = compose().body;
    // An English body pads its labels into a column, which only lines up in a fixed-width face;
    // a Hebrew one is not padded and reads in the app's own font.
    preview.classList.toggle('is-ltr', !/[\u0590-\u05FF]/.test(preview.value));
  };
  refresh();
  for (const el of [kindSel, untilDate, untilTime, fuelEl, notesEl]) {
    el.addEventListener('input', refresh);
    el.addEventListener('change', refresh);
  }
  for (const el of [untilDate, untilTime]) {
    const clear = () => {
      if (el.value) el.classList.remove('fpl-need');
      if (untilDate.value && untilTime.value) missing.hidden = true;
    };
    el.addEventListener('input', clear);
    el.addEventListener('change', clear);
  }
  box.appendChild(preview);

  // The app's own button row: one filled main action (open the mail), Copy outlined beside it,
  // Back muted -- they were three plain browser buttons with nothing to say which one sends.
  const btns = document.createElement('div');
  btns.className = 'modal-btns fpl-actions';
  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'fpl-primary';
  send.textContent = S.fplParkingSend || 'Open in mail';
  const missing = document.createElement('div');
  missing.className = 'fpl-warn';
  missing.hidden = true;
  missing.dir = 'auto';
  missing.textContent = S.fplParkingNeedWhen || 'Enter the date and time the aircraft leaves again.';
  box.appendChild(missing);
  send.onclick = () => {
    // The one thing the field is being asked to reserve is a slot until a time. Sending
    // without it just starts a second exchange, so say what is missing and mark the boxes --
    // enabled button, as the filing step does, because a disabled control explains nothing.
    if (!untilDate.value || !untilTime.value) {
      missing.hidden = false;
      untilDate.classList.toggle('fpl-need', !untilDate.value);
      untilTime.classList.toggle('fpl-need', !untilTime.value);
      (untilDate.value ? untilTime : untilDate).focus();
      return;
    }
    const t = compose();
    if (typeof navaidEvent === 'function') navaidEvent('parking_mail_open');
    location.href = fplParkingMailtoUrl(res, park, { subject: t.subject, body: preview.value });
    close();
  };
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn-secondary';
  copy.textContent = S.fplCopy || 'Copy';
  copy.onclick = () => {
    const text = preview.value;
    navCopyText(text).then(() => showToast(S.fplCopied)).catch(() => showCopyText(S.fplCopy || 'Copy', text));
  };
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'modal-cancel';
  cancel.textContent = S.fplBack || 'Back';
  cancel.onclick = close;
  btns.append(cancel, copy, send);
  box.appendChild(btns);

  if (typeof addModalCloseX === 'function') addModalCloseX(box, close);
  back.appendChild(box);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', onEsc, true);
  document.body.appendChild(back);
  untilDate.focus();
}
window.showParkingRequestModal = showParkingRequestModal;

function fplParkingMailtoUrl(res, park, opts) {
  const o = opts || {};
  const p = (typeof fplProfileRead === 'function') ? fplProfileRead() : {};
  const t = (o.subject != null && o.body != null)
    ? { subject: o.subject, body: o.body, replyTo: String(p.replyTo || '').trim() }
    : fplParkingText(res, park, o);
  const subject = t.subject;
  const q = ['subject=' + encodeURIComponent(subject),
    'body=' + encodeURIComponent(t.body)];
  const reply = t.replyTo;
  const cc = [];
  // Herzliya publishes a coordination address AND an operations centre, and its parking rule
  // names the operations centre as who the approval is executed with -- so both belong on the
  // request rather than making the pilot forward it on.
  if (park.opsEmail) cc.push(fplMailtoAddress(park.opsEmail));
  if (reply && FPL_EMAIL_RE.test(reply)) {
    cc.push(fplMailtoAddress(reply));
    q.push('reply-to=' + fplMailtoAddress(reply));
  }
  if (cc.length) q.push('cc=' + cc.join(','));
  // No published address for this field (the AIP names a phone only): open an empty To: so
  // the pilot addresses it themselves rather than sending the request nowhere.
  return 'mailto:' + (park.email ? fplMailtoAddress(park.email) : '') + '?' + q.join('&');
}
window.fplParkingMailtoUrl = fplParkingMailtoUrl;

function fplMailtoUrl(res, opts) {
  const o = opts || {};
  // Departure time in the subject, as the filing services themselves do ("FPL - date -
  // 11:05 - 4XDAZ"): the desk and the pilot's sent folder can tell the morning plan from
  // the afternoon one without opening either. Local clock time, matching what was typed.
  const dep = String(o.depTimeLocal || '').trim();
  const subject = 'FPL ' + (o.reg ? fplRegistration(o.reg) + ' ' : '') +
    res.dep + '-' + res.dest + ' ' + res.dof + (dep ? ' ' + dep : '');
  // Attribution stays outside the machine-readable (FPL-...) block. AIS can
  // parse the exact ICAO payload while a human recipient still knows which
  // tool produced the mail and where to send feedback.
  const body = fplMailPreamble(res, o) + res.text + '\n\n' + fplAttributionText();
  const q = ['subject=' + encodeURIComponent(subject),
    'body=' + encodeURIComponent(body)];
  const reply = String(o.replyTo || '').trim();
  if (reply && FPL_EMAIL_RE.test(reply)) {
    q.push('cc=' + fplMailtoAddress(reply));
    q.push('reply-to=' + fplMailtoAddress(reply));   // honoured by some clients, ignored by others
  }
  // The recipient goes in literally bar the @: percent-encoding that mangles it in some
  // clients, and everything else stays encoded so no address can smuggle headers in.
  return 'mailto:' + fplMailtoAddress(res.to) + '?' + q.join('&');
}
function fplMailtoAddress(addr) {
  return encodeURIComponent(String(addr || '')).replace(/%40/g, '@');
}
// The pilot thinks in local time; the message is UTC. Take the local date and
// clock time they entered and derive BOTH field 13's EOBT and field 18's DOF from
// the same instant, so a departure that crosses midnight in UTC (any evening
// flight, Israel being UTC+2/+3) gets the right date rather than yesterday's.
function fplUtcFromLocal(dateStr, timeStr) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  const t = /^([01]?[0-9]|2[0-3]):([0-5][0-9])$/.exec(String(timeStr || ''));
  if (!d || !t) return null;
  const when = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]),
    Number(t[1]), Number(t[2]), 0, 0);
  if (isNaN(when.getTime())) return null;
  return {
    when,
    eobt: fplPad(when.getUTCHours(), 2) + fplPad(when.getUTCMinutes(), 2),
    dof: fplPad(when.getUTCFullYear() % 100, 2) + fplPad(when.getUTCMonth() + 1, 2) +
      fplPad(when.getUTCDate(), 2),
  };
}
function fplLeadMinutes(when, now) {
  if (!(when instanceof Date)) return null;
  const ref = now instanceof Date ? now : new Date();
  return Math.round((when.getTime() - ref.getTime()) / 60000);
}
// A 3-letter call sign is what pilots say and what the site's own field takes;
// the message needs the full registration.
function fplRegistration(raw) {
  const up = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!up) return '';
  return /^4X/.test(up) ? up : '4X' + up;
}
// Field 18 keeps RMK/ LAST: it is free text, so any indicator written after it
// is swallowed into the remarks rather than read as its own field.
function fplPad(n, width) {
  const s = String(Math.max(0, Math.trunc(Number(n) || 0)));
  return s.length >= width ? s.slice(-width) : '0'.repeat(width - s.length) + s;
}
function fplHhmm(hours) {
  const total = Math.round((Number(hours) || 0) * 60);
  return fplPad(Math.floor(total / 60), 2) + fplPad(total % 60, 2);
}
// A waypoint is an aerodrome only if it resolves in the airfield dataset; anything
// else (a reporting point, a free "NAME=lat,lng") is not a legal field 13/16 code.
// Are two waypoints the same reporting point for JOINING purposes? Position within the
// snap tolerance, or the same canonical NAME within half a mile. The name clause is what
// lets a route saved years ago still join today's: the chart datasets have been
// re-digitised since, so the same published point can sit more than the 22 m tolerance
// from where an old save (or a Drive-synced copy of one) put it -- ZASHD is still ZASHD,
// the chart moved under it. The half-mile cap is what keeps the clause about
// re-digitisation drift and nothing else: the filed EET and distances compute from the
// COORDINATES, so a same-named point genuinely far away would file geometry that
// disagrees with its own names.
function fplSameJoinPoint(a, b) {
  if (typeof sameMapPoint === 'function' && sameMapPoint(a, b)) return true;
  const nm = (w) => {
    const raw = (w && w.name) ? String(w.name).trim() : '';
    if (!raw) return '';
    return (typeof canonicalNavWaypointName === 'function')
      ? String(canonicalNavWaypointName(raw) || raw).toUpperCase()
      : raw.toUpperCase();
  };
  const na = nm(a), nb = nm(b);
  if (!na || na !== nb) return false;
  if (typeof geo !== 'function') return false;
  const { dist } = geo(a, b);
  return Number.isFinite(dist) && dist <= 0.5;
}

function fplAerodromeRef(wp) {
  const code = (wp && wp.name) ? String(wp.name).trim().toUpperCase() : '';
  if (!code) return null;
  const af = (typeof airfieldByIcao === 'function') ? airfieldByIcao(code) : null;
  return af ? { code, af } : null;
}
function fplAerodrome(wp) {
  const ref = fplAerodromeRef(wp);
  return ref ? ref.code : null;
}
function fplRoutePoint(wp) {
  const raw = (wp && wp.name) ? String(wp.name).trim().toUpperCase() : '';
  if (!raw) return null;
  const canon = (typeof canonicalNavWaypointName === 'function')
    ? String(canonicalNavWaypointName(raw) || raw).toUpperCase() : raw;
  // Only plain A-Z0-9 codes belong in field 15; a coordinate or a localised label
  // would be rejected by the AIS parser, so say so instead of shipping it.
  return /^[A-Z0-9]{2,7}$/.test(canon) ? canon : null;
}
// The aircraft/pilot details both plans need. One list, one check: the ICAO message
// refuses to build without them, and the cross-country form says which are blank (but
// still prints -- it is signed by hand, and a pilot may complete it on paper).
const FPL_REQUIRED_PROFILE = ['reg', 'type', 'wake', 'equip', 'surv', 'pic', 'license',
  'cell', 'endurance', 'persons'];
function fplMissingProfileFields(p) {
  const prof = p || {};
  return FPL_REQUIRED_PROFILE.filter(f => !String(prof[f] || '').trim());
}
// Where the flight lands, for the coordination acknowledgement: the last waypoint, if it
// resolves to something we can name. `controlled` is inferred from the field publishing a
// clearance or ATIS frequency -- a proxy for controlled airspace, not a declaration of
// it, so the wording it selects talks about the tower rather than asserting an airspace
// class the app does not know.
// The field's name as the rest of the UI shows it (locale-aware), not its ICAO code:
// navName resolves reporting points only, so an airfield code came back unchanged.
function fplAirfieldName(af, fallbackCode) {
  const named = (af && typeof referenceLocaleName === 'function')
    ? referenceLocaleName(af, 'airfield') : '';
  return named || fallbackCode || '';
}
// Known airfields strictly between the endpoints. Returns their names for the message.
// Fields landed at ON THE WAY. Takes the sequence to judge, because a plan may compose an
// outbound with a saved return: the join itself can be a field, and reading the DRAWN route
// would miss it -- the field would sit last in the outbound, look like a destination, and
// the landing would be filed as one flight. AIP א'-11 and the filing desk both require a
// separate plan per leg.
function fplMidRouteAirfields(seq) {
  const wps = Array.isArray(seq) ? seq : (state.waypoints || []);
  if (wps.length < 3) return [];
  const out = [];
  for (let i = 1; i < wps.length - 1; i++) {
    const ref = fplAerodromeRef(wps[i]);
    if (!ref) continue;
    const name = fplAirfieldName(ref.af, ref.code);
    // A route that passes the same field twice names it once.
    if (!out.includes(name)) out.push(name);
  }
  return out;
}
// `lastWp` overrides the drawn route's endpoint: with a return route selected, the plan
// LANDS at the return route's final point (the home field), while state.waypoints still
// ends at the turnaround -- which is how the landing acknowledgement used to vanish from
// exactly the flights that end at an airfield.
function fplLandingSite(lastWp) {
  const wps = state.waypoints || [];
  if (wps.length < 2) return null;
  const ref = fplAerodromeRef(lastWp || wps[wps.length - 1]);
  if (!ref) return null;
  // A published clearance or ATIS frequency is a PROXY for a controlled field, not a
  // declaration of one: the six fields that publish one get the א׳-11 §2.ח tower wording,
  // and a towered field that publishes neither gets the operator wording. The pilot is the
  // one declaring either way -- the app never asserts an airspace class it does not know.
  return { code: ref.code, label: fplAirfieldName(ref.af, ref.code),
    controlled: !!(ref.af.clearance || ref.af.atis) };
}
// Great-circle length of a waypoint sequence, in nautical miles.
function fplSequenceNm(seq) {
  let t = 0;
  for (let i = 0; i < (seq || []).length - 1; i++) {
    if (typeof geo !== 'function') break;
    const { dist } = geo(seq[i], seq[i + 1]);
    if (dist > 0) t += dist;
  }
  return t;
}

// Flight time of a SERIALIZED route (a saved library entry's `data`), in hours. Same rule
// routeProfile() uses for the live route -- distance over speed, leg by leg -- so a filed
// EET cannot disagree with what the nav log shows for that same route.
function fplRouteTimeH(data) {
  const wps = (data && data.waypoints) || [];
  const legs = (data && data.legs) || [];
  let h = 0;
  for (let i = 0; i < wps.length - 1; i++) {
    const a = wps[i], b = wps[i + 1];
    if (!a || !b || typeof geo !== 'function') continue;
    const { dist } = geo(a, b);
    const speed = Number((legs[i] && legs[i].flightSpeed) || 0);
    if (dist > 0 && speed > 0) h += dist / speed;
  }
  return h;
}

// --- filing-time route expansion ---------------------------------------------------
// A filed routes plan names the reporting-point codes "as they appear on the back of the
// route charts" (AIP א'-11, annex א' legend) -- so it lists every published point on the
// way, not only the ones the pilot clicked. The pilot draws sparsely; the plan fills in.
//
// Expansion runs BETWEEN consecutive drawn waypoints, never end to end. Measured on this
// graph, the cheapest path from LLHZ to NAGID goes inland and skips APOLN/ARENA/SUPER --
// the coastal corridor the pilot actually flew. The picks are what choose the corridor.
let _fplRouteGraph = null;
async function fplLoadRouteGraph() {
  if (_fplRouteGraph !== null) return _fplRouteGraph;
  try {
    // Through draw.js's memoized loader, not a second fetch: that one carries the ?v=
    // cache-bust, so the corridor expansion and the map cannot disagree about which
    // graph they are reading after a deploy.
    const g = await routeGraphData('cvfr');
    _fplRouteGraph = (g && g.nodes && g.edges) ? g : false;
  } catch (e) {
    // Transient failure (offline start, dropped request): stay null so the NEXT call
    // retries -- caching `false` here disabled expansion for the whole session over one
    // blip. routeGraphData memoizes the in-flight fetch, so retries cannot storm.
    _fplRouteGraph = null;
    return false;                    // this call: file exactly what was drawn
  }
  return _fplRouteGraph;
}

// The graph point a waypoint sits on, or null. Matched by position, not by name: a pilot
// may rename a waypoint, and the published code is what field 15 must carry.
function fplGraphPointAt(graph, wp) {
  if (!graph || !wp || !Number.isFinite(wp.lat) || !Number.isFinite(wp.lng)) return null;
  // By NAME first: waypoint names are the graph's own ids/codes, and a route saved against
  // an older chart digitisation can sit further from today's node than any position
  // tolerance -- which used to make expansion silently skip the leg (same failure the
  // return-route join had). The half-mile sanity cap keeps a stale name from resolving
  // across real distance.
  const raw = (wp.name ? String(wp.name).trim() : '');
  if (raw) {
    const canon = (typeof canonicalNavWaypointName === 'function')
      ? String(canonicalNavWaypointName(raw) || raw) : raw;
    const up = canon.toUpperCase();
    let hit = graph.nodes[up] ? up : null;
    if (!hit) {
      for (const [name, n] of Object.entries(graph.nodes)) {
        if ((n.code && n.code.toUpperCase() === up) || n.he === canon ||
            (n.en && n.en.toUpperCase() === up)) { hit = name; break; }
      }
    }
    if (hit) {
      const n = graph.nodes[hit];
      if (typeof geo === 'function') {
        const { dist } = geo(wp, n);
        if (Number.isFinite(dist) && dist <= 0.5) return hit;
      }
    }
  }
  const eps = (typeof SAME_REFERENCE_POINT_DEG === 'number') ? SAME_REFERENCE_POINT_DEG : 0.0008;
  let best = null, bestD = Infinity;
  for (const [name, n] of Object.entries(graph.nodes)) {
    const d = Math.abs(n.lat - wp.lat) + Math.abs(n.lng - wp.lng);
    if (d < bestD) { bestD = d; best = name; }
  }
  return (best && bestD <= eps * 2) ? best : null;
}

// The chain of published segments between two graph points, one-way segments honoured.
//
// NOT the shortest by distance. A filed plan names every reporting point on the way, and the
// graph holds both a direct SFAIM->RIDNG segment and the finer SFAIM->APOLN->ARENA->HTZUK->
// RIDNG chain along the same track. Shortest-distance takes the direct one and files four
// fewer points than the pilot flies; measured against a real filed plan the two tracks differ
// by 0.2 nm out of 23.6. So: among chains within FPL_CHAIN_SLACK of the shortest, take the
// one naming the MOST points.
//
// Bounded Bellman-Ford by hop count, because that terminates. A relaxation that reopened
// nodes to chase a longer-but-finer path did not.
const FPL_CHAIN_SLACK = 1.06;
const FPL_CHAIN_MAX_HOPS = 30;
// Is this edge open for a departure at `when` (a local Date, or null = assume open)?
// Availability HINTS from a secondary source steer the choice among published corridors:
// closedHint marks a corridor their live data had shut, openFromHourHint is a weekday
// opening hour (weekends are open all day; Israel weekend = Fri/Sat), weekdayClosedHint
// closes a corridor on weekdays entirely. Hints never remove a segment -- when honouring
// them leaves no chain at all, expansion falls back to the full graph and the plan carries
// a warning instead of silently failing.
// Adjacent fix pairs closed by ROUTE-CLOSURE NOTAMs active at `when` -- the live layer on
// top of the static hints. The NOTAM pipeline already parses these for the map (CLSD
// chains like "RTE ... BTN NEGEV-HOVAV"); here the same chains gate expansion, by NAME,
// against the graph's codes. Sorted-pair keys, so direction does not matter: a closed
// corridor is closed both ways unless the NOTAM says otherwise, which none do today.
const FPL_NOTAM_CHAIN = /\b([A-Z][A-Z0-9]{2,4}(?:-[A-Z][A-Z0-9]{2,4})+)\b/g;
function fplNotamClosedPairs(when) {
  const out = new Set();
  const list = (typeof notams !== 'undefined' && Array.isArray(notams)) ? notams : [];
  for (const n of list) {
    if (!n || !n.text) continue;
    if (typeof notamActive === 'function' && when && !notamActive(n, when)) continue;
    const txt = String(n.text);
    if (!/\bRTE\b|\bROUTE\b|\bAWY\b|\bAIRWAY\b/.test(txt)) continue;
    if (!/\bCLSD\b|\bCLOSED\b/.test(txt)) continue;
    const divIdx = txt.search(/DIVERT|RE-?ROUTE/i);
    let m;
    FPL_NOTAM_CHAIN.lastIndex = 0;
    while ((m = FPL_NOTAM_CHAIN.exec(txt))) {
      if (divIdx >= 0 && m.index >= divIdx) continue;   // the diversion is the OPEN part
      const names = m[1].split('-');
      for (let i = 1; i < names.length; i++) {
        out.add([names[i - 1], names[i]].sort().join('|'));
      }
    }
  }
  return out;
}

function fplEdgeOpen(e, when) {
  if (!when) return !e.closedHint;
  if (e.closedHint) return false;
  const wd = when.getDay();                       // 0=Sun .. 6=Sat, local
  const weekend = (wd === 5 || wd === 6);
  if (weekend) return true;
  // The LSA chart's brown "weekend route" (נתיב טיסה סוף שבוע): Fri/Sat only.
  if (e.chartRouteType === 'weekend') return false;
  if (e.weekdayClosedHint) return false;
  if (Number.isFinite(e.openFromHourHint)) {
    const hour = when.getHours() + when.getMinutes() / 60;
    if (hour < e.openFromHourHint) return false;
  }
  return true;
}

function fplGraphChain(graph, from, to, opts) {
  if (!graph || !from || !to) return null;
  if (from === to) return [from];
  const o = opts || {};
  // An airfield or airstrip is a place the graph can route TO, never THROUGH: passing one
  // inserts a landing into the filed plan, which then refuses itself as two flights
  // (errFplMidAirfield). LLHZ->LLHA expanded through FRDIS->LLBO->BOREN -- the Habonim
  // join segments exist for flights that END there, and "most points within slack"
  // happily took the detour. Endpoints stay usable: a leg may of course start or end at
  // a field.
  const landable = (name) => {
    if (name === from || name === to) return false;
    const n = graph.nodes && graph.nodes[name];
    return !!(n && (n.kind === 'airfield' || n.kind === 'airstrip'));
  };
  const D = [], P = [];
  for (let k = 0; k <= FPL_CHAIN_MAX_HOPS; k++) { D.push(new Map()); P.push(new Map()); }
  D[0].set(from, 0);
  for (let k = 0; k < FPL_CHAIN_MAX_HOPS; k++) {
    for (const [n, d] of D[k]) {
      for (const e of graph.edges[n] || []) {
        if (e.blocked) continue;               // one-way, against the flow
        if (landable(e.to)) continue;          // route to a field, never through one
        // Never routable, and NOT a hint: refused by every pass, including
        // ignoreAvailability -- that escape hatch exists so a hinted closure cannot make a
        // published civil route unfileable, which is a different problem.
        //   armyAirway     not available to this flight at all
        //   onAtcApproval  opened only by a real-time clearance; a plan naming one is not
        //                  accepted, so filing it produces a rejected plan, not a warning
        // Auto-filling either onto a route would put a leg the pilot cannot fly, or cannot
        // file, in front of them. Drawn points are untouched -- expansion only ever ADDS
        // between them, so a point the pilot chose still appears in the plan.
        if (e.armyAirway || e.onAtcApproval) continue;
        if (!o.ignoreAvailability && !fplEdgeOpen(e, o.when || null)) continue;
        if (!o.ignoreAvailability && o.notamClosed &&
            o.notamClosed.has([n, e.to].sort().join('|'))) continue;
        const nd = d + (Number.isFinite(e.distanceNm) ? e.distanceNm : 1);
        if (!D[k + 1].has(e.to) || nd < D[k + 1].get(e.to)) {
          D[k + 1].set(e.to, nd);
          P[k + 1].set(e.to, n);
        }
      }
    }
  }
  let best = Infinity;
  for (let k = 1; k <= FPL_CHAIN_MAX_HOPS; k++) if (D[k].has(to)) best = Math.min(best, D[k].get(to));
  if (!Number.isFinite(best)) return null;
  // Longest chain within the slack -- but it must be a SIMPLE path. Bellman-Ford by hop
  // count is free to revisit, and "more hops" then rewards bouncing: LLBS->LLHZ came out as
  // "... LLEK NAGID YAVNE NAGID BOVED ...", a detour to YAVNE and straight back, and
  // LLHA->LLBS repeated ARENA and HTZUK. A filed route that visits a point twice for no
  // reason is not the route anyone flies. Walk k downwards and take the first chain that
  // visits nothing twice.
  const build = (k) => {
    const out = [to];
    let cur = to;
    for (let i = k; i > 0; i--) {
      cur = P[i].get(cur);
      if (cur === undefined) return null;
      out.unshift(cur);
    }
    return out;
  };
  for (let k = FPL_CHAIN_MAX_HOPS; k >= 1; k--) {
    if (!D[k].has(to) || D[k].get(to) > best * FPL_CHAIN_SLACK) continue;
    const path = build(k);
    if (!path || path[0] !== from) continue;
    if (new Set(path).size === path.length) return path;      // simple: no point twice
  }
  return null;
}

// Expand a drawn sequence to the published points between each consecutive pair.
// Returns { points, unresolved } -- `unresolved` names the pairs the graph could not
// bridge, so the pilot is told rather than quietly filing a shorter route. A pair that
// cannot be resolved contributes nothing extra: the drawn points always survive.
// Map-side auto-route: the corridor chain to splice between the route's tail and a newly
// added point, as REAL waypoints. CVFR only (the maintainer's scope), and only when both
// ends resolve to graph points -- a tap in open country still draws the direct line.
// Closed corridors are avoided the same way filing-time expansion avoids them; no clock
// here, so weekday gates do not apply (drawing is not filing).
// The inserted points are ordinary waypoints (tagged _autoRouted for provenance): deleting
// one deletes that point only, exactly like any other waypoint -- no hidden re-route.
var _autoRouteGraph = null;
async function autoRouteChain(prev, next) {
  if (!window.autoRouteCorridors) return null;
  if (typeof layerDataPrefix === 'function' && layerDataPrefix() !== 'cvfr') return null;
  if (!prev || !next) return null;
  if (!_autoRouteGraph) {
    _autoRouteGraph = (typeof routeGraphData === 'function')
      ? await routeGraphData('cvfr').catch(() => null)
      : await fplLoadRouteGraph();
  }
  const graph = _autoRouteGraph;
  if (!graph) return null;
  // Position-tolerant on the map side: a tap only gets a NAME when it lands within the 18 px
  // snap radius, so requiring one (as filing-time expansion does, where every point came
  // from a named pick) meant a slightly-off tap silently produced no corridor at all.
  // Half a mile is the same allowance the filing join uses.
  const near = (wp) => {
    const byName = fplGraphPointAt(graph, wp);
    if (byName) return byName;
    let best = null, bestD = Infinity;
    for (const [name, n] of Object.entries(graph.nodes)) {
      if (typeof geo !== 'function') break;
      const { dist } = geo(wp, n);
      if (Number.isFinite(dist) && dist < bestD) { bestD = dist; best = name; }
    }
    return (best && bestD <= 0.5) ? best : null;
  };
  const a = near(prev);
  const b = near(next);
  if (!a || !b || a === b) return null;
  // Live NOTAM closures gate the drawn route exactly as they gate the filed one -- a
  // corridor closed right now must not be spliced in. Judged at the current clock, since
  // drawing has no departure time.
  const notamClosed = (typeof fplNotamClosedPairs === 'function')
    ? fplNotamClosedPairs(new Date()) : null;
  let chain = fplGraphChain(graph, a, b, { notamClosed });
  let usedClosed = false;
  if (!chain) {
    chain = fplGraphChain(graph, a, b, { ignoreAvailability: true });
    usedClosed = !!chain;
  }
  if (!chain || chain.length <= 2) return null;
  // The fallback above can splice in a corridor that is closed right now. Filing warns about
  // that (warnFplClosedCorridor); drawing put it on the map without a word. The chain says so,
  // and the caller warns once it has actually drawn it -- a reply discarded because the route
  // changed meanwhile must not warn about a route nobody sees (review).
  const mid = chain.slice(1, -1).map(name => {
    const n = graph.nodes[name];
    return { lat: r5(n.lat), lng: r5(n.lng), name, _autoRouted: 1 };
  });
  if (usedClosed) mid.closedCorridor = true;
  return mid;
}
// One warning per drawing action, however many gaps it filled through closed corridors.
function warnAutoRouteClosedCorridor() {
  if (typeof showToast === 'function') {
    showToast(S.autoRouteClosedCorridor || 'Auto-route may run through a closed corridor. Check the NOTAMs.', { warn: true });
  }
}
if (typeof window !== 'undefined') window.warnAutoRouteClosedCorridor = warnAutoRouteClosedCorridor;

function fplExpandRoute(graph, wps, opts) {
  const o = opts || {};
  const out = [];
  const unresolved = [];
  let usedClosed = false;
  // Built once per expansion, not once per leg: the set depends only on the departure
  // time, and per-leg rebuilds also judged NOTAM activity at drifting instants.
  const notamClosed = (typeof fplNotamClosedPairs === 'function')
    ? fplNotamClosedPairs(o.when || new Date()) : null;
  for (let i = 0; i < wps.length; i++) {
    const wp = wps[i];
    if (i === 0) { out.push(wp); continue; }
    const a = fplGraphPointAt(graph, wps[i - 1]);
    const b = fplGraphPointAt(graph, wp);
    // First over the corridors open at departure time; if that leaves no chain, over the
    // whole graph -- the hints steer the choice, they never make a published route
    // unfileable. The fallback is reported so the pilot knows to check the corridor.
    // Army and ATC-approval segments are outside this: fplGraphChain refuses them on
    // every pass, so neither fallback can reach for one.
    let chain = (a && b)
      ? fplGraphChain(graph, a, b, { when: o.when || null, notamClosed }) : null;
    if (!chain && a && b) {
      chain = fplGraphChain(graph, a, b, { ignoreAvailability: true });
      if (chain) usedClosed = true;
    }
    if (chain && chain.length > 2) {
      for (const name of chain.slice(1, -1)) {
        const n = graph.nodes[name];
        out.push({ lat: n.lat, lng: n.lng, name, _fplExpanded: 1 });
      }
    } else if (a && b && !chain) {
      unresolved.push([a, b]);
    }
    out.push(wp);
  }
  return { points: out, unresolved , usedClosed };
}

// The consecutive pairs of a finished route that no plan may name: the two points are
// joined by a published segment, and that segment is an army airway or opens only on a
// real-time ATC clearance. Returned as "A-B" labels for the message.
//
// Only a DIRECT segment counts. Two points with no edge between them are an ordinary
// stretch the graph could not chain (already reported as warnFplExpandGap), and two points
// joined by some longer way round are flown that way -- neither is this.
function fplUnfilableLegs(graph, wps) {
  const out = [];
  if (!graph || !graph.edges || !Array.isArray(wps)) return out;
  for (let i = 1; i < wps.length; i++) {
    const a = fplGraphPointAt(graph, wps[i - 1]);
    const b = fplGraphPointAt(graph, wps[i]);
    if (!a || !b || a === b) continue;
    const e = (graph.edges[a] || []).find(x => x.to === b && !x.blocked);
    if (e && (e.armyAirway || e.onAtcApproval)) out.push(a + '–' + b);
  }
  return out;
}

function buildIcaoFpl(profile, opts) {
  const p = profile || {};
  const o = opts || {};
  // The drawn route, plus -- for a U-turn sortie -- the saved return route the pilot
  // picked. Outbound and return are separate NavAid routes so each keeps its own nav log
  // and exports; they are joined ONLY here, to describe one flight in field 15. Nothing
  // below mutates state.waypoints.
  const outWps = (state.waypoints || []).filter(w => !isBend(w));   // turning points are not filed
  const retData = o.returnRouteData || null;
  const retWps = (retData && Array.isArray(retData.waypoints)) ? retData.waypoints.filter(w => !isBend(w)) : [];
  const errs = [];
  if (outWps.length < 2) return { errs: ['errFplNeedRoute'] };
  if (retData && retWps.length < 2) return { errs: ['errFplReturnNeedRoute'] };
  let wps = outWps;
  if (retWps.length) {
    // The join must be a turnaround: the return starts where the outbound ended. Two
    // routes that do not meet are not one flight, and filing them as one would describe a
    // path never flown -- refused, the same way an intermediate landing is.
    const last = outWps[outWps.length - 1], first = retWps[0];
    const joined = fplSameJoinPoint(last, first);
    if (!joined) {
      return { errs: [{ code: 'errFplJoinGap',
        from: (last && last.name) || '?', to: (first && first.name) || '?' }] };
    }
    wps = outWps.concat(retWps.slice(1));      // the turn point appears once
  }

  // A plan is normally filed field-to-field. When an end is not a known aerodrome the
  // pilot is warned but not blocked: ICAO's own answer is ZZZZ in field 13/16 with the
  // point named in field 18 (DEP/ or DEST/), which is what real plans out of a strip or
  // to a junction look like.
  const depIcao = fplAerodrome(wps[0]);
  const depPlain = depIcao ? '' : (fplRoutePoint(wps[0]) || '');
  if (!depIcao && !depPlain) errs.push('errFplDepUnnamed');

  const lastWp = wps[wps.length - 1];
  const destIcao = fplAerodrome(lastWp);
  const destPlain = destIcao ? '' : (fplRoutePoint(lastWp) || '');
  if (!destIcao && !destPlain) errs.push('errFplDestUnnamed');

  // Fill in the published reporting points between the drawn ones, when asked. The drawn
  // points always survive; expansion only ADDS what lies between them, so a pilot who drew
  // sparsely files the chain the AIP's own sample shows.
  let expandedUnresolved = [];
  let expandedExtraNm = 0;
  if (o.routeGraph) {
    const drawnNm = fplSequenceNm(wps);
    // The departure moment decides which corridors count as open (weekday gates,
    // weekend-only corridors): expansion for a Tuesday 08:00 departure must not choose a
    // corridor that opens at 12:00.
    const when = (o.dateLocal && o.timeLocal) ? new Date(o.dateLocal + 'T' + o.timeLocal) : null;
    const ex = fplExpandRoute(o.routeGraph, wps,
      { when: (when && !isNaN(when.getTime())) ? when : null });
    wps = ex.points;
    expandedUnresolved = ex.unresolved;
    var expansionUsedClosed = ex.usedClosed;   // pushed onto warns below, once it exists
    // The expanded chain follows the published corridor, which is LONGER than the straight
    // line between the pilot's picks -- 44.8 nm against 39.2 on a real sortie. Filing the
    // expanded route with the drawn route's time understates the EET by five minutes, and
    // the plan is held open for a flight shorter than the one it describes.
    expandedExtraNm = Math.max(0, fplSequenceNm(wps) - drawnNm);
  }

  // A leg the authority will not accept is a REFUSAL, not a warning. Expansion already
  // refuses to route onto an army airway or an ATC-approval corridor, but the pilot can
  // draw straight down one -- which is legitimate on the map, and is what "you can still
  // place the point yourself" means. Filing it is the part that cannot work: the plan
  // names a segment that only a real-time clearance opens, so it comes back rejected.
  // Refusing here means finding out at the desk instead of in the air.
  const atcLegs = fplUnfilableLegs(o.routeGraph, wps);
  if (atcLegs.length) errs.push({ code: 'errFplAtcApprovalLeg', names: atcLegs });

  // Field 15 lists what is flown BETWEEN the two end fields. An end that is filed as
  // ZZZZ is still a point on the route, so it stays in the list.
  const mid = wps.slice(depIcao ? 1 : 0, destIcao ? wps.length - 1 : wps.length);
  const pts = [];
  const unusable = [];
  for (const wp of mid) {
    const code = fplRoutePoint(wp);
    if (code) pts.push(code); else unusable.push((wp && wp.name) || '?');
  }
  if (unusable.length) errs.push('errFplBadPoints');
  if (!pts.length) errs.push('errFplNoPoints');

  // One plan describes one flight, field to field: a field in the middle is a landing,
  // and a landing means a second plan.
  const midFields = fplMidRouteAirfields(wps);
  if (midFields.length) errs.push({ code: 'errFplMidAirfield', names: midFields.slice() });

  const legs = state.legs || [];
  // The route's OWN speed -- the first leg's, same as always. Kept separate from the
  // (possibly overridden) declared speed below so the mixed-speed check below still
  // answers "did the pilot actually fly this route at one speed", not "does it match
  // whatever number I chose to file" -- those are different questions, and conflating
  // them would flag every override as a mixed-speed route even when it was flown uniformly.
  const naturalSpeedKt = Math.round(Number(legs.length ? legs[0].flightSpeed : 0));
  // o.speedOverrideKt: what the pilot typed in the FPL dialog's own speed box, which
  // starts pre-filled with naturalSpeedKt and is edited directly there -- not a separate
  // toggle, so an untouched or reset field passes the same number through unchanged.
  const speedKt = (Number.isFinite(o.speedOverrideKt) && o.speedOverrideKt > 0)
    ? Math.round(o.speedOverrideKt) : naturalSpeedKt;
  if (!(speedKt > 0)) errs.push('errFplNoSpeed');
  // Cruising TAS is one number in field 15; a route flown at mixed speeds has no
  // single answer, so the first leg's speed is used and the caller is told.
  const mixedSpeed = legs.some(l => Math.round(Number(l.flightSpeed)) !== naturalSpeedKt);
  // A different question from mixedSpeed: not "was the route flown at one speed", but
  // "does the number about to be FILED match every leg actually flown". mixedSpeed stays
  // pinned to naturalSpeedKt so an override alone can never trigger it (see above); this
  // one is pinned to speedKt on purpose, so it catches BOTH an override that disagrees
  // with a uniform route AND a route that was already uneven with no override at all --
  // either way, what reaches ATC would misdescribe some leg of the flight. The caller
  // gates filing on this (an explicit confirmation, not just a warning), because a wrong
  // declared TAS is what a controller acts on, not an internal note to the pilot.
  const speedFileMismatch = legs.some(l => Math.round(Number(l.flightSpeed)) !== speedKt);

  const prof = (typeof routeProfile === 'function') ? routeProfile() : null;
  // Filed to the next whole 5 minutes: nobody files 00:33, and rounding UP never
  // understates the time the plan is held open for.
  let rawEetH = prof && prof.totalTimeH > 0 ? prof.totalTimeH : 0;
  if (retWps.length) {
    // The return's own time, from its saved legs and speeds -- not a doubling of the
    // outbound, which is exactly the mistake showReturn's mirror makes.
    rawEetH += fplRouteTimeH(retData);
  }
  // ...and the extra corridor distance the expansion added, flown at the speed field 15
  // declares. Without this the filed EET is the straight-line time for a route that names
  // the long way round.
  if (expandedExtraNm > 0 && speedKt > 0) rawEetH += expandedExtraNm / speedKt;
  const grid = FPL_EET_ROUND_MIN();
  const eetH = rawEetH > 0 ? Math.ceil(rawEetH * 60 / grid) * grid / 60 : 0;
  if (!(eetH > 0)) errs.push('errFplNoEet');

  for (const f of fplMissingProfileFields(p)) errs.push('errFplProfile:' + f);
  // The pilot's own address is required to file: that is where the approval comes back,
  // and the sending account may not be theirs.
  const replyAddr = String(p.replyTo || '').trim();
  if (!replyAddr) errs.push('errFplReplyToRequired');
  else if (!FPL_EMAIL_RE.test(replyAddr)) errs.push('errFplReplyToInvalid');
  const reg = fplRegistration(p.reg);
  // Departure is entered as a local date + clock time (what the pilot reads off a
  // watch); both UTC fields come from that one instant.
  const utc = fplUtcFromLocal(o.dateLocal, o.timeLocal);
  if (!utc) errs.push('errFplEobt');
  const endurance = String(p.endurance || '').replace(/[^0-9]/g, '');
  // Judged on what was typed, not on what is left after stripping: '--' passes the required
  // check, strips to '', and used to skip this test and file '-E/ P/002)'.
  if (String(p.endurance || '').trim() && !/^[0-9]{4}$/.test(endurance)) errs.push('errFplEndurance');
  const persons = String(p.persons || '').replace(/[^0-9]/g, '');
  // An override that is not a valid address is refused rather than silently ignored --
  // the pilot meant to send it somewhere.
  if (fplBadFilingOverride(p)) errs.push('errFplBadAddress');
  // No second test on the resolved address: fplFilingAddress returns either the override
  // that just passed FPL_EMAIL_RE or a published literal, so a re-check can never fail.
  const toAddr = fplFilingAddress(p, p.kind);
  // The WHOLE message is an ASCII telex: Hebrew arrives as mojibake or is rejected outright.
  // This guarded only pic and licence, so with an RTL keyboard still on, a Hebrew
  // registration produced "(FPL--VG" -- an ICAO plan with no aircraft identification at all,
  // because fplRegistration strips every non-A-Z0-9 character to nothing -- and a Hebrew
  // aircraft type went into field 9 verbatim. Every field that reaches the message is
  // checked, not just the two that happen to be free text.
  const NON_ASCII = /[^\x20-\x7E]/;
  const latinFields = ['reg', 'type', 'wake', 'equip', 'surv', 'pic', 'license', 'cell'];
  if (latinFields.some(f => NON_ASCII.test(String(p[f] || '')))) {
    errs.push('errFplLatinOnly');
  }
  if (errs.length) return { errs, unusable };

  // Warnings never block: the pilot may be phoning it in, or filing for tomorrow.
  const warns = [];
  if (typeof expansionUsedClosed !== 'undefined' && expansionUsedClosed) {
    warns.push('warnFplClosedCorridor');
  }
  const lead = fplLeadMinutes(utc.when, o.now);
  if (lead !== null && lead < FPL_MIN_LEAD_MIN()) warns.push('warnFplLead');
  // A cross-country (מרחב) plan is filed on the AIP's own tabular form (א'-11
  // נספח ב': registration, IAS, fuel time, every route point with WGS-84
  // coordinates, signatures) -- not as an ICAO message. NavAid does not produce
  // that form, so the message it builds must not be mailed to the FPL desk as if
  // it were one. The text is still shown; only sending is withheld.
  if (p.kind === 'crosscountry') warns.push('warnFplCrossForm');
  if (!depIcao) warns.push('warnFplDepNotAerodrome');
  if (!destIcao) warns.push('warnFplDestNotAerodrome');
  const opens = fplEarliestFiling(utc.when);
  const nowRef = o.now instanceof Date ? o.now : new Date();
  if (opens && nowRef.getTime() < opens.getTime()) warns.push('warnFplEarly');
  if (mixedSpeed) warns.push('warnFplMixedSpeed');
  // The pilot's documents against the plan's own departure day (Settings -> Pilot). Never
  // blocks: an expired item needs a tick in the dialog ("filing anyway"), a soon one is a line.
  if (typeof window.pilotDocStatus === 'function' && /^\d{4}-\d{2}-\d{2}$/.test(String(o.dateLocal || ''))) {
    const fl = window.pilotFlagged(window.pilotDocStatus(String(o.dateLocal)));
    const ex = fl.filter(x => x.state === 'expired'), so = fl.filter(x => x.state === 'soon');
    if (ex.length) warns.push({ code: 'warnFplPilotExpired', text: window.pilotIssuesText(ex) });
    if (so.length) warns.push({ code: 'warnFplPilotSoon', text: window.pilotIssuesText(so) });
  }
  // The graph could not bridge a pair, so those published points are missing from field 15.
  // Said out loud: the alternative is a plan that silently names fewer points than flown.
  if (expandedUnresolved.length) {
    warns.push({ code: 'warnFplExpandGap',
      pairs: expandedUnresolved.map(p => p[0] + '\u2192' + p[1]) });
  }

  const f18 = ['DOF/' + utc.dof];
  if (!depIcao) f18.push('DEP/' + depPlain);
  if (!destIcao) f18.push('DEST/' + destPlain);
  const rmk = ['PIC ' + String(p.pic).trim().toUpperCase(),
    'LICENSE ' + String(p.license).trim(),
    'CELL ' + String(p.cell).trim()];
  f18.push('RMK/' + rmk.join(' '));                       // free text: must stay last

  const text = [
    '(FPL-' + reg + '-VG',
    '-' + String(p.type).trim().toUpperCase() + '/' + String(p.wake).trim().toUpperCase() +
      '-' + String(p.equip).trim().toUpperCase() + '/' + String(p.surv).trim().toUpperCase(),
    '-' + (depIcao || 'ZZZZ') + utc.eobt,
    '-N' + fplPad(speedKt, 4) + 'VFR ' + pts.join(' '),
    '-' + (destIcao || 'ZZZZ') + fplHhmm(eetH),
    '-' + f18.join(' '),
    // No space before the paren: that is how the AIP's own sample closes
    // (א'-11 נספח א'), and the AIP is the authority on the form's own shape.
    '-E/' + endurance + ' P/' + fplPad(persons || 1, 3) + ')',
  ].join('\n');
  return {
    text, dep: depIcao || depPlain, dest: destIcao || destPlain, eet: fplHhmm(eetH),
    expandedPoints: pts.slice(), expandedUnresolved,
    eetMinutes: Math.round(eetH * 60), mixedSpeed, speedKt, speedFileMismatch, warns,
    opensAt: fplEarliestFiling(utc.when),
    to: toAddr,
    eobtUtc: utc.eobt, dof: utc.dof, lead,
  };
}

// --- GPX export --------------------------------------------------------
function exportGpx() {
  if (state.waypoints.length < 2) {
    refuse(S.errNeedWps);
    return;
  }
  const wps = state.waypoints;
  const esc = escapeXml;                 // one escaper, defined in core.js
  // Shared resolution (see routeExportAltitudeFt): an unset leg used to export as
  // 0 m here — sea level — so a GPS unit showed every point on the deck.
  const altM = i => {
    const legIdx = Math.min(i, state.legs.length - 1);
    const { ft } = routeExportAltitudeFt(legIdx,
      { departureFieldFt: exportFieldElevFt(wps[legIdx] || wps[i]) });
    return altitudeMetersForExport(ft);
  };
  let rtepts = '';
  for (let i = 0; i < wps.length; i++) {
    const name = esc(wpLabel(i));
    rtepts += '    <rtept lat="' + wps[i].lat + '" lon="' + wps[i].lng + '">\n' +
      '      <name>' + name + '</name>\n' +
      '      <ele>' + altM(i) + '</ele>\n' +
      '    </rtept>\n';
  }
  const gpx =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<gpx xmlns="http://www.topografix.com/GPX/1/1"\n' +
    '     version="1.1"\n' +
    '     creator="NavAid"\n' +
    '     xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n' +
    '     xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n' +
    '  <rte>\n' +
    '    <name>NavAid route</name>\n' +
    rtepts +
    '  </rte>\n' +
    '</gpx>\n';
  const blob = new Blob([gpx], { type: 'application/gpx+xml' });
  saveFile(blob, routeFileSlug() + '-' + fileStamp() + '.gpx');
}

// --- PLN export (MSFS / FSX flight plan) -------------------------------
// Degrees-minutes-seconds with hemisphere, e.g. N32° 0' 41.40" — the format
// FSX/MSFS expects in <WorldPosition> and the *LLA fields.
function fsxLatLngAlt(lat, lng, altFt) {
  const dms = (v, pos, neg) => {
    const hemi = v >= 0 ? pos : neg;
    v = Math.abs(v);
    let d = Math.floor(v);
    let m = Math.floor((v - d) * 60);
    let s = Math.round((((v - d) * 60 - m) * 60) * 100) / 100;
    // Carry rounded seconds/minutes so we never emit 60.00" or 60'.
    if (s >= 60) { s -= 60; m += 1; }
    if (m >= 60) { m -= 60; d += 1; }
    return hemi + d + '° ' + m + "' " + s.toFixed(2) + '"';
  };
  const a = Math.max(0, Math.round(Number.isFinite(altFt) ? altFt : 0));
  const altStr = '+' + String(a).padStart(6, '0') + '.00';
  return dms(lat, 'N', 'S') + ',' + dms(lng, 'E', 'W') + ',' + altStr;
}
function routeWaypointExportId(i) {
  return (wpLabel(i).replace(/[^A-Za-z0-9]/g, '').toUpperCase() ||
    ('WP' + (i + 1))).slice(0, 12);
}
function routeWaypointExportAltitudeFt(i) {
  const legIdx = Math.min(i, state.legs.length - 1);
  return routeExportAltitudeFt(legIdx,
    { departureFieldFt: exportFieldElevFt(state.waypoints[legIdx] || state.waypoints[i]) }).ft;
}
function xplaneWaypointId(i) {
  const waypointName = state.waypoints[i] && state.waypoints[i].name;
  return (String(waypointName || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() ||
    ('WP' + (i + 1))).slice(0, 12);
}
function exportPln() {
  if (state.waypoints.length < 2) {
    refuse(S.errNeedWps);
    return;
  }
  const wps = state.waypoints;
  const esc = escapeXml;                 // one escaper, defined in core.js
  // FSX waypoint ids must be free of spaces / punctuation.
  const idOf = routeWaypointExportId;
  const altFt = routeWaypointExportAltitudeFt;
  const firstAlt = altFt(0);
  let pts = '';
  for (let i = 0; i < wps.length; i++) {
    const isAf = typeof isAirport === 'function' && isAirport(wps[i]);
    pts +=
      '        <ATCWaypoint id="' + esc(idOf(i)) + '">\n' +
      '            <ATCWaypointType>' + (isAf ? 'Airport' : 'User') + '</ATCWaypointType>\n' +
      '            <WorldPosition>' + fsxLatLngAlt(wps[i].lat, wps[i].lng, altFt(i)) + '</WorldPosition>\n' +
      '            <ICAO>\n' +
      '                <ICAOIdent>' + esc(idOf(i)) + '</ICAOIdent>\n' +
      '            </ICAO>\n' +
      '        </ATCWaypoint>\n';
  }
  const depId = esc(idOf(0));
  const destId = esc(idOf(wps.length - 1));
  const title = depId + ' to ' + destId;
  const pln =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<SimBase.Document Type="AceXML" version="1,0">\n' +
    '    <Descr>AceXML Document</Descr>\n' +
    '    <FlightPlan.FlightPlan>\n' +
    '        <Title>' + title + '</Title>\n' +
    '        <FPType>VFR</FPType>\n' +
    '        <CruisingAlt>' + Math.round(firstAlt) + '</CruisingAlt>\n' +
    '        <DepartureID>' + depId + '</DepartureID>\n' +
    '        <DepartureLLA>' + fsxLatLngAlt(wps[0].lat, wps[0].lng, altFt(0)) + '</DepartureLLA>\n' +
    '        <DestinationID>' + destId + '</DestinationID>\n' +
    '        <DestinationLLA>' +
      fsxLatLngAlt(wps[wps.length - 1].lat, wps[wps.length - 1].lng, altFt(wps.length - 1)) +
      '</DestinationLLA>\n' +
    '        <Descr>NavAid route</Descr>\n' +
    '        <DepartureName>' + depId + '</DepartureName>\n' +
    '        <DestinationName>' + destId + '</DestinationName>\n' +
    '        <AppVersion>\n' +
    '            <AppVersionMajor>12</AppVersionMajor>\n' +
    '            <AppVersionBuild>282174</AppVersionBuild>\n' +
    '        </AppVersion>\n' +
    pts +
    '    </FlightPlan.FlightPlan>\n' +
    '</SimBase.Document>\n';
  const blob = new Blob([pln], { type: 'application/xml' });
  saveFile(blob, routeFileSlug() + '-' + fileStamp() + '.pln');
}

// --- X-Plane FMS export -----------------------------------------------------
// X-Plane 12 reads the current v11/1100 text format. NavAid's reporting
// points are coordinate waypoints because they may not exist in X-Plane's
// navigation database; recognized airfields keep their ICAO identifiers.
function xplaneAiracCycle(date = new Date()) {
  const dayMs = 24 * 60 * 60 * 1000;
  const cycleMs = 28 * dayMs;
  const anchorMs = Date.UTC(2016, 1, 4); // AIRAC 1602 effective date.
  const suppliedDateMs = date instanceof Date ? date.getTime() : NaN;
  const dateMs = Number.isFinite(suppliedDateMs) ? suppliedDateMs : Date.now();
  const effectiveMs = anchorMs + Math.floor((dateMs - anchorMs) / cycleMs) * cycleMs;
  const effectiveYear = new Date(effectiveMs).getUTCFullYear();
  let firstCycleMs = effectiveMs;
  while (new Date(firstCycleMs - cycleMs).getUTCFullYear() === effectiveYear) {
    firstCycleMs -= cycleMs;
  }
  const cycleNumber = Math.round((effectiveMs - firstCycleMs) / cycleMs) + 1;
  return String(effectiveYear % 100).padStart(2, '0') +
    String(cycleNumber).padStart(2, '0');
}
function exportFms() {
  if (state.waypoints.length < 2) { refuse(S.errNeedWps); return; }

  const points = state.waypoints.map((wp, i) => {
    const airfield = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wp) : null;
    return {
      type: airfield ? 1 : 28,
      id: airfield ? airfield.name : xplaneWaypointId(i),
      altitudeFt: routeWaypointExportAltitudeFt(i),
      lat: wp.lat,
      lng: wp.lng,
    };
  });
  const first = points[0];
  const last = points[points.length - 1];
  const lines = [
    'I',
    '1100 Version',
    'CYCLE ' + xplaneAiracCycle(),
    (first.type === 1 ? 'ADEP ' : 'DEP ') + first.id,
    (last.type === 1 ? 'ADES ' : 'DES ') + last.id,
    'NUMENR ' + points.length,
  ];
  points.forEach((point, i) => {
    let via = 'DRCT';
    if (i === 0 && point.type === 1) via = 'ADEP';
    else if (i === points.length - 1 && point.type === 1) via = 'ADES';
    lines.push([
      point.type,
      point.id,
      via,
      point.altitudeFt.toFixed(6),
      point.lat.toFixed(6),
      point.lng.toFixed(6),
    ].join(' '));
  });
  lines.push('');

  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  saveFile(blob, routeFileSlug() + '-' + fileStamp() + '.fms');
}

// --- X-Plane FDR export -----------------------------------------------------
// Exports the route as an X-Plane Flight Data Recorder replay file.
// Each leg is sampled at 1-second intervals; position is linearly interpolated
// along the leg, altitude blends smoothly between legs, and roll/pitch/VVI
// are computed from turn-rate and climb-rate geometry.
//
// X-Plane 12 FDR version 3 (the 'A'/'3' header) uses the COMPACT, positional
// DATA order — confirmed by X-Plane's parser, which reads the heading from the
// 5th value:
//   1 time s, 2 longitude, 3 latitude, 4 altitude MSL ft, 5 heading true,
//   6 pitch deg, 7 roll deg
// (The 80-column layout — time,temp,lon,lat,h_msl,… — is the old V2/legacy
// format X-Plane 12 rejects as "Old, non-supported FDR format"; putting those
// columns under a V3 header made it read altitude as heading: "Out of range
// FDR-file heading … 2000".)
function fdrDataRow(time, lon, lat, hmsl, hdg, pitch, roll) {
  return [
    time.toFixed(2),
    lon.toFixed(6),
    lat.toFixed(6),
    hmsl.toFixed(1),     // altitude MSL (ft)
    hdg.toFixed(2),      // heading (degrees true)
    pitch.toFixed(2),
    roll.toFixed(2),
  ].join(',');
}
function exportFdr() {
  if (state.waypoints.length < 2) { refuse(S.errNeedWps); return; }

  const DEG = Math.PI / 180;
  // Degrees between two headings via shortest angular path (returns ±deg).
  function angleDiff(a, b) {
    let d = ((b - a) % 360 + 360) % 360;
    return d > 180 ? d - 360 : d;
  }
  function lerp(a, b, t) { return a + (b - a) * t; }

  const KT_TO_MS = 0.514444;
  const M_TO_FT  = 3.280840;
  const G        = 9.80665;
  const BANK     = 18 * DEG;          // bank angle the turns are flown at
  // Local equirectangular projection (metres) around the first waypoint —
  // accurate over a CVFR route's span; turns are computed as real arcs here.
  const wp0 = state.waypoints[0];
  const mPerLat = 110540;
  const mPerLng = 111320 * Math.cos(wp0.lat * DEG);
  const toXY = w => ({ x: (w.lng - wp0.lng) * mPerLng, y: (w.lat - wp0.lat) * mPerLat });
  const toLL = p => ({ lng: wp0.lng + p.x / mPerLng, lat: wp0.lat + p.y / mPerLat });
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
  const hyp = a => Math.hypot(a.x, a.y);
  const norm = a => { const m = hyp(a) || 1; return { x: a.x / m, y: a.y / m }; };

  // Per-leg metres geometry + cruise speed/altitude.
  const W = state.waypoints.map(toXY);
  const leg = state.legs.map((l, i) => ({
    spdMS: Math.max(1, (l.flightSpeed || 90)) * KT_TO_MS,
    alt: routeExportAltitudeFt(i,
      { departureFieldFt: exportFieldElevFt(state.waypoints[i]) }).ft,
    len: hyp(sub(W[i + 1], W[i])),
  }));

  // Build the flown path as a dense metres polyline, rounding each interior
  // waypoint with a banked-turn arc (radius R = V²/(g·tanφ)). Each point
  // carries the speed/altitude that applies there.
  const path = [{ p: W[0], spdMS: leg[0].spdMS, alt: leg[0].alt }];
  for (let k = 1; k < W.length - 1; k++) {
    const uin  = norm(sub(W[k], W[k - 1]));
    const uout = norm(sub(W[k + 1], W[k]));
    const dot  = Math.max(-1, Math.min(1, uin.x * uout.x + uin.y * uout.y));
    const theta = Math.acos(dot);                       // turn angle (rad)
    const sIn = leg[k - 1].spdMS, sOut = leg[k].spdMS;
    if (theta < 0.5 * DEG || Math.PI - theta < 0.5 * DEG) {
      // A straight leg needs no arc. An exact reversal has no usable tangent
      // arc, so preserve its waypoint instead of collapsing before the turn.
      path.push({ p: W[k], spdMS: sOut, alt: leg[k].alt });
      continue;
    }
    const vTurn = Math.min(sIn, sOut);                  // fly the turn at the slower speed
    let R = (vTurn * vTurn) / (G * Math.tan(BANK));
    let d = R * Math.tan(theta / 2);                    // tangent distance from the vertex
    const dMax = 0.45 * Math.min(leg[k - 1].len, leg[k].len);
    if (d > dMax) { d = dMax; R = d / Math.tan(theta / 2); }
    const tIn  = sub(W[k], mul(uin, d));
    const tOut = add(W[k], mul(uout, d));
    const cross = uin.x * uout.y - uin.y * uout.x;       // >0 left turn, <0 right
    const left = cross > 0;
    const nIn = left ? { x: -uin.y, y: uin.x } : { x: uin.y, y: -uin.x };
    const center = add(tIn, mul(nIn, R));
    const a0 = Math.atan2(tIn.y - center.y, tIn.x - center.x);
    const sweep = left ? theta : -theta;
    const steps = Math.max(2, Math.ceil(theta / (3 * DEG)));   // ~3° per arc point
    path.push({ p: tIn, spdMS: vTurn, alt: leg[k - 1].alt });
    for (let s = 1; s <= steps; s++) {
      const ang = a0 + sweep * (s / steps);
      const p = { x: center.x + R * Math.cos(ang), y: center.y + R * Math.sin(ang) };
      path.push({ p, spdMS: vTurn, alt: lerp(leg[k - 1].alt, leg[k].alt, s / steps) });
    }
    // tOut == last arc point; continue the straight from there.
    void tOut;
  }
  const lastLeg = leg[leg.length - 1];
  path.push({ p: W[W.length - 1], spdMS: lastLeg.spdMS, alt: lastLeg.alt });

  // Cumulative travel time along the polyline (constant speed per segment).
  const tcum = [0];
  for (let i = 1; i < path.length; i++) {
    const ds = hyp(sub(path[i].p, path[i - 1].p));
    const v = 0.5 * (path[i].spdMS + path[i - 1].spdMS) || 1;
    tcum.push(tcum[i - 1] + ds / v);
  }
  const totalT = tcum[tcum.length - 1];

  // Resample the path at 1-second intervals (position + altitude).
  const samp = [];
  let seg = 1;
  for (let tt = 0; tt <= totalT; tt += 1) {
    while (seg < path.length - 1 && tcum[seg] < tt) seg++;
    const t0 = tcum[seg - 1], t1 = tcum[seg];
    const f = t1 > t0 ? (tt - t0) / (t1 - t0) : 0;
    const p = { x: lerp(path[seg - 1].p.x, path[seg].p.x, f),
                y: lerp(path[seg - 1].p.y, path[seg].p.y, f) };
    samp.push({ p, alt: lerp(path[seg - 1].alt, path[seg].alt, f) });
  }
  const finalSample = { p: W[W.length - 1], alt: lastLeg.alt };
  if (samp.length < 2 || hyp(sub(samp[samp.length - 1].p, finalSample.p)) > 0.01) {
    samp.push(finalSample);
  }
  // Smooth altitude (±20 s moving average) so climbs/descents are gradual.
  const altS = samp.map((s, i) => {
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - 20); j <= Math.min(samp.length - 1, i + 20); j++) { sum += samp[j].alt; n++; }
    return sum / n;
  });

  // Heading from the path tangent; roll from turn rate; pitch from climb rate.
  const rows = [];
  for (let i = 0; i < samp.length; i++) {
    const a = samp[Math.max(0, i - 1)].p, b = samp[Math.min(samp.length - 1, i + 1)].p;
    const dx = b.x - a.x, dy = b.y - a.y;
    const hdg = ((Math.atan2(dx, dy) / DEG) % 360 + 360) % 360;   // true bearing
    const ll = toLL(samp[i].p);
    // roll: tan(bank) = ω·V/g, ω = heading rate (rad/s), sign by turn direction.
    let roll = 0;
    if (i > 0 && i < samp.length - 1) {
      const a2 = samp[i - 1].p, b2 = samp[i + 1].p;
      const h0 = Math.atan2(samp[i].p.x - a2.x, samp[i].p.y - a2.y) / DEG;
      const h1 = Math.atan2(b2.x - samp[i].p.x, b2.y - samp[i].p.y) / DEG;
      const rate = angleDiff(h0, h1) * DEG;                 // rad/s
      const ds = hyp(sub(b2, a2)) / 2;                       // m/s
      roll = Math.atan((rate * ds) / G) / DEG;
    }
    // pitch from vertical vs horizontal speed.
    const vfps = i < samp.length - 1 ? (altS[i + 1] - altS[i]) / M_TO_FT : 0;   // m/s up (alt in ft)
    const gs = i < samp.length - 1 ? hyp(sub(samp[i + 1].p, samp[i].p)) : 1;     // m/s
    const pitch = Math.atan2(vfps, gs || 1) / DEG;
    rows.push(fdrDataRow(i, ll.lng, ll.lat, altS[i], hdg, pitch, roll));
  }

  const lastWp = state.waypoints[state.waypoints.length - 1];
  const dep  = (state.waypoints[0].name || 'DEP').replace(/[^A-Za-z0-9]/g,'').toUpperCase().slice(0,8);
  const dest = (lastWp.name || 'DEST').replace(/[^A-Za-z0-9]/g,'').toUpperCase().slice(0,8);

  // X-Plane 12 FDR V3: 'A' line-ending marker, version '3', then keyword header
  // lines (TAIL must immediately follow ACFT), then one compact 'DATA,' row per
  // sample (see fdrDataRow). X-Plane 12 rejects the old header-less / V2 layout
  // as "Old, non-supported FDR format", so the version line is required.
  const now = new Date();
  const dateStr = String(now.getMonth()+1).padStart(2,'0') + '/' +
                  String(now.getDate()).padStart(2,'0') + '/' + now.getFullYear();
  const timeStr = String(now.getUTCHours()).padStart(2,'0') + ':' +
                  String(now.getUTCMinutes()).padStart(2,'0') + ':' +
                  String(now.getUTCSeconds()).padStart(2,'0');
  const fdrRows = rows.map(r => 'DATA, ' + r);
  // No ACFT line: its path must resolve to an installed aircraft or X-Plane
  // errors ("unknown aircraft"). Omitting it replays on the currently-loaded
  // aircraft, which is robust across installs / X-Plane versions.
  const fdr = [
    'A',
    '3',
    '',
    'TAIL, NAVAID',
    'DATE, ' + dateStr,
    'TIME, ' + timeStr,
    'PRES, 29.92',
    'TEMP, 15',
    'WIND, 0,0',
    'COMM, NavAid CVFR route — ' + dep + ' to ' + dest,
    '',
    ...fdrRows,
    '',
  ].join('\n');

  const blob = new Blob([fdr], { type: 'text/plain' });
  saveFile(blob, routeFileSlug() + '-' + fileStamp() + '.fdr');
}

// --- GPX / KML / KMZ import: geo-import.js (importGeoFile) ---------------

// --- PLN import (MSFS / FSX flight plan) -------------------------------
// Parse a DMS WorldPosition / *LLA value, e.g. N32° 0' 42.12",E34° 53' 7.08"
// (an optional ,+002000.00 altitude tail is ignored). Also accepts a plain
// "lat,lng" decimal pair as a fallback.
function parsePlnLatLng(s) {
  if (!s) return null;
  const dms = String(s).match(
    /([NS])\s*(\d+(?:\.\d+)?)°\s*(\d+(?:\.\d+)?)'\s*(\d+(?:\.\d+)?)"?\s*,\s*([EW])\s*(\d+(?:\.\d+)?)°\s*(\d+(?:\.\d+)?)'\s*(\d+(?:\.\d+)?)"?/);
  if (dms) {
    const lat = (+dms[2] + +dms[3] / 60 + +dms[4] / 3600) * (dms[1] === 'S' ? -1 : 1);
    const lng = (+dms[6] + +dms[7] / 60 + +dms[8] / 3600) * (dms[5] === 'W' ? -1 : 1);
    return { lat, lng };
  }
  const dec = String(s).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (dec) return { lat: parseFloat(dec[1]), lng: parseFloat(dec[2]) };
  return null;
}
function loadPln(file) {
  const MAX_ROUTE_BYTES = 2 * 1024 * 1024;
  if (file && file.size > MAX_ROUTE_BYTES) {
    refuse(S.errLoadFile + 'file too large (' +
          (file.size / 1024 / 1024).toFixed(1) + ' MB; max 2 MB)');
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const xml = new DOMParser().parseFromString(reader.result, 'text/xml');
      const parseErr = xml.querySelector('parsererror');
      if (parseErr) throw new Error('XML parse error: ' + parseErr.textContent);
      const atc = xml.querySelectorAll('ATCWaypoint');
      if (!atc.length) {
        refuse(S.errLoadFile + 'no <ATCWaypoint> elements found in PLN');
        return;
      }
      const wps = [];
      for (const pt of atc) {
        const posEl = pt.querySelector('WorldPosition');
        const pos = parsePlnLatLng(posEl && posEl.textContent);
        if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) continue;
        const icao = pt.querySelector('ICAOIdent');
        const name = (icao && icao.textContent.trim()) ||
          (pt.getAttribute('id') || '').trim();
        wps.push({ lat: r5(pos.lat), lng: r5(pos.lng), name });
      }
      if (wps.length < 2) {
        refuse(S.errNeedWps);
        return;
      }
      // The same question a .json route asks: this overwrites the plan on the map outright,
      // and a GPX/PLN file used to replace it without a word.
      if (!await askReplaceRoute()) return;
      routeAltPrefix = null;   // replacing the route unpins its altitude layer
      currentRouteLibraryId = null;   // decoded/imported route is not a saved entry
      state.waypoints = wps;
      state.legs = [];
      state.notes = [];
      state.commChangeSuppressions = [];
      state.vorCourses = [];
      state.wind = { dir: 270, speed: 0 };   // imported route carries no route-wide wind — don't inherit the previous route's
      syncLegs();
      state.selected = null;
      showInspector();
      fitView();
      draw();
    } catch (err) {
      refuse(S.errLoadFile + err.message);
    }
  };
  reader.readAsText(file);
}

// Merge a saved-routes library array (what "Export library" writes) into the
// stored library, under fresh ids. Shared by the Saved-routes "Import library"
// button and by load() below, which auto-detects the shape — importing a file
// you just exported must work from either entry point, and it used to fail the
// single-route validator with "root.waypoints: missing".
// GPS-track entries carry `track` rather than `data`; they were silently dropped
// before, so a library round-trip lost every recorded track.
// A recorded track is a list of fixes: latitude, longitude, and the moment. An imported
// file's `track` was taken as-is, so a file carrying strings, nulls or a megabyte of
// something else went into storage and then to Drive, where every device downloaded it.
// A bad `savedAt` is quieter and worse: the library and the Drive merge both rank by that
// string, so an unparseable one silently loses every conflict it takes part in.
const TRACK_MAX_POINTS = 20000;      // ~5.5 hours at 1 Hz, an order past any real sortie
function sanitizeTrack(track) {
  if (!Array.isArray(track) || !track.length || track.length > TRACK_MAX_POINTS) return null;
  const out = [];
  for (const p of track) {
    if (!p || typeof p !== 'object') return null;
    const lat = Number(p.lat), lng = Number(p.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    const fix = { lat, lng };
    const t = Number(p.t);
    if (Number.isFinite(t)) fix.t = t;
    const alt = Number(p.alt);
    if (p.alt != null && Number.isFinite(alt)) fix.alt = Math.round(alt);
    const acc = Number(p.acc);
    if (p.acc != null && Number.isFinite(acc)) fix.acc = Math.round(acc);
    if (p.msl === 1) fix.msl = 1;                 // altitude already above sea level (gps.js)
    out.push(fix);
  }
  return out.length ? out : null;
}
// The stamp the merges rank by. Anything that is not a real date becomes now, which is
// honest: this device has just taken the entry in, and a wrong-but-orderable stamp beats a
// string that silently loses every comparison it appears in.
function sanitizeSavedAt(savedAt) {
  const t = Date.parse(savedAt);
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}
if (typeof window !== 'undefined') {
  window.sanitizeTrack = sanitizeTrack;
  window.sanitizeSavedAt = sanitizeSavedAt;
}

// A met table of 60 rows and a 72-mark compass card serialise to a few KB; far past that
// is not a planning form.
const ROUTE_NAVLOG_MAX_CHARS = 32768;
function importRouteLibraryArray(arr) {
  if (!Array.isArray(arr)) return null;
  const merged = loadRouteLibrary();
  let added = 0;
  // Entries the file carried but we refused. Silently dropping them let a user
  // delete a source file believing it round-tripped, so the count is reported.
  let skipped = 0;
  for (const it of arr) {
    if (!it) continue;
    const claimsTrack = it.kind === 'gps' && Array.isArray(it.track) && it.track.length;
    if (!it.data && !claimsTrack) { skipped++; continue; }
    if (it.data && typeof validateRoute === 'function' && validateRoute(it.data)) { skipped++; continue; }
    // A file can say anything. Read the fixes it claims to carry rather than trusting them:
    // a track that does not survive that is refused and counted, like a bad route.
    const track = claimsTrack ? sanitizeTrack(it.track) : null;
    if (claimsTrack && !track) { skipped++; continue; }
    const entry = { id: routeLibraryId(),
      name: (it.name || 'Route').toString().slice(0, 80),
      savedAt: sanitizeSavedAt(it.savedAt) };
    if (track) {
      entry.kind = 'gps'; entry.track = track;
      if (it.detail === 1) entry.detail = 1;
      const plan = it.plan;
      if (plan && typeof plan === 'object' && typeof validateRoute === 'function' && !validateRoute(plan)) {
        entry.plan = { waypoints: plan.waypoints, legs: plan.legs, notes: [] };
      }
    }
    else {
      entry.data = it.data;
      // The planning form (met table, compass card) Export library writes beside the route.
      // It was dropped here while the toast still said "imported", so the round trip lost
      // every sheet. Kept only as a plain object of sane size: applyFromRoute coerces it
      // field by field when the route is opened, but it goes to storage and Drive first.
      const nl = it.navlog;
      if (nl && typeof nl === 'object' && !Array.isArray(nl) &&
          JSON.stringify(nl).length <= ROUTE_NAVLOG_MAX_CHARS) entry.navlog = nl;
    }
    merged.unshift(entry);
    added++;
  }
  return { merged, added, skipped };
}
// What to say after a merge: the plain count, or the count plus what was refused.
function routeLibraryImportMessage(res) {
  if (res.skipped && S.routeLibraryImportSkipped) {
    return S.routeLibraryImportSkipped(res.added, res.skipped);
  }
  return S.routeLibraryImportedN
    ? S.routeLibraryImportedN(res.added)
    : res.added + ' route(s) imported';
}
// A library file is an array of entries carrying route data or a track — as
// opposed to a single route object, which carries waypoints/legs/notes.
function looksLikeRouteLibrary(d) {
  return Array.isArray(d) && d.some(it => it && (it.data ||
    (it.kind === 'gps' && Array.isArray(it.track))));
}

function load(file) {
  // Hard-cap file size before reading it. Route JSON is
  // typically <100 KB; 2 MB leaves room for big routes / future fields and
  // still aborts a user mis-pick (e.g. a PDF / image) instantly.
  const MAX_ROUTE_BYTES = 2 * 1024 * 1024;
  if (file && file.size > MAX_ROUTE_BYTES) {
    refuse(S.errLoadFile + 'file too large (' +
          (file.size / 1024 / 1024).toFixed(1) + ' MB; max 2 MB)');
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    let d;
    try {
      d = JSON.parse(reader.result);
    } catch (err) {
      refuse(S.errLoadFile + err.message);
      return;
    }
    // A saved-routes library exported from the Saved routes menu is an ARRAY of
    // entries, not a route. Importing one here used to fail the route validator
    // with "root.waypoints: missing"; merge it into the library instead.
    if (Array.isArray(d)) {
      if (!looksLikeRouteLibrary(d)) { refuse(S.errNotRouteLibrary); return; }
      const res = importRouteLibraryArray(d);
      if (!res || !res.added) {
        refuse(S.routeLibraryImportNone || 'No valid routes in that file');
        return;
      }
      if (!persistRouteLibrary(res.merged)) {
        // A refused write (corrupt library / full storage) used to short-circuit
        // the toast and say nothing at all — indistinguishable from success.
        refuse(S.errRouteLibraryWriteFailed);
        return;
      }
      if (typeof showToast === 'function') showToast(routeLibraryImportMessage(res));
      return;
    }
    // A nav-table exercise: a route the app can draw PLUS the assumptions the sheet is worked
    // from -- a met table, a compass card, speeds and rates. It arrives the way a route does,
    // through the same Open, because "open a file" is one action to a pilot and a second import
    // button is a second thing to find. The nav table owns what it means.
    if (d && typeof d === 'object' && d.navlog && typeof d.navlog === 'object'
      && window.NavAid && NavAid.navLog && typeof NavAid.navLog.importExercise === 'function') {
      // One door for an exercise file, wherever it was opened from: see openExerciseFile.
      NavAid.navLog.openExerciseFile(reader.result);
      return;
    }
    // Strict schema check before applying any state. Any
    // missing / mistyped field bails out with a field-path-naming alert
    // so the JSON author can find the typo. Extras are silently allowed.
    const verr = validateRoute(d);
    if (verr) {
      refuse(S.errInvalidRoute(verr));
      return;
    }
    if (!await askReplaceRoute()) return;
    applyRouteData(d);
  };
  reader.readAsText(file);
}

// One question in front of every route that replaces the one on the map. applyRouteData
// overwrites waypoints, legs and notes outright, so this has to be asked BEFORE it runs -- a
// question asked afterwards is asking about a plan that is already gone.
//
// Asked why an exercise file warned and an ordinary route file did not: it was the same picker,
// the same load(), and the answer came down to whether the JSON happened to carry a `navlog`
// key. Notes count as a route worth losing, the same as waypoints.
//
// Returns true when there is nothing to lose, so callers can await it unconditionally.
async function askReplaceRoute(text, okLabel, title) {
  const empty = !(state && ((state.waypoints && state.waypoints.length)
    || (state.notes && state.notes.length)));
  if (empty) return true;
  const ask = text || S.routeOpenReplaceConfirm || 'Replace the route on your map with this one?';
  // No dialog at all (an old build, a stripped page) loads it: the pilot picked this file, and
  // a silent refusal would be worse than a silent replace. A dialog that THREW is different --
  // that is a question with no answer, so the drawn plan stays.
  try {
    return typeof window.askYesNo === 'function'
      ? !!await window.askYesNo(title || S.tbImport || 'Import', ask, okLabel || S.routeLibraryLoad || 'Load')
      : true;
  } catch (e) { return false; }
}

// Apply a parsed, validated route blob (the shape serializeRoute() emits) to
// the live state and redraw. Shared by file import (load) and the route
// library. Caller is responsible for validateRoute() first.
// opts (live-route.js, the same route edited on another device): keepView leaves the map and the
// selection where they are; altPin is the altitude layer the route came with.
function applyRouteData(d, opts) {
  const keep = !!(opts && opts.keepView), selected = state.selected;
  // Replacing the route unpins its altitude layer.
  routeAltPrefix = opts && typeof opts.altPin === 'string' ? opts.altPin : null;
  currentRouteLibraryId = null;   // default: loaded route isn't a library entry
                                  // (routeLibraryApply re-sets it right after)
  state.waypoints = d.waypoints.map(w => ({
    lat: r5(w.lat), lng: r5(w.lng), name: w.name,
    ...(w._defaultWpName ? { _defaultWpName: 1 } : {}),
    ...(w._bend ? { _bend: 1 } : {}),
    ...(w.turn ? { turn: 1 } : {}),
    ...(w.timerStart ? { timerStart: 1 } : {}),
    // A clock reset, or an override of the automatic one at an airfield: 1 on, 0 off.
    ...(w.timerReset === 1 || w.timerReset === 0 ? { timerReset: w.timerReset } : {}),
    ...(Object.prototype.hasOwnProperty.call(w, 'hotspot') ? { hotspot: w.hotspot === true } : {}),
    ...(sanitizeVorTail(w.vorTail) ? { vorTail: sanitizeVorTail(w.vorTail) } : {}),
    ...(w.vorFixHide ? { vorFixHide: 1 } : {}),
    ...(typeof w.vorRef === 'string' && w.vorRef.length <= 8 ? { vorRef: w.vorRef } : {}),
    ...(typeof w.ccId === 'string' && /^@[a-z0-9]{1,12}$/.test(w.ccId) ? { ccId: w.ccId } : {}),
  }));
  // Use the blob's `legArrowSize` if present (forward-compat — current
  // serializeRoute() doesn't emit it). Otherwise fall back to the current
  // setting. See _normalizeLegLabel for the migration math.
  const legacyAS = (typeof d.legArrowSize === 'number' && d.legArrowSize > 0)
    ? d.legArrowSize : legArrowSize;
  state.legs = d.legs.map(l => ({
    inboundAltitude: decodeRouteAltitude(l.inboundAltitude),
    outboundAltitude: decodeRouteAltitude(l.outboundAltitude),
    flightSpeed: l.flightSpeed,
    outboundSpeed: l.outboundSpeed != null ? l.outboundSpeed : l.flightSpeed,
    inLabel:  _normalizeLegLabel(l.inLabel,  legacyAS),
    outLabel: _normalizeLegLabel(l.outLabel, legacyAS),
    cumLabel: l.cumLabel ? _normalizeLegLabel(l.cumLabel, legacyAS)
                         : { a: 0, _default: 1, _m: 1 },
    cumLabelRet: l.cumLabelRet ? _normalizeLegLabel(l.cumLabelRet, legacyAS)
                               : { a: 0, _default: 1, _m: 1 },
    ...(sanitizeVorRef(l.vorRef) ? { vorRef: sanitizeVorRef(l.vorRef) } : {}),
      ...(sanitizeVorRef(l.vorRef2) ? { vorRef2: sanitizeVorRef(l.vorRef2) } : {}),
    ...(l.hideKite ? { hideKite: 1 } : {}),
      ...(l.showKite ? { showKite: 1 } : {}),
    ...(l.hideDrift ? { hideDrift: 1 } : {}),
      ...(l.showDrift ? { showDrift: 1 } : {}),
    // Absent = pinned, so a route written before these existed (or by hand) keeps
    // the explicit speeds it names instead of drifting with the local default.
    ...(l.speedAuto ? { _legSpeedAuto: 1 } : {}),
    ...(l.retSpeedAuto ? { _legSpeedAutoRet: 1 } : {}),
    ...(encodeWind(l.wind) ? { wind: encodeWind(l.wind) } : {}),
  }));
  state.notes = d.notes.map(n => ({
    lat: r5(n.lat), lng: r5(n.lng),
    text: n.text, color: n.color, shape: n.shape,
    ...(n.shape === 'line' ? { endLat: r5(n.endLat), endLng: r5(n.endLng) } : {}),
    ...(n.cc ? { cc: n.cc } : {}),   // preserve comm-change seed tag
    ...(n.fa ? { fa: 1, ...(n.fs ? { fs: n.fs } : {}), ...(n.flen > 0 ? { flen: n.flen } : {}) } : {}),
    ...(n.freqName ? { freqName: n.freqName } : {}),
    ...(n.freq ? { freq: n.freq } : {}),
    ...(n.freqAuto === true ? { freqAuto: true } : {}),
    ...(n.cc && n.ret ? { ret: 1 } : {}),
    ...(Number.isFinite(n.size) && n.size !== 1 ? { size: n.size } : {}),
    ...(Number.isFinite(n.rot) && n.rot ? { rot: n.rot } : {}),
    ...(n.rp && Number.isInteger(n.rp.leg)
      ? { rp: { leg: n.rp.leg, t: Number.isFinite(n.rp.t) ? n.rp.t : 0.5 } } : {}),
    ...(n.rp && sanitizeVorTail(n.vorTail) ? { vorTail: sanitizeVorTail(n.vorTail) } : {}),
    ...(n.rp && n.vorFixHide ? { vorFixHide: 1 } : {}),
    ...(!n.rp && n.noFrame === 1 ? { noFrame: 1 } : {}),
    ...(!n.rp && typeof n.alpha === 'number' && n.alpha >= 0 && n.alpha <= 1 ? { alpha: n.alpha } : {}),
    ...(n.rp && typeof n.vorRef === 'string' && n.vorRef.length <= 8 ? { vorRef: n.vorRef } : {}),
  }));
  state.commChangeSuppressions = storedCommChangeSuppressions(d);
  state.vorCourses = sanitizeVorCourses(d && d.vorCourses);
  state.wind = storedWind(d);
  if (typeof window.refreshWindInputs === 'function') window.refreshWindInputs();
  syncLegs();
  const list = keep && selected && { wp: state.waypoints, leg: state.legs, note: state.notes }[selected.type];
  // An open airfield (or anything else that is not the route's) stays as it is.
  state.selected = keep && selected && (!list || selected.index < list.length) ? selected : null;
  showInspector();
  if (!keep) {
    fitView();
    applyMapBearing(d);          // restore the saved map orientation
  }
  // A route can be loaded WHILE already tracking (live location or a recording running),
  // and not necessarily from its own start -- a pilot picking a plan mid-flight is already
  // somewhere along it. The leg pointer these alerts use is keyed to the PREVIOUS route's
  // waypoint indices, so it has to snap onto whichever leg of the NEW route is actually
  // nearest before anything else; and checking right away (not waiting for the next fix or
  // the drift timer's next tick) is what makes "already off this new plan's altitude" show
  // up the moment the plan loads, not some seconds later. No-ops if nothing is tracking
  // (gpsOwn is null): only the pointer changes.
  if (typeof gpsSnapLegAlertsToPosition === 'function') gpsSnapLegAlertsToPosition();
  if (typeof gpsCheckLegAlerts === 'function') gpsCheckLegAlerts();
  if (typeof gpsCheckDrift === 'function') gpsCheckDrift();
  draw();
}

// --- route library — multiple named routes in localStorage ----------------
// Device-local only (no backend). Each entry: { id, name, savedAt, data }
// where `data` is a serializeRoute() blob.
const ROUTE_LIBRARY_KEY = 'navaid.routes';
// A corrupt (unparseable / non-array) library blob must not be treated as an
// empty library: save / import / GPS-save would then persist [] over it and
// silently erase the user's raw saved routes. Mirror the main route store's
// Preserve a corrupt raw blob, flag it, and block writes until the
// user recovers (export raw) or explicitly clears it (persist with force).
function loadRouteLibrary() {
  // READING localStorage throws where site data is blocked, not only writing to it. This
  // ran unguarded, so the whole Saved Routes dialog threw on open and the feature was
  // unreachable in a private window. Blocked storage is emphatically NOT corruption: it
  // must not raise routeLibraryCorrupt, which flags the user's data damaged and blocks
  // writes to protect it.
  let raw = null;
  try { raw = localStorage.getItem(ROUTE_LIBRARY_KEY); } catch (e) { raw = null; }
  if (raw == null || raw === '') { NavAid.routeLibraryCorrupt = false; return []; }
  try {
    const a = JSON.parse(raw);
    if (Array.isArray(a)) { NavAid.routeLibraryCorrupt = false; return a; }
    NavAid.routeLibraryCorruptError = 'saved-route library is not an array';
  } catch (e) {
    NavAid.routeLibraryCorruptError = e && e.message ? e.message : 'parse error';
  }
  NavAid.routeLibraryCorrupt = true;
  NavAid.routeLibraryCorruptRaw = raw;   // keep the raw blob for export/recovery
  return [];
}
function persistRouteLibrary(list, opts) {
  // Refuse to overwrite a corrupt blob with a list derived from the empty
  // fallback — that is the silent data loss. A deliberate recovery/clear from
  // the Saved routes menu passes { force: true }.
  if (NavAid.routeLibraryCorrupt && !(opts && opts.force)) {
    try {
      refuse(S.errRouteLibraryCorrupt ||
        'Your saved-route library is corrupted and could not be read. Export or clear it from the Saved routes menu before saving new routes.');
    } catch (_) { /* alert blocked */ }
    return false;
  }
  try {
    localStorage.setItem(ROUTE_LIBRARY_KEY, JSON.stringify(list));
    NavAid.routeLibraryCorrupt = false;   // a successful write clears the flag
    scheduleRouteAutoSync();
    if (typeof window.refreshRouteFileRows === 'function') window.refreshRouteFileRows();
    return true;
  } catch (e) {
    if (opts && opts.quiet) return false;       // the caller has a smaller copy to try
    refuse(S.errStorageFull || 'Storage is full — delete some saved routes or export them.');
    return false;
  }
}
// Auto-push the library to Google Drive (debounced) after any local change,
// but only when Drive is connected. Suppressed while a sync is itself writing
// the merged result back (window._navaidSyncing) so we don't loop.
let _routeAutoSyncTimer = null;
// One notice per run of failures: a pilot editing a route offline would otherwise be told
// the same thing on every keystroke's worth of debounce.
let _routeAutoSyncFailed = false;
function scheduleRouteAutoSync() {
  if (window._navaidSyncing) return;
  if (typeof gdriveConnected !== 'function' || !gdriveConnected()) return;
  if (_routeAutoSyncTimer) clearTimeout(_routeAutoSyncTimer);
  _routeAutoSyncTimer = setTimeout(function () {
    _routeAutoSyncTimer = null;
    if (typeof gdriveSync !== 'function') return;
    gdriveSync().then(function () {
      _routeAutoSyncFailed = false;
      if (typeof window.refreshRouteLibrary === 'function') window.refreshRouteLibrary();
    }).catch(function (err) {
      // Offline or an expired token is ordinary and the next change retries, so this is not
      // an alert. Saying nothing at all was the problem: a pilot who saved a route with Drive
      // connected had every reason to believe it was on Drive, and if the token had lapsed it
      // was not -- on this device only, until they happened to sync by hand. Say it once,
      // quietly, and again only after a sync has succeeded in between.
      if (_routeAutoSyncFailed) return;
      _routeAutoSyncFailed = true;
      if (typeof showToast === 'function') {
        showToast((S && S.routeLibraryGdriveAutoSyncFailed) ||
          'Not synced to Drive — saved on this device. Sync from Saved routes to retry.',
          { warn: true });
      }
      if (typeof console !== 'undefined' && console.warn) console.warn('Drive auto-sync failed', err);
    });
  }, 1500);
}
function routeLibraryId() {
  return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
// Default name for a manually-saved route: "first → last" waypoint, or -- for points clicked on
// the map, which have no name -- "Route 28.09 11:52" in the interface language.
function defaultSavedRouteName() {
  // Prefer "first → last" waypoint names (localised via navName); fall back to
  // a timestamp for unnamed/off-grid endpoints.
  const wps = state.waypoints;
  if (wps && wps.length >= 2) {
    // A point clicked on the map has no name. It is still somewhere: the nearest airfield or
    // reporting point within 5 NM names it for the suggestion (only the suggestion -- the
    // waypoint itself is not renamed, and the pilot can edit the name before saving).
    const nearbyName = (w) => {
      if (!w || typeof nearestReference !== 'function' || typeof L === 'undefined') return '';
      try {
        const hit = nearestReference(L.latLng(w.lat, w.lng), { force: true });
        const ref = hit && hit.ref;
        if (!ref || !ref.name) return '';
        const nmi = L.latLng(w.lat, w.lng).distanceTo(L.latLng(ref.lat, ref.lng)) / 1852;
        return nmi <= 5 ? ref.name : '';
      } catch (e) { return ''; }
    };
    const nm = (w) => {
      const raw = (w && w.name) ? w.name : nearbyName(w);
      const disp = (raw && typeof navName === 'function') ? navName(raw) : raw;
      return (disp || '').toString().trim();
    };
    const a = nm(wps[0]);
    const b = nm(wps[wps.length - 1]);
    const he = (typeof currentUiLang === 'function')
      ? currentUiLang() === 'he' : (window.__navLang === 'he');
    if (a && b) {
      // Hebrew names the direction in WORDS. An arrow between a Hebrew name and a Latin
      // code is a bidi neutral: the browser reorders it, so "LLHZ ← צומת אשדוד" and
      // "צומת אשדוד ← LLHZ" render nearly alike, and an out-and-back pair became
      // impossible to tell apart in the saved-route list -- which now also feeds the
      // flight-plan return picker, where choosing the wrong direction files the wrong
      // route. Words carry the direction without depending on how the arrow lands.
      //
      // No isolate characters here: this string is DATA. It goes into the editable name
      // field, is stored, and is synced -- U+2068/2069 in it would be invisible junk the
      // pilot cannot see or delete. Isolation is applied where the name is RENDERED.
      // A route with a turning point is named by where it TURNS, not just its ends. A loop
      // starts and finishes at the same field, so "first to last" reduced to "LLHZ → LLHZ"
      // -- true, and useless in a list of saved routes. The far point is what tells two
      // sorties out of the same field apart.
      const ti = (typeof legRetraceTurnIndex === 'function') ? legRetraceTurnIndex() : -1;
      const t = ti >= 0 ? nm(wps[ti]) : '';
      if (t && t !== a && t !== b) {
        if (he) {
          // Same field at both ends: "וחזרה" already says where it comes back to, so
          // naming it twice reads worse, not clearer.
          return a === b ? ('\u05de\u05be' + a + ' \u05d0\u05dc ' + t + ' \u05d5\u05d7\u05d6\u05e8\u05d4')
                         : ('\u05de\u05be' + a + ' \u05d0\u05dc ' + t + ' \u05d5\u05d7\u05d6\u05e8\u05d4 \u05d0\u05dc ' + b);
        }
        return a === b ? (a + ' \u2192 ' + t + ' \u2192 back')
                       : (a + ' \u2192 ' + t + ' \u2192 ' + b);
      }
      return he ? ('\u05de\u05be' + a + ' \u05d0\u05dc ' + b)   // "מ־<a> אל <b>"
                : (a + ' \u2192 ' + b);
    }
    if (a || b) return a || b;
  }
  // Short enough to read on the Save button's second line. It was "Saved - 2026-09-28 11:52",
  // English in a Hebrew app and cut off before the time, which is the part that tells two
  // map-clicked routes apart.
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const when = fmtDayMonth(d.getMonth() + 1, d.getDate(), '.') + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  return (typeof S.routeDefaultName === 'function') ? S.routeDefaultName(when) : 'Route ' + when;
}
// Save the current route as a new named library entry. Returns the entry or null.
// The planning form as typed for the route on the map (navlog.js), or null. Saved BESIDE the
// entry's `data`, not in it: `data` is the route's own shape -- what the app's route checks
// read and what a route file holds -- and the form is the flight's met table and compass
// card, which used to stay on the device it was typed on while the route went to Drive.
function routeLibraryNavLog() {
  const nl = window.NavAid && NavAid.navLog;
  return (nl && typeof nl.forRoute === 'function') ? nl.forRoute() : null;
}
function routeLibrarySaveCurrent(name) {
  if (state.waypoints.length < 2) { refuse(S.errNeedWps); return null; }
  const list = loadRouteLibrary();
  const entry = {
    id: routeLibraryId(),
    name: (name || '').trim() || defaultSavedRouteName(),
    savedAt: new Date().toISOString(),
    data: serializeRoute(),
  };
  const navlog = routeLibraryNavLog();
  if (navlog) entry.navlog = navlog;
  list.unshift(entry);
  if (!persistRouteLibrary(list)) return null;
  currentRouteLibraryId = entry.id;   // this route is now tracked as a saved entry
  return entry;
}
// Overwrite an existing library entry's route with the current one (update in
// place), bumping savedAt so the change wins the Drive merge. Keeps the id and
// name. Returns the updated entry or null.
function routeLibraryUpdate(id) {
  if (state.waypoints.length < 2) { refuse(S.errNeedWps); return null; }
  const list = loadRouteLibrary();
  const entry = list.find(x => x && x.id === id && !x.deleted);
  if (!entry) return null;
  entry.savedAt = new Date().toISOString();
  entry.data = serializeRoute();
  const navlog = routeLibraryNavLog();
  if (navlog) entry.navlog = navlog; else delete entry.navlog;
  if (!persistRouteLibrary(list)) return null;
  currentRouteLibraryId = entry.id;   // now the active saved entry
  return entry;
}
// Apply a saved library entry to the live route. Returns true if applied.
async function routeLibraryApply(entry) {
  if (!entry || !entry.data) return false;
  const verr = typeof validateRoute === 'function' ? validateRoute(entry.data) : null;
  if (verr) { refuse(S.errInvalidRoute ? S.errInvalidRoute(verr) : verr); return false; }
  const ask = S.routeLibraryReplaceConfirm || S.routeTemplateReplaceConfirm
    || 'Replace the current route?';
  if (!await askReplaceRoute(ask, S.routeLibraryLoad, S.routeLibraryTitle)) return false;
  applyRouteData(entry.data);
  // Its planning form too, when it was saved with one (on this device or another, via Drive).
  if (entry.navlog && window.NavAid && NavAid.navLog && typeof NavAid.navLog.applyFromRoute === 'function') {
    NavAid.navLog.applyFromRoute(entry.navlog);
  }
  currentRouteLibraryId = entry.id;   // track the loaded entry for in-place Save
  return true;
}

// --- print -----------------------------------------------------------

function applyPage() {
  // refreshPageButtons sets BOTH .active and aria-pressed; the selected-state
  // highlight CSS keys off aria-pressed (the A3/A4 buttons have no .tool class),
  // so toggling only .active here left a restored page size unhighlighted on
  // boot (docs/app/io.js boot restore calls applyPage without refreshPageButtons).
  refreshPageButtons();
  draw();
  refreshPrintFit();
  // Clear map takes the frame away, so its dim ("already empty") follows the frame too.
  if (typeof window.refreshEditColumn === 'function') window.refreshEditColumn();
}

// Reflect the active page size on the A3/A4 buttons (.active + aria-pressed →
// the toolbar's active highlight) so it's clear which is selected.
function refreshPageButtons() {
  for (const [id, sz] of [['page-a3', 'A3'], ['page-a4', 'A4'], ['page-a4x2', 'A4x2']]) {
    const b = document.getElementById(id);
    if (!b) continue;
    const on = pageSize === sz;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  updateExportPageWarn();   // the open print panel's ratio warning tracks the frame live
}
// Show/hide the print panel's "no page size → ratio may not match" warning to
// match the CURRENT page frame. Called on every page change so toggling A3/A4
// while the (non-modal) print panel is open updates the warning live.
function updateExportPageWarn() {
  if (typeof window.__exportShowRes === 'function') window.__exportShowRes();
  const w = document.getElementById('export-page-warn');
  if (!w) return;
  if (!pageSize) {
    w.textContent = S.exportNoPageWarn;
    w.classList.add('blink-warn');
    w.style.display = '';
  } else {
    w.textContent = '';
    w.classList.remove('blink-warn');
    w.style.display = 'none';
  }
}
// Keep the open print panel's "Place flight plan" checkbox in sync with the
// route: it needs a route (>=1 leg), not a page. Called from draw() so adding
// or clearing a route while the (non-modal) panel is open updates it live.
function updateExportPlanCb() {
  const cb = document.getElementById('export-plan-cb');
  if (!cb) return;
  const hasLegs = !!(state.legs && state.legs.length);
  cb.disabled = !hasLegs;
  const lbl = document.getElementById('export-plan-cb-label');
  if (lbl) lbl.textContent = hasLegs ? S.exportPlanPlace : (S.exportPlanNoLegs || S.exportPlanPlace);
  if (!hasLegs && cb.checked) {
    cb.checked = false;
    window.planCard = null;
    // The card is gone, so the export backdrop must go back to being a normal
    // dimmed, click-blocking modal. Without this it stayed transparent and
    // pointer-events:none, so tapping outside no longer dismissed the panel and the
    // VOR row kept offering columns for a card that no longer exists.
    const vr = document.getElementById('export-vor-select');
    if (vr && vr.parentElement) vr.parentElement.style.display = 'none';
    if (typeof window.__exportSyncPlaceThrough === 'function') window.__exportSyncPlaceThrough();
  }
}
function setPage(size) {
  if (pageSize === size) {             // same button toggles the frame off
    pageSize = null;
    try { localStorage.removeItem('navaid.pageSize'); } catch (e) { /* */ }
    applyPage();
    refreshPageButtons();
    return;
  }
  // Orientation is no longer a per-click modal — the toolbar Landscape/
  // Portrait toggle (page-orient button) is the source of truth. Default
  // to landscape on first use if nothing is persisted yet.
  if (!pageOrient) pageOrient = 'landscape';
  pageSize = size;
  pageOffset = { x: 0, y: 0 };
  try { localStorage.setItem('navaid.pageSize', pageSize); } catch (e) { /* */ }
  applyPage();
  fitPageFrame();
  refreshPageButtons();
}
// A position on the map is flying, not printing: the A3/A4 frame comes off when Location or a
// recording starts, as if its own button had been pressed again.
function clearPageFrameForLocation() {
  if (typeof pageSize === 'undefined' || !pageSize) return;
  setPage(pageSize);
  // Said, not silent: a frame that vanishes when Location starts looks like a fault.
  if (typeof showToast === 'function') showToast(S.pageFrameOffForLocation || 'Page frame off while your position shows');
}
window.clearPageFrameForLocation = clearPageFrameForLocation;
function toggleOrientation() {
  pageOrient = pageOrient === 'portrait' ? 'landscape' : 'portrait';
  try { localStorage.setItem('navaid.pageOrient', pageOrient); } catch (e) {}
  if (pageSize) { applyPage(); fitPageFrame(); }
  refreshOrientButton();
}
// Keep the clipping warning and the fit button state in step with the page frame,
// map view and route. The action stays visible so the Print menu does not reshape;
// it is disabled when there is nothing useful it can do.
function refreshPrintFit() {
  const warn = document.getElementById('print-clip-warn');
  const fitBtn = document.getElementById('print-fit');
  if (!warn || !fitBtn) return;
  // Every button that needs a route is dimmed with its reason; this runs from draw(), so after
  // every edit (see refreshRouteButtons, ui.js).
  if (typeof window.refreshRouteButtons === 'function') window.refreshRouteButtons();
  const hasRoute = !!(state.waypoints && state.waypoints.length);
  // With no page chosen there is nothing to overflow, but there is still something to do:
  // Fit picks the smallest page that holds the route. It used to sit greyed out until a
  // size had been chosen by hand, which is the wrong way round -- choosing the size is the
  // job the button does.
  if (!hasRoute) {
    warn.hidden = true;
    fitBtn.hidden = false;
    fitBtn.disabled = true;
    fitBtn.title = S.printFitNoRoute || 'Draw a route first.';
    return;
  }
  // Is there any page that COULD hold it? Ask without committing. A3 (and A4x2, the same
  // frame) covers 56.7 x 40.1 nm of ground at 1:250 000, so a long cross-country genuinely
  // fits nothing -- and a button that dims for that reason has to SAY so, whether or not a
  // page size has been chosen yet. Dimming silently is what made it look broken.
  //
  // Asked lazily and at most once: this runs from draw(), so on every pan, zoom and drag of
  // a long route, and the probe measures every piece of ink the route lays down.
  let picked;
  const pick = () => (picked === undefined ? (picked = fitPageToRoute(false)) : picked);
  if (!pageSize && !pick()) {
    warn.hidden = false;
    warn.textContent = S.printNoFit || 'No page size holds this route.';
    fitBtn.hidden = false;
    fitBtn.disabled = true;
    fitBtn.title = S.printNoFit || 'No page size holds this route.';
    return;
  }
  if (!pageSize) {
    warn.hidden = true;
    fitBtn.hidden = false;
    fitBtn.disabled = false;                       // a page can hold it: let it choose one
    fitBtn.title = S.printFitTitle || '';
    return;
  }
  // A page IS chosen. Whether anything is clipped is the cheaper question, so ask that
  // first and only reach for the probe when the answer is yes.
  const clipped = !routePageFit().fits;
  if (clipped && !pick()) {
    warn.hidden = false;
    warn.textContent = S.printNoFit || 'No page size holds this route.';
    fitBtn.hidden = false;
    fitBtn.disabled = true;
    fitBtn.title = S.printNoFit || 'No page size holds this route.';
    return;
  }
  if (!clipped) {
    warn.hidden = true;
    fitBtn.hidden = false;
    fitBtn.disabled = true;
    fitBtn.title = S.printFitAlready || 'The route already fits this page.';
    return;
  }
  warn.hidden = false;
  // Name what is actually clipped. Saying "the route runs past the page" while the
  // route plainly sits inside the frame reads as a warning that failed to clear --
  // the overhang is often a 18.5 x 33 mm kite hanging off an otherwise-contained leg.
  const frame = pageFrameRect();
  const routeInside = frame && (state.waypoints || []).every(w => {
    const p = proj(w);
    return p.x >= frame.x && p.x <= frame.x + frame.w &&
           p.y >= frame.y && p.y <= frame.y + frame.h;
  });
  warn.textContent = !pick() ? (S.printNoFit || 'No page size holds this route.')
    : routeInside ? (S.printClipWarnLabels || 'A label hangs past the page.')
      : (S.printClipWarn || 'The route runs past the page.');
  fitBtn.hidden = false;
  fitBtn.disabled = false;
  fitBtn.title = S.printFitTitle || '';
}

function refreshOrientButton() {
  const btn = document.getElementById('page-orient');
  if (!btn) return;
  const isPortrait = pageOrient === 'portrait';
  // Drawn, not a text glyph (▯/▭ render per font and read as nothing): a page outline in the
  // orientation the button will leave you in.
  const icon = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">'
    + (isPortrait ? '<rect x="3.5" y="1.5" width="7" height="11" rx="1"/>' : '<rect x="1.5" y="3.5" width="11" height="7" rx="1"/>') + '</svg>';
  const label = isPortrait ? (S.portrait || 'Portrait') : (S.landscape || 'Landscape');
  const iconEl = btn.querySelector('.page-orient-icon');
  const labelEl = btn.querySelector('.page-orient-label');
  if (iconEl && labelEl) {
    iconEl.innerHTML = icon;
    labelEl.textContent = label;
  } else {
    btn.textContent = label;
  }
  btn.classList.toggle('portrait', isPortrait);
}

function fitPageFrame() {
  const d = pageDims();
  if (!d) return;
  const halfW = d.w * 926;          // NM→m ÷ 2 (1852÷2 = 926)
  const halfH = d.h * 926;
  let center;
  if (state.waypoints.length > 0) {
    const b = L.latLngBounds(state.waypoints.map(w => [w.lat, w.lng]));
    center = b.getCenter();
  } else {
    center = map.getCenter();
  }
  const latRad = center.lat * Math.PI / 180;
  const cosLat = Math.cos(latRad) || 0.0001;
  const degLng = halfW / (111320 * cosLat);
  const degLat = halfH / 110540;
  const bounds = L.latLngBounds(
    [center.lat - degLat, center.lng - degLng],
    [center.lat + degLat, center.lng + degLng]
  );
  map.fitBounds(bounds, fitOpts('fitBoxPaddingPx', null));
  // Preserve the calculated physical page fit by default. A gist can apply a
  // small per-paper correction for installations whose toolbar or viewport
  // makes the frame edge feel cramped; negative values zoom out. A4x2 has the
  // assembled dimensions of A3, so it intentionally shares the A3 offset.
  const offsetKey = pageSize === 'A4' ? 'a4FitZoomOffset' : 'a3FitZoomOffset';
  const zoomOffset = Number(tune(offsetKey));
  if (Number.isFinite(zoomOffset) && zoomOffset !== 0) {
    map.setZoom(map.getZoom() + zoomOffset, { animate: false });
  }
}

// --- flight plan table -----------------------------------------------
function wpLabel(i) {
  const wp = state.waypoints[i];
  if (!wp) return '';
  return waypointDisplayLabel(wp, i);
}

// Flight Plan modal state and Escape-to-close handling.
let flightPlanBack = null;
let refreshFlightPlan = null;
let drawProfileStripIfOpen = null;   // set while the flight-plan modal is open
let flightPlanEscape = null;
let flightPlanCleanup = null;             // tears down drag listeners attached
                                          // outside the modal subtree (window).
var fpOpen = false;                       // true while flight-plan modal is shown
let flightPlanPrevFocus = null;           // element to hand focus back to on close

// Returns true if wp.name matches a known airfield ICAO code.
// Used to decide whether to add startup/taxi fuel to the first leg.
function isAirport(wp) {
  return typeof airfieldAtWaypoint === 'function' && airfieldAtWaypoint(wp) != null;
}

function closeFlightPlan() {
  if (flightPlanEscape) {
    document.removeEventListener('keydown', flightPlanEscape);
    flightPlanEscape = null;
  }
  if (flightPlanCleanup) {
    try { flightPlanCleanup(); } catch (e) { /* listener removal is best-effort */ }
    flightPlanCleanup = null;
  }
  if (flightPlanBack) {
    flightPlanBack.remove();
    flightPlanBack = null;
  }
  if (flightPlanPrevFocus) {
    const el = flightPlanPrevFocus;
    flightPlanPrevFocus = null;
    if (document.contains(el)) {
      try { el.focus(); } catch (e) { /* unfocusable by now */ }
      if (document.activeElement !== el && el.closest) {
        const sec = el.closest('.tb-section');
        const head = sec && sec.querySelector('.tb-section-head');
        if (head) { try { head.focus(); } catch (e) { /* */ } }
      }
    }
  }
  refreshFlightPlan = null;
  drawProfileStripIfOpen = null;
  fpOpen = false;
  if (window.showProfile) { window.showProfile = false; draw(); }   // hide TOC/TOD markers
  try { sessionStorage.removeItem('navaid.fpOpen'); } catch (e) {}
}

// A labelled number input for the aircraft profile row. Pure DOM construction with no
// state of its own -- it was nested only because that is where it was first needed.
function mkAcInput(id, label, title, min, max, step) {
  const wrap = document.createElement('label');
  wrap.title = title || label;
  const lbl = document.createElement('span');
  lbl.textContent = label + ': ';
  wrap.appendChild(lbl);
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.id = id;
  inp.min = min; inp.max = max; inp.step = step;
  inp.style.width = '60px';
  wrap.appendChild(inp);
  return wrap;
}

// The flight plan as CSV. Reads the rendered table rather than the model, so what is
// exported is exactly what the pilot sees -- hidden columns stay hidden. `table` and
// `scrollArea` were closed over; they are arguments now, which is the whole change.
function flightPlanCsv(table, scrollArea) {
  // No VOR2 tuned: its pair is only dashes, so it stays out of the file (as it is off screen).
  const skipVor2 = table.classList.contains('vor2-off');
  const visibleHeaders = Array.from(table.querySelectorAll('thead th'))
    .filter(th => !(th.classList && th.classList.contains('fp-col-hidden')))
    .filter(th => !(skipVor2 && th.classList && th.classList.contains('fp-vor2-col')))
    // data-csv is the stable export name; the visible text may carry units or other
    // wording that must never reach the file.
    .map(th => (th.dataset && th.dataset.csv) || th.textContent || '')
    .filter(h => h.trim() !== '');
  const columnCount = visibleHeaders.length;
  // A spreadsheet EVALUATES any cell that opens with =, +, - or @, so a waypoint named
  // =WEBSERVICE(...) -- a name can arrive from an imported route or a share link, and is
  // never validated beyond "is a string" -- becomes a live formula the moment the pilot
  // opens the export. Quoting is not a defence: it is CSV syntax, and the formula runs
  // inside the quotes. Such cells are prefixed with an apostrophe, which every
  // formula-evaluating spreadsheet reads as "this is text" and does not display.
  // Real numbers are left alone: -5 is a value, not an attack, and prefixing it would
  // turn every negative figure in the plan into text.
  const NUMERIC = /^[-+]?(\d+(\.\d+)?|\.\d+)([eE][-+]?\d+)?$/;
  const csvCell = value => {
    let s = String(value == null ? '' : value).replace(/\r?\n|\r/g, ' ').trim();
    if (/^[=+\-@\t\r]/.test(s) && !NUMERIC.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const rowValues = row => {
    const values = [];
    for (const cell of row.children) {
      if (cell.classList && cell.classList.contains('fp-del')) continue;
      if (cell.classList && cell.classList.contains('fp-col-hidden')) continue;
      if (skipVor2 && cell.classList && cell.classList.contains('fp-vor2-col')) continue;
      const span = Math.max(1, cell.colSpan || 1);
      const input = cell.querySelector('input');
      const radialVal = cell.querySelector('.fp-radial-val');
      const value = input ? input.value
        : (radialVal ? radialVal.textContent : cell.textContent);
      values.push(value);
      for (let i = 1; i < span && values.length < columnCount; i++) values.push('');
      if (values.length >= columnCount) break;
    }
    while (values.length < columnCount) values.push('');
    return values.slice(0, columnCount);
  };
  const addTable = (rows, section, planTable) => {
    rows.push([section]);
    rows.push(visibleHeaders);
    planTable.querySelectorAll('tbody tr, tfoot tr').forEach(row => {
      // A leg the out/back filter hides is not in the Total either, so exporting it made
      // the rows not add up to the total printed under them.
      if (row.hidden) return;
      rows.push(rowValues(row));
    });
  };
  const rows = [];
  const tables = Array.from(scrollArea.querySelectorAll('.flight-table'));
  tables.forEach((planTable, idx) => {
    if (idx > 0) rows.push([]);
    addTable(rows, idx === 0 ? S.flightPlan : S.fpReturn, planTable);
  });
  // The go/no-go fuel block, when it is shown (an aircraft is set), as label,value pairs so the
  // export carries exactly what the pilot sees under the table.
  const fs = (scrollArea.parentElement || document).querySelector('#fp-fuel-summary');
  if (fs && !fs.hidden) {
    rows.push([]);
    rows.push([S.fpFuelCheck || 'Fuel check']);
    fs.querySelectorAll('.fp-fuel-row').forEach(row => {
      if (row.hidden) return;
      const k = row.querySelector('.fp-fuel-k');
      const vEl = row.querySelector('.fp-fuel-v');
      const input = row.querySelector('input');
      const v = input ? input.value : (vEl ? vEl.textContent : '');
      rows.push([(k ? k.textContent : ''), v]);
    });
    const warn = fs.querySelector('.fp-fuel-warn');
    if (warn && !warn.hidden && warn.textContent.trim()) rows.push([warn.textContent]);
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// Kneeboard nav-log: a print-ready window built from the RENDERED tables, so it carries
// exactly what the pilot is looking at. `scrollArea` was the only thing it closed over
// (the `i` and `tr` that a naive scan reports are arrow parameters, not captures), so it
// lifts out with one argument and no behaviour change.
function exportNavLog(scrollArea) {
  if (state.waypoints.length < 2) { refuse(S.errNeedWps); return; }
  const esc = escapeXml;               // one escaper, defined in core.js
  const lang = (window.__navLang === 'he') ? 'he' : 'en';
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const dep = esc(wpLabel(0));
  const dest = esc(wpLabel(state.waypoints.length - 1));

  // Per-leg table(s): clone the live flight-plan tables, freeze inputs to
  // their current values, and drop the delete column.
  const tablesHtml = Array.from(scrollArea.querySelectorAll('.flight-table')).map(t => {
    const clone = t.cloneNode(true);
    // cloneNode copies attributes, not live .value state (a <select>'s
    // selection resets to its first option) — read each value from the
    // ORIGINAL element, pairing originals and clones by document order.
    const origEls = t.querySelectorAll('input, select');
    clone.querySelectorAll('input, select').forEach((el, i) => {
      const live = origEls[i];
      const val = live ? live.value : el.value;
      const span = document.createElement('span');
      if (el.classList.contains('fp-leg-vor') || el.classList.contains('fp-leg-vor2')) {
        // Per-leg VOR picker: print the EFFECTIVE ident (override or the
        // route-wide reference), so each Radial row says which VOR it's from.
        const glob = el.classList.contains('fp-leg-vor2') ? vorRef2 : vorRef;
        const ident = val || (typeof glob === 'string' && glob) || '';
        span.textContent = ident ? ident + ' ' : '';
        span.className = 'nl-vor-ident';
      } else {
        span.textContent = val || '';
      }
      el.replaceWith(span);
    });
    clone.querySelectorAll('.fp-col-hidden').forEach(el => el.remove());
    if (t.classList.contains('vor2-off')) clone.querySelectorAll('.fp-vor2-col').forEach(el => el.remove());
    clone.querySelectorAll('[data-fp-col="delete"], .fp-del').forEach(el => el.remove());
    // The delete column has no .fp-del marker in the header / Total rows —
    // it's just an empty trailing cell. Drop it so the table has no stray
    // box on the far side (tbody delete cells were removed above).
    const headRow = clone.querySelector('thead tr');
    if (headRow && headRow.lastElementChild &&
        !headRow.lastElementChild.textContent.trim()) headRow.lastElementChild.remove();
    clone.querySelectorAll('tfoot tr').forEach(tr => {
      if (tr.lastElementChild && !tr.lastElementChild.textContent.trim()) {
        tr.lastElementChild.remove();
      }
    });
    return clone.outerHTML;
  }).join('<div class="nl-gap"></div>');

  // Wrap LTR content (codes, frequencies) in an isolate so it doesn't
  // reorder against surrounding Hebrew in the RTL nav log.
  const ltr = s => '<span dir="ltr" style="unicode-bidi:isolate">' + esc(s) + '</span>';
  // Frequency list from comm-change callout notes on the route. Use route
  // waypoint order, not note insertion order, so the kneeboard reads along
  // the flight path. The label uses the localized call-sign name (Hebrew in
  // he mode), not the raw catalog id.
  const routeNoteOrder = item => {
    const wpi = item && Number.isInteger(item.wpi) && item.wpi >= 0
      ? item.wpi : Number.MAX_SAFE_INTEGER;
    return wpi;
  };
  const freqs = (state.notes || [])
    .map((n, idx) => ({
      n,
      idx,
      wpi: (n && n.cc && typeof commCalloutWaypointIndex === 'function')
        ? commCalloutWaypointIndex(n) : -1,
    }))
    .filter(item => item.n && item.n.cc && !item.n.ret)
    .sort((a, b) => routeNoteOrder(a) - routeNoteOrder(b) || a.idx - b.idx)
    .map(({ n }) => {
    const wp = (typeof navName === 'function' ? navName(n.cc) : n.cc) || n.cc;
    const name = typeof commNoteName === 'function' ? commNoteName(n) : (n.freqName || '');
    const fq = typeof commNoteFreq === 'function' ? commNoteFreq(n) : (n.freq || '');
    return '<li>' + esc(wp) + (name ? ' \u2014 ' + esc(name) : '') +
      (fq ? ' \u2014 ' + ltr(fq + ' MHz') : '') + '</li>';
  }).join('');

  // Airport frequency block (tower/primary + clearance + ATIS) for the
  // departure and arrival airfields.
  const airfieldFreqHtml = (wp, code, sectionLabel) => {
    const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wp) : null;
    if (!af) return '';
    const item = (label, val) => '<li>' + esc(label) + ' — ' + ltr(val) + '</li>';
    const items = [];
    const primary = typeof airfieldPrimaryText === 'function' ? airfieldPrimaryText(af) : '';
    if (primary) items.push(item(S.primary || 'Primary', primary));
    const clr = typeof airfieldClearanceText === 'function' ? airfieldClearanceText(af) : '';
    if (clr) items.push(item(S.clearance || 'Clearance', clr));
    const atis = typeof airfieldAtisText === 'function' ? airfieldAtisText(af) : '';
    if (atis) items.push(item(S.atis || 'ATIS', atis));
    if (!items.length) return '';
    return '<h2>' + ltr(code) + ' — ' + esc(sectionLabel) + '</h2><ul>' + items.join('') + '</ul>';
  };
  const lastIdx = state.waypoints.length - 1;
  let depFreqHtml = airfieldFreqHtml(state.waypoints[0], wpLabel(0),
    S.navLogDepFreqs || 'Departure frequencies');
  if (lastIdx > 0) {
    depFreqHtml += airfieldFreqHtml(state.waypoints[lastIdx], wpLabel(lastIdx),
      S.navLogArrFreqs || 'Arrival frequencies');
  }

  // Reference VOR(s) feeding the Radial/DME columns — the route-wide
  // selection plus any distinct per-leg overrides — with their frequencies,
  // so the printed log carries what to tune.
  const vorIdents = [];
  const pushVor = id => {
    if (id && typeof id === 'string' && !vorIdents.includes(id)) vorIdents.push(id);
  };
  pushVor(typeof vorRef === 'string' ? vorRef : null);
  (state.legs || []).forEach(l => pushVor(l && l.vorRef));
  const vorHtml = vorIdents
    .map(id => (typeof vorByIdent === 'function' ? vorByIdent(id) : null))
    .filter(Boolean)
    .map(v => ltr(v.ident) + ' \u2014 ' + esc((lang === 'he' && v.he) ? v.he : v.name) +
              (v.freq ? ' \u2014 ' + ltr(v.freq + ' MHz') : ''))
    .join(' \u00b7 ');
  const vor2Idents = [];
  const pushVor2 = id => { if (id && typeof id === 'string' && !vor2Idents.includes(id)) vor2Idents.push(id); };
  pushVor2(typeof vorRef2 === 'string' ? vorRef2 : null);
  (state.legs || []).forEach(l => pushVor2(l && l.vorRef2));
  const vor2Html = vor2Idents
    .map(id => (typeof vorByIdent === 'function' ? vorByIdent(id) : null))
    .filter(Boolean)
    .map(v => ltr(v.ident) + ' \u2014 ' + esc((lang === 'he' && v.he) ? v.he : v.name) +
              (v.freq ? ' \u2014 ' + ltr(v.freq + ' MHz') : ''))
    .join(' \u00b7 ');

  const ac = (typeof aircraft === 'object' && aircraft) ? aircraft : { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') };
  const today = fmtDate(new Date());
  const title = (S.navLogTitle || 'NavAid \u2014 Nav Log') + ' \u00b7 ' + dep + ' \u2192 ' + dest;

  const html =
    '<!DOCTYPE html><html lang="' + lang + '" dir="' + dir + '"><head>' +
    '<meta charset="utf-8"><title>' + esc(title) + '</title><style>' +
    '@page{size:A4 portrait;margin:12mm}' +
    'body{font:13px/1.4 system-ui,Arial,sans-serif;color:#111;margin:0}' +
    'h1{font-size:18px;margin:0 0 2px}.nl-sub{color:#555;margin:0 0 10px}' +
    '.nl-meta{margin:0 0 12px}.nl-meta b{display:inline-block;min-width:110px}' +
    'table{border-collapse:collapse;width:100%;font-size:12px}' +
    'th,td{border:1px solid #999;padding:3px 5px;text-align:' +
      (dir === 'rtl' ? 'right' : 'left') + '}' +
    'thead th{background:#eee}.nl-gap{height:14px}' +
    '.nl-vor-ident{font-weight:600;color:#555;margin-inline-end:2px}' +
    'h2{font-size:14px;margin:16px 0 4px}ul{margin:4px 0;padding-inline-start:18px}' +
    '</style></head><body>' +
    '<h1>' + esc(S.navLogTitle || 'NavAid \u2014 Nav Log') + '</h1>' +
    '<p class="nl-sub">' + dep + ' \u2192 ' + dest + '</p>' +
    '<div class="nl-meta">' +
      '<div><b>' + esc(S.navLogDate || 'Date') + ':</b> ' + today + '</div>' +
      '<div><b>' + esc(S.tbAircraft || 'Aircraft') + ':</b> ' +
        esc(S.tbGph || 'GPH') + ' ' + esc(ac.gph) + ' \u00b7 ' +
        esc(S.tbTaxiGal || 'Taxi/T.O.') + ' ' + esc(ac.taxiGal) + '</div>' +
      (vorHtml ? '<div><b>' + esc(S.navLogVor || 'Reference VOR') + ':</b> ' + vorHtml + '</div>' : '') +
      (vor2Html ? '<div><b>' + esc(S.navLogVor2 || 'VOR 2') + ':</b> ' + vor2Html + '</div>' : '') +
    '</div>' +
    depFreqHtml +
    tablesHtml +
    (freqs ? '<h2>' + esc(S.navLogFreqs || 'Frequencies') + '</h2><ul>' + freqs + '</ul>' : '') +
    '</body></html>';

  // Straight to the print dialog: a tab of its own was one more thing to close afterwards.
  printHtmlPage(html);
}

// A departure time in quarter hours: an hour list and a minute list (00/15/30/45). A native
// time input offers every minute -- Chrome's picker ignores `step`, Android's too -- and a
// departure is planned to the quarter. Returns { el, input }: `el` to place, `input` a hidden
// <input> carrying the id and the HH:MM value (read and written through .value, 'change'
// fired on it), so callers keep treating it as the one field. `allowEmpty` adds a blank
// ("--") for "no departure set".
// "The departure time has passed": set a new one (the default, focused), or open the filing
// dialog anyway. Closing it does neither -- unlike a yes/no, where closing is an answer.
function askDeparturePassed(clock, textOverride) {
  return new Promise((resolve) => {
    if (typeof createDraggableModal !== 'function') { resolve('set'); return; }
    let answered = false;
    const done = (v) => { if (!answered) { answered = true; resolve(v); } };
    const modal = createDraggableModal(S.fplEtdPassedTitle || 'Departure time', 'modal follow-me-ask-modal fpl-etd-ask', () => done(null));
    const text = document.createElement('p');
    text.className = 'follow-me-ask-text';
    text.textContent = textOverride
      || (S.fplEtdPassedFirst ? S.fplEtdPassedFirst(clock) : 'The departure time (' + clock + ') has passed.');
    const row = document.createElement('div');
    row.className = 'follow-me-ask-actions';
    const force = document.createElement('button');
    force.type = 'button';
    force.className = 'follow-me-ask-cancel fpl-etd-force';
    force.textContent = S.fplOpenAnyway || 'Open anyway';
    force.title = S.fplOpenAnywayTitle || '';
    force.addEventListener('click', () => { done('force'); modal.close(); });
    const set = document.createElement('button');
    set.type = 'button';
    set.className = 'follow-me-ask-ok fpl-etd-set';
    set.textContent = S.fplSetNewTime || 'Set a new time';
    set.addEventListener('click', () => { done('set'); modal.close(); });
    row.append(force, set);
    modal.box.append(text, row);
    modal.show();
    try { set.focus(); } catch (e) { /* not focusable yet */ }
  });
}
function quarterTimePicker(id, value, opts) {
  const o = opts || {};
  const el = document.createElement('span');
  el.className = 'qtime';
  el.dir = 'ltr';                        // HH : MM, in that order, in Hebrew too
  const hour = document.createElement('select');
  hour.className = 'qtime-h';
  hour.setAttribute('aria-label', o.hourLabel || S.qtimeHour || 'Hour');
  const min = document.createElement('select');
  min.className = 'qtime-m';
  min.setAttribute('aria-label', o.minuteLabel || S.qtimeMinute || 'Minutes');
  const opt = (sel, v, text) => {
    const x = document.createElement('option');
    x.value = v; x.textContent = text; sel.appendChild(x);
  };
  if (o.allowEmpty) { opt(hour, '', '--'); opt(min, '', '--'); }
  for (let h = 0; h < 24; h++) opt(hour, String(h).padStart(2, '0'), String(h).padStart(2, '0'));
  for (const m of ['00', '15', '30', '45']) opt(min, m, m);
  const sep = document.createElement('span');
  sep.className = 'qtime-sep';
  sep.textContent = ':';
  sep.setAttribute('aria-hidden', 'true');
  el.append(hour, sep, min);
  const input = document.createElement('input');
  input.type = 'hidden';
  input.id = id;
  if (o.label) el.setAttribute('aria-label', o.label);
  el.setAttribute('role', 'group');
  // The hidden input's own value is kept real (not only a getter), so anything reading the
  // DOM -- a form, a test, the browser's devtools -- sees the time the lists show.
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const read = () => (hour.value && min.value) ? hour.value + ':' + min.value : '';
  const write = (v) => {
    const q = typeof etdQuarter === 'function' ? etdQuarter(v) : String(v || '');
    const m = /^(\d{2}):(\d{2})$/.exec(q);
    if (m) { hour.value = m[1]; min.value = m[2]; }
    else if (o.allowEmpty) { hour.value = ''; min.value = ''; }
    native.set.call(input, read());
  };
  Object.defineProperty(input, 'value', { get: read, set: write, configurable: true });
  write(value);
  const changed = (which) => {
    // Picking an hour with no minutes yet means on the hour. A minute picked before an hour
    // stays picked; the time is empty until both are set.
    if (which === hour && hour.value && !min.value) min.value = '00';
    native.set.call(input, read());
    input.dispatchEvent(new Event('change'));
  };
  hour.addEventListener('change', () => changed(hour));
  min.addEventListener('change', () => changed(min));
  el.appendChild(input);
  return { el, input };
}

function showFlightPlan() {
  if (refreshFlightPlan) return;        // dedupe — modal already open
  if (state.legs.length === 0) { refuse(S.errNoLegs); return; }
  closeOpenChartModals();
  clearOpenChartModal();
  closePrintPanel();
  // 'flight-plan' variant: backdrop is transparent + pointer-events: none so
  // the map underneath stays interactive (waypoint drag, pan, etc.) while
  // the plan is open. The modal box itself opts back into pointer events.
  const back = document.createElement('div');
  back.className = 'modal-back flight-plan';
  back._navaidClose = closeFlightPlan;
  const box = document.createElement('div');
  box.className = 'modal wide';
  // The backdrop is deliberately click-through (pointer-events:none) so the map stays pannable
  // underneath, but that let a wheel/trackpad scroll over the plan -- once its own scroll hit an
  // edge -- chain straight to the map's zoom behind it (reported: closing the plan carried the
  // scroll into the map). Swallow wheel on the panel itself, as the tuning panel does; the
  // overscroll-behavior:contain in CSS stops the same chaining from a touch flick.
  box.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
  // A popover opened in the plan (ETD, Columns, Fuel check, the aircraft's figures) hangs below
  // its button inside this scrolling panel: near the bottom, or with the phone's text enlarged,
  // it ran past the panel's edge -- the departure's "Times in UTC" and the rest of it out of
  // sight. Opening one brings it into view. 'toggle' does not bubble, so the panel listens in the
  // capture phase, which every details inside it passes through.
  box.addEventListener('toggle', e => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.open) return;
    const menu = d.querySelector(':scope > :not(summary)');
    if (menu) requestAnimationFrame(() => menu.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }, true);
  // Built by hand rather than by createDraggableModal, so it needs the same announcement the
  // factory gives the others. No aria-modal: this backdrop is deliberately click-through, so
  // the page behind really is not inert.
  box.setAttribute('role', 'dialog');
  // The inspector is pinned top-right at z-index 2320, above this modal's 2000, so an
  // open selection covered the right-hand columns (Cum. fuel was unreadable). Hide it
  // while the plan is up and put it back on close if the selection still stands.
  const inspEl = document.getElementById('inspector');
  const inspWasVisible = !!(inspEl && !inspEl.classList.contains('hidden'));
  if (inspWasVisible) inspEl.classList.add('hidden');
  const restoreInspector = () => {
    // Also covers a selection restored WHILE the plan was open (see
    // tryRestoreInspectorSelection): the panel was deferred, not discarded.
    const deferred = !!window.__inspectorDeferredByPlan;
    window.__inspectorDeferredByPlan = false;
    if ((inspWasVisible || deferred) && state.selected && typeof showInspector === 'function') showInspector();
  };

  const title = document.createElement('div');
  title.className = 'modal-title';
  title.id = 'flight-plan-title';
  title.textContent = S.flightPlan;
  box.setAttribute('aria-labelledby', title.id);
  box.appendChild(title);
  // Save / My routes where the plan is read -- on a phone, where this is the Plan tab. Not on a
  // desktop: the menubar has both already, and the extra height pushed the plan's close button
  // under the menubar.
  if (document.body.classList.contains('deck-on') && typeof window.buildRouteFileRow === 'function') {
    box.appendChild(window.buildRouteFileRow('fp-route-file-row'));
  }

  // Drag-to-move on the title bar (mouse + touch), position remembered per language.
  const stopPlanDrag = makeModalDraggable(box, title, 'navaid.fpPos');
  // closeFlightPlan() invokes this to detach the window-level listeners so a re-open
  // doesn't accumulate stale handlers.
  flightPlanCleanup = function () {
    stopPlanDrag();
    restoreInspector();          // put the inspector back if it was open
    // The aircraft panel goes back to its home, ready for the next plan.
    const panel = document.getElementById('ac-panel');
    const home = document.getElementById('ac-panel-home');
    // Not while the Settings aircraft window holds it: that window puts it home as it closes.
    if (panel && home && panel.parentNode !== home && !panel.closest('.ac-settings-body')) home.appendChild(panel);
  };

  loadAircraft();
  const fpAircraft = document.createElement('div');
  fpAircraft.className = 'fp-aircraft';
  const acLbl = document.createElement('span');
  acLbl.textContent = S.tbAircraft + ': ';
  fpAircraft.appendChild(acLbl);
  const acInputDiv = document.createElement('div');
  acInputDiv.id = 'aircraft-custom';
  // Short names here, the full ones as the tooltip: with the aircraft picker on the row above,
  // both boxes fit one line on a phone, and the plan still fits the chart space.
  acInputDiv.appendChild(mkAcInput('aircraft-gph', S.fpGphShort || S.tbGph, S.tbGphTitle, 1, 50, 0.5));
  acInputDiv.appendChild(mkAcInput('aircraft-taxi', S.fpTaxiShort || S.tbTaxiGal, S.tbTaxiGalTitle, 0, 20, 0.1));
  fpAircraft.appendChild(acInputDiv);
  const gphInp  = acInputDiv.querySelector('#aircraft-gph');
  const taxiInp = acInputDiv.querySelector('#aircraft-taxi');
  // The fuel figures are the aircraft's too: marked when changed from its type's, like the rest.
  for (const [inp, f] of [[gphInp, 'gph'], [taxiInp, 'taxiGal']]) {
    const lab = inp.closest('label');
    if (lab) { lab.classList.add('ac-field'); lab.dataset.field = f; }
  }
  // The aircraft itself, before its fuel figures: a listed type or one of the pilot's own, and
  // the rest of its figures (index.html #ac-panel, wired once in ui.js). Back home on close.
  const acPanel = document.getElementById('ac-panel');
  if (acPanel) fpAircraft.insertBefore(acPanel, acInputDiv);
  function syncAircraftUI() {
    if (!aircraft) { aircraft = { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') }; saveAircraft(); }
    gphInp.value  = aircraft.gph;
    taxiInp.value = aircraft.taxiGal;
  }
  function readAircraftInputs() {
    const gph = parseFloat(gphInp.value);
    if (isNaN(gph) || gph <= 0) return null;
    return { gph: gph, taxiGal: parseFloat(taxiInp.value) || 0 };
  }
  let heldAircraft = aircraft;
  [gphInp, taxiInp].forEach(inp => {
    inp.oninput = function () {
      const a = readAircraftInputs();
      // An empty box still reads as "no profile" in memory, so the fuel cells show '--' while
      // it is empty -- that is deliberate, and tests/fuel-flight-plan.spec.js pins it. What it
      // must NOT do is PERSIST that: saving null wrote the string "null", which loadAircraft
      // read back as truthy for good, so the pilot's gph/taxi were gone after a reload and
      // every fuel figure stayed '--'. Storage keeps the last usable profile.
      // The two fuel figures of the aircraft in use: its type and its other figures stay -- also
      // across an emptied box (retyping one starts by clearing it), which used to rebuild the
      // aircraft from the two boxes alone and lose its type, call sign and figures.
      if (aircraft) heldAircraft = aircraft;
      aircraft = a ? Object.assign({}, aircraft || heldAircraft || {}, a) : null;
      if (aircraft) saveAircraft();
      if (typeof window.refreshSettingsAircraft === 'function') window.refreshSettingsAircraft();
      draw(); refresh();
    };
  });
  syncAircraftUI();
  if (typeof window.refreshSettingsAircraft === 'function') window.refreshSettingsAircraft();
  // Reference VOR picker — drives the per-leg Radial / DME columns. Shares the
  // global `vorRef` with the map overlay so both stay in sync.
  const vorWrap = document.createElement('label');
  vorWrap.className = 'fp-vor';
  vorWrap.title = S.tbShowVorTitle || '';
  const vorLbl = document.createElement('span');
  vorLbl.textContent = (S.vorRef1Label || S.fpVorLabel || 'VOR 1') + ': ';
  vorWrap.appendChild(vorLbl);
  const vorSel = document.createElement('select');
  vorSel.id = 'fp-vor-select';
  const vorFreqSpan = document.createElement('span');
  vorFreqSpan.className = 'fp-vor-freq';
  function fillFpVorSelect() {
    vorSel.innerHTML = '';
    const none = document.createElement('option');
    none.value = ''; none.textContent = S.vorRefNone || '— none —';
    vorSel.appendChild(none);
    for (const v of (vors || [])) {
      const opt = document.createElement('option');
      opt.value = v.ident;
      opt.textContent = v.ident + ' · ' + v.name;
      vorSel.appendChild(opt);
    }
    vorSel.value = vorRef || '';
    const cur = typeof activeVor === 'function' ? activeVor() : null;
    vorFreqSpan.textContent = cur ? (typeof vorEffectiveFreq === 'function' ? vorEffectiveFreq(cur) : cur.freq) + ' MHz' : '';
  }
  vorSel.onchange = () => {
    setReferenceVor(vorSel.value);
    const vs = document.getElementById('vor-ref-select');
    if (vs) vs.value = vorRef || '';
    fillFpVorSelect();
    draw();
    refresh();
    if (retRefresh) retRefresh();
  };
  vorWrap.appendChild(vorSel);
  vorWrap.appendChild(vorFreqSpan);
  // VOR2 beside it: the second reference, feeding the Radial 2 / DME 2 pair.
  const vor2Wrap = document.createElement('label');
  vor2Wrap.className = 'fp-vor-2';
  vor2Wrap.title = S.tbShowVorTitle || '';
  const vor2Lbl = document.createElement('span');
  vor2Lbl.textContent = (S.vorRef2Label || 'VOR 2') + ': ';
  vor2Wrap.appendChild(vor2Lbl);
  const vor2Sel = document.createElement('select');
  vor2Sel.id = 'fp-vor-select-2';
  const vor2FreqSpan = document.createElement('span');
  vor2FreqSpan.className = 'fp-vor-freq-2';
  function fillFpVor2Select() {
    vor2Sel.innerHTML = '';
    const none = document.createElement('option');
    none.value = ''; none.textContent = S.vorRefNone || '— none —';
    vor2Sel.appendChild(none);
    for (const v of (vors || [])) {
      const opt = document.createElement('option');
      opt.value = v.ident;
      opt.textContent = v.ident + ' · ' + v.name;
      vor2Sel.appendChild(opt);
    }
    vor2Sel.value = vorRef2 || '';
    const cur = typeof activeVor2 === 'function' ? activeVor2() : null;
    vor2FreqSpan.textContent = cur ? (typeof vorEffectiveFreq === 'function' ? vorEffectiveFreq(cur) : cur.freq) + ' MHz' : '';
  }
  vor2Sel.onchange = () => {
    setReferenceVor2(vor2Sel.value);
    fillFpVor2Select();
    draw();
    refresh();
    if (retRefresh) retRefresh();
  };
  vor2Wrap.appendChild(vor2Sel);
  vor2Wrap.appendChild(vor2FreqSpan);
  // The reference VOR is the route's, not the aircraft's: a line of its own under the Aircraft row
  // (asked). Styled as that row (fp-aircraft), so both themes, the phone sizes and printing hold.
  const fpVorRow = document.createElement('div');
  fpVorRow.className = 'fp-aircraft fp-vor-row';
  fpVorRow.appendChild(vorWrap);
  fpVorRow.appendChild(vor2Wrap);
  if (vors === null && typeof loadVors === 'function') {
    loadVors().then(() => { fillFpVorSelect(); fillFpVor2Select(); refresh(); if (retRefresh) retRefresh(); });
  } else {
    fillFpVorSelect();
    fillFpVor2Select();
  }
  box.appendChild(fpAircraft);
  box.appendChild(fpVorRow);

  // Departure time (#667): the ETA column and the last-landing check count from it. The same
  // stored departure the filing dialog uses (etdRead/etdWrite in core.js), typed in local
  // time like there, with the UTC beside it. A popover beside Columns, like Columns: on a
  // phone the plan only just fits the chart space, and two more rows pushed it past it.
  // What it says when closed -- the departure, and the destination's last landing near sunset --
  // takes no row of its own.
  const whenWrap = document.createElement('details');
  whenWrap.className = 'fp-when';
  const whenSummary = document.createElement('summary');
  whenSummary.title = S.fpEtdTitle || '';
  whenWrap.appendChild(whenSummary);
  const whenMenu = document.createElement('div');
  whenMenu.className = 'fp-columns-menu fp-when-menu';
  const etdStored = typeof etdRead === 'function' ? etdRead() : null;
  const etdDate = document.createElement('input');
  etdDate.type = 'date';
  etdDate.id = 'fp-etd-date';
  etdDate.setAttribute('aria-label', S.fpEtdDate || 'Departure date');
  const todayIso = (() => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  })();
  etdDate.value = etdStored ? etdStored.date : todayIso;
  // Today and forward only (asked: "can the date selector only allow today and forward?").
  // The floor is read again whenever the field is touched, so a plan left open past midnight
  // gets the new day; in "Times in UTC" the field shows the UTC date, so the floor is UTC's today.
  const etdDateFloor = () => {
    const z = typeof etaZulu === 'function' && etaZulu();
    const n = new Date();
    const p = v => String(v).padStart(2, '0');
    etdDate.min = z ? n.getUTCFullYear() + '-' + p(n.getUTCMonth() + 1) + '-' + p(n.getUTCDate())
      : n.getFullYear() + '-' + p(n.getMonth() + 1) + '-' + p(n.getDate());
    return etdDate.min;
  };
  etdDateFloor();
  etdDate.addEventListener('focus', etdDateFloor);
  etdDate.addEventListener('pointerdown', etdDateFloor);
  const etdPicker = quarterTimePicker('fp-etd-time', etdStored ? etdStored.time : '',
    { allowEmpty: true, label: S.fpEtdTime || 'Departure time (local)' });
  const etdTime = etdPicker.input;
  const etdUtc = document.createElement('span');
  etdUtc.className = 'fp-etd-utc';
  etdUtc.dir = 'ltr';
  const etdLbl = document.createElement('div');
  etdLbl.className = 'fp-when-label';
  etdLbl.textContent = S.fpEtd || 'Departure (ETD)';
  const etdFields = document.createElement('div');
  etdFields.className = 'fp-when-fields';
  etdFields.append(dateFieldShow(etdDate), etdPicker.el, etdUtc);
  const zuluLbl = document.createElement('label');
  zuluLbl.className = 'fp-eta-zulu';
  zuluLbl.title = S.fpEtaZuluTitle || '';
  const zuluCb = document.createElement('input');
  zuluCb.type = 'checkbox';
  zuluCb.id = 'fp-eta-zulu';
  zuluCb.checked = typeof etaZulu === 'function' && etaZulu();
  const zuluTxt = document.createElement('span');
  zuluTxt.textContent = S.fpEtaZulu || 'Times in UTC';
  zuluLbl.append(zuluCb, zuluTxt);
  // The whole sentence -- the arrival, and the destination's last landing.
  const lastLandingEl = document.createElement('div');
  lastLandingEl.className = 'fp-last-landing';
  lastLandingEl.id = 'fp-last-landing';
  // The soonest departure a routes plan can be filed for: now plus the filing lead, rounded up
  // to the quarter -- the same time the filing dialog proposes (fplDefaultWhen).
  const etdSoon = document.createElement('button');
  etdSoon.type = 'button';
  etdSoon.className = 'fp-etd-soon';
  etdSoon.id = 'fp-etd-soon';
  const leadMin = typeof FPL_MIN_LEAD_MIN === 'function' ? FPL_MIN_LEAD_MIN() : 60;
  etdSoon.textContent = S.fpEtdSoon ? S.fpEtdSoon(leadMin) : 'Now + ' + leadMin + ' min';
  etdSoon.title = S.fpEtdSoonTitle || '';
  etdSoon.onclick = () => {
    const w = fplDefaultWhen();
    if (typeof etdWrite === 'function') etdWrite(w.date, w.time);
    showEtd(typeof etdRead === 'function' ? etdRead() : null, typeof etaZulu === 'function' && etaZulu());
    refresh();
  };
  // How to close it, said: an X in the corner, as the app's other panels have; Escape and a tap
  // outside close it too, as a popover does.
  const whenClose = document.createElement('button');
  whenClose.type = 'button';
  whenClose.className = 'fp-when-close';
  whenClose.textContent = '\u2715';
  whenClose.setAttribute('aria-label', S.modalCloseTitle || 'Close');
  whenClose.title = S.modalCloseTitle || 'Close';
  whenClose.onclick = () => { whenWrap.open = false; try { whenSummary.focus(); } catch (e) { /* */ } };
  const etdHead = document.createElement('div');
  etdHead.className = 'fp-when-head';
  etdHead.append(etdLbl, whenClose);
  whenMenu.append(etdHead, etdFields, etdSoon, zuluLbl, lastLandingEl);
  // On window, capturing: it runs before the plan's own Escape (on document), so Escape closes
  // the popover and only the popover.
  // Both let go once the popover is no longer on the page: the plan can close with it open, and
  // a listener left on window would swallow every later Escape in the app.
  const dropWhenListeners = () => {
    window.removeEventListener('keydown', onWhenKey, true);
    document.removeEventListener('pointerdown', onWhenOutside, true);
  };
  const onWhenKey = (e) => {
    if (!whenWrap.isConnected) { dropWhenListeners(); return; }
    if (e.key === 'Escape' && whenWrap.open) { e.stopImmediatePropagation(); e.preventDefault(); whenWrap.open = false; try { whenSummary.focus(); } catch (er) { /* */ } }
  };
  const onWhenOutside = (e) => {
    if (!whenWrap.isConnected) { dropWhenListeners(); return; }
    if (whenWrap.open && !whenWrap.contains(e.target)) whenWrap.open = false;
  };
  // Registered once, for as long as the popover is on the page: each acts only while it is
  // open. Adding them on 'toggle' and dropping them on its close lost the Escape after an X
  // and a quick reopen -- toggle events are queued, and the close's arrived after the reopen,
  // so the plan's own Escape closed the whole plan.
  window.addEventListener('keydown', onWhenKey, true);
  document.addEventListener('pointerdown', onWhenOutside, true);
  whenWrap.appendChild(whenMenu);
  // Beside the popover, always in view: the destination's last landing, when it is relevant.
  const lastLandingShort = document.createElement('span');
  lastLandingShort.className = 'fp-last-landing-short';
  lastLandingShort.id = 'fp-last-landing-short';
  lastLandingShort.setAttribute('role', 'status');
  // A field outside its published hours -- the departure at the ETD, the destination at the
  // arrival: the one red finding here.
  const destClosedEl = document.createElement('span');
  destClosedEl.className = 'fp-dest-closed';
  destClosedEl.id = 'fp-dest-closed';
  destClosedEl.setAttribute('role', 'status');
  // A WEATHER caution, kept apart from the red hours finding above: a route airfield whose cloud
  // ceiling may be below CVFR minima at the time it is reached. An estimate (and it says so);
  // amber, never the red of a field that is actually shut. Weather, not the field's hours.
  const ceilingFindingEl = document.createElement('span');
  ceilingFindingEl.className = 'fp-dest-closed fp-ceiling-finding';
  ceilingFindingEl.id = 'fp-ceiling-finding';
  ceilingFindingEl.setAttribute('role', 'status');
  // With "Times in UTC" on, the departure is shown and typed in UTC too -- the same clock as
  // every ETA beside it. Stored local either way (the filing dialog's clock).
  const pad2 = n => String(n).padStart(2, '0');
  const isoDate = (d, z) => z
    ? d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate())
    : d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const showEtd = (etd, zulu) => {
    const when = etd && typeof etdInstant === 'function' ? etdInstant(etd) : null;
    if (!when) { if (etd) { etdDate.value = etd.date; etdTime.value = etd.time; } return; }
    etdDate.value = isoDate(when, zulu);
    etdTime.value = zulu ? pad2(when.getUTCHours()) + ':' + pad2(when.getUTCMinutes()) : etd.time;
  };
  const onEtd = () => {
    // A date typed below the floor (the keyboard ignores min) is today.
    const floor = etdDateFloor();
    if (etdDate.value && etdDate.value < floor) etdDate.value = floor;
    const zulu = typeof etaZulu === 'function' && etaZulu();
    const m = /^(\d{2}):(\d{2})$/.exec(etdTime.value || '');
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(etdDate.value || '');
    if (zulu && m && d) {
      const when = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3], +m[1], +m[2]));
      if (typeof etdWrite === 'function') etdWrite(isoDate(when, false), pad2(when.getHours()) + ':' + pad2(when.getMinutes()));
    } else if (typeof etdWrite === 'function') {
      etdWrite(etdDate.value, etdTime.value);
    }
    refresh();
  };
  etdDate.onchange = onEtd;
  etdTime.onchange = onEtd;
  zuluCb.onchange = () => {
    if (typeof setEtaZulu === 'function') setEtaZulu(zuluCb.checked);
    showEtd(typeof etdRead === 'function' ? etdRead() : null, zuluCb.checked);
    refresh();
  };
  // The opening hours arrive with their own file; the check fills in once it has.
  if (window.NavAid && NavAid.airfieldHours) {
    NavAid.airfieldHours.load().then(() => { if (box.isConnected) refresh(); });
  }

  // Vertical profile strip — altitude vs distance with TOC/TOD.
  const profWrap = document.createElement('div');
  profWrap.className = 'fp-profile';
  const profLbl = document.createElement('div');
  profLbl.className = 'fp-profile-label';
  const profTitle = document.createElement('span');
  profTitle.textContent = S.profileTitle || 'Vertical profile';
  profLbl.appendChild(profTitle);
  // The climb rate (window.profileVS, navaid.profileVS) the ramp is drawn with: the aircraft's
  // climb figure, set in Figures. Default 500 until one is stored.
  if (!(window.profileVS > 0)) {
    let stored = 0;
    try { stored = parseInt(localStorage.getItem('navaid.profileVS'), 10); } catch (e) { /* ignore */ }
    window.profileVS = stored > 0 ? stored : 500;
  }
  // The climb rate the strip is drawn with is the aircraft's own figure now (Flight plan ->
  // Aircraft -> Figures -> Climb rate), with what it changes said beside it. It was a box here too:
  // two places for one number.
  profWrap.appendChild(profLbl);
  // Direction indicator above the strip — the profile/X-axis mirrors in RTL
  // (Hebrew), so spell out the flow: departure → destination with a centred
  // arrow, oriented to match the axis (arrow points the way it's flown).
  let refreshProfileDirection = function () {};
  (function () {
    const rtl = document.documentElement && document.documentElement.dir === 'rtl';
    const label = S.fpDirection || 'Direction';
    const dirRow = document.createElement('div');
    dirRow.className = 'fp-profile-dir';
    dirRow.dir = 'ltr';                 // fixed frame; place ends by axis side
    const lEnd = document.createElement('span');
    const arrow = document.createElement('span');
    arrow.className = 'fp-dir-arrow';
    const rEnd = document.createElement('span');
    arrow.textContent = rtl ? ('◄ ' + label) : (label + ' ►');
    dirRow.appendChild(lEnd); dirRow.appendChild(arrow); dirRow.appendChild(rEnd);
    profWrap.appendChild(dirRow);
    refreshProfileDirection = function () {
      const indexes = typeof legDirVisibleIndexes === 'function'
        ? legDirVisibleIndexes() : state.legs.map((_, i) => i);
      dirRow.hidden = indexes.length === 0;
      if (!indexes.length) return;
      const depIndex = indexes[0], destIndex = indexes[indexes.length - 1] + 1;
      const depName = wpLabel(depIndex);
      const destName = wpLabel(destIndex);
      // d=0 (departure) is on the left in LTR, on the right in RTL.
      lEnd.textContent = rtl ? destName : depName;
      rEnd.textContent = rtl ? depName : destName;
    };
    refreshProfileDirection();
  })();
  const profCanvas = document.createElement('canvas');
  profCanvas.className = 'fp-profile-canvas';
  profCanvas.width = 600; profCanvas.height = 104;
  profWrap.appendChild(profCanvas);
  box.appendChild(profWrap);
  drawProfileStripIfOpen = function () {
    if (!profCanvas.isConnected) return;
    refreshProfileDirection();
    const cssW = profCanvas.clientWidth || 600;
    profCanvas.width = cssW; profCanvas.height = 104;
    const cx = profCanvas.getContext('2d');
    cx.clearRect(0, 0, profCanvas.width, profCanvas.height);
    if (typeof drawVerticalProfile === 'function') drawVerticalProfile(cx, 0, 0, profCanvas.width, profCanvas.height);
  };
  // Show TOC/TOD markers on the map while the flight plan is open.
  window.showProfile = true;
  draw();

  // Active comm frequency per leg (read-only) — departure airfield primary +
  // comm-change notes, carried forward until the next change (see core.js
  // routeFreqSources/legActiveFreq). Recomputed in refresh() once the comm
  // catalog loads, so the first leg from an airfield shows its tower freq.
  let freqSources = typeof routeFreqSources === 'function' ? routeFreqSources() : [];
  const depIsAirfield = state.waypoints && state.waypoints[0] &&
    typeof isAirport === 'function' && isAirport(state.waypoints[0]);
  const freqActive = freqSources.length > 0 || depIsAirfield;
  const freqCells = [];        // forward leg index -> freq cell
  const rFreqCells = [];       // return rows -> { cell, ri }
  const legFreqText = i => (typeof legActiveFreq === 'function' ? legActiveFreq(i, freqSources) : '');

  // Flight-plan columns are tagged once so the selector, CSV export, print
  // view, and nav-log clone all read the same visibility state.
  // Phone-width layout: drives both the default column set and the short titles below.
  const fpNarrowLayout = typeof window !== 'undefined' && window.innerWidth < 700;
  const baseHeaders = (S.fpHeaders || []).slice(0, 13);
  // Displayed column titles, kept SEPARATE from `fpHeaders`. `fpHeaders` is the CSV
  // export contract — the header row anything downstream keys on — so it must not move
  // when a title is reworded. Anything missing here falls back to the export name.
  const dispHeaders = (S.fpHeadersDisplay || []).slice(0, 13);
  const fpColumns = [
    { key: 'seq', label: baseHeaders[0] || '#', display: dispHeaders[0] || '#' },
    { key: 'from', label: baseHeaders[1] || 'From', display: dispHeaders[1] || 'From' },
    { key: 'to', label: baseHeaders[2] || 'To', display: dispHeaders[2] || 'To' },
    { key: 'hdg', label: baseHeaders[3] || 'Hdg', display: dispHeaders[3] || 'Hdg' },
    { key: 'dist', label: baseHeaders[4] || 'Dist (NM)', display: dispHeaders[4] || 'Dist (NM)' },
    { key: 'speed', label: baseHeaders[5] || 'Speed (kt)', display: dispHeaders[5] || 'Speed (kt)' },
    { key: 'alt', label: baseHeaders[6] || 'Alt (ft)', display: dispHeaders[6] || 'Alt (ft)' },
    { key: 'time', label: baseHeaders[7] || 'Time', display: dispHeaders[7] || 'Time' },
    { key: 'fuel', label: baseHeaders[8] || 'Fuel (gal)', display: dispHeaders[8] || 'Fuel (gal)' },
    { key: 'cumTime', label: baseHeaders[9] || 'Cum. time', display: dispHeaders[9] || 'Cum. time' },
    { key: 'cumFuel', label: baseHeaders[10] || 'Cum. fuel', display: dispHeaders[10] || 'Cum. fuel' },
    // Clock time over the leg's To point: departure + cumulative time (#667). After the
    // cumulative pair, so the CSV's leading columns keep their names and their order.
    { key: 'eta', label: S.fpEta || 'ETA', display: S.fpEta || 'ETA' },
    // Shown as "Radial 1 / DME 1" now that VOR 2 has its own pair; the export names
    // (label -> data-csv) stay "Radial" / "DME" -- the CSV header is a contract.
    { key: 'radial', label: baseHeaders[11] || 'Radial', display: S.fpRadial1 || 'Radial 1', className: 'fp-vor-col' },
    { key: 'dme', label: baseHeaders[12] || 'DME', display: S.fpDme1 || 'DME 1', className: 'fp-vor-col' },
    // VOR2's pair: the second reference, explicit-only (no per-leg override, no fallback).
    // After VOR1's pair so the CSV's existing columns keep their names and their order.
    { key: 'radial2', label: S.fpRadial2 || 'Radial 2', display: S.fpRadial2 || 'Radial 2', className: 'fp-vor2-col' },
    { key: 'dme2', label: S.fpDme2 || 'DME 2', display: S.fpDme2 || 'DME 2', className: 'fp-vor2-col' },
  ];
  if (freqActive) fpColumns.push({ key: 'freq', label: S.fpFreq || 'Freq', className: 'fp-freq-col' });
  fpColumns.push({ key: 'delete', label: '', className: 'fp-del-col', control: true });
  // Phone widths get short display titles (the export names never change).
  if (fpNarrowLayout && S.fpHeadersNarrow) {
    for (const col of fpColumns) {
      const short = S.fpHeadersNarrow[col.key];
      if (short) col.display = short;
    }
  }
  const fpColumnMap = Object.fromEntries(fpColumns.map(col => [col.key, col]));
  const fpSelectableColumns = fpColumns.filter(col => !col.control);
  const fpSelectableKeys = new Set(fpSelectableColumns.map(col => col.key));
  const fpHiddenColumns = new Set();
  const fpColumnsKey = 'navaid.fpColumns';
  // Per-leg distance is a nav-log staple, so it is no longer hidden by default.
  // On a phone the table can only show ~4 columns before it scrolls sideways, and
  // Time/Fuel were the ones off-screen; there the default drops the columns a pilot
  // can rebuild from the row above (From, cumulative fuel) and the VOR pair, which
  // is blank until a VOR is picked. The Columns menu still overrides all of it.
  const fpDefaultHiddenColumns = fpNarrowLayout
    // ~315px of table on a phone fits five columns. These five answer "where am I
    // going, on what heading, at what altitude, and for how long"; everything else
    // (From, per-leg distance, speed, per-leg fuel, cumulatives, the VOR pair, freq)
    // is one tap away in the Columns menu, and the totals line above the table always
    // carries distance/ETE/fuel. The full table is 874px wide, so on a 375px phone the
    // columns you actually fly by started off-screen behind a sideways scroll.
    ? ['from', 'dist', 'speed', 'fuel', 'cumTime', 'eta', 'cumFuel', 'radial', 'dme', 'radial2', 'dme2', 'freq']
    : [];
  let savedFpColumns = fpDefaultHiddenColumns;
  try {
    const rawColumns = localStorage.getItem(fpColumnsKey);
    savedFpColumns = rawColumns === null ? fpDefaultHiddenColumns : JSON.parse(rawColumns);
  } catch (e) { /* ignore corrupt prefs */ }
  if (Array.isArray(savedFpColumns)) {
    savedFpColumns.forEach(key => { if (fpSelectableKeys.has(key)) fpHiddenColumns.add(key); });
  }
  if (fpHiddenColumns.size >= fpSelectableColumns.length) fpHiddenColumns.clear();
  const fpVisibleColumns = new Set(fpSelectableColumns
    .filter(col => !fpHiddenColumns.has(col.key))
    .map(col => col.key));
  const fpTotalLabels = [];
  function saveFpColumnPrefs() {
    const hidden = fpSelectableColumns
      .filter(col => !fpVisibleColumns.has(col.key))
      .map(col => col.key);
    try {
      localStorage.setItem(fpColumnsKey, JSON.stringify(hidden));
    } catch (e) { /* ignore storage errors */ }
  }
  function markFpColumn(el, key) {
    const col = fpColumnMap[key];
    if (!el || !col) return el;
    el.dataset.fpCol = key;
    el.classList.add('fp-col-' + key);
    if (col.className) col.className.split(/\s+/).forEach(cls => { if (cls) el.classList.add(cls); });
    return el;
  }
  function fpCell(key, cell) {
    return markFpColumn(cell, key);
  }
  function syncFpColumnVisibility() {
    for (const col of fpSelectableColumns) {
      const hidden = !fpVisibleColumns.has(col.key);
      box.querySelectorAll('[data-fp-col="' + col.key + '"]').forEach(el => {
        el.classList.toggle('fp-col-hidden', hidden);
      });
    }
    const leadKeys = ['seq', 'from', 'to', 'hdg'];
    const leadVisible = leadKeys.filter(key => fpVisibleColumns.has(key)).length;
    for (const label of fpTotalLabels) {
      label.colSpan = Math.max(1, leadVisible);
      label.classList.toggle('fp-col-hidden', leadVisible === 0);
    }
  }
  const colWrap = document.createElement('details');
  colWrap.className = 'fp-columns';
  const colSummary = document.createElement('summary');
  colSummary.textContent = S.fpColumns || 'Columns';
  colWrap.appendChild(colSummary);
  const colMenu = document.createElement('div');
  colMenu.className = 'fp-columns-menu';
  const colAll = document.createElement('button');
  colAll.type = 'button';
  colAll.className = 'fp-columns-all';
  colAll.textContent = S.fpColumnsAll || 'All columns';
  colMenu.appendChild(colAll);
  const colChecks = [];
  for (const col of fpSelectableColumns) {
    const lbl = document.createElement('label');
    lbl.className = 'fp-column-option';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = fpVisibleColumns.has(col.key);
    cb.dataset.fpCol = col.key;
    const text = document.createElement('span');
    text.textContent = col.label;
    lbl.append(cb, text);
    colMenu.appendChild(lbl);
    colChecks.push(cb);
    cb.onchange = () => {
      if (!cb.checked && fpVisibleColumns.size <= 1) {
        cb.checked = true;
        return;
      }
      if (cb.checked) fpVisibleColumns.add(col.key);
      else fpVisibleColumns.delete(col.key);
      saveFpColumnPrefs();
      syncFpColumnVisibility();
    };
  }
  colAll.onclick = () => {
    fpVisibleColumns.clear();
    fpSelectableColumns.forEach(col => fpVisibleColumns.add(col.key));
    colChecks.forEach(cb => { cb.checked = true; });
    saveFpColumnPrefs();
    syncFpColumnVisibility();
  };
  colWrap.appendChild(colMenu);
  // Columns, the departure popover and the last landing share one row.
  const fpTools = document.createElement('div');
  fpTools.className = 'fp-tools';
  fpTools.append(colWrap, whenWrap, lastLandingShort, destClosedEl, ceilingFindingEl);
  box.appendChild(fpTools);

  const scrollArea = document.createElement('div');
  scrollArea.className = 'fp-scroll';
  box.appendChild(scrollArea);

  const table = document.createElement('table');
  table.className = 'flight-table';
  const buildHeadRow = trEl => {
    fpColumns.forEach(col => {
      const th = document.createElement('th');
      // The unit on a line of its own under the name ("Cum. time" / "(mm:ss)"): header cells do
      // not wrap, and the units made the columns far wider than their numbers -- at 1280 px the
      // table overran the window by 320 px, Radial, DME, Freq and the row's delete past its edge.
      // The text is unchanged (the space stays), so anything reading it still reads the same.
      const headText = String(col.display || col.label || '');
      const unitM = /^(.+?) (\([^()]+\))$/.exec(headText);
      if (unitM) {
        const unit = document.createElement('span');
        unit.className = 'fp-th-unit';
        unit.textContent = unitM[2];
        th.append(unitM[1] + ' ', unit);
      } else {
        th.textContent = headText;
      }
      // The CSV header row is scraped from these cells, so carry the stable export
      // name explicitly. Without it, rewording a title silently rewrote the exported
      // file's header and broke anything keyed on the old name.
      th.dataset.csv = col.label || '';
      if (col.key === 'time' || col.key === 'cumTime') {
        th.title = S.fpTimeUnitsTitle || 'Elapsed time, mm:ss (not a clock time)';
      }
      if (col.key === 'eta') th.title = S.fpEtaTitle || '';
      trEl.appendChild(markFpColumn(th, col.key));
    });
  };
  const thead = document.createElement('thead');
  const trH = document.createElement('tr');
  buildHeadRow(trH);
  thead.appendChild(trH);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  // From / To cells are editable — each waypoint may appear in two rows,
  // so edits sync every input bound to the same waypoint.
  const wpInputs = {};                  // waypoint index -> [input elements]
  function nameCell(wpIdx) {
    const td = document.createElement('td');
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'plan-name';
    inp.setAttribute('aria-label', S.fpNameAria || 'Waypoint name');
    inp.maxLength = 10;
    // Show the locale-resolved label so the cell matches the map.
    normalizeWaypointSequenceName(state.waypoints[wpIdx]);
    inp.value = navName((state.waypoints[wpIdx].name || '').trim());
    inp.placeholder = waypointDisplayLabel(state.waypoints[wpIdx], wpIdx);
    inp.oninput = () => {
      const t = (inp.value || '').trim();
      const next = isSequenceWaypointName(t) ? '' : inp.value;
      state.waypoints[wpIdx].name = next;
      for (const o of wpInputs[wpIdx]) if (o !== inp) o.value = next;
      draw();
    };
    (wpInputs[wpIdx] || (wpInputs[wpIdx] = [])).push(inp);
    td.appendChild(inp);
    return td;
  }
  // Speed / Alt cells are editable number inputs. Commit on `change`
  // (blur / Enter), matching the inspector's number fields.
  function numCell(value, min, accessibleName, onCommit) {
    const td = document.createElement('td');
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.className = 'plan-num';
    inp.min = min;
    inp.setAttribute('aria-label', accessibleName);
    inp.value = altitudeInputValue(value);
    inp.onchange = () => onCommit(inp);
    td.appendChild(inp);
    return td;
  }
  const altInputs = [];                 // leg index -> altitude input
  const speedInputs = [];               // leg index -> speed input
  const distCells = [];                 // leg index -> distance cell
  const hdgCells = [];                  // leg index -> heading cell
  const timeCells = [];                 // leg index -> time cell
  const fuelCells = [];                 // leg index -> fuel (gal) cell
  const cumTimeCells = [];              // leg index -> cumulative time (H:M:S)
  const etaCells = [];                  // leg index -> clock time over the To point
  const cumFuelCells = [];            // leg index -> cumulative fuel (gal)
  const radialCells = [];              // leg index -> VOR radial cell (To wp)
  const radial2Cells = [];             // leg index -> VOR 2 radial value span
  const dme2Cells = [];                // leg index -> VOR 2 DME cell
  const dmeCells = [];                 // leg index -> VOR DME cell (To wp)
  const legRows = [];                  // leg index -> forward table row
  const seqCells = [];                 // leg index -> visible sequence number
  // Radial (magnetic) + DME of a waypoint from a reference VOR. Each pair -- VOR 1 on
  // leg.vorRef, VOR 2 on leg.vorRef2 -- has a per-leg override that wins over its global
  // reference. VOR 2 stays explicit-only: no nearest-station fallback behind either.
  const legVorSelects = [];             // { sel, leg, key } for every Radial / Radial 2 cell
  const globalVor = key => (key === 'vorRef2'
    ? (typeof activeVor2 === 'function' ? activeVor2() : null)
    : (typeof activeVor === 'function' ? activeVor() : null));
  const globalVorIdent = key => (key === 'vorRef2' ? vorRef2 : vorRef);
  function legVorObj(leg, key) {
    const k = key || 'vorRef';
    return (leg && leg[k] && typeof vorByIdent === 'function' ? vorByIdent(leg[k]) : null)
      || globalVor(k);
  }
  function anyVorActive(key) {
    const k = key || 'vorRef';
    return !!globalVor(k) ||
      state.legs.some((l, i) => l && l[k] &&
        (typeof legDirVisible !== 'function' || legDirVisible(i)));
  }
  function vorCells(wp, leg, key) {
    const v = legVorObj(leg, key);
    const empty = S.fpVorRadialEmpty || '—';
    if (!v || !wp) return [empty, empty];
    const rd = vorRadialDme(v, wp.lat, wp.lng);
    return rd ? ['R-' + rd.radial, rd.dme] : [empty, empty];
  }
  const vor2Cells = (wp, leg) => vorCells(wp, leg, 'vorRef2');
  // Retuning a leg's VOR carries forward, like a receiver that stays tuned: the legs after it
  // that were on the same station follow, up to the first leg tuned to something else (a later
  // retune holds). `step` is the table's flying order: +1 out, -1 on the return.
  function propagateLegVor(legIdx, value, step, key) {
    const k = key || 'vorRef';
    const legs = state.legs;
    if (!legs[legIdx]) return;
    const was = legs[legIdx][k] || null;
    for (let j = legIdx; j >= 0 && j < legs.length; j += step) {
      if (!legs[j]) break;
      if (j !== legIdx && (legs[j][k] || null) !== was) break;
      if (value) legs[j][k] = value; else delete legs[j][k];
    }
  }
  // A Radial cell carries a per-leg VOR picker (default = that pair's global reference) plus
  // the radial value; the DME cell stays plain text. Returns the value span for refresh().
  function radialCellWithPicker(legIdx, step, key) {
    const k = key || 'vorRef';
    const td = planCell('');
    td.classList.add(k === 'vorRef2' ? 'fp-vor2-col' : 'fp-vor-col');
    const sel = document.createElement('select');
    sel.className = k === 'vorRef2' ? 'fp-leg-vor2' : 'fp-leg-vor';
    sel.onchange = () => {
      propagateLegVor(legIdx, sanitizeVorRef(sel.value), step || 1, k);
      refresh();
      if (retRefresh) retRefresh();
      // A per-leg VOR is a route edit: it has to reach the working-route snapshot and
      // the map overlay, not just this modal.
      if (typeof draw === 'function') draw();
      if (typeof persist === 'function') persist();
    };
    const val = document.createElement('span');
    val.className = 'fp-radial-val';
    td.appendChild(sel);
    td.appendChild(val);
    legVorSelects.push({ sel, leg: legIdx, key: k });
    return { td, val };
  }
  // VOR 2's pair, with its own per-leg picker like VOR 1's. No leg index = a totals row.
  function vor2PlanCells(legIdx, step) {
    if (legIdx === undefined) {
      const r = planCell(''); r.classList.add('fp-vor2-col');
      const d = planCell(''); d.classList.add('fp-vor2-col');
      return { r, d, val: null };
    }
    const radial = radialCellWithPicker(legIdx, step, 'vorRef2');
    const d = planCell(''); d.classList.add('fp-vor2-col');
    return { r: radial.td, d, val: radial.val };
  }
  function fillLegVorSelects() {
    for (const { sel, leg, key } of legVorSelects) {
      sel.innerHTML = '';
      const def = document.createElement('option');
      def.value = '';
      const g = globalVorIdent(key);
      def.textContent = (g ? g : (S.vorRefNone || '—'));
      sel.appendChild(def);
      for (const v of (vors || [])) {
        const o = document.createElement('option');
        o.value = v.ident; o.textContent = v.ident;
        sel.appendChild(o);
      }
      sel.value = (state.legs[leg] && state.legs[leg][key]) || '';
    }
  }
  let totDistCell, totTimeCell, totFuelCell, totCumTimeCell, totCumFuelCell, totEtaCell;
  for (let i = 0; i < state.legs.length; i++) {
    const A = state.waypoints[i], B = state.waypoints[i + 1];
    const leg = state.legs[i];
    const { dist, brg } = geo(A, B);
    const tr = document.createElement('tr');
    const seqCell = planCell(String(i + 1));
    seqCells[i] = seqCell;
    tr.appendChild(fpCell('seq', seqCell));
    tr.appendChild(fpCell('from', nameCell(i)));
    tr.appendChild(fpCell('to', nameCell(i + 1)));
    const hdgCell = planCell(pad3(toMagnetic(brg)) + '°M');
    tr.appendChild(fpCell('hdg', hdgCell));
    const distCell = planCell(dist.toFixed(1));
    tr.appendChild(fpCell('dist', distCell));
    const speedCell = numCell(leg.flightSpeed, 1,
      (S.fpSpeedInput || 'Leg speed') + ' ' + (i + 1), inp => {
      // Re-read the leg at commit time. Undo and loading a route of the same length swap
      // in new leg objects without rebuilding this table, so the leg captured when the
      // plan opened is an orphan: the edit landed nowhere and the box snapped back.
      const leg = state.legs[i];
      if (!leg) return;
      const v = +inp.value;
      if (v > 0) {
        const oldVal = leg.flightSpeed;
        leg.flightSpeed = v;
        propagateAlt(i, 'flightSpeed', leg.flightSpeed, oldVal);
        draw();
        refresh();
        if (retRefresh) retRefresh();
        // Keep an open leg inspector in sync with the edit.
        refreshInspectorIfVisible();
      }
      else inp.value = leg.flightSpeed;   // invalid — restore the real value
    });
    speedInputs[i] = speedCell.querySelector('.plan-num');
    tr.appendChild(fpCell('speed', speedCell));
    const altCell = numCell(leg.inboundAltitude, -2000,
      (S.fpAltitudeInput || 'Leg altitude') + ' ' + (i + 1), inp => {
      const leg = state.legs[i];        // live leg, not the one captured at open (see Speed)
      if (!leg) return;
      const raw = inp.value.trim();
      const oldVal = leg.inboundAltitude;
      if (!raw) {
        leg.inboundAltitude = NaN;
      } else {
        const v = Number(raw);
        if (!Number.isFinite(v)) { inp.value = altitudeInputValue(leg.inboundAltitude); return; }
        leg.inboundAltitude = Math.round(v);
      }
      propagateAlt(i, 'inboundAltitude', leg.inboundAltitude, oldVal);
      draw();
      refresh();
      if (retRefresh) retRefresh();
      refreshInspectorIfVisible();
    });
    altInputs[i] = altCell.querySelector('.plan-num');
    altInputs[i].placeholder = legAltitudePlaceholder(leg, 'inboundAltitude');
    tr.appendChild(fpCell('alt', altCell));
    const timeCell = planCell('');
    timeCells[i] = timeCell;
    distCells[i] = distCell;
    hdgCells[i] = hdgCell;
    tr.appendChild(fpCell('time', timeCell));
    const fuelCell = planCell('');
    fuelCells[i] = fuelCell;
    tr.appendChild(fpCell('fuel', fuelCell));
    const cumTimeCell = planCell('');
    cumTimeCells[i] = cumTimeCell;
    tr.appendChild(fpCell('cumTime', cumTimeCell));
    const cumFuelCell = planCell('');
    cumFuelCells[i] = cumFuelCell;
    tr.appendChild(fpCell('cumFuel', cumFuelCell));
    const etaCell = planCell('');
    etaCell.dir = 'ltr';
    etaCells[i] = etaCell;
    tr.appendChild(fpCell('eta', etaCell));
    const radial = radialCellWithPicker(i);
    radialCells[i] = radial.val;
    tr.appendChild(fpCell('radial', radial.td));
    const dmeCell = planCell('');
    dmeCells[i] = dmeCell;
    dmeCell.classList.add('fp-vor-col');
    tr.appendChild(fpCell('dme', dmeCell));
    const v2c = vor2PlanCells(i, 1);
    radial2Cells[i] = v2c.val; dme2Cells[i] = v2c.d;
    tr.appendChild(fpCell('radial2', v2c.r));
    tr.appendChild(fpCell('dme2', v2c.d));
    if (freqActive) {
      const freqCell = planCell(legFreqText(i));
      freqCell.classList.add('fp-freq-col');
      freqCells[i] = freqCell;
      tr.appendChild(fpCell('freq', freqCell));
    }
    // Delete-leg button — drops this leg and one of its endpoint waypoints,
    // then reconnects the route. The first leg removes the departure (its
    // "From") so peeling legs off the front trims the start (A-B-C-D → B-C-D →
    // C-D); every other leg removes its "To", so the last leg removes the
    // destination. The refreshFlightPlan callback detects the leg-count change
    // and rebuilds the modal.
    (function (idx) {
      const delTd = document.createElement('td');
      delTd.className = 'fp-del';
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.textContent = S.fpDel || '✕';
      delBtn.title = S.fpDelTitle || 'Delete leg';
      delBtn.onclick = function () {
        if (state.waypoints.length < 2) return;
        // Same report-point re-anchoring deleteWaypoint does — this raw splice
        // renumbers legs too, so without it syncLegs' index prune deletes markers
        // whose segment still exists.
        const rpGeo = (typeof captureReportPointGeo === 'function') ? captureReportPointGeo() : [];
        state.waypoints.splice(idx === 0 ? 0 : idx + 1, 1);
        state.legs.splice(idx, 1);
        if (typeof reanchorReportPoints === 'function') reanchorReportPoints(rpGeo);
        syncLegs();
        // Drop the deleted waypoint's now-orphaned comm-change callout (this raw
        // splice bypasses deleteWaypoint's note cleanup; the index semantics
        // differ so we can't call it directly).
        if (typeof pruneStaleCommChangeNotes === 'function') pruneStaleCommChangeNotes();
        state.selected = null;
        showInspector();
        draw();
        if (refreshFlightPlan) refreshFlightPlan();
      };
      delTd.appendChild(delBtn);
      tr.appendChild(fpCell('delete', delTd));
    })(i);
    legRows[i] = tr;
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  // Narrow screens: the table is ~2.6x the viewport width, so Dist / Time / Fuel and
  // the Total row are all scrolled off and a phone shows only names + heading. Put the
  // figures that matter in one line above it. Inserted once the scroll area is in the
  // DOM (below) — inserting here threw, because the table is not in `box` yet.
  const mobileSummary = document.createElement('div');
  mobileSummary.id = 'fp-mobile-summary';

  // The go/no-go fuel block (issue #668): trip burn + reserve + any alternate, their sum against
  // the tanks, the fuel left and how long the tanks last. A popover in the tools row (like Columns
  // and the departure time) so it never steals the leg table's height; its button carries the
  // verdict (remaining, or a red over-tank warning) so the pilot sees go/no-go without opening it.
  // Built once; refresh() fills it, and the whole control hides when there is no aircraft (then
  // every figure would be a guess). Alternate fuel is the one editable figure here, kept with the
  // filing profile (navaid.fpl.altGal, Drive-synced).
  const fuelSummary = document.createElement('details');
  fuelSummary.id = 'fp-fuel-summary';
  fuelSummary.className = 'fp-fuel';
  const fsBtn = document.createElement('summary');
  const fsBtnLabel = document.createElement('span');
  fsBtnLabel.className = 'fp-fuel-btn-label';
  fsBtnLabel.textContent = S.fpFuelCheck || 'Fuel check';
  const fsBadge = document.createElement('span');
  fsBadge.className = 'fp-fuel-badge';
  fsBadge.dir = 'ltr';
  fsBtn.append(fsBtnLabel, fsBadge);
  fuelSummary.appendChild(fsBtn);
  const fsMenu = document.createElement('div');
  fsMenu.className = 'fp-fuel-menu';
  const fsGrid = document.createElement('div');
  fsGrid.className = 'fp-fuel-grid';
  // One label/value row; `key` tags it so refresh() and the CSV can find it.
  const fuelRow = (key, cls) => {
    const row = document.createElement('div');
    row.className = 'fp-fuel-row' + (cls ? ' ' + cls : '');
    row.dataset.k = key;
    const k = document.createElement('span');
    k.className = 'fp-fuel-k';
    const v = document.createElement('span');
    v.className = 'fp-fuel-v';
    v.dir = 'ltr';
    row.appendChild(k); row.appendChild(v);
    fsGrid.appendChild(row);
    return { row, k, v };
  };
  const fsTrip = fuelRow('trip');
  const fsReserve = fuelRow('reserve');
  // Alternate: an optional gallons input, not a computed figure.
  const fsAltRow = document.createElement('div');
  fsAltRow.className = 'fp-fuel-row fp-fuel-alt-row';
  fsAltRow.dataset.k = 'alt';
  const fsAltLabel = document.createElement('span');
  fsAltLabel.className = 'fp-fuel-k';
  fsAltLabel.textContent = S.fpFuelAltLabel || 'Alternate (gal)';
  const fsAltInput = document.createElement('input');
  fsAltInput.type = 'number';
  fsAltInput.id = 'fp-fuel-alt';
  fsAltInput.min = '0'; fsAltInput.max = '200'; fsAltInput.step = '0.5';
  fsAltInput.inputMode = 'decimal';
  fsAltInput.className = 'fp-fuel-alt-input';
  fsAltInput.dir = 'ltr';
  fsAltInput.setAttribute('aria-label', S.fpFuelAltLabel || 'Alternate (gal)');
  try { fsAltInput.value = (localStorage.getItem(FPL_PROFILE_PREFIX + 'altGal') || '').trim(); } catch (e) { /* storage off */ }
  fsAltRow.appendChild(fsAltLabel); fsAltRow.appendChild(fsAltInput);
  fsGrid.appendChild(fsAltRow);
  // A full-width rule between the parts and their sum (the rows are grid `display:contents`, so the
  // separator cannot live as a row border -- it spans both columns as its own grid child).
  const fsDiv = document.createElement('div');
  fsDiv.className = 'fp-fuel-div';
  fsGrid.appendChild(fsDiv);
  const fsRequired = fuelRow('required', 'fp-fuel-required');
  const fsRemaining = fuelRow('remaining', 'fp-fuel-remaining');
  const fsEndurance = fuelRow('endurance');
  const fsWarn = document.createElement('div');
  fsWarn.className = 'fp-fuel-warn';
  // Announce an over-tank finding (or the missing-usable hint) without stealing focus mid-edit.
  fsWarn.setAttribute('aria-live', 'polite');
  fsWarn.hidden = true;
  fsMenu.appendChild(fsGrid);
  fsMenu.appendChild(fsWarn);
  fuelSummary.appendChild(fsMenu);
  // The pilot's documents against the departure date (Settings -> Pilot, app/pilot.js): a
  // go/no-go button beside Fuel check, in the same popover style. "Pilot ✓" when every dated
  // item is valid on that day, "⚠ Pilot" (amber soon, red expired) otherwise; the popover lists
  // them and opens Pilot. Hidden when no date is filled in -- nothing to check, nothing to say.
  const pilotCheck = document.createElement('details');
  pilotCheck.id = 'fp-pilot-check';
  pilotCheck.className = 'fp-fuel fp-pilot';
  pilotCheck.hidden = true;
  const pcBtn = document.createElement('summary');
  pcBtn.title = S.pilotInfoCheckTitle || '';
  pilotCheck.appendChild(pcBtn);
  const pcMenu = document.createElement('div');
  pcMenu.className = 'fp-fuel-menu fp-pilot-menu';
  pilotCheck.appendChild(pcMenu);
  function fillPilotCheck() {
    if (typeof window.pilotDocStatus !== 'function') { pilotCheck.hidden = true; return; }
    const etd = typeof etdRead === 'function' ? etdRead() : null;
    const on = etd && etd.date ? etd.date : null;
    const st = window.pilotDocStatus(on);
    if (!st.length) { pilotCheck.hidden = true; return; }
    pilotCheck.hidden = false;
    const expired = st.some(x => x.state === 'expired');
    const soon = !expired && st.some(x => x.state === 'soon');
    pilotCheck.classList.toggle('fp-pilot-expired', expired);
    pilotCheck.classList.toggle('fp-pilot-soon', soon);
    pcBtn.textContent = (expired || soon ? '\u26a0 ' : '') + (S.pilotInfoCheck || 'Pilot') + (expired || soon ? '' : ' \u2713');
    pcMenu.textContent = '';
    if (on) {
      const head = document.createElement('div');
      head.className = 'fp-pilot-on';
      const [y, mo, d] = on.split('-').map(Number);
      const ds = typeof fmtDateParts === 'function' ? fmtDateParts(y, mo, d) : on;
      head.textContent = S.pilotInfoCheckAgainst ? S.pilotInfoCheckAgainst(ds) : 'As of the departure date, ' + ds;
      pcMenu.appendChild(head);
    }
    for (const x of st) {
      const r = document.createElement('div');
      r.className = 'fp-pilot-row fp-pilot-' + x.state;
      r.textContent = (x.state === 'ok' ? '\u2713 ' : '\u26a0 ') + (typeof window.pilotItemText === 'function' ? window.pilotItemText(x) : x.label);
      pcMenu.appendChild(r);
    }
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'fp-pilot-open';
    open.textContent = S.pilotInfoCheckOpen || 'Edit pilot details';
    open.onclick = () => { pilotCheck.open = false; if (typeof window.openPilotSettings === 'function') window.openPilotSettings(); };
    pcMenu.appendChild(open);
  }
  const onPilotChanged = () => {
    if (!pilotCheck.isConnected) { window.removeEventListener('navaid:pilot-changed', onPilotChanged); return; }
    fillPilotCheck();
  };
  window.addEventListener('navaid:pilot-changed', onPilotChanged);
  // A gallons figure for the block: one decimal, with the unit as its own isolated run so RTL
  // keeps "12.3 gal" in order. Blank renders as an em dash.
  const fuelGal = n => (n == null || !Number.isFinite(n)) ? '—' : n.toFixed(1) + ' gal';
  const fuelHM = m => Math.floor(m / 60) + ':' + String(Math.round(m % 60)).padStart(2, '0');
  // Fill the block from the trip burn (tf, taxi already in it) and the aircraft. Hidden with no
  // aircraft; the over-tank warning and Remaining need usable fuel to be set too.
  function fillFuelSummary(tripGal, ac) {
    const gph = ac && Number(ac.gph) > 0 ? Number(ac.gph) : 0;
    if (!ac || !(gph > 0) || !(tripGal > 0)) { fuelSummary.hidden = true; return; }
    fuelSummary.hidden = false;
    const reserveMin = Number.isFinite(Number(ac.reserveMin)) && ac.reserveMin !== '' && ac.reserveMin != null
      ? Number(ac.reserveMin) : (typeof tune === 'function' ? tune('defaultReserveMin') : 45);
    const reserveGal = gph * reserveMin / 60;
    let altGal = parseFloat(fsAltInput.value);
    if (!(altGal > 0)) altGal = 0;
    const required = tripGal + reserveGal + altGal;
    const usable = Number(ac.usableGal) > 0 ? Number(ac.usableGal) : null;
    fsTrip.k.textContent = S.fpFuelTrip || 'Trip';
    fsTrip.v.textContent = fuelGal(tripGal);
    fsReserve.k.textContent = typeof S.fpFuelReserveMin === 'function'
      ? S.fpFuelReserveMin(reserveMin) : (S.fpFuelReserve || 'Reserve');
    fsReserve.v.textContent = fuelGal(reserveGal);
    fsAltRow.hidden = false;
    fsRequired.k.textContent = S.fpFuelRequired || 'Total required';
    fsRequired.v.textContent = fuelGal(required);
    fsRemaining.k.textContent = S.fpFuelRemaining || 'Remaining';
    fsRemaining.v.textContent = usable != null ? fuelGal(usable - required) : '—';
    const over = usable != null && required > usable + 1e-6;
    fsRemaining.row.classList.toggle('fp-fuel-short', over);
    fsEndurance.k.textContent = S.fpFuelEndurance || 'Endurance';
    fsEndurance.v.textContent = usable != null ? fuelHM(usable / gph * 60) : '—';
    if (over) {
      fsWarn.hidden = false;
      fsWarn.classList.remove('fp-fuel-note');   // red warning, not the muted hint
      fsWarn.textContent = typeof S.fpFuelOver === 'function' ? S.fpFuelOver((required - usable).toFixed(1)) : 'Over tanks';
    } else if (usable == null) {
      fsWarn.hidden = false;
      fsWarn.classList.add('fp-fuel-note');
      fsWarn.textContent = S.fpFuelNoUsable || '';
    } else {
      fsWarn.hidden = true;
      fsWarn.classList.remove('fp-fuel-note');
    }
    // The verdict on the closed button: the fuel left, with a warning sign (not colour alone) and
    // a red button when the route is over the tanks, so go/no-go reads without opening the popover.
    fuelSummary.classList.toggle('fp-fuel-over', over);
    fsBadge.textContent = usable == null ? '—' : (over ? '⚠ ' : '') + fuelGal(usable - required);
  }
  fsAltInput.addEventListener('input', () => {
    try { localStorage.setItem(FPL_PROFILE_PREFIX + 'altGal', fsAltInput.value.trim()); } catch (e) { /* storage off */ }
    fillFuelSummary(window.__fpTripGal || 0, aircraft);
  });

  const tfoot = document.createElement('tfoot');
  const trF = document.createElement('tr');
  const tdLabel = document.createElement('td');
  tdLabel.colSpan = 4;
  tdLabel.className = 'fp-total-label';
  tdLabel.textContent = S.fpTotal;
  fpTotalLabels.push(tdLabel);
  trF.appendChild(tdLabel);
  totDistCell = fpCell('dist', planCell(''));
  trF.appendChild(totDistCell);
  trF.appendChild(fpCell('speed', planCell('')));        // Speed column
  trF.appendChild(fpCell('alt', planCell('')));          // Alt column
  totTimeCell = planCell('');
  trF.appendChild(fpCell('time', totTimeCell));
  totFuelCell = planCell('');
  trF.appendChild(fpCell('fuel', totFuelCell));
  totCumTimeCell = planCell('');
  trF.appendChild(fpCell('cumTime', totCumTimeCell));
  totCumFuelCell = planCell('');
  trF.appendChild(fpCell('cumFuel', totCumFuelCell));
  totEtaCell = planCell('');
  totEtaCell.dir = 'ltr';
  trF.appendChild(fpCell('eta', totEtaCell));
  const totRadial = planCell(''); totRadial.classList.add('fp-vor-col'); trF.appendChild(fpCell('radial', totRadial));
  const totDme = planCell(''); totDme.classList.add('fp-vor-col'); trF.appendChild(fpCell('dme', totDme));
  { const t2 = vor2PlanCells(); trF.appendChild(fpCell('radial2', t2.r)); trF.appendChild(fpCell('dme2', t2.d)); }
  if (freqActive) { const tf2 = planCell(''); tf2.classList.add('fp-freq-col'); trF.appendChild(fpCell('freq', tf2)); }
  trF.appendChild(fpCell('delete', planCell('')));        // Delete column (empty)
  tfoot.appendChild(trF);
  table.appendChild(tfoot);

  // The departure's UTC, and the destination's last landing (its published hours): said for an
  // arrival near sunset or after (lastLandingRelevant), and without a departure time for the
  // plan's date -- at midday it is not relevant.
  // A clock in a label that must not change width when Times in UTC adds its Z: in local time an
  // invisible Z holds the room, so the switch changes the text and nothing around it moves.
  function setClockText(el, prefix, text, zulu) {
    // One inline run: the button is a flex row with a gap, and a loose hidden Z became a flex
    // item of its own, gap and all.
    const run = document.createElement('span');
    run.className = 'fp-clock-run';
    run.textContent = prefix + text;
    const m = !zulu ? /\d\d:\d\d/.exec(run.textContent) : null;
    if (m) {
      const ghost = document.createElement('span');
      ghost.className = 'fp-z-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      ghost.textContent = 'Z';
      const rest = run.firstChild.splitText(m.index + 5);    // right after the clock
      run.insertBefore(ghost, rest);
    }
    el.replaceChildren(run);
  }
  // The published-hours finding of the last refresh, for Submit to ask about ('' when none).
  let hoursProblem = '';
  // Weather ceiling finding: a route airfield whose cloud ceiling may be below CVFR minima at the
  // time it is reached -- the departure at the ETD, the destination at the arrival. Amber, kept
  // apart from the red "outside its hours" finding. The verdict and its wording live in the
  // deferred ceiling layer (fplFindingText); here we only pick the waypoints and set the element.
  // The store is that layer's; with the layer off it is filled once on demand.
  let ceilingFetchKicked = false;
  function updateCeilingFinding(dep, arrival, firstVisible, lastVisible) {
    const ac = window.NavAid && window.NavAid.afCeiling;
    if (!ac || !ac.fplFindingText || typeof airfieldAtWaypoint !== 'function') { ceilingFindingEl.textContent = ''; return; }
    const entry = (idx, whenMs) => {
      const wp = state.waypoints[idx];
      const af = wp ? airfieldAtWaypoint(wp) : null;
      return af ? { label: wpLabel(idx), af, whenMs } : null;
    };
    const depIdx = Number.isInteger(firstVisible) ? firstVisible : 0;
    const destIdx = lastVisible >= 0 ? lastVisible + 1 : state.waypoints.length - 1;
    const entries = [entry(depIdx, dep ? +dep : Date.now()), entry(destIdx, arrival ? +arrival : null)].filter(Boolean);
    ceilingFindingEl.textContent = ac.fplFindingText(entries);
    // Layer never switched on this session: fetch once (every field, one request); the redraw it
    // triggers re-runs this with the data in.
    if (!ac._store() && !ceilingFetchKicked) {
      ceilingFetchKicked = true;
      Promise.resolve(ac.enable()).catch(() => { /* leave the finding blank */ });
    }
  }

  function refreshWhen(etd, dep, zulu, lastVisible, arrival, firstVisible) {
    updateCeilingFinding(dep, arrival, firstVisible, lastVisible);
    // The filing dialog may have set the departure under the open panel.
    if (etd && document.activeElement !== etdDate && !etdPicker.el.contains(document.activeElement)) {
      showEtd(etd, zulu);
    }
    // Beside the fields, the other clock: UTC while typing local, local while typing UTC.
    etdUtc.textContent = dep ? (zulu ? (S.fpLocalShort ? S.fpLocalShort(etaClock(dep, false)) : etaClock(dep, false) + ' LT')
      : etaClock(dep, true)) : '';   // the Z says UTC; an '=' flipped sides in Hebrew
    etdLbl.textContent = zulu ? (S.fpEtdTimeUtc || 'Departure time (UTC)') : (S.fpEtd || 'Departure (ETD)');
    etdPicker.el.setAttribute('aria-label', zulu ? (S.fpEtdTimeUtc || 'Departure time (UTC)')
      : (S.fpEtdTime || 'Departure time (local)'));
    setClockText(whenSummary, (S.fpEtdShort || 'ETD') + ' ', dep ? etaClock(dep, zulu) : '--:--', zulu);
    totEtaCell.textContent = arrival ? etaClock(arrival, zulu) : '--';
    const destIdx = lastVisible >= 0 ? lastVisible + 1 : state.waypoints.length - 1;
    const dest = state.waypoints[destIdx];
    const date = etd ? etd.date : etdDate.value;
    // Two findings: outside the field's published hours is a plan that does not work (red);
    // an arrival close to its last landing (lastLandingMarginMin) is a caution (amber).
    const hrs = arrival && typeof fieldHoursAt === 'function' ? fieldHoursAt(dest, arrival) : null;
    // Closed by a NOTAM comes before the published hours: it holds inside them too.
    const FC = window.NavAid && NavAid.fieldClosed;
    const shut = FC && FC.atWaypoint(dest, arrival);
    const closed = !!shut || !!(hrs && hrs.state === 'closed');
    const dayRef = arrival || (/^\d{4}-\d\d-\d\d$/.test(date || '') ? new Date(date + 'T12:00') : null);
    const landing = dest && dayRef && typeof lastLandingAt === 'function' ? lastLandingAt(dest, dayRef) : null;
    const margin = typeof tune === 'function' ? Number(tune('lastLandingMarginMin')) : 15;
    const late = !!(landing && arrival && !closed
      && arrival.getTime() > landing.at.getTime() - (Number.isFinite(margin) ? margin : 15) * 60000);
    const landingClock = landing ? (landing.approx ? '~' : '') + etaClock(landing.at, zulu) : '';
    const name = wpLabel(destIdx);
    totEtaCell.classList.toggle('fp-eta-late', late);
    totEtaCell.classList.toggle('fp-eta-closed', closed);
    totEtaCell.title = shut ? S.fpNotamShut(name, shut.n.id, true) : closed && S.fpEtaClosedTitle ? S.fpEtaClosedTitle(name)
      : (late && S.fpEtaLateTitle ? S.fpEtaLateTitle(landingClock) : '');
    // The departure field at the departure time too (Herzliya, for one, shuts to fixed wing
    // 14:00-16:00).
    const depIdx = Number.isInteger(firstVisible) ? firstVisible : 0;
    const depHrs = dep && typeof fieldHoursAt === 'function' ? fieldHoursAt(state.waypoints[depIdx], dep) : null;
    const depShut = FC && FC.atWaypoint(state.waypoints[depIdx], dep);
    const depClosed = !!depShut || !!(depHrs && depHrs.state === 'closed');
    const depName = wpLabel(depIdx);
    hoursProblem = (depClosed || closed) ? [
      depShut ? S.fpNotamShut(depName, depShut.n.id, false) : depClosed ? (S.fpDepClosed ? S.fpDepClosed(depName, depHrs.opens || '') : depName + ' is outside its published hours at the departure') : '',
      shut ? S.fpNotamShut(name, shut.n.id, true) : closed ? (S.fpDestClosed ? S.fpDestClosed(name, hrs.opens || '') : name + ' is outside its published hours at the arrival') : '',
    ].filter(Boolean).join(' \u00b7 ') : '';
    // One place per finding: this line, beside the departure, always in view. Red when a field
    // is shut (the plan does not work); otherwise amber for an arrival close to the last
    // landing. The popover below gives the times only, and the last leg's ETA carries the same
    // mark as the total row.
    const lateOnly = late && !depClosed;
    destClosedEl.classList.toggle('fp-finding-late', lateOnly);
    destClosedEl.textContent = lateOnly
      ? (S.fpLateFinding ? S.fpLateFinding(name, landingClock) : 'Arrival close to the last landing at ' + name + ' (' + landingClock + ')')
      : hoursProblem;
    if (lastVisible >= 0 && etaCells[lastVisible]) {
      const last = etaCells[lastVisible];
      last.classList.toggle('fp-eta-closed', closed);
      last.classList.toggle('fp-eta-late', late);
      if (closed || late) last.title = totEtaCell.title;
    }
    // Said only when relevant: an arrival near sunset or after, or no departure time yet (the
    // plan's date: asked "I don't see the last landing time; dest is LLHZ").
    const show = !!landing && (!arrival || (typeof lastLandingRelevant === 'function' && lastLandingRelevant(dest, arrival)));
    if (!show) { lastLandingEl.textContent = ''; lastLandingShort.textContent = ''; lastLandingShort.title = ''; return; }
    const lt = etaClock(landing.at, zulu);
    lastLandingEl.textContent = (arrival && S.fpArrival ? S.fpArrival(etaClock(arrival, zulu)) + ' \u00b7 ' : '') +
      (S.fpFieldLastLanding ? S.fpFieldLastLanding(name, lt, landing.approx) : 'Last landing at ' + name + ': ' + lt);
    const short = S.fpFieldLastLandingShort ? S.fpFieldLastLandingShort(lt, landing.approx) : 'Last landing ' + lt;
    // Room for the Z kept in local time too (setClockText): the UTC switch moves nothing.
    setClockText(lastLandingShort, '', short, zulu);
    lastLandingShort.classList.toggle('fp-last-landing-late', late);
    lastLandingShort.title = lastLandingEl.textContent;
  }

  function refresh() {
    // Hide the Radial / DME columns when neither a global reference VOR nor
    // any per-leg override is set.
    fillLegVorSelects();
    table.classList.toggle('no-vor', !anyVorActive());
    table.classList.toggle('vor2-off', !anyVorActive('vorRef2'));
    let td = 0, th = 0, tf = 0;
    const ac = aircraft;
    const visibleIndexes = typeof legDirVisibleIndexes === 'function'
      ? legDirVisibleIndexes() : state.legs.map((_, i) => i);
    const firstVisible = visibleIndexes.length ? visibleIndexes[0] : 0;
    const taxiFuel = ac && ac.taxiGal && isAirport(state.waypoints[firstVisible]) ? ac.taxiGal : 0;
    if (taxiFuel) tf = taxiFuel;
    // Per-leg time/fuel accounting for climb and descent; falls back to
    // flat cruise per leg when the profile engine is unavailable.
    const prof = typeof routeProfile === 'function' ? routeProfile(ac) : null;
    if (typeof drawProfileStripIfOpen === 'function') drawProfileStripIfOpen();
    let visibleSeq = 0;
    const etd = typeof etdRead === 'function' ? etdRead() : null;
    const dep = etd && typeof etdInstant === 'function' ? etdInstant(etd) : null;
    const zulu = typeof etaZulu === 'function' && etaZulu();
    let lastVisible = -1, arrival = null, clockH = 0;
    // A clock reset (a landing on the way): the cumulative column restarts at zero there, and
    // the ETAs stop -- the time on the ground is not planned, so a clock time past it is a guess.
    const fpResets = new Set((typeof routeTimerResets === 'function') ? routeTimerResets() : []);
    let cumH = 0, pastReset = false;
    for (let i = 0; i < state.legs.length; i++) {
      const visible = typeof legDirVisible !== 'function' || legDirVisible(i);
      if (legRows[i]) legRows[i].hidden = !visible;
      if (!visible) continue;
      visibleSeq++;
      if (seqCells[i]) seqCells[i].textContent = String(visibleSeq);
      const A = state.waypoints[i], B = state.waypoints[i + 1];
      if (!A || !B) continue;
      const { dist, brg } = geo(A, B);
      distCells[i].textContent = dist.toFixed(1);
      hdgCells[i].textContent = pad3(toMagnetic(brg)) + '°M';
      if (radialCells[i]) {
        const rc = vorCells(A, state.legs[i]); // radial/DME to the leg's start
        radialCells[i].textContent = rc[0];
        dmeCells[i].textContent = rc[1];
      }
      if (radial2Cells[i]) {
        const rc2 = vor2Cells(A, state.legs[i]);
        radial2Cells[i].textContent = rc2[0];
        dme2Cells[i].textContent = rc2[1];
      }
      const dur = prof && prof.legs[i] ? prof.legs[i].timeH
        : (state.legs[i].flightSpeed > 0 ? dist / state.legs[i].flightSpeed : 0);
      // A leg inside the departure field's CTR is flown on the field's procedure, not on
      // the route's clock (see ctr-boundaries.json): it shows no time and contributes
      // none -- to the leg column, the cumulative column or the totals. Distance and fuel
      // are still real and still counted; only the clock starts at the boundary.
      const preClock = typeof legInsideCtr === 'function' && legInsideCtr(i);
      td += dist;
      if (!preClock) th += dur;
      if (fpResets.has(i)) { cumH = 0; pastReset = true; }
      if (!preClock) cumH += dur;
      timeCells[i].textContent = preClock ? '---' : (dur > 0 ? toHMS(dur) : '--');
      if (ac) {
        const fuel = prof && prof.legs[i] ? prof.legs[i].fuel : dur * ac.gph;
        tf += fuel;
        const mark = i === firstVisible && taxiFuel;
        fuelCells[i].textContent = (mark ? fuel + taxiFuel : fuel).toFixed(1) + (mark ? ' *' : '');
        fuelCells[i].title = mark ? S.fpTaxiTip(taxiFuel) : '';
      } else {
        fuelCells[i].textContent = '--';
        fuelCells[i].title = '';
      }
      cumTimeCells[i].textContent = preClock ? '---' : (cumH > 0 ? toHMS(cumH) : '--');
      lastVisible = i;
      // A clock time counts every leg from take-off, the ones inside the departure CTR too:
      // the cumulative column starts at the boundary by design, and an ETA (and the night
      // and opening-hours checks on it) that skipped those minutes came out early.
      clockH += dur;
      const eta = (dep && !pastReset) ? new Date(dep.getTime() + clockH * 3600000) : null;
      etaCells[i].textContent = eta ? etaClock(eta, zulu) : '--';
      etaCells[i].classList.remove('fp-eta-late', 'fp-eta-closed');
      etaCells[i].title = pastReset
        ? (S.fpEtaAfterResetTitle || 'No ETA after a clock reset: the time on the ground there is not planned') : '';
      if (eta) arrival = eta;
      else if (pastReset) arrival = null;
      cumFuelCells[i].textContent = ac ? tf.toFixed(1) : '--';
      cumFuelCells[i].title = '';
      if (speedInputs[i] && document.activeElement !== speedInputs[i])
        speedInputs[i].value = state.legs[i].flightSpeed;
      if (altInputs[i] && document.activeElement !== altInputs[i])
        altInputs[i].value = altitudeInputValue(state.legs[i].inboundAltitude);
    }
    for (const wpIdx in wpInputs) {
      const wp = state.waypoints[wpIdx];
      if (!wp) continue;
      const beforeRaw = wp.name;
      normalizeWaypointSequenceName(wp);
      const clearedSeq = beforeRaw !== wp.name;
      const localized = navName((wp.name || '').trim());
      for (const inp of wpInputs[wpIdx]) {
        if (clearedSeq || document.activeElement !== inp) inp.value = localized;
      }
    }
    totDistCell.textContent = td.toFixed(1);
    totTimeCell.textContent = th > 0 ? toHMS(th) : '--';
    totFuelCell.textContent = ac ? tf.toFixed(1) : '--';
    totCumTimeCell.textContent = totTimeCell.textContent;
    totCumFuelCell.textContent = totFuelCell.textContent;
    // The go/no-go fuel block, from the same trip total shown above (taxi already in `tf`).
    window.__fpTripGal = ac ? tf : 0;
    fillFuelSummary(ac ? tf : 0, ac);
    fillPilotCheck();
    refreshWhen(etd, dep, zulu, lastVisible, arrival, firstVisible);
    // Keep the narrow-screen summary in step with the table it summarises.
    if (mobileSummary) {
      mobileSummary.textContent = (typeof S.fpMobileSummary === 'function')
        ? S.fpMobileSummary(visibleIndexes.length, td.toFixed(1),
            th > 0 ? toHMS(th) : '--', ac ? tf.toFixed(1) : '--')
          // The arrival clock, where the ETA column starts hidden.
          + (arrival && S.fpArrival ? ' \u00b7 ' + S.fpArrival(etaClock(arrival, zulu)) : '')
        : '';
    }
    if (freqActive) {
      freqSources = typeof routeFreqSources === 'function' ? routeFreqSources() : freqSources;
      for (let i = 0; i < freqCells.length; i++) {
        if (freqCells[i]) freqCells[i].textContent = legFreqText(i);
      }
    }
  }
  refresh();
  scrollArea.appendChild(table);
  // Above the horizontally-scrolling table, inside the same parent.
  if (scrollArea.parentElement) scrollArea.parentElement.insertBefore(mobileSummary, scrollArea);

  // --- return-route table (when showReturn is on) --------------------
  let retRefresh = null;
  if (window.showReturn) {
    const sub = document.createElement('div');
    sub.className = 'flight-plan-sub';
    sub.textContent = S.fpReturn;
    scrollArea.appendChild(sub);

    const rtable = document.createElement('table');
    rtable.className = 'flight-table';
    const rthead = document.createElement('thead');
    const rtrH = document.createElement('tr');
    buildHeadRow(rtrH);
    rthead.appendChild(rtrH);
    rtable.appendChild(rthead);

    const rtbody = document.createElement('tbody');
    const rAltInputs = [];
    const rSpeedInputs = [];
    const rDistCells = [];
    const rHdgCells = [];
    const rTimeCells = [];
    const rFuelCells = [];
    const rCumTimeCells = [];
    const rCumFuelCells = [];
    const rRadialCells = [];
    const rDmeCells = [];
    const rRadial2Cells = [];
    const rDme2Cells = [];
    let rTotDistCell, rTotTimeCell, rTotFuelCell, rTotCumTimeCell, rTotCumFuelCell;

    for (let i = 0; i < state.legs.length; i++) {
      const ri = state.legs.length - 1 - i;   // reverse leg order — flyable from destination
      const leg = state.legs[ri];
      const A = state.waypoints[ri + 1], B = state.waypoints[ri];
      const { dist, brg } = geo(A, B);
      const tr = document.createElement('tr');
      tr.appendChild(fpCell('seq', planCell(String(i + 1))));
      tr.appendChild(fpCell('from', nameCell(ri + 1)));
      tr.appendChild(fpCell('to', nameCell(ri)));
      const hdgCell = planCell(pad3(toMagnetic(brg)) + '°M');
      tr.appendChild(fpCell('hdg', hdgCell));
      const distCell = planCell(dist.toFixed(1));
      tr.appendChild(fpCell('dist', distCell));
      const speedCell = numCell(leg.outboundSpeed, 1,
        (S.fpSpeedInput || 'Leg speed') + ' ' + (i + 1), inp => {
        const leg = state.legs[ri];     // live leg, not the one captured at open (see above)
        if (!leg) return;
        const v = +inp.value;
        if (v > 0) {
          const oldVal = leg.outboundSpeed;
          leg.outboundSpeed = v;
          propagateAlt(ri, 'outboundSpeed', leg.outboundSpeed, oldVal);
          draw();
          refresh();
          retRefresh();
          refreshInspectorIfVisible();
        }
        else inp.value = leg.outboundSpeed;
      });
      rSpeedInputs[i] = speedCell.querySelector('.plan-num');
      tr.appendChild(fpCell('speed', speedCell));
      const altCell = numCell(leg.outboundAltitude, -2000,
        (S.fpAltitudeInput || 'Leg altitude') + ' ' + (i + 1), inp => {
        const leg = state.legs[ri];     // live leg, not the one captured at open
        if (!leg) return;
        const raw = inp.value.trim();
        const oldVal = leg.outboundAltitude;
        if (!raw) {
          leg.outboundAltitude = NaN;
        } else {
          const v = Number(raw);
          if (!Number.isFinite(v)) { inp.value = altitudeInputValue(leg.outboundAltitude); return; }
          leg.outboundAltitude = Math.round(v);
        }
        propagateAlt(ri, 'outboundAltitude', leg.outboundAltitude, oldVal);
        draw();
        refresh();
        retRefresh();
        refreshInspectorIfVisible();
      });
      rAltInputs[i] = altCell.querySelector('.plan-num');
      rAltInputs[i].placeholder = legAltitudePlaceholder(leg, 'outboundAltitude');
      tr.appendChild(fpCell('alt', altCell));
      const timeCell = planCell('');
      rTimeCells[i] = timeCell;
      rDistCells[i] = distCell;
      rHdgCells[i] = hdgCell;
      tr.appendChild(fpCell('time', timeCell));
      const fuelCell = planCell('');
      rFuelCells[i] = fuelCell;
      tr.appendChild(fpCell('fuel', fuelCell));
      const cumTimeCell = planCell('');
      rCumTimeCells[i] = cumTimeCell;
      tr.appendChild(fpCell('cumTime', cumTimeCell));
      const cumFuelCell = planCell('');
      rCumFuelCells[i] = cumFuelCell;
      tr.appendChild(fpCell('cumFuel', cumFuelCell));
      // The return is a flight of its own, with no departure time here: no ETA.
      tr.appendChild(fpCell('eta', planCell('')));
      const radial = radialCellWithPicker(ri, -1);
      rRadialCells[i] = radial.val;
      tr.appendChild(fpCell('radial', radial.td));
      const dmeCell = planCell('');
      rDmeCells[i] = dmeCell;
      dmeCell.classList.add('fp-vor-col');
      tr.appendChild(fpCell('dme', dmeCell));
      const rv2 = vor2PlanCells(ri, -1);
      rRadial2Cells[i] = rv2.val; rDme2Cells[i] = rv2.d;
      tr.appendChild(fpCell('radial2', rv2.r));
      tr.appendChild(fpCell('dme2', rv2.d));
      if (freqActive) {
        const freqCell = planCell(legFreqText(ri));
        freqCell.classList.add('fp-freq-col');
        rFreqCells.push({ cell: freqCell, ri });
        tr.appendChild(fpCell('freq', freqCell));
      }
      tr.appendChild(fpCell('delete', planCell('')));        // Delete column (empty — forward table only)
      rtbody.appendChild(tr);
    }
    rtable.appendChild(rtbody);

    const rtfoot = document.createElement('tfoot');
    const rtrF = document.createElement('tr');
    const rtdLabel = document.createElement('td');
    rtdLabel.colSpan = 4;
    rtdLabel.className = 'fp-total-label';
    rtdLabel.textContent = S.fpTotal;
    fpTotalLabels.push(rtdLabel);
    rtrF.appendChild(rtdLabel);
    rTotDistCell = fpCell('dist', planCell(''));
    rtrF.appendChild(rTotDistCell);
    rtrF.appendChild(fpCell('speed', planCell('')));
    rtrF.appendChild(fpCell('alt', planCell('')));
    rTotTimeCell = planCell('');
    rtrF.appendChild(fpCell('time', rTotTimeCell));
    rTotFuelCell = planCell('');
    rtrF.appendChild(fpCell('fuel', rTotFuelCell));
    rTotCumTimeCell = planCell('');
    rtrF.appendChild(fpCell('cumTime', rTotCumTimeCell));
    rTotCumFuelCell = planCell('');
    rtrF.appendChild(fpCell('cumFuel', rTotCumFuelCell));
    rtrF.appendChild(fpCell('eta', planCell('')));
    const rTotRadial = planCell(''); rTotRadial.classList.add('fp-vor-col'); rtrF.appendChild(fpCell('radial', rTotRadial));
    const rTotDme = planCell(''); rTotDme.classList.add('fp-vor-col'); rtrF.appendChild(fpCell('dme', rTotDme));
    { const rt2 = vor2PlanCells(); rtrF.appendChild(fpCell('radial2', rt2.r)); rtrF.appendChild(fpCell('dme2', rt2.d)); }
    if (freqActive) { const rtf = planCell(''); rtf.classList.add('fp-freq-col'); rtrF.appendChild(fpCell('freq', rtf)); }
    rtrF.appendChild(fpCell('delete', planCell('')));        // Delete column (empty)
    rtfoot.appendChild(rtrF);
    rtable.appendChild(rtfoot);


    retRefresh = function () {
      if (state.legs.length !== rDistCells.length) { closeFlightPlan(); return; }
      rtable.classList.toggle('no-vor', !anyVorActive());
      rtable.classList.toggle('vor2-off', !anyVorActive('vorRef2'));
      let td = 0, th = 0, tf = 0;
      const retTaxi = aircraft && aircraft.taxiGal && isAirport(state.waypoints[state.waypoints.length - 1]) ? aircraft.taxiGal : 0;
      if (retTaxi) tf = retTaxi;
      for (let i = 0; i < state.legs.length; i++) {
        const ri = state.legs.length - 1 - i;
        const A = state.waypoints[ri + 1], B = state.waypoints[ri];
        if (!A || !B) continue;
        const { dist, brg } = geo(A, B);
        rDistCells[i].textContent = dist.toFixed(1);
        rHdgCells[i].textContent = pad3(toMagnetic(brg)) + '°M';
        if (rRadialCells[i]) {
          const rc = vorCells(A, state.legs[ri]); // radial/DME to leg start
          rRadialCells[i].textContent = rc[0];
          rDmeCells[i].textContent = rc[1];
        }
        if (rRadial2Cells[i]) {
          const rc2 = vor2Cells(A, state.legs[ri]);
          rRadial2Cells[i].textContent = rc2[0];
          rDme2Cells[i].textContent = rc2[1];
        }
        const dur = state.legs[ri].outboundSpeed > 0 ? dist / state.legs[ri].outboundSpeed : 0;
        // The same physical leg, flown back: the CTR gate applies to the return direction
        // too, or the two tables disagree about the one leg (--- forward, timed backward).
        const rPreClock = typeof legInsideCtr === 'function' && legInsideCtr(ri);
        td += dist;
        if (!rPreClock) th += dur;
        rTimeCells[i].textContent = rPreClock ? '---' : (dur > 0 ? toHMS(dur) : '--');
        if (aircraft) {
          const fuel = dur * aircraft.gph;
          tf += fuel;
          const mark = i === 0 && retTaxi;
          rFuelCells[i].textContent = (mark ? fuel + retTaxi : fuel).toFixed(1) + (mark ? ' *' : '');
          rFuelCells[i].title = mark ? S.fpTaxiTip(retTaxi) : '';
        } else {
          rFuelCells[i].textContent = '--';
          rFuelCells[i].title = '';
        }
        rCumTimeCells[i].textContent = rPreClock ? '---' : (th > 0 ? toHMS(th) : '--');
        rCumFuelCells[i].textContent = aircraft ? tf.toFixed(1) : '--';
        rCumFuelCells[i].title = '';
        if (rSpeedInputs[i] && document.activeElement !== rSpeedInputs[i])
          rSpeedInputs[i].value = state.legs[ri].outboundSpeed;
        if (rAltInputs[i] && document.activeElement !== rAltInputs[i])
          rAltInputs[i].value = altitudeInputValue(state.legs[ri].outboundAltitude);
      }
      rTotDistCell.textContent = td.toFixed(1);
      rTotTimeCell.textContent = th > 0 ? toHMS(th) : '--';
      rTotFuelCell.textContent = aircraft ? tf.toFixed(1) : '--';
      rTotCumTimeCell.textContent = rTotTimeCell.textContent;
      rTotCumFuelCell.textContent = rTotFuelCell.textContent;
      for (const rc of rFreqCells) if (rc.cell) rc.cell.textContent = legFreqText(rc.ri);
    };
    retRefresh();
    scrollArea.appendChild(rtable);
  }
  // The fuel check is a popover in the tools row, right after Columns -- not inline under the
  // table, where it shrank the leg list on a height-capped modal, nor below it, where it scrolled
  // out of sight. The button carries the verdict; the popover holds the breakdown.
  if (colWrap && colWrap.parentElement) colWrap.insertAdjacentElement('afterend', fuelSummary);
  else fpTools.appendChild(fuelSummary);
  fuelSummary.insertAdjacentElement('afterend', pilotCheck);
  fillPilotCheck();
  syncFpColumnVisibility();


  function exportFlightPlanCsv() {
    const blob = new Blob(['\ufeff', flightPlanCsv(table, scrollArea)], { type: 'text/csv;charset=utf-8' });
    saveFile(blob, 'flight-plan-' + routeFileSlug() + '-' + fileStamp() + '.csv');
  }

  // Kneeboard nav-log: open a clean, print-ready document (header +
  // per-leg table(s) + frequency list) in a new window and trigger print, so
  // the pilot saves a PDF via the browser. Renders Hebrew RTL natively.

  const btns = document.createElement('div');
  btns.className = 'modal-btns';
  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.textContent = S.fpPrint;
  // One main action (filing the flight plan); print, CSV and the nav log are secondary.
  printBtn.className = 'btn-secondary';
  printBtn.onclick = () => {
    const pageStyle = document.createElement('style');
    pageStyle.textContent = '@page { size: A4 landscape; margin: 8mm; }';
    const cleanup = () => {
      document.body.classList.remove('printing-plan');
      pageStyle.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    document.head.appendChild(pageStyle);
    document.body.classList.add('printing-plan');
    window.print();
    // Belt-and-braces for Safari -- but not while the Android app's print dialog is up: it
    // prints after the dialog, and the plan's print layout has to be there when it does.
    const later = () => (window.NavAidNativePrint && NavAidNativePrint.busy()) ? setTimeout(later, 1000) : cleanup();
    setTimeout(later, 4000);
  };
  btns.appendChild(printBtn);
  const csvBtn = document.createElement('button');
  csvBtn.type = 'button';
  csvBtn.textContent = S.fpCsv || 'CSV';
  csvBtn.className = 'btn-secondary';
  csvBtn.title = S.fpCsvTitle || 'Export this flight plan as CSV';
  csvBtn.onclick = exportFlightPlanCsv;
  btns.appendChild(csvBtn);
  // A phone gets the short label. Not a different button -- the same one, named the way a
  // narrow row can hold: "Nav log (PDF)" and "Submit flight plan" are what turned this row
  // into three-line blocks. The title keeps the full name for anyone who hovers or reads it
  // out.
  const narrowRow = typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 680px), (pointer: coarse)').matches;
  const navLogBtn = document.createElement('button');
  navLogBtn.type = 'button';
  navLogBtn.textContent = narrowRow
    ? (S.tbNavLogShort || 'PDF') : (S.tbNavLog || 'Nav log (PDF)');
  navLogBtn.title = S.tbNavLogTitle || 'Open a printable kneeboard nav log (save as PDF)';
  navLogBtn.className = 'btn-secondary';
  navLogBtn.onclick = () => exportNavLog(scrollArea);
  btns.appendChild(navLogBtn);
  // File the plan from the panel where the pilot has just read it back.
  const fplBtn = document.createElement('button');
  fplBtn.type = 'button';
  fplBtn.id = 'fpl-open';
  fplBtn.textContent = narrowRow ? (S.tbFplShort || '\u2708 FPL') : (S.tbFpl || 'Flight plan (FPL)');
  fplBtn.title = (typeof fplIsolate === 'function') ? fplIsolate(S.tbFplTitle || '') : (S.tbFplTitle || '');
  // The plan is filed with the flight plan's own departure (the ETD above): without one, or
  // with one that has passed, the filing dialog does not open -- the departure does, focused,
  // with a line saying why. One place to set the time, so the two cannot disagree.
  // A passed one asks first, with a way through: if the app's idea of "now" is wrong (the
  // device clock, a time zone), a check that only refused would stop a legitimate plan.
  // What was missed, shown on it: the departure button and its time pulse red three times
  // (under 2 a second, well clear of the 3-a-second flash limit), beside the message that says
  // why; with reduced motion, a steady red ring instead.
  const flashDeparture = () => {
    const els = [whenSummary, etdPicker.el];
    for (const el of els) { el.classList.remove('fp-attn'); void el.offsetWidth; el.classList.add('fp-attn'); }
    setTimeout(() => els.forEach(el => el.classList.remove('fp-attn')), 3000);
  };
  const openDeparture = (msg) => {
    flashDeparture();
    whenWrap.open = true;
    const hour = whenWrap.querySelector('.qtime-h');
    if (hour) { try { hour.focus({ preventScroll: false }); } catch (e) { hour.focus(); } }
    if (msg && typeof showToast === 'function') showToast(msg);
  };
  fplBtn.onclick = async () => {
    const etd = typeof etdRead === 'function' ? etdRead() : null;
    const at = etd && typeof etdInstant === 'function' ? etdInstant(etd) : null;
    if (!at) { openDeparture(S.fplEtdFirst || 'Set the departure time first — the plan is filed with it.'); return; }
    const passed = at.getTime() <= Date.now();
    // Outside an airfield's published hours (the red line beside the departure): the same
    // question -- the published hours could be the thing that is wrong, or the day an exception.
    if (!passed) refresh();
    if (!passed && !hoursProblem) { showFplDialog(); return; }
    const answer = await askDeparturePassed(etaClock(at, false),
      passed ? '' : hoursProblem + '. ' + (S.fplHoursAsk || 'Set another time, or file it anyway?'));
    if (answer === 'set') openDeparture('');
    else if (answer === 'force') showFplDialog(passed ? { forcePast: true } : {});
  };
  btns.appendChild(fplBtn);
  box.appendChild(btns);
  addModalCloseX(box, closeFlightPlan);

  back.appendChild(box);
  // Close via the Close button or Escape.
  document.body.appendChild(back);
  flightPlanBack = back;
  // Keyboard reach, minus the Tab trap: this panel is deliberately non-blocking (the
  // backdrop passes clicks through so the map stays draggable), so trapping Tab inside
  // it would be wrong -- but focus still has to land in the dialog, or Tab starts at
  // the top of the document behind it. Restored on close.
  flightPlanPrevFocus = document.activeElement;
  const fpCloseX = box.querySelector('.modal-close-x');
  if (fpCloseX) { try { fpCloseX.focus(); } catch (e) { /* */ } }
  // Keep the modal in sync with the live route. draw() calls this after
  // each redraw so dragging a waypoint or reversing the route updates dist /
  // hdg / time / total. A leg-count change (delete wp, import, clear) tears
  // the modal down and re-opens it on the next tick so input handlers rebind
  // against the new leg array (the old fix just closed it — the rebuild is a
  // strictly better UX so the pilot doesn't lose the plan view on edits).
  refreshFlightPlan = retRefresh
    ? function () {
        if (state.legs.length !== distCells.length) {
          closeFlightPlan();
          setTimeout(showFlightPlan, 0);
          return;
        }
        refresh();
        retRefresh();
      }
    : function () {
        if (state.legs.length !== distCells.length) {
          closeFlightPlan();
          setTimeout(showFlightPlan, 0);
          return;
        }
        refresh();
      };
  flightPlanEscape = function (e) {
    if (e.key !== 'Escape') return;
    // A dialog opened FROM this panel (the FPL builder) owns Escape while it is
    // up; closing the plan underneath it would take the pilot's work with it.
    if (fplDialogOpen || document.querySelector('.modal-back.fpl-modal')) return;
    // Nor while any other of the app's dialogs is up over it (New aircraft, Delete...): those
    // listen on window, which this document listener runs before -- so Escape closed the plan
    // and the dialog stayed (reported from the New aircraft question).
    // Only one opened AFTER the plan is over it: a panel opened before (the frequency table, the
    // charts) closes on Escape only when it is the last one, so counting it here left Escape
    // doing nothing at all until one was closed by hand.
    const above = [...document.querySelectorAll('.modal-back')].some(b => b !== flightPlanBack
      && (flightPlanBack.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      && !b.classList.contains('hidden') && b.getClientRects().length);
    if (above) return;
    closeFlightPlan();
    // The global window-level Escape handler in interact.js otherwise runs
    // after this one and toggles the magnifier off whenever the plan is
    // closed while the loupe is open. Stop the
    // event from bubbling past `document` so the loupe — which has no
    // logical relationship to the plan modal — keeps its current state.
    e.stopPropagation();
    e.preventDefault();
  };
  document.addEventListener('keydown', flightPlanEscape);
  fpOpen = true;
  // navaid.fpOpen is already cleared by closeFlightPlan(); on a fresh open
  // there's nothing to remove. The redundant call lived here for a while —
  // dropping it to keep showFlightPlan() side-effect-symmetric.
  // refresh() ran above before the modal was mounted, so the profile canvas
  // was still disconnected and drawProfileStripIfOpen() bailed out — the
  // strip stayed blank until the first edit. Now that `back` is in the DOM,
  // Draw it once after layout so the canvas has its clientWidth.
  if (typeof drawProfileStripIfOpen === 'function') {
    requestAnimationFrame(drawProfileStripIfOpen);
  }
  // The plan keeps the size it opened at. Choosing a reference VOR added two columns and widened
  // it; a departure time added the ETA column and made it taller -- the window jumped under the
  // pilot's hand at each change (reported). Measured once it is filled; what grows after that
  // scrolls inside it (the table on a desktop, the whole window on a phone). A rotation or a
  // resized window measures it again.
  // The pilot can size it by its corner (desktop; on a phone it is the whole window): that size
  // is kept across openings and IS the lock, clamped to the window it opens in.
  const planResizable = () => !document.body.classList.contains('deck-on');
  const storedPlanSize = () => {
    try {
      const sz = JSON.parse(localStorage.getItem(PLAN_SIZE_KEY) || 'null');
      return sz && sz.w > 0 && sz.h > 0 ? sz : null;
    } catch (e) { return null; }
  };
  const lockPlanSize = () => {
    if (!box.isConnected) return;
    const own = planResizable() ? storedPlanSize() : null;
    if (own) {
      box.style.width = Math.round(Math.min(Math.max(PLAN_MIN_W, own.w), window.innerWidth - 16)) + 'px';
      box.style.height = Math.round(Math.min(Math.max(PLAN_MIN_H, own.h), window.innerHeight - 16)) + 'px';
      return;
    }
    box.style.width = ''; box.style.height = '';
    const r = box.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      box.style.width = Math.round(r.width) + 'px';
      box.style.height = Math.round(r.height) + 'px';
    }
  };
  requestAnimationFrame(() => requestAnimationFrame(lockPlanSize));
  const planGrip = attachResizeGrip(box, {
    className: 'fp-grip', minW: PLAN_MIN_W, minH: PLAN_MIN_H,
    enabled: planResizable,
    onEnd: () => {
      try {
        localStorage.setItem(PLAN_SIZE_KEY, JSON.stringify({
          w: Math.round(box.offsetWidth), h: Math.round(box.offsetHeight) }));
      } catch (e) { /* storage unavailable */ }
    },
  });
  // A double click on the corner gives the plan back the size it fits.
  planGrip.title = S.fpResizeTitle || 'Resize (double-click: fit to the plan)';
  planGrip.addEventListener('dblclick', () => {
    try { localStorage.removeItem(PLAN_SIZE_KEY); } catch (e) { /* storage unavailable */ }
    lockPlanSize();
  });
  const onPlanWindowResize = () => { if (box.isConnected) lockPlanSize(); else window.removeEventListener('resize', onPlanWindowResize); };
  window.addEventListener('resize', onPlanWindowResize);
  // The Freq column's airfield primary needs the comm call-sign catalog; it's
  // not loaded eagerly, so pull it (and airfields) then recompute the column so
  // the first leg from an airfield shows its tower frequency.
  if (freqActive && typeof loadCommChange === 'function') {
    Promise.all([
      loadCommChange(),
      typeof loadAirfields === 'function' ? loadAirfields() : null,
    ]).then(() => { if (fpOpen) { refresh(); if (typeof retRefresh === 'function') retRefresh(); } });
  }
}

// Not navaid.fpSize: that held the old four-grip window's size and stays ignored (fp-resize.spec).
const PLAN_SIZE_KEY = 'navaid.fpUserSize';
const PLAN_MIN_W = 420, PLAN_MIN_H = 260;

function planCell(text) {
  const td = document.createElement('td');
  td.textContent = text;
  return td;
}

// Modal: pick Landscape or Portrait (named buttons, not OK/Cancel).
function chooseOrientation(size, onPick) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  const box = document.createElement('div');
  box.className = 'modal';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = size + S.pageOrientation;
  addModalCloseX(box, () => { document.removeEventListener('keydown', onEsc); back.remove(); });
  const btns = document.createElement('div');
  btns.className = 'modal-btns';
  // Escape closes the picker (counts as cancel).
  function onEsc(e) { if (e.key === 'Escape') close(); }
  function close() {
    document.removeEventListener('keydown', onEsc);
    back.remove();
  }
  back._navaidClose = close;
  for (const [label, val] of [[S.landscape, 'landscape'], [S.portrait, 'portrait']]) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { close(); onPick(val); };
    btns.appendChild(b);
  }
  const cancel = document.createElement('button');
  cancel.textContent = S.cancel;
  cancel.className = 'modal-cancel';
  cancel.onclick = close;
  btns.prepend(cancel);
  box.append(title, btns);
  back.appendChild(box);
  back.onclick = e => { if (e.target === back) close(); };
  document.body.appendChild(back);
  document.addEventListener('keydown', onEsc);
}

// Timestamp for unique download names — avoids browser " (1)" suffixes.
function fileStamp() {
  return new Date().toISOString().slice(0, 19)
    .replace(/[-:]/g, '').replace('T', '-');
}
// Filename-safe "dep-to-dest" slug from the route endpoints, mirroring the
// saved-route naming (defaultSavedRouteName) so a downloaded file is named for
// its route instead of a bare "route-". Prefers the localised display name
// (navName); if ASCII-sanitising that leaves nothing (e.g. a Hebrew-only
// label), falls back to the raw canonical name, then to 'route'.
function routeFileSlug() {
  const slug = s => String(s || '').replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 24);
  const clean = (w) => {
    const raw = (w && w.name) ? String(w.name).trim() : '';
    const disp = (raw && typeof navName === 'function') ? navName(raw) : raw;
    return slug(disp) || slug(raw);
  };
  const wps = state.waypoints;
  if (wps && wps.length >= 2) {
    const a = clean(wps[0]);
    const b = clean(wps[wps.length - 1]);
    // Same reason the saved-route NAME carries the turn: a loop is "LLHZ-to-LLHZ" without
    // it, so every export of every sortie out of one field collides in the downloads
    // folder. One function feeds them all -- json, gpx, pln, fdr, csv, png, kml.
    const ti = (typeof legRetraceTurnIndex === 'function') ? legRetraceTurnIndex() : -1;
    const t = ti >= 0 ? clean(wps[ti]) : '';
    if (a && t && t !== a && t !== b) {
      // "via" rather than "-to-<t>-to-<b>": shorter, and it reads as the far point of the
      // sortie instead of implying the route ends there.
      return b && b !== a ? (a + '-via-' + t + '-to-' + b) : (a + '-via-' + t);
    }
    if (a && b) return a + '-to-' + b;
    if (a || b) return a || b;
  }
  return 'route';
}

// Plain-language SIGMET list (clicking the corner readout). Each entry shows
// the decoded sentence plus the raw text underneath.
// A drawable area: three or more points, all inside the region the SIGMET feed covers (this FIR
// and its neighbours: Cairo, Amman, Damascus, Nicosia, Ankara). A feed typo (E00356 for E03556)
// put one AIRMET's corner in the Atlantic; framing that would zoom the map out to Africa, so
// such a warning is listed but not offered on the map.
function metAreaLatLngs(w) {
  const pts = (w && Array.isArray(w.coords) ? w.coords : [])
    .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (pts.length < 3) return null;
  // Real coordinates, and the area reaches this region -- the same rule the feed is built with
  // (scripts/build-aviation-feeds.mjs: any point in the box). EVERY point in the box threw out a
  // neighbouring FIR's warning whose area also runs far beyond it: Jeddah's thunderstorms "N of
  // line" reach 15 N and 56 E, so it was listed (1) but not drawn and not counted on the map (0).
  if (!pts.every(c => Math.abs(c[0]) <= 90 && Math.abs(c[1]) <= 180)) return null;
  if (!pts.some(c => c[0] > 20 && c[0] < 45 && c[1] > 22 && c[1] < 50)) return null;
  const lats = pts.map(c => c[0]), lngs = pts.map(c => c[1]);
  if (Math.max(...lats) - Math.min(...lats) < 0.01 || Math.max(...lngs) - Math.min(...lngs) < 0.01) return null;
  return pts;
}
function focusMetArea(w, kind) {
  const pts = metAreaLatLngs(w);
  if (!pts || typeof map === 'undefined' || !map) return;
  // Like a NOTAM picked from its list: the layer comes on if it was off, so what is framed is drawn.
  const on = kind === 'sigmet' ? window.showSigmet : window.showAirmet;
  if (!on && typeof window.setMetLayer === 'function') window.setMetLayer(kind, true);
  map.fitBounds(L.latLngBounds(pts), fitOpts('fitNotamPaddingPx', 'fitNotamMaxZoom', { animate: true }));
  if (typeof flashMetArea === 'function') flashMetArea(w, kind);
}
window.metAreaLatLngs = metAreaLatLngs;

// The SIGMET and AIRMET lists, in the NOTAM list's look and behaviour: a title with the count,
// one Raw / Decoded switch for the whole list, and a card per warning; a warning with an area on
// the map is clickable -- it closes the list, turns its layer on and frames the area, flashing it.
function showMetList(kind, list) {
  if (!list.length) return;
  if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.dataset.chartModal = kind + '-list';
  const box = document.createElement('div');
  box.className = 'modal wide notam-modal met-modal';
  let stopDrag = null;
  function close() { window.removeEventListener('keydown', onEsc, true); if (stopDrag) stopDrag(); back.remove(); }
  back._navaidClose = close;
  // Capture phase + stopImmediatePropagation: opened from the flight-plan panel, whose own
  // document-level Escape listener would otherwise close the plan underneath.
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    e.stopImmediatePropagation();
    e.preventDefault();
    close();
  }
  addModalCloseX(box, close);
  const h = document.createElement('h3');
  h.className = 'modal-title';
  h.textContent = ((S.met && S.met[kind === 'sigmet' ? 'listTitleSigmet' : 'listTitleAirmet']) ||
    (kind === 'sigmet' ? (S.sigmetModalTitle || 'Active SIGMETs') : (S.airmetModalTitle || 'Active AIRMETs'))) +
    ' — ' + list.length;
  box.appendChild(h);
  let rawMode = false;
  const rawBtn = document.createElement('button');
  rawBtn.type = 'button';
  rawBtn.className = 'notam-raw-toggle';
  rawBtn.textContent = S.notamRaw || 'Raw';   // the NOTAM list's own words
  box.appendChild(rawBtn);
  // When the feed was fetched -- the NOTAM list's "Updated" line.
  const meta = kind === 'sigmet' ? window.sigmetMeta : window.airmetMeta;
  const gen = meta && meta.generatedAt ? new Date(meta.generatedAt) : null;
  if (gen && !isNaN(gen) && typeof S.notamUpdated === 'function') {
    const u = document.createElement('div');
    u.className = 'notam-updated';
    u.textContent = S.notamUpdated((typeof notamStampUtc === 'function' ? notamStampUtc(gen) : gen.toISOString().slice(0, 16).replace('T', ' ') + 'Z'));
    box.appendChild(u);
  }
  const listEl = document.createElement('div');
  listEl.className = 'notam-list';
  const texts = [];
  const val = (d, key) => { const r = d.rows.find(x => x.key === key); return r ? r.value : ''; };
  for (const w of list) {
    const d = (typeof decodeMetText === 'function') ? decodeMetText(w.raw) : { rows: [] };
    const it = document.createElement('div');
    it.className = 'notam-item met-item';
    // Header, as a NOTAM's: "AIRMET 23 · LLLL · 02 19:00Z → 02 23:00Z".
    const firCode = (String(w.raw || '').match(/^\s*(?:\S+\s+\S+\s+\d{6}\s+)?([A-Z]{4})\s+(?:SIGMET|AIRMET)\b/m) || [])[1] || w.firId || '';
    const id = document.createElement('div');
    id.className = 'notam-id';
    id.dir = 'ltr';
    id.textContent = [[d.kind || kind.toUpperCase(), d.number].filter(Boolean).join(' '), firCode, val(d, 'valid')]
      .filter(Boolean).join(' · ');
    it.appendChild(id);
    // Decoded, as a NOTAM's: a headline (what, observed/forecast) and one line of the rest.
    // A message the decoder could not read falls back to the feed's own one-line summary.
    let decodedText;
    if (d.rows.length) {
      const head = [val(d, 'phenomenon'), val(d, 'status')].filter(Boolean).join(' — ');
      const rest = ['levels', 'area', 'movement', 'change', 'fir', 'cancels'].map(k => val(d, k)).filter(Boolean).join(' · ');
      decodedText = [head, rest].filter(Boolean).join('\n');
    } else {
      decodedText = kind === 'sigmet' ? decodeSigmet(w)
        : [String(w.hazard || 'AIRMET'), airmetValidityText(w)].filter(Boolean).join('  ·  ');
    }
    const tx = document.createElement('pre');
    tx.className = 'notam-text';
    tx.dir = 'auto';
    tx._raw = w.raw || '';
    tx._decoded = decodedText;
    tx.textContent = decodedText;
    it.appendChild(tx);
    texts.push(tx);
    if (metAreaLatLngs(w)) {
      it.classList.add('notam-item-clickable');
      it.title = S.notamShowOnMap || 'Show on map';
      it.tabIndex = 0;
      it.setAttribute('role', 'button');
      const go = () => { close(); focusMetArea(w, kind); };
      it.onclick = go;
      it.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
    }
    listEl.appendChild(it);
  }
  rawBtn.onclick = () => {
    rawMode = !rawMode;
    rawBtn.textContent = rawMode ? (S.notamDecoded || 'Decoded') : (S.notamRaw || 'Raw');
    for (const t of texts) { t.textContent = rawMode ? t._raw : t._decoded; t.dir = rawMode ? 'ltr' : 'auto'; }
  };
  box.appendChild(listEl);
  back.appendChild(box);
  document.body.appendChild(back);
  makeWindowAccessible(back, box, h);
  // Movable by its title, as the NOTAM list; each list remembers its own spot per language.
  stopDrag = makeModalDraggable(box, h, kind === 'sigmet' ? 'navaid.sigmetListPos' : 'navaid.airmetListPos');
  // Resizable like the NOTAM list. It opens fitted to its few warnings unless the pilot has
  // sized it; a size of their own lifts the fitted cap so the box can be taller than 78vh.
  const sizeKey = kind === 'sigmet' ? 'navaid.sigmetListSize' : 'navaid.airmetListSize';
  try {
    const sz = JSON.parse(localStorage.getItem(sizeKey) || 'null');
    if (sz && sz.w > 0 && sz.h > 0) {
      box.style.maxHeight = 'none';
      box.style.width = Math.min(Math.max(240, sz.w), window.innerWidth - 16) + 'px';
      box.style.height = Math.min(Math.max(100, sz.h), window.innerHeight - 16) + 'px';
    }
  } catch (e) { /* no stored size */ }
  attachResizeGrip(box, {
    className: 'notam-grip', minH: 100,   // a one-warning list is shorter than the NOTAM floor
    onStart: () => { box.style.maxHeight = 'none'; },
    onEnd: () => {
      try {
        localStorage.setItem(sizeKey, JSON.stringify({
          w: Math.round(box.offsetWidth), h: Math.round(box.offsetHeight) }));
      } catch (e) { /* storage unavailable */ }
    },
  });
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  window.addEventListener('keydown', onEsc, true);
}
function showSigmetDecoded(only) {
  // `only`: the SIGMETs under a tap on the map -- the list opens on just those.
  const list = Array.isArray(only) && only.length ? only
    : (typeof activeSigmets === 'function' ? activeSigmets()
      : (Array.isArray(sigmets) ? sigmets : []));
  showMetList('sigmet', list);
}
// The AIRMET areas are drawn on the map, but a polygon does not carry its own hazard,
// validity or movement -- those are in the text. Opened from the Charts button and by tapping
// an area (`only`: the AIRMETs under the tap).
function airmetValidityText(a) {
  const z = t => wxHhmmZ(t);
  const from = z(a && a.validFrom), to = z(a && a.validTo);
  if (!from && !to) return '';
  return (S.airmetValid || 'Valid') + ' ' + from + ' → ' + to;
}
function showAirmetDecoded(only) {
  const list = Array.isArray(only) && only.length ? only
    : (typeof activeAirmets === 'function' ? activeAirmets()
      : (Array.isArray(window.airmets) ? window.airmets : []));
  showMetList('airmet', list);
}
window.showAirmetDecoded = showAirmetDecoded;
window.showSigmetDecoded = showSigmetDecoded;

// Show a pre-export modal so the user can decide which overlays and base
// layer appear in the PNG, independently of the current screen settings.
// True when the Print section head sits on the toolbar's top row. When the
// desktop menu bar wraps and the "🖨 Print" head drops to a second row (no
// longer inline with the other section heads) this returns false, so the print
// menu opens as the centered mobile modal instead of floating over a cramped,
// two-row toolbar.
function exportPrintOnTopLine() {
  const heads = document.querySelectorAll('#toolbar .tb-section:not(.tb-standalone) .tb-section-head');
  const printHead = document.querySelector('#toolbar .tb-section[data-sec="print"] .tb-section-head');
  if (!heads.length || !printHead) return true;
  let minTop = Infinity;
  heads.forEach(h => { const t = h.getBoundingClientRect().top; if (t < minTop) minTop = t; });
  return printHead.getBoundingClientRect().top <= minTop + 6;
}
// Print and the flight plan are both wide panels over the map; open together they covered
// each other (reported with a screenshot). Opening either closes the other. Closing Print
// this way is a Cancel: its preview (overlays, layer, opacity, card) is put back.
function closePrintPanel() {
  const back = document.querySelector('.modal-back.export-options');
  if (back && typeof back._navaidClose === 'function') back._navaidClose();
}

function showExportModal() {
  // This dialog owns fixed control IDs used by the live preview helpers below.
  // Repeated toolbar activation used to append another copy. getElementById()
  // then updated the first dialog while later copies showed blank or stale plan and
  // VOR text. Keep one instance and return focus to it instead.
  const openExport = document.querySelector('.modal-back.export-options');
  if (openExport) {
    const focusTarget = openExport.querySelector('.modal-close-x, button, input, select');
    if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
    return;
  }
  if (typeof fpOpen !== 'undefined' && fpOpen && typeof closeFlightPlan === 'function') closeFlightPlan();
  if (!aircraft && typeof loadAircraft === 'function') loadAircraft();   // for the plan card's Fuel column
  // On desktop the print/export menu floats opposite the inspector.
  // It starts on the left in LTR and the right in RTL.
  // The map stays visible and interactive so the plan card can be dragged.
  // In mobile toolbar mode (the Print button no longer fits inline with the
  // others) it falls back to the centered, dimmed modal. `export-place` makes
  // the backdrop transparent + click-through; `.export-floating` pins the box
  // opposite the inspector.
  // `let`: the fit check after the panel is in the DOM can demote it to the
  // centered modal, and syncPlaceThrough() reads the current value.
  let floatPanel = ((typeof toolbarUsesDesktopMenu !== 'function') || toolbarUsesDesktopMenu())
    && exportPrintOnTopLine();
  const back = document.createElement('div');
  back.className = floatPanel
    ? 'modal-back export-options export-place'
    : 'modal-back export-options';
  const box = document.createElement('div');
  box.className = floatPanel ? 'modal export-floating' : 'modal';
  // A centered/mobile modal has no room for a second panel. Desktop keeps an
  // existing inspector open and places Print away from it after layout.
  if (!floatPanel) {
    const inspEl = document.getElementById('inspector');
    if (inspEl) inspEl.classList.add('hidden');
  }
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = S.exportModalTitle;
  box.appendChild(title);

  addModalCloseX(box, dismissExport);

  // Drag to reposition the modal via the title bar.
  let drag = null;
  title.addEventListener('mousedown', function (e) {
    const r = box.getBoundingClientRect();
    drag = { ox: e.clientX - r.left, oy: e.clientY - r.top };
    box.style.position = 'fixed';
    box.style.right = 'auto';
    box.style.left = r.left + 'px';
    box.style.top = r.top + 'px';
    box.style.margin = '0';
    const onMove = function (e) {
      if (!drag) return;
      // Clamp to the viewport so the title bar + ✕ stay reachable. Same
      // pattern the flight-plan modal already uses.
      const x = Math.max(0, Math.min(window.innerWidth - box.offsetWidth, e.clientX - drag.ox));
      const y = Math.max(0, Math.min(window.innerHeight - box.offsetHeight, e.clientY - drag.oy));
      const insp = document.getElementById('inspector');
      const p = (typeof floatingPanelPosition === 'function')
        ? floatingPanelPosition(box, insp, x, y) : { x, y };
      if (typeof setFloatingPanelPosition === 'function') setFloatingPanelPosition(box, p);
      else { box.style.left = p.x + 'px'; box.style.top = p.y + 'px'; }
    };
    const onUp = function () {
      drag = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    e.preventDefault();
  });

  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:10px;padding:4px 0';

  // Show waypoint names checkbox (default on).
  const wpNameLabel = document.createElement('label');
  wpNameLabel.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer';
  const wpNameCb = document.createElement('input');
  wpNameCb.type = 'checkbox';
  wpNameCb.checked = true;
  wpNameLabel.appendChild(wpNameCb);
  wpNameLabel.appendChild(document.createTextNode(S.exportShowWpNames));
  body.appendChild(wpNameLabel);

  // Show Cumulative time checkbox (default on).
  const cumLabel = document.createElement('label');
  cumLabel.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer';
  const cumCb = document.createElement('input');
  cumCb.type = 'checkbox';
  cumCb.checked = true;
  cumLabel.appendChild(cumCb);
  cumLabel.appendChild(document.createTextNode(
    S.exportShowCumTime || S.tbShowCumTime || 'Show cumulative time'));
  body.appendChild(cumLabel);

  // Show Nav Waypoints checkbox.
  const navWpLabel = document.createElement('label');
  navWpLabel.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer';
  const navWpCb = document.createElement('input');
  navWpCb.type = 'checkbox';
  navWpCb.id = 'export-navwp-cb';
  navWpCb.checked = false;
  navWpLabel.appendChild(navWpCb);
  navWpLabel.appendChild(document.createTextNode(S.exportShowNavWP));
  body.appendChild(navWpLabel);

  // Show Airfields checkbox.
  const afLabel = document.createElement('label');
  afLabel.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer';
  const afCb = document.createElement('input');
  afCb.type = 'checkbox';
  afCb.checked = false;
  afLabel.appendChild(afCb);
  afLabel.appendChild(document.createTextNode(S.exportShowAirfields));
  body.appendChild(afLabel);

  // Place the flight-plan table on the export. Drag it on the live map.
  const planLabel = document.createElement('label');
  planLabel.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer';
  planLabel.title = S.exportPlanPlaceTitle || '';
  const planCb = document.createElement('input');
  planCb.type = 'checkbox';
  planCb.id = 'export-plan-cb';
  planCb.checked = false;
  // Needs a route (at least one leg) to tabulate — a page frame is NOT
  // required; without one the card is placed on the current view. The enabled
  // state + label are kept live (updateExportPlanCb, called from draw) so
  // adding a route while this panel is open enables it immediately.
  planLabel.appendChild(planCb);
  const planLabelText = document.createElement('span');
  planLabelText.id = 'export-plan-cb-label';
  planLabel.appendChild(planLabelText);
  body.appendChild(planLabel);

  // Reference VOR selector — pick a VOR; its station + radial/DME lines to the
  // route waypoints are drawn on the map (preview + exported PNG). Shares the
  // global vorRef with the map / flight-plan.
  const vorRow = document.createElement('div');
  vorRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px';
  const vorLbl = document.createElement('span');
  vorLbl.textContent = (S.fpVorLabel || 'VOR') + ':';
  vorRow.appendChild(vorLbl);
  const vorSel = document.createElement('select');
  vorSel.id = 'export-vor-select';
  vorSel.style.cssText = 'font:inherit;font-size:12px;flex:1';
  function fillExportVorSelect() {
    vorSel.innerHTML = '';
    const none = document.createElement('option');
    none.value = ''; none.textContent = S.vorRefNone || '— none —';
    vorSel.appendChild(none);
    for (const v of (vors || [])) {
      const opt = document.createElement('option');
      opt.value = v.ident;
      opt.textContent = v.ident + ' · ' + v.name;
      vorSel.appendChild(opt);
    }
    vorSel.value = vorRef || '';
  }
  fillExportVorSelect();
  if (vors === null && typeof loadVors === 'function') {
    loadVors().then(() => { fillExportVorSelect(); draw(); });
  }
  vorSel.onchange = function () {
    setReferenceVor(vorSel.value);
    const tbVor = document.getElementById('vor-ref-select');   // keep the toolbar in sync
    if (tbVor) tbVor.value = vorRef || '';
    draw();
  };
  vorRow.appendChild(vorSel);
  // VOR only affects the plan card's Radial/DME columns — show it only when the
  // flight-plan card is being added.
  vorRow.style.display = planCb.checked ? '' : 'none';
  body.appendChild(vorRow);

  // The plan card's Freq column needs the comm catalog + airfields to resolve
  // the departure/arrival airport frequencies — load them, then redraw.
  Promise.all([
    typeof loadCommChange === 'function' ? loadCommChange() : null,
    typeof loadAirfields === 'function' ? loadAirfields() : null,
  ]).then(() => draw());

  // Layer selector.
  const layerRow = document.createElement('div');
  layerRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px';
  const layerLbl = document.createElement('span');
  layerLbl.textContent = S.exportLayer;
  layerRow.appendChild(layerLbl);
  const layerSel = document.createElement('select');
  layerSel.id = 'export-layer-select';
  layerSel.setAttribute('aria-label', S.exportLayer);
  layerSel.style.cssText = 'font:inherit;font-size:12px;flex:1';
  // Only charts an export can draw: a tile or image layer, and one this build offers. "World
  // (offline)" is drawn on its own canvas and has no tiles, so choosing it exported nothing,
  // silently; a chart the gist has pulled was listed here all the same.
  for (const name in layers) {
    if (!layers[name] || !layers[name]._url) continue;
    if (typeof layerOffered === 'function' && !layerOffered(name)) continue;
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = (S.layerLabels && S.layerLabels[name]) || name;
    if (name === 'Navigation') opt.selected = true;
    layerSel.appendChild(opt);
  }
  layerRow.appendChild(layerSel);
  body.appendChild(layerRow);

  // Map opacity slider.
  const opacityRow = document.createElement('div');
  opacityRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px';
  const opLbl = document.createElement('span');
  opLbl.textContent = S.tbLayerOpacity;
  opacityRow.appendChild(opLbl);
  const opSlider = document.createElement('input');
  opSlider.type = 'range';
  opSlider.setAttribute('aria-label', S.tbLayerOpacity);
  opSlider.min = '10';
  opSlider.max = '100';
  opSlider.step = '5';
  opSlider.value = Math.round(mapOpacity * 100);
  opSlider.style.cssText = 'flex:1;height:16px';
  opacityRow.appendChild(opSlider);
  const opVal = document.createElement('span');
  opVal.style.cssText = 'width:2.2em;text-align:right;font-size:12px';
  opVal.textContent = opSlider.value + '%';
  opacityRow.appendChild(opVal);
  const opResetBtn = document.createElement('button');
  opResetBtn.type = 'button';
  opResetBtn.className = 'slider-reset';
  opResetBtn.textContent = '↻';
  opResetBtn.title = S.sliderReset || 'Reset to default';
  opResetBtn.setAttribute('aria-label', opResetBtn.title);
  opacityRow.appendChild(opResetBtn);
  body.appendChild(opacityRow);

  // Resolution: Low / Medium / High (printRes, exportPNG).
  const resRow = document.createElement('div');
  resRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px';
  const resLbl = document.createElement('span');
  resLbl.textContent = S.exportResolution || 'Resolution';
  const resSlider = document.createElement('input');
  resSlider.type = 'range';
  resSlider.id = 'export-res';
  resSlider.min = '0'; resSlider.max = '2'; resSlider.step = '1';
  resSlider.value = String(PRINT_RES_STEPS.indexOf(printRes()));
  resSlider.style.cssText = 'flex:1;height:16px';
  resSlider.setAttribute('aria-label', resLbl.textContent);
  const resVal = document.createElement('span');
  resVal.style.cssText = 'min-width:4.5em;text-align:end;font-size:12px;white-space:nowrap';
  const resDpi = document.createElement('div');
  resDpi.id = 'export-res-dpi';
  resDpi.className = 'export-res-dpi';
  resDpi.hidden = true;
  resSlider.setAttribute('aria-describedby', 'export-res-dpi');
  const resName = (v) => ({ low: S.exportResLow || 'Low', medium: S.exportResMedium || 'Medium',
    high: S.exportResHigh || 'High' })[v];
  const showRes = () => {
    const v = PRINT_RES_STEPS[Number(resSlider.value)] || 'high';
    // The quality is finer than any screen, so the panel says what it means on paper instead.
    // Its own line under the slider: beside the step name it was clipped in the panel.
    const dpi = exportDpiFor(v);
    resVal.textContent = resName(v);
    resDpi.textContent = dpi ? S.exportResDpi(dpi) : '';
    resDpi.hidden = !dpi;
    resSlider.setAttribute('aria-valuetext', resVal.textContent);
    return v;
  };
  showRes();
  resSlider.addEventListener('input', () => {
    const v = showRes();
    try { localStorage.setItem(PRINT_RES_KEY, v); } catch (e) { /* private */ }
  });
  // A page chosen, changed or cleared, or the map zoomed, changes the dpi: keep it current.
  window.__exportShowRes = showRes;
  map.on('zoomend', showRes);
  resRow.append(resLbl, resSlider, resVal);
  body.appendChild(resRow);
  body.appendChild(resDpi);

  // Black-and-white printer: the chart in light grey, the route black on white (exportPNG).
  // Remembered on this device -- it is about the printer here, not the pilot's other devices.
  const bwLabel = document.createElement('label');
  bwLabel.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer';
  bwLabel.title = S.exportBwTitle || '';
  const bwCb = document.createElement('input');
  bwCb.type = 'checkbox';
  bwCb.id = 'export-bw';
  bwCb.checked = printBwOn();
  bwCb.addEventListener('change', () => {
    try { localStorage.setItem(PRINT_BW_KEY, bwCb.checked ? '1' : '0'); } catch (e) { /* private */ }
    setPrintBwPreview(bwCb.checked);
  });
  setPrintBwPreview(bwCb.checked);
  bwLabel.appendChild(bwCb);
  bwLabel.appendChild(document.createTextNode(S.exportBw || 'Optimized for a black-and-white printer'));
  body.appendChild(bwLabel);

  // Page-size warning — red + blinking, and kept live (updateExportPageWarn is
  // called from refreshPageButtons, so toggling A3/A4 while this panel is open
  // shows/hides it immediately).
  const pageWarn = document.createElement('div');
  pageWarn.id = 'export-page-warn';
  pageWarn.style.cssText = 'font-size:12px;font-weight:600;padding:2px 0';   // colour: style.css (#export-page-warn), per theme
  body.appendChild(pageWarn);

  box.appendChild(body);

  // Save original state (before applying defaults) so Cancel can restore.
  const origNavWP = showNavWP;
  const origAirfields = showAirfields;
  const origWpNames = showWpNames;
  const origCumTime = showCumTime;
  const origMapOpacity = mapOpacity;
  const origLayer = (function () {
    for (const n in layers) if (map.hasLayer(layers[n])) return n;
    return null;
  })();

  // Apply the modal's default state immediately so the user sees what
  // the PNG will look like before touching any control.
  showNavWP = navWpCb.checked;
  showWpNames = wpNameCb.checked;
  showCumTime = cumCb.checked;
  showAirfields = afCb.checked;
  const chosen = layerSel.value;
  if (chosen !== origLayer) {
    for (const n in layers) if (map.hasLayer(layers[n])) map.removeLayer(layers[n]);
    map.addLayer(layers[chosen]);
  }
  draw();
  showRes();                   // now on the layer the export will draw

  // Buttons.
  const btns = document.createElement('div');
  btns.className = 'modal-btns';
  const exportBtn = document.createElement('button');
  exportBtn.id = 'export-png-go';
  exportBtn.textContent = S.exportBtn;
  const printBtn = document.createElement('button');
  printBtn.textContent = S.printBtn || 'Print';
  printBtn.title = S.printBtnTitle || 'Open the print dialog at true physical size';
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = S.cancel;
  cancelBtn.className = 'modal-cancel';

  // Bounds the plan card lives in. With a page frame that is the frame; without
  // one the exporter captures the viewport, so the viewport IS the page. Both the
  // auto-shrink and the drag/resize clamps were gated on a frame existing, so
  // once the checkbox stopped requiring a page the card could be placed at scale
  // 1 and dragged clean off-screen — ending up clipped or missing in the PNG.
  function planBounds() {
    const fr = pageFrameRect();
    if (fr) return fr;
    const s = map.getSize();
    return { x: 0, y: 0, w: s.x, h: s.y };
  }
  // A zoomed-in paper frame can be physically larger than the viewport. In
  // that case its top-left is off-screen, so starting the card there makes the
  // preview appear to do nothing. Start inside the visible part of the frame,
  // below the toolbar so its first rows are not hidden under the menu bar.
  function initialPlanCardPosition(bounds) {
    const mapBox = map.getContainer().getBoundingClientRect();
    const toolbar = document.getElementById('toolbar');
    const toolbarBottom = toolbar ? toolbar.getBoundingClientRect().bottom - mapBox.top : 0;
    return { x: Math.max(bounds.x, 0) + 14,
      y: Math.max(bounds.y, toolbarBottom, 0) + 14 };
  }
  function clampPlanCardToBounds(bounds) {
    if (!planCard || !planCardRect) return false;
    const oldX = planCard.x, oldY = planCard.y;
    const maxX = Math.max(bounds.x, bounds.x + bounds.w - planCardRect.w);
    const maxY = Math.max(bounds.y, bounds.y + bounds.h - planCardRect.h);
    planCard.x = Math.max(bounds.x, Math.min(maxX, planCard.x));
    planCard.y = Math.max(bounds.y, Math.min(maxY, planCard.y));
    return planCard.x !== oldX || planCard.y !== oldY;
  }
  // Keep the backdrop click-through while a card is placed (or while floating).
  function syncPlaceThrough() {
    const placing = !!(planCb && planCb.checked && planCard);
    back.classList.toggle('export-place', floatPanel || placing);
  }
  // updateExportPlanCb() can clear the card from OUTSIDE this closure (the route was
  // cleared while the panel is open), and it has to be able to re-sync the backdrop.
  window.__exportSyncPlaceThrough = syncPlaceThrough;

  // Undo the panel's preview by restoring each value from the TOOLBAR control that
  // owns it, rather than from a snapshot taken when the panel opened. The panel is
  // click-through, so the toolbar stays usable while it is open: replaying an
  // open-time snapshot silently undid changes made there, and comparing the current
  // value against what the panel last set cannot tell "the panel still owns this"
  // from "the user set it to the same boolean from the toolbar" — for a boolean the
  // two are indistinguishable. The checkbox IS the user-facing truth, so reading it
  // back can never leave the control and the render disagreeing.
  function restoreOrig() {
    const cb = id => document.getElementById(id);
    const chk = (id, fallback) => { const e = cb(id); return e ? e.checked : fallback; };
    showNavWP = chk('navwp-cb', origNavWP);
    showWpNames = chk('wpname-cb', origWpNames);
    showCumTime = chk('cumtime-cb', origCumTime);
    showAirfields = chk('airfield-cb', origAirfields);
    const sel = cb('layer-select');
    const wantLayer = (sel && layers[sel.value]) ? sel.value : origLayer;
    const cur = (function () {
      for (const n in layers) if (map.hasLayer(layers[n])) return n;
      return null;
    })();
    if (cur !== wantLayer) {
      for (const n in layers) if (map.hasLayer(layers[n])) map.removeLayer(layers[n]);
      if (wantLayer) map.addLayer(layers[wantLayer]);
    }
    const opEl = cb('map-opacity');
    const opVal = opEl ? parseFloat(opEl.value) / 100 : NaN;
    mapOpacity = Number.isFinite(opVal) ? opVal : origMapOpacity;
    applyMapOpacity();
    window.planCard = null;            // drop the placed card (export already captured it)
    draw();
  }

  // Live preview: apply changes to the map immediately. Each handler records that
  // the PANEL owns this value, so cancel reverts it — and leaves alone anything
  // the user changed from the toolbar while the panel was open.
  navWpCb.onchange = function () {
    showNavWP = navWpCb.checked;
    draw();
  };
  wpNameCb.onchange = function () {
    showWpNames = wpNameCb.checked;
    draw();
  };
  cumCb.onchange = function () {
    showCumTime = cumCb.checked;
    draw();
  };
  afCb.onchange = function () {
    showAirfields = afCb.checked;
    draw();
  };

  // Flight-plan card placement: toggle + drag on the live map.
  window.planCard = null;                              // fresh each open
  planCb.onchange = function () {
    const fr0 = planBounds();
    if (planCb.checked) {
      const at = initialPlanCardPosition(fr0);
      window.planCard = { x: at.x, y: at.y, scale: 1 };
    } else {
      window.planCard = null;
    }
    vorRow.style.display = planCb.checked ? '' : 'none';   // VOR drives plan-card columns only
    // The card is dragged on the LIVE map, so the backdrop has to let pointer
    // events through the moment a card is placed — including the centered
    // (mobile / short-desktop) modal, where the opaque backdrop swallowed every
    // mousedown so the card could not be moved and its resize grip was
    // unreachable. Tapping the map there hit back.onclick and closed the panel.
    syncPlaceThrough();
    draw();
    // Default the card to ~70% of the frame width: small enough to drag in
    // BOTH directions (a full-width card can only move up/down), large enough
    // to read. The corner grip resizes it from there.
    if (planCard && planCardRect) {
      const target = fr0.w * 0.7;
      const availableH = Math.max(1, fr0.h - 28);
      const factor = Math.min(1, target / planCardRect.w, availableH / planCardRect.h);
      if (factor < 1) {
        planCard.scale *= factor;
        const at = initialPlanCardPosition(fr0);
        planCard.x = at.x; planCard.y = at.y;
        draw();
      }
      if (clampPlanCardToBounds(fr0)) draw();
    }
  };
  // Drag the card inside the page frame. Listens on the map container so it
  // works over the route overlay; map panning is suspended while dragging.
  const mapEl = map.getContainer();
  let cardDrag = null;
  function cardDown(e) {
    if (!planCard || !planCardRect) return;
    const pt = map.mouseEventToContainerPoint(e);
    // Bottom-right grip → resize; elsewhere inside the card → move.
    if (typeof planCardOnGrip === 'function' && planCardOnGrip(pt.x, pt.y)) {
      cardDrag = { resize: true, baseW1: planCardRect.w / (planCard.scale || 1),
        minScale: Math.min(0.15, planCard.scale || 0.15) };
      if (map.dragging) map.dragging.disable();
      e.preventDefault(); e.stopPropagation();
      return;
    }
    const r = planCardRect;
    if (pt.x < r.x || pt.x > r.x + r.w || pt.y < r.y || pt.y > r.y + r.h) return;
    cardDrag = { dx: pt.x - planCard.x, dy: pt.y - planCard.y };
    if (map.dragging) map.dragging.disable();
    e.preventDefault();
    e.stopPropagation();
  }
  function cardMove(e) {
    if (!cardDrag || !planCard) return;
    const pt = map.mouseEventToContainerPoint(e);
    if (cardDrag.resize) {
      // Scale ∝ rendered width. Clamp so the card never grows past the page
      // frame (prevents overflow + the snap-back that follows it).
      let s = Math.max(cardDrag.minScale, (pt.x - planCard.x) / cardDrag.baseW1);
      const fr = planBounds();
      if (fr && planCardRect && planCardRect.w) {
        const ratio = planCardRect.h / planCardRect.w;   // table aspect (scale-invariant)
        const maxW = (fr.x + fr.w) - planCard.x;
        const maxH = (fr.y + fr.h) - planCard.y;
        s = Math.min(s, maxW / cardDrag.baseW1, maxH / (cardDrag.baseW1 * ratio));
      }
      planCard.scale = Math.max(cardDrag.minScale, Math.min(6, s));
      draw();
      return;
    }
    let nx = pt.x - cardDrag.dx, ny = pt.y - cardDrag.dy;
    const fr0 = planBounds();
    const cw = planCardRect ? planCardRect.w : 0, ch = planCardRect ? planCardRect.h : 0;
    if (fr0) {
      nx = Math.max(fr0.x, Math.min(fr0.x + fr0.w - cw, nx));
      ny = Math.max(fr0.y, Math.min(fr0.y + fr0.h - ch, ny));
    }
    planCard.x = nx; planCard.y = ny;
    draw();
  }
  function cardUp() {
    if (!cardDrag) return;
    cardDrag = null;
    if (map.dragging) map.dragging.enable();
  }
  // Touch equivalents. Without these the card was mouse-only, so on a phone —
  // where the backdrop is now click-through so the card CAN be reached — a finger
  // drag fell through to the map instead: it panned, selected a waypoint, or even
  // split a leg under the open panel, and the card stayed put with its resize grip
  // unreachable. Reuse the mouse handlers by passing the first touch through.
  const asMouse = e => (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
  function cardTouchStart(e) {
    const t = asMouse(e);
    if (!t) return;
    cardDown({ clientX: t.clientX, clientY: t.clientY,
      preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() });
  }
  function cardTouchMove(e) {
    if (!cardDrag) return;
    const t = asMouse(e);
    if (!t) return;
    e.preventDefault();               // we own the gesture — don't let the map pan
    cardMove({ clientX: t.clientX, clientY: t.clientY });
  }
  mapEl.addEventListener('mousedown', cardDown, true);
  window.addEventListener('mousemove', cardMove, true);
  window.addEventListener('mouseup', cardUp, true);
  mapEl.addEventListener('touchstart', cardTouchStart, true);
  window.addEventListener('touchmove', cardTouchMove, { capture: true, passive: false });
  window.addEventListener('touchend', cardUp, true);
  window.addEventListener('touchcancel', cardUp, true);
  function removeCardDrag() {
    mapEl.removeEventListener('mousedown', cardDown, true);
    window.removeEventListener('mousemove', cardMove, true);
    window.removeEventListener('mouseup', cardUp, true);
    mapEl.removeEventListener('touchstart', cardTouchStart, true);
    window.removeEventListener('touchmove', cardTouchMove, { capture: true });
    window.removeEventListener('touchend', cardUp, true);
    window.removeEventListener('touchcancel', cardUp, true);
    if (cardDrag && map.dragging) map.dragging.enable();
  }
  layerSel.onchange = function () {
    const chosen = layerSel.value;
    for (const n in layers) if (map.hasLayer(layers[n])) map.removeLayer(layers[n]);
    map.addLayer(layers[chosen]);
    applyMapOpacity();
    showRes();                 // a chart's own sharpest tiles set the dpi
  };

  opSlider.oninput = function () {
    mapOpacity = parseFloat(this.value) / 100;
    opVal.textContent = this.value + '%';
    applyMapOpacity();
  };
  opResetBtn.onclick = function (e) {
    e.preventDefault();
    opSlider.value = '80';                 // default map opacity (matches the toolbar slider)
    opSlider.oninput();
  };

  // Must detach from the SAME target the listener was added to (document, below).
  // Removing it from `window` left every open's handler alive, so a later Escape
  // — with no panel on screen — still ran restoreOrig() and reverted the overlay
  // toggles, base layer, map opacity and the placed card.
  function close() {
    setPrintBwPreview(false);
    map.off('zoomend', showRes);
    if (window.__exportShowRes === showRes) window.__exportShowRes = null;
    removeCardDrag();
    document.removeEventListener('keydown', onEsc);
    if (window.__exportSyncPlaceThrough === syncPlaceThrough) window.__exportSyncPlaceThrough = null;
    back.remove();
  }
  function dismissExport() {
    restoreOrig();
    close();
  }
  back._navaidClose = dismissExport;
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    // The panel is click-through, so another modal can be opened on top of it. Only
    // the topmost backdrop may act, or one Escape closed the flight-plan modal AND
    // silently reverted this panel's whole preview (matching the guard the other
    // modals in this file use).
    const backs = document.querySelectorAll('.modal-back');
    if (backs.length && backs[backs.length - 1] !== back) return;
    dismissExport();
  }

  exportBtn.onclick = () => {
    NavAid._restoreExport = restoreOrig;
    close();
    exportPNG();
  };
  printBtn.onclick = () => {
    NavAid._restoreExport = restoreOrig;
    close();
    exportPNG('print');
  };
  cancelBtn.onclick = function () {
    dismissExport();
  };

  printBtn.className = 'btn-secondary';   // the window is Export: one filled button
  btns.append(cancelBtn, printBtn, exportBtn);
  box.appendChild(btns);

  back.appendChild(box);
  // Dismissing via the backdrop must undo the preview like Cancel/Escape/X do;
  // closing without restoreOrig() left the panel's overlay/layer/opacity preview
  // applied permanently.
  back.onclick = e => { if (e.target === back) dismissExport(); };
  document.body.appendChild(back);
  // The floating panel leaves the map live under the pointer, so it is not aria-modal.
  makeWindowAccessible(back, box, title, { modal: !floatPanel });
  updateExportPageWarn();   // now in the DOM — set the initial warning state
  updateExportPlanCb();     // and the initial plan-checkbox enabled state + label
  // Safety net: even on desktop, if the floating panel can't fit the viewport
  // without scrolling, fall back to the centered ("mobile") modal.
  if (box.classList.contains('export-floating') && box.scrollHeight > box.clientHeight + 1) {
    floatPanel = false;
    box.classList.remove('export-floating');
    syncPlaceThrough();   // keeps the backdrop click-through if a card is placed
  }
  if (floatPanel && typeof floatingPanelPosition === 'function') {
    const r = box.getBoundingClientRect();
    const insp = document.getElementById('inspector');
    setFloatingPanelPosition(box, floatingPanelPosition(box, insp, r.left, r.top));
  } else if (!floatPanel) {
    const insp = document.getElementById('inspector');
    if (insp) insp.classList.add('hidden');
    // Hiding the panel behind a modal puts its stop button out of reach as surely as
    // closing it does.
    if (typeof window.speakOnDemandStop === 'function') window.speakOnDemandStop();
  }
  document.addEventListener('keydown', onEsc);
}

async function fetchTileBitmap(layer, coords, signal) {
  try {
    const r = await fetch(exportTileLayerUrl(layer, coords), { signal });
    if (r.status === 404) return { bmp: null, failed: false };
    if (!r.ok) return { bmp: null, failed: true };
    const blob = await r.blob();
    return { bmp: await window.createImageBitmap(blob), failed: false };
  } catch (e) {
    return { bmp: null, failed: true };
  }
}

// Save the framed map + route as a PNG, rendered at the highest practical
// native tile zoom (not the on-screen zoom) for maximum quality.
// Slice a fully-rendered A3 export canvas into two A4 tiles at the same scale
// (A3 = 2×A4). Landscape A3 → two A4 portrait halves (vertical cut); portrait
// A3 → two A4 landscape halves (horizontal cut). Halves abut exactly (no
// overlap, so 1:250 000 is preserved); a dashed cut/tape guide marks the shared
// edge and each page is labelled. Downloads two PNGs with A4 DPI metadata.
function exportA4x2Tiles(out, W, H, done, mode) {
  // Print sends both pages to one print window, page 1 then page 2; Save downloads them as two
  // files. (Print used to save the two files too: "png and print are the same?")
  const printing = mode === 'print';
  const pages = [];
  // pageOrient describes the assembled A3 sheet (the on-screen frame), same as
  // A3/A4: a landscape frame splits into two portrait A4 pages side-by-side
  // (vertical cut); a portrait frame splits into two landscape halves stacked
  // (horizontal cut), saved pre-rotated below so they still print portrait.
  const portraitPages = pageOrient !== 'portrait';
  const halfW = Math.floor(W / 2), halfH = Math.floor(H / 2);
  const tiles = portraitPages
    ? [{ sx: 0,     sy: 0, sw: halfW,     sh: H, seam: 'right',  n: 1, side: 'LEFT' },
       { sx: halfW, sy: 0, sw: W - halfW, sh: H, seam: 'left',   n: 2, side: 'RIGHT' }]
    : [{ sx: 0, sy: 0,     sw: W, sh: halfH,     seam: 'bottom', n: 1, side: 'TOP' },
       { sx: 0, sy: halfH, sw: W, sh: H - halfH, seam: 'top',    n: 2, side: 'BOTTOM' }];

  let i = 0;
  (function nextTile() {
    if (i >= tiles.length) {
      if (printing && pages.length) {
        openPrintWindow(pages, portraitPages ? 210 : 297, portraitPages ? 297 : 210);
      }
      done();
      return;
    }
    const t = tiles[i++];
    const c = document.createElement('canvas');
    c.width = t.sw; c.height = t.sh;
    const cx = c.getContext('2d');
    cx.drawImage(out, t.sx, t.sy, t.sw, t.sh, 0, 0, t.sw, t.sh);
    // WYSIWYG: each file is saved exactly as its half appears on screen.
    // Portrait halves carry portrait-A4 DPI; landscape halves carry
    // landscape-A4 DPI (pick Landscape in the print dialog for those).
    const paperW = portraitPages ? 210 : 297;
    const paperH = portraitPages ? 297 : 210;
    const ppmX = Math.round(c.width * 1000 / paperW);
    const ppmY = Math.round(c.height * 1000 / paperH);
    // Marks are sized in paper millimetres (via px-per-mm), not fixed pixels:
    // framed exports render at native tile zoom (thousands of px per page),
    // where a fixed 22px label would print ~2 mm tall and be illegible.
    drawA4x2TileMarks(cx, t, tiles.length, ppmX / 1000);
    const dl = (blob) => {
      if (printing) { pages.push(blob); nextTile(); return; }
      saveFile(blob, 'navigation-' + routeFileSlug() + '-A4x2-p' + t.n + 'of2-' + fileStamp() + '.png');
      setTimeout(nextTile, 400);   // stagger so the browser allows both downloads
    };
    c.toBlob(b => {
      // A null blob (canvas memory limits) must surface, not silently drop a
      // page — the user would tape together half a chart. Abort the sequence.
      if (!b) { refuse(S.errPngFail); done(); return; }
      b.arrayBuffer()
        .then(buf => dl(new Blob([injectPngPhys(buf, ppmX, ppmY)], { type: 'image/png' })))
        .catch(() => dl(b));
    }, 'image/png');
  })();
}

// Page label + dashed cut/tape guide on the edge shared with the other tile.
// Sized in paper millimetres via pxPerMm so the marks print the same physical
// size at any export resolution; label text comes from S (i18n) and the mm
// sizes are tunable (Page frame group).
function drawA4x2TileMarks(cx, t, total, pxPerMm) {
  const W = cx.canvas.width, H = cx.canvas.height;
  const mm = Math.max(0.5, pxPerMm || 1);
  cx.save();
  // page label (top-left, on a translucent chip so it reads over any chart)
  const sideKey = { LEFT: 'a4x2SideLeft', RIGHT: 'a4x2SideRight',
                    TOP: 'a4x2SideTop', BOTTOM: 'a4x2SideBottom' }[t.side];
  const label = S.a4x2TileLabel(t.n, total, S[sideKey] || t.side, t.n === 1 ? 2 : 1);
  const fontPx = Math.round(tune('a4x2MarkLabelMm') * mm);
  cx.font = 'bold ' + fontPx + 'px sans-serif';
  cx.textBaseline = 'top';
  const tw = cx.measureText(label).width;
  const pad = Math.round(fontPx * 0.3);
  cx.fillStyle = tune('a4x2MarkLabelBgColor');
  cx.fillRect(pad, pad, tw + pad * 2, fontPx + pad * 2);
  cx.fillStyle = tune('a4x2MarkLabelInkColor');
  cx.fillText(label, pad * 2, pad * 2);
  // dashed guide along the shared (seam) edge
  cx.strokeStyle = colorWithAlpha(tune('a4x2MarkGuideColor'), tune('a4x2MarkGuideAlpha'));
  cx.lineWidth = Math.max(1, tune('a4x2MarkGuideMm') * mm);
  cx.setLineDash([Math.round(tune('a4x2MarkGuideDashMm') * mm), Math.round(tune('a4x2MarkGuideGapMm') * mm)]);
  cx.beginPath();
  if (t.seam === 'right')       { cx.moveTo(W - 1, 0); cx.lineTo(W - 1, H); }
  else if (t.seam === 'left')   { cx.moveTo(1, 0);     cx.lineTo(1, H); }
  else if (t.seam === 'bottom') { cx.moveTo(0, H - 1); cx.lineTo(W, H - 1); }
  else                          { cx.moveTo(0, 1);     cx.lineTo(W, 1); }
  cx.stroke();
  cx.restore();
}

// Open the framed PNG in a new window sized to the exact paper millimetres with
// an @page rule, then fire the print dialog — so it prints 1:1 regardless of the
// printer's "fit to page" default (the only reliable way to hit the physical mm
// sizes). Non-framed falls back to printing the image on the default page.
// The page is printed from a hidden frame inside the app: the print dialog opens, and nothing
// else -- it used to open a new tab with the image as well ("print opens a print menu, and the
// page in a new window; can it be only the print menu?"). A frame needs no pop-up permission
// either, so a long export is never refused as a blocked pop-up. One image, or several -- the
// two halves of an A4x2 -- each a sheet of its own, printed once they have all loaded.
// A whole HTML document, printed without a tab: from a hidden frame in a browser, through the
// app's print plugin in the APK (native-print.js). The nav log is the one caller.
function printHtmlPage(html) {
  if (window.NavAidNativePrint && NavAidNativePrint.available() &&
      typeof NavAidNativePrint.printHtml === 'function') {
    NavAidNativePrint.printHtml(html);
    return;
  }
  const old = document.getElementById('navaid-print-frame');
  if (old) {
    if (typeof old.__navaidPrintCleanup === 'function') old.__navaidPrintCleanup();
    else old.remove();
  }
  const resumeTraffic = typeof window.trafficPauseForPrint === 'function'
    ? window.trafficPauseForPrint() : () => {};
  const frame = document.createElement('iframe');
  frame.id = 'navaid-print-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  const w = frame.contentWindow;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    frame.remove();
    resumeTraffic();
  };
  frame.__navaidPrintCleanup = cleanup;
  // A beat for the fonts and layout, as the tab version had.
  setTimeout(() => {
    try { w.addEventListener('afterprint', () => setTimeout(cleanup, 500)); } catch (e) { /* */ }
    try { w.focus(); w.print(); } catch (e) { cleanup(); }
    setTimeout(cleanup, 120000);
  }, 300);
}
function openPrintWindow(blobs, paperWmm, paperHmm) {
  const list = Array.isArray(blobs) ? blobs : [blobs];
  // The Android app prints through its own plugin (native-print.js): no frame there prints.
  if (window.NavAidNativePrint && NavAidNativePrint.available()) {
    NavAidNativePrint.printImages(list, paperWmm, paperHmm);
    return;
  }
  const urls = list.map(b => URL.createObjectURL(b));
  const old = document.getElementById('navaid-print-frame');
  if (old) {
    if (typeof old.__navaidPrintCleanup === 'function') old.__navaidPrintCleanup();
    else old.remove();
  }
  const resumeTraffic = typeof window.trafficPauseForPrint === 'function'
    ? window.trafficPauseForPrint() : () => {};
  const frame = document.createElement('iframe');
  frame.id = 'navaid-print-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Out of sight but laid out (display:none would print a blank page in some browsers).
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    urls.forEach(u => URL.revokeObjectURL(u));
    frame.remove();
    resumeTraffic();
  };
  frame.__navaidPrintCleanup = cleanup;
  const sized = (paperWmm && paperHmm)
    ? `@page{size:${paperWmm}mm ${paperHmm}mm;margin:0}img{width:${paperWmm}mm;height:${paperHmm}mm;display:block}`
    : `@page{margin:0}img{max-width:100%;display:block}`;
  const doc = frame.contentDocument;
  doc.open();
  doc.write('<!doctype html><html><head><meta charset="utf-8"><title>' +
    (S.printBtn || 'Print') + '</title><style>html,body{margin:0;padding:0}' + sized +
    'img{break-after:page;page-break-after:always}img:last-child{break-after:auto;page-break-after:auto}' +
    '</style></head><body>' + urls.map(() => '<img alt="">').join('') + '</body></html>');
  doc.close();
  const w = frame.contentWindow;
  const imgs = [...doc.querySelectorAll('img')];
  let left = imgs.length;
  if (!left) { cleanup(); return; }
  const go = () => {
    try { w.addEventListener('afterprint', () => setTimeout(cleanup, 500)); } catch (e) { /* */ }
    try { w.focus(); w.print(); } catch (e) { cleanup(); }
    setTimeout(cleanup, 120000);        // a print dialog left open, or a browser without afterprint
  };
  imgs.forEach((img, i) => {
    img.onload = () => { if (--left === 0) setTimeout(go, 60); };
    img.onerror = () => { cleanup(); };
    img.src = urls[i];
  });
}
// Resolution for the PNG and the print, a three-step slider in the dialog (device-local):
// High draws from the chart's sharpest tiles (about 390 dpi at 1:250 000), Medium (the
// default) at three quarters of that, Low at half -- from a level coarser, a quarter of the tiles, so it is quick.
// With no page chosen the same steps are 2x, 1.5x and 1x the screen's pixels.
const PRINT_RES_KEY = 'navaid.printRes';
const PRINT_RES_STEPS = ['low', 'medium', 'high'];
const PRINT_RES_SCALE = { low: 0.5, medium: 0.75, high: 1 };
function printRes() {
  try { const v = localStorage.getItem(PRINT_RES_KEY); return PRINT_RES_STEPS.indexOf(v) !== -1 ? v : 'medium'; }
  catch (e) { return 'medium'; }
}
window.printRes = printRes;
// "Black-and-white printer" in the Print dialog (device-local).
const PRINT_BW_KEY = 'navaid.printBw';
function printBwOn() {
  try { return localStorage.getItem(PRINT_BW_KEY) === '1'; } catch (e) { return false; }
}
window.printBwOn = printBwOn;
// The chart for a mono printer: grey, and lightened, so it is a pale ground and the black route
// over it reads. Canvas filters where the browser has them; otherwise the pixels, by hand.
const PRINT_BW_CHART_FILTER = 'grayscale(1) brightness(1.2) contrast(0.7)';
function printBwPixels(ctx, w, h) {
  try {
    const d = ctx.getImageData(0, 0, w, h);
    const px = d.data;
    for (let i = 0; i < px.length; i += 4) {
      const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      const v = 255 - (255 - y) * 0.6;            // lighter: a pale ground, not a dark one
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    ctx.putImageData(d, 0, 0);
  } catch (e) { /* a tile the canvas may not read: printed as it is */ }
}
// Something to watch while a page is made ("show a timer running for export, let the user know
// something is happening" -- "some progress bar"): a sharp A3 is a thousand tiles and half a
// minute. A small panel at the foot of the screen with a bar for the tiles fetched, the count,
// and the seconds running; then a "composing" step while the image is put together and saved.
function exportProgress(total) {
  const el = document.createElement('div');
  el.id = 'export-progress';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  const label = document.createElement('div');
  label.className = 'export-progress-label';
  const bar = document.createElement('progress');
  bar.max = Math.max(1, total);
  bar.value = 0;
  el.append(label, bar);
  document.body.appendChild(el);
  const t0 = Date.now();
  let done = 0, stage = 'tiles';
  const secs = () => Math.floor((Date.now() - t0) / 1000);
  const paint = () => {
    label.textContent = stage === 'tiles'
      ? (typeof S.exportProgressTiles === 'function' ? S.exportProgressTiles(done, total, secs())
        : 'Fetching the map: ' + done + ' / ' + total + ' tiles · ' + secs() + ' s')
      : (typeof S.exportProgressCompose === 'function' ? S.exportProgressCompose(secs())
        : 'Composing the page… ' + secs() + ' s');
    if (stage === 'tiles') bar.value = done; else bar.removeAttribute('value');   // indeterminate
  };
  paint();
  const timer = setInterval(paint, 250);
  return {
    tile() { done++; },
    compose() { stage = 'compose'; paint(); },
    close() { clearInterval(timer); el.remove(); },
  };
}

// The dpi a framed export gets at quality step `res`, for the readout beside Quality (null with
// no page: the image is then a multiple of the screen, not a paper size). A4 x2 cuts its two A4s
// from an A3-sized frame at the same scale, so it reads as A3.
function exportDpiFor(res) {
  const fr = typeof pageFrameRect === 'function' ? pageFrameRect() : null;
  if (!fr || fr.w < 4 || fr.h < 4 || !pageSize) return null;
  let base = null;
  for (const n in layers) if (map.hasLayer(layers[n])) base = layers[n];
  if (!base || !base._url) return null;
  const cs = [[fr.x, fr.y], [fr.x + fr.w, fr.y], [fr.x + fr.w, fr.y + fr.h], [fr.x, fr.y + fr.h]]
    .map(p => map.containerPointToLatLng(p));
  const nw = { lat: Math.max(...cs.map(c => c.lat)), lng: Math.min(...cs.map(c => c.lng)) };
  const se = { lat: Math.min(...cs.map(c => c.lat)), lng: Math.max(...cs.map(c => c.lng)) };
  const plan = exportPixelPlan(base, true, fr, nw, se, res);
  const longMm = pageSize === 'A4' ? 297 : 420;
  return Math.round(Math.max(plan.W, plan.H) / (longMm / 25.4));
}
window.exportDpiFor = exportDpiFor;

// Black-and-white, what you see is what prints: while the Print panel is open with the box
// ticked, the screen shows the chart and route the way the mono export draws them -- the same
// chart filter (on the map's tiles) and the same route colours (PRINT_BW_TUNES).
function setPrintBwPreview(on) {
  const was = document.documentElement.classList.contains('print-bw-preview');
  document.documentElement.classList.toggle('print-bw-preview', !!on);
  document.documentElement.style.setProperty('--print-bw-filter', PRINT_BW_CHART_FILTER);
  NavAid.printOverride = on ? PRINT_BW_TUNES : null;
  if (was !== !!on && typeof draw === 'function') draw();
}
window.setPrintBwPreview = setPrintBwPreview;

// The image an export will make, at quality step `res`: the tile zoom it draws from, the scale
// of its tile canvas, and the output size in pixels. Shared by exportPNG and the Print panel's
// dpi readout, so the number beside Quality is the number the file gets.
function exportPixelPlan(base, framed, fr, bbNWll, bbSEll, res) {
  const nativeMax = base.options.maxNativeZoom || base.options.maxZoom || 13;
  const mapZoom = map.getZoom();
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const safari = /AppleWebKit/.test(ua) && !/Chrome|Chromium|Android/.test(ua);
  const android = /Android/.test(ua);
  // Pixels per canvas: Safari's own ceiling; a phone's memory in the APK / Android (two canvases
  // of 32 M is ~250 MB); more on a computer.
  const MAX_AREA = safari ? 16000000 : android ? 32000000 : 48000000;
  const MAX_SIDE = 16384;
  const MAX_TILES = 1200;
  // Output pixels per screen pixel, and the tile zoom they are drawn from.
  let z = framed ? nativeMax : Math.min(nativeMax, Math.max(7, Math.ceil(mapZoom + 1)));
  const resScale = PRINT_RES_SCALE[res] || 1;
  let pps = (framed ? Math.pow(2, z - mapZoom) : 2) * resScale;
  let bbNWP, bbSEP, Wbb, Hbb, k = 1;
  const measure = () => {
    bbNWP = map.project([bbNWll.lat, bbNWll.lng], z);
    bbSEP = map.project([bbSEll.lat, bbSEll.lng], z);
    Wbb = Math.round(bbSEP.x - bbNWP.x);
    Hbb = Math.round(bbSEP.y - bbNWP.y);
    return Math.ceil(Wbb / 256 + 1) * Math.ceil(Hbb / 256 + 1);
  };
  while (z > 7 && measure() > MAX_TILES) { z--; if (framed) pps = Math.pow(2, z - mapZoom) * resScale; }
  measure();
  for (let guard = 0; guard < 8; guard++) {
    k = pps / Math.pow(2, z - mapZoom);              // the tile canvas's scale against zoom z
    const f = Math.min(1,
      Math.sqrt(MAX_AREA / Math.max(1, Wbb * k * Hbb * k)),
      Math.sqrt(MAX_AREA / Math.max(1, fr.w * pps * fr.h * pps)),
      MAX_SIDE / Math.max(1, Wbb * k, Hbb * k, fr.w * pps, fr.h * pps));
    pps *= f; k *= f;
    // Under half the tiles' own detail, a level coarser carries the same picture in a quarter
    // of the tiles.
    if (k <= 0.5 + 1e-9 && z > 7) { z--; measure(); continue; }
    break;
  }
  // Whole-pixel tiles, so they lie edge to edge with no hairline between them.
  const ts = Math.max(1, Math.round(256 * k));
  k = ts / 256;
  pps = k * Math.pow(2, z - mapZoom);

  const W = Math.round(fr.w * pps);
  const H = Math.round(fr.h * pps);
  return { z, pps, k, ts, bbNWP, bbSEP, Wbb, Hbb, W, H, mapZoom };
}

function exportPNG(mode) {
  // Export matches the screen view exactly, including map bearing.
  // Tiles are fetched north-up (axis-aligned) for a bounding box that covers
  // all 4 frame corners, composited onto an intermediate canvas, then drawn
  // onto the output canvas with the bearing rotation applied.  The route
  // overlay uses normal screen coords (which already encode bearing via
  // latLngToContainerPoint) so the same scale/translate works for any bearing.
  NavAid.exporting = true;
  const exportBearing = map.getBearing ? map.getBearing() : 0;

  const framed = !!pageFrameRect();
  const fr = pageFrameRect() || { x: 0, y: 0, w: vw(), h: vh() };
  if (fr.w < 4 || fr.h < 4) { NavAid.exporting = false; return; }

  let base = null, baseName = 'map';
  for (const n in layers) {
    if (map.hasLayer(layers[n])) { base = layers[n]; baseName = n; }
  }
  if (!base || !base._url) { NavAid.exporting = false; return; }

  // Lock map interaction for the duration of the async tile fetch.  The
  // route overlay is composited using live proj() after the awaited tiles
  // resolve; if the user panned / zoomed / rotated during "Saving…", the
  // overlay would drift relative to the captured tile bounding box and the
  // saved PNG would be misaligned. Remember each handler's
  // pre-export state so we restore exactly what the user had.
  const _handlers = ['dragging', 'scrollWheelZoom', 'doubleClickZoom',
                     'touchZoom', 'boxZoom', 'keyboard', 'touchRotate'];
  const _handlerWas = {};
  for (const h of _handlers) {
    if (map[h] && typeof map[h].enabled === 'function' && map[h].enabled()) {
      _handlerWas[h] = true;
      map[h].disable();
    }
  }
  // The rotate dial is a Leaflet control that calls map.setBearing directly,
  // so the handlers above don't cover it — block pointer events too.
  const _rotEl = document.querySelector('.rotate-ctrl');
  const _prevRotPE = _rotEl ? _rotEl.style.pointerEvents : '';
  if (_rotEl) _rotEl.style.pointerEvents = 'none';
  function unlockMap() {
    for (const h in _handlerWas) map[h].enable();
    if (_rotEl) _rotEl.style.pointerEvents = _prevRotPE;
  }

  // Geographic centre of the frame (stays constant regardless of bearing).
  const frameCenterLL = map.containerPointToLatLng([fr.x + fr.w / 2, fr.y + fr.h / 2]);

  // All 4 frame corners → axis-aligned lat/lng bounding box for tile fetching.
  const c0 = map.containerPointToLatLng([fr.x,          fr.y         ]);
  const c1 = map.containerPointToLatLng([fr.x + fr.w,   fr.y         ]);
  const c2 = map.containerPointToLatLng([fr.x + fr.w,   fr.y + fr.h  ]);
  const c3 = map.containerPointToLatLng([fr.x,          fr.y + fr.h  ]);
  const bbNWll = { lat: Math.max(c0.lat, c1.lat, c2.lat, c3.lat),
                   lng: Math.min(c0.lng, c1.lng, c2.lng, c3.lng) };
  const bbSEll = { lat: Math.min(c0.lat, c1.lat, c2.lat, c3.lat),
                   lng: Math.max(c0.lng, c1.lng, c2.lng, c3.lng) };

  // How sharp: a framed page (A4 / A3) wants the chart's sharpest tiles (maxNativeZoom), at
  // 1:250 000 about 390 dpi on CVFR; with no page the screen's view, at twice its pixels.
  //
  // It used to stop at 300 tiles and drop a whole zoom level past that, which halved the
  // resolution: A3, and an A4 on a rotated map (it needs a bigger square of map to cut the
  // turned page from), came out at about 197 dpi -- reported: "what's the png dpi? seems not
  // very good". The limit is the image now, not the tile count: the largest canvas this
  // browser makes (Safari about 16.7 M pixels, others far more; kept to 48 M here for the
  // memory of two of them), and when a page is larger than that the image is scaled down
  // smoothly from the sharp tiles instead of a level coarser.
  const plan = exportPixelPlan(base, framed, fr, bbNWll, bbSEll, printRes());
  const { z, pps, k, ts, bbNWP, bbSEP, Wbb, Hbb, W, H } = plan;
  const Wc = Math.ceil(Wbb * k), Hc = Math.ceil(Hbb * k);

  // Intermediate canvas: north-up tile composite covering the bounding box.
  const tileCanvas = document.createElement('canvas');
  tileCanvas.width  = Wc;
  tileCanvas.height = Hc;
  const tc = tileCanvas.getContext('2d');
  const bw = printBwOn();
  tc.fillStyle = bw ? PRINT_BW_TUNES.exportBgColor : tune('exportBgColor');
  tc.fillRect(0, 0, Wc, Hc);

  const out = document.createElement('canvas');
  out.width  = W;
  out.height = H;
  const o = out.getContext('2d');
  o.fillStyle = bw ? PRINT_BW_TUNES.exportBgColor : tune('exportBgColor');
  o.fillRect(0, 0, W, H);

  const btn = document.getElementById('print');
  const btnLabel = btn.textContent;
  btn.textContent = S.saving;
  btn.disabled = true;

  // Gather the covering tiles.
  // Clip the tile grid to the chart's published coverage when the layer
  // declares one (chart layers only cover Israel + adjacent VFR
  // airspace).  Tiles outside that box return 404, which used to be reported
  // as "X of Y map tiles failed to load" even though they are expected blanks
  // outside the chart.  Areas outside chartBounds simply stay as the dark
  // canvas background, which matches what the user sees on screen.
  let txMin = Math.floor(bbNWP.x / 256);
  let txMax = Math.floor(bbSEP.x / 256);
  let tyMin = Math.floor(bbNWP.y / 256);
  let tyMax = Math.floor(bbSEP.y / 256);
  const cb = base.options.chartBounds;
  if (cb) {
    const cbNW = map.project([cb.north, cb.west], z);
    const cbSE = map.project([cb.south, cb.east], z);
    txMin = Math.max(txMin, Math.floor(cbNW.x / 256));
    txMax = Math.min(txMax, Math.floor(cbSE.x / 256));
    tyMin = Math.max(tyMin, Math.floor(cbNW.y / 256));
    tyMax = Math.min(tyMax, Math.floor(cbSE.y / 256));
  }
  // Fetch each tile first so we can distinguish HTTP 404 (expected outside the
  // chart's published coverage) from real failures (network, 5xx, decode).
  // Only the latter count toward the "X of Y tiles failed" alert; a 404 just
  // leaves the dark canvas backdrop showing in that area, matching what the
  // user already sees on screen.
  const jobs = [];
  for (let tx = txMin; tx <= txMax; tx++) {
    for (let ty = tyMin; ty <= tyMax; ty++) {
      const job = {
        // Whole-pixel steps of ts from one fixed origin: neighbours meet exactly.
        dx: tx * ts - Math.round(bbNWP.x * k),
        dy: ty * ts - Math.round(bbNWP.y * k),
        bmp: null,
        failed: false,
      };
      const coords = { z, x: tx, y: ty };
      // Fetched through the pool below, not all at once: a sharp A3 is up to ~1,000 tiles, and
      // firing them together had a tenth time out while queued -- grey patches in the print.
      // The 20 s clock starts when a tile's own request does; a failure is tried once more.
      const fetchOnce = () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 20000);
        return fetchTileBitmap(base, coords, ctrl.signal)
          .then(result => { job.bmp = result.bmp; job.failed = result.failed; })
          .catch(() => { job.failed = true; })
          .then(() => clearTimeout(timer));
      };
      job.run = () => fetchOnce().then(() => (job.failed && !job.bmp ? fetchOnce() : null));
      jobs.push(job);
    }
  }
  const progress = exportProgress(jobs.length);
  for (const j of jobs) { const run = j.run; j.run = () => run().then(() => progress.tile()); }
  const POOL = 16;
  let nextJob = 0;
  const worker = () => (nextJob < jobs.length ? jobs[nextJob++].run().then(worker) : Promise.resolve());
  const pool = Promise.all(Array.from({ length: Math.min(POOL, jobs.length) }, worker));
  for (const j of jobs) j.done = pool;

  Promise.all(jobs.map(j => j.done)).then(() => {
    progress.compose();
    let failed = 0;
    for (const j of jobs) {
      if (j.bmp) {
        try { tc.drawImage(j.bmp, j.dx, j.dy, ts, ts); }
        catch (e) { failed++; }
      } else if (j.failed) {
        failed++;
      }
    }
    // Black and white: the grey filter is applied as the chart is drawn onto the page below, or
    // -- where the browser has no canvas filter -- to these pixels in place. A third canvas the
    // size of this one, as it was, is the one too many on a phone near its memory limit.
    const filterOnDraw = bw && ('filter' in o);
    if (bw && !filterOnDraw) printBwPixels(tc, Wc, Hc);

    // Draw the tile canvas onto the output, rotated by the map bearing so the
    // result matches the screen view.  The frame centre in tile-canvas space
    // maps to the output centre; rotation is clockwise by exportBearing.
    // globalAlpha honours the Map-opacity slider so dim tiles on screen also
    // export dim; overlays drawn after restore() stay at full alpha.
    const fcP = map.project([frameCenterLL.lat, frameCenterLL.lng], z);
    const fcx = fcP.x * k - Math.round(bbNWP.x * k);
    const fcy = fcP.y * k - Math.round(bbNWP.y * k);
    o.save();
    o.translate(W / 2, H / 2);
    o.rotate(exportBearing * Math.PI / 180);
    o.translate(-fcx, -fcy);
    o.globalAlpha = (typeof mapOpacity === 'number') ? mapOpacity : 1;
    if (filterOnDraw) o.filter = PRINT_BW_CHART_FILTER;
    o.drawImage(tileCanvas, 0, 0);
    if (filterOnDraw) o.filter = 'none';
    o.restore();

    // Route overlay: screen coords already encode bearing, so the standard
    // scale/translate maps them correctly onto the rotated tile output.
    const s = W / fr.w;
    const prevOctx = octx;
    octx = o;
    // The route in black and white, for this draw only: synchronous, so the screen's own
    // redraws never see it.
    const prevOverride = NavAid.printOverride;
    if (bw) NavAid.printOverride = PRINT_BW_TUNES;
    // Symbols size themselves geographically (printPxPerMm, = 250/metresPerPixel
    // at 1:250,000), identical on screen and here — so the export is a faithful
    // scaled copy of what you arranged on screen and lands at the intended
    // physical mm. No export-time size override needed.
    o.save();
    o.scale(s, s);
    o.translate(-fr.x, -fr.y);
    try {
      drawNavWaypoints();
      drawCommChangeRings();
      drawAirfields();
      // Draw VOR stations when the live "Show VOR stations" toggle is on, or —
      // even with it off — when the export carries VOR info (the plan card's
      // Radial/DME columns), so the chart shows where those readings reference.
      // Mirror the plan card's own gate (draw.js): a reference VOR that actually
      // resolves via activeVor() (not a stale/unloaded ident), or any per-leg VOR.
      const exportHasVorInfo = !!planCard &&
        typeof flightPlanCardHasVorInfo === 'function' && flightPlanCardHasVorInfo();
      drawVors(exportHasVorInfo);
      if (typeof drawVorCourses === 'function') drawVorCourses();   // the pilot's courses out of a VOR
      drawLegs();
      drawWaypoints();
      // The radial/DME arrows, as on the screen (asked: "Vor arrow shows up in print? If not,
      // it should"). Black under black-and-white printing (PRINT_BW_TUNES.vorFixColor).
      if (typeof drawVorFixLines === 'function') drawVorFixLines();
      drawNotes();
      if (typeof flushKites === 'function') flushKites();   // above the callouts
      drawPlanCard();        // flight-plan card placed in the export modal
      o.restore();
    } finally {
      octx = prevOctx;
      NavAid.printOverride = prevOverride;
    }

    // A4×2: the frame is A3-sized — slice it into two A4 tiles at the same
    // 1:250 000 scale (no A3 printer needed) instead of one A3 PNG.
    if (pageSize === 'A4x2') {
      // Teardown runs in the completion callback, mirroring the single-page
      // path's toBlob callback: the Save button stays disabled and
      // NavAid.exporting stays true until both tile downloads have fired,
      // so a second export can't start mid-tiling.
      exportA4x2Tiles(out, W, H, () => {
        progress.close();
        btn.textContent = btnLabel;
        btn.disabled = false;
        unlockMap();
        NavAid.exporting = false;
        if (typeof NavAid._restoreExport === 'function') NavAid._restoreExport();
        if (failed > 0) refuse(S.errTilesFail(failed, jobs.length));
      }, mode);
      return;
    }

    out.toBlob(b => {
      progress.close();
      btn.textContent = btnLabel;
      btn.disabled = false;
      unlockMap();
      NavAid.exporting = false;
      if (typeof NavAid._restoreExport === 'function') NavAid._restoreExport();
      if (!b) { refuse(S.errPngFail); return; }

      // Embed physical DPI metadata so the PNG prints at the correct
      // physical size on A3 / A4 at 1:250,000 scale.
      const printing = mode === 'print';
      const mm = pageSize === 'A4' ? [210, 297] : [297, 420];
      const paperW = pageOrient === 'portrait' ? mm[0] : mm[1];
      const paperH = pageOrient === 'portrait' ? mm[1] : mm[0];
      const deliver = function (blob) {
        if (printing) {
          openPrintWindow(blob, (framed && pageSize) ? paperW : 0, (framed && pageSize) ? paperH : 0);
          return;
        }
        saveFile(blob, 'navigation-' + routeFileSlug() + '-' + (pageSize || baseName) +
                 '-' + fileStamp() + '.png');
      };
      if (framed && pageSize) {
        const ppmX = Math.round(W * 1000 / paperW);
        const ppmY = Math.round(H * 1000 / paperH);
        b.arrayBuffer().then(buf => {
          deliver(new Blob([injectPngPhys(buf, ppmX, ppmY)], { type: 'image/png' }));
        }).catch(function () { deliver(b); });
      } else {
        // No page: the image is the screen at pps times its pixels, so it says so (96 dpi a CSS
        // pixel) and prints at the size it was on screen instead of whatever a viewer guesses.
        const ppm = Math.round(pps * 96 / 0.0254);
        b.arrayBuffer().then(buf => {
          deliver(new Blob([injectPngPhys(buf, ppm, ppm)], { type: 'image/png' }));
        }).catch(function () { deliver(b); });
      }
      if (failed > 0) refuse(S.errTilesFail(failed, jobs.length));
    }, 'image/png');
  }).catch(err => {
    // A synchronous throw in the .then body (for example drawImage on a malformed
    // bitmap) would otherwise leave the button disabled forever. Restore
    // the UI so the user can retry, and surface the failure.
    console.warn('PNG export pipeline failed:', err);
    progress.close();
    btn.textContent = btnLabel;
    btn.disabled = false;
    unlockMap();
    NavAid.exporting = false;
    if (typeof NavAid._restoreExport === 'function') NavAid._restoreExport();
    refuse(S.errPngFail);
  });
}

// Inject a pHYs (physical pixel dimensions) chunk into a PNG blob so that
// the image prints at the intended physical size when the print dialog uses
// the embedded DPI rather than scaling to fit the page.
function injectPngPhys(buf, ppmX, ppmY) {
  // PNG format: 8-byte signature, then a series of chunks.
  // Each chunk: 4 bytes length (big-endian), 4 bytes type, data, 4 bytes CRC.
  // The first chunk is always IHDR (13 bytes data).  pHYs must follow IHDR.
  const view = new DataView(buf);
  const ihdrLen = view.getUint32(8);                    // should be 13
  const ihdrStart = 12;                                  // after length field
  const type = String.fromCharCode(view.getUint8(ihdrStart), view.getUint8(ihdrStart + 1),
                                    view.getUint8(ihdrStart + 2), view.getUint8(ihdrStart + 3));
  if (type !== 'IHDR') return buf;                      // not a valid PNG
  const insOff = ihdrStart + 4 + ihdrLen + 4;            // after IHDR data + CRC

  // Build pHYs chunk (9 bytes data).
  const physData = new ArrayBuffer(9);
  const pv = new DataView(physData);
  pv.setUint32(0, ppmX);
  pv.setUint32(4, ppmY);
  pv.setUint8(8, 1);                                     // unit = metre

  // CRC covers type + data.
  const crcBytes = new Uint8Array(4 + 9);
  crcBytes[0] = 112; crcBytes[1] = 72; crcBytes[2] = 89; crcBytes[3] = 115; // "pHYs"
  crcBytes.set(new Uint8Array(physData), 4);
  const crc = pngCrc(crcBytes);

  const chunk = new ArrayBuffer(21);                     // 4 len + 4 type + 9 data + 4 crc
  const cv = new DataView(chunk);
  cv.setUint32(0, 9);                                    // data length
  cv.setUint32(4, 0x70485973);                            // "pHYs"
  new Uint8Array(chunk, 8, 9).set(new Uint8Array(physData));
  cv.setUint32(17, crc);                                  // CRC at byte 17 (after 8+9)

  // Splice the pHYs chunk after IHDR.
  const out = new Uint8Array(buf.byteLength + 21);
  out.set(new Uint8Array(buf, 0, insOff), 0);
  out.set(new Uint8Array(chunk), insOff);
  out.set(new Uint8Array(buf, insOff), insOff + 21);
  return out.buffer;
}

// CRC-32 for PNG (IEEE polynomial, init 0xFFFFFFFF, final XOR 0xFFFFFFFF).
const PNG_CRC_TABLE = (function () {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function pngCrc(data) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) c = PNG_CRC_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// --- fly the route (Google Earth) -----------------------------------
async function flyRoute() {
  if (state.waypoints.length < 2) {
    refuse(S.errNeedWps);
    return;
  }
  if (airfields === null && typeof loadAirfields === 'function') {
    await loadAirfields();
  }
  const wps = state.waypoints;
  // Height of the airfield a waypoint sits on, if any.
  const fieldGroundM = i => {
    const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wps[i]) : null;
    const elevFt = af && Number(af.elev_ft);
    return Number.isFinite(elevFt) ? Math.round(elevFt * 0.3048) : null;
  };
  // Same lookup, but only the route's two ends sit ON the ground in the tour.
  const endpointGroundM = i =>
    (i === 0 || i === wps.length - 1) ? fieldGroundM(i) : null;
  // A leg with no altitude borrows the route's own numbers before inventing one:
  // the next leg ahead that has an altitude, else the last one behind it. The
  // departure leg out of an airfield is the common case — it is usually left
  // blank while the cruise legs are filled in, and climbing out to the cruise
  // height is what the aircraft does anyway.

  // Only when the whole route is blank: fly kmlUnsetLegAglFt above the ground
  // rather than the old absolute 0 m, which put the camera at sea level —
  // underground over any terrain. Departing an airfield, "the ground" is that
  // field's elevation (so the leg holds one height, as the aircraft would); with
  // no field to measure from, relativeToGround lets Earth follow the terrain.
  const unsetAglM = () => Math.round(_kmlUnsetLegAglFt() * 0.3048);

  // Same resolution every export uses (routeExportAltitudeFt). The tour is the one
  // consumer that can express height-above-ground, so when the answer is a guess
  // AND the leg starts nowhere near a field, it flies relativeToGround instead of
  // an absolute height — that is what stops the camera going underground.
  const legAlt = legIdx => {
    const leg = state.legs[legIdx];
    if (!leg) return { alt: altitudeMetersForExport(_unknownProfileAltFt()), mode: 'absolute' };
    const fieldFt = fieldGroundM(legIdx) !== null ? fieldGroundM(legIdx) / 0.3048 : null;
    const r = routeExportAltitudeFt(legIdx, { departureFieldFt: fieldFt });
    if (r.source === 'assumed') return { alt: unsetAglM(), mode: 'relativeToGround' };
    return { alt: altitudeMetersForExport(r.ft), mode: 'absolute' };
  };
  const altAt = i => {
    const groundM = endpointGroundM(i);
    if (groundM !== null) return { alt: groundM, mode: 'absolute' };
    return legAlt(Math.min(i, state.legs.length - 1));
  };
  const altM = i => altAt(i).alt;
  const inboundHeading = i => {
    if (i <= 0) return geo(wps[0], wps[1]).brg;
    return geo(wps[i - 1], wps[i]).brg;
  };
  const outboundHeading = i => geo(wps[i], wps[i + 1]).brg;
  const normalizeHeading = hdg => ((hdg % 360) + 360) % 360;
  const signedHeadingDelta = (from, to) =>
    (((normalizeHeading(to) - normalizeHeading(from)) % 360) + 540) % 360 - 180;
  const blendHeading = (from, to, f) => normalizeHeading(from + signedHeadingDelta(from, to) * f);
  const pointAlongLeg = (from, to, bufferNm, fromEnd) => {
    const { dist } = geo(from, to);
    if (!Number.isFinite(dist) || dist <= 0) return { lat: to.lat, lng: to.lng };
    const f = fromEnd
      ? Math.max(0, 1 - bufferNm / dist)
      : Math.min(1, bufferNm / dist);
    return {
      lat: from.lat + (to.lat - from.lat) * f,
      lng: from.lng + (to.lng - from.lng) * f,
    };
  };
  const turnBufferNm = i => {
    const inDist = geo(wps[i - 1], wps[i]).dist;
    return Math.max(0, Math.min(0.5, inDist * 0.15));
  };
  const tourFractions = (legIndex, dist) => {
    const out = [];
    const add = f => {
      const x = Math.max(0, Math.min(1, f));
      if (x > 0 && !out.some(v => Math.abs(v - x) < 1e-4)) out.push(x);
    };
    const steps = Math.max(1, Math.ceil(dist / 1.5));
    for (let s = 1; s <= steps; s++) add(s / steps);
    if (legIndex < wps.length - 2 && dist > 0) add(1 - turnBufferNm(legIndex + 1) / dist);
    return out.sort((a, b) => a - b);
  };

  function downloadKml() {
    const esc = escapeXml;               // one escaper, defined in core.js
    const cameraAt = (pos, alt, hdg, pad, altMode = 'absolute') =>
      pad + '<Camera>\n' +
      pad + '  <longitude>' + pos.lng + '</longitude>\n' +
      pad + '  <latitude>' + pos.lat + '</latitude>\n' +
      pad + '  <altitude>' + alt + '</altitude>\n' +
      pad + '  <heading>' + hdg.toFixed(1) + '</heading>\n' +
      pad + '  <tilt>70</tilt>\n' +
      pad + '  <roll>0</roll>\n' +
      pad + '  <altitudeMode>' + altMode + '</altitudeMode>\n' +
      pad + '</Camera>\n';
    const camera = (i, pad, hdg = inboundHeading(i)) => {
      const a = altAt(i);
      return cameraAt(wps[i], a.alt, hdg, pad, a.mode);
    };
    // Every duration goes through here, so scaling once covers legs, turns and the
    // opening fly-to alike. kmlTourMinSegSec is an absolute floor — Earth stutters
    // on sub-tenth-second moves, which 4x speed on a dense route would produce.
    const tourScale = 1 / geTourSpeed();
    const flyToCamera = (pos, alt, hdg, dur, mode, altMode = 'absolute') =>
      '    <gx:FlyTo>\n' +
      '      <gx:duration>' +
      Math.max(_kmlTourMinSegSec(), dur * tourScale).toFixed(2) +
      '</gx:duration>\n' +
      '      <gx:flyToMode>' + mode + '</gx:flyToMode>\n' +
      cameraAt(pos, alt, hdg, '      ', altMode) +
      '    </gx:FlyTo>\n';
    const flyTo = (i, dur, mode, hdg = inboundHeading(i)) => {
      const a = altAt(i);
      return flyToCamera(wps[i], a.alt, hdg, dur, mode, a.mode);
    };
    let lastTourHeading = null;
    const continuousHeading = hdg => {
      let next = normalizeHeading(hdg);
      if (lastTourHeading !== null) {
        while (next - lastTourHeading > 180) next -= 360;
        while (next - lastTourHeading < -180) next += 360;
      }
      lastTourHeading = next;
      return next;
    };
    let tour = flyTo(0, 2, 'smooth', continuousHeading(outboundHeading(0)));
    for (let i = 0; i < wps.length - 1; i++) {
      const leg = state.legs[i];
      const from = wps[i];
      const to = wps[i + 1];
      const { dist } = geo(from, to);
      const durH = leg && leg.flightSpeed > 0 ? dist / leg.flightSpeed : 0;
      const legDur = Math.max(_kmlTourLegMinSec(),
        Math.min(_kmlTourLegMaxSec(), durH * 60 * _kmlTourSecPerFlightMin()));
      const legHdg = outboundHeading(i);
      const hasTurn = i < wps.length - 2 && dist > 0;
      const turnStartF = hasTurn ? Math.max(0, 1 - turnBufferNm(i + 1) / dist) : 1;
      const nextHdg = hasTurn ? outboundHeading(i + 1) : legHdg;
      const turnDur = hasTurn
        ? Math.min(4, Math.max(1.5, Math.abs(signedHeadingDelta(legHdg, nextHdg)) / 30))
        : 0;
      let prevF = 0;
      for (const f of tourFractions(i, dist)) {
        const pos = pointAlongLeg(from, to, dist * f, false);
        const inTurn = hasTurn && f >= turnStartF;
        const turnPart = inTurn && turnStartF < 1 ? (f - turnStartF) / (1 - turnStartF) : 0;
        const hdg = inTurn ? blendHeading(legHdg, nextHdg, turnPart) : legHdg;
        let segDur = legDur * (f - prevF);
        if (hasTurn && f > turnStartF && turnStartF < 1) {
          const a = Math.max(prevF, turnStartF);
          const turnSegPart = (f - a) / (1 - turnStartF);
          segDur = Math.max(segDur, turnDur * turnSegPart);
        }
        // Named for what it is: `a` collided with the turn-fraction `a` above.
        const altInfo = f >= 1 ? altAt(i + 1) : legAlt(i);
        tour += flyToCamera(pos, altInfo.alt, continuousHeading(hdg),
          Math.max(0.6, segDur), 'smooth', altInfo.mode);
        prevF = f;
      }
    }
    const coords = wps.map(w => w.lng + ',' + w.lat + ',0').join(' ');
    const points = wps.map((w, i) =>
      '  <Placemark><name>' + esc(wpLabel(i)) + '</name>' +
      '<Point><coordinates>' + w.lng + ',' + w.lat + ',0</coordinates></Point>' +
      '</Placemark>').join('\n');
    const kml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<kml xmlns="http://www.opengis.net/kml/2.2" ' +
      'xmlns:gx="http://www.google.com/kml/ext/2.2">\n<Document>\n' +
      '  <name>' + S.kmlDocName + '</name>\n' +
      camera(0, '  ') +
      '  <Placemark><name>' + S.kmlRouteName + '</name>\n' +
      '    <Style><LineStyle><color>ff3399ff</color><width>3</width></LineStyle></Style>\n' +
      '    <LineString><tessellate>1</tessellate>\n' +
      '      <coordinates>' + coords + '</coordinates>\n' +
      '    </LineString>\n  </Placemark>\n' + points + '\n' +
      '  <gx:Tour><name>' + S.kmlTourName + '</name>\n    <gx:Playlist>\n' +
      tour + '    </gx:Playlist>\n  </gx:Tour>\n' +
      '</Document>\n</kml>\n';
    const blob = new Blob([kml],
      { type: 'application/vnd.google-earth.kml+xml' });
    saveFile(blob, 'navaid-flythrough-' + routeFileSlug() + '-' + fileStamp() + '.kml');
  }

  async function onPick(mode) {
    if (mode === 'web') {
      if (!(await appConfirm(S.geWebConfirm))) return;
      // Validate the first waypoint's coords before string concatenation so a
      // malformed lat/lng (e.g. from a tampered import) can't leak into the
      // URL. heading()/altM() are already bounded numerics by construction.
      const lat = Number(wps[0].lat), lng = Number(wps[0].lng);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
          !Number.isFinite(lng) || lng < -180 || lng > 180) {
        refuse(S.errBadCoords);
        return;
      }
      const url = 'https://earth.google.com/web/@' +
        lat.toFixed(6) + ',' + lng.toFixed(6) + ',' + altM(0) + 'a,' +
        outboundHeading(0).toFixed(1) + 'h,70t';
      window.open(url, '_blank', 'noopener');
      downloadKml();
      return;
    }

    if (!(await appConfirm(S.flyConfirm))) return;
    downloadKml();
  }

  const back = document.createElement('div');
  back.className = 'modal-back';
  const box = document.createElement('div');
  box.className = 'modal';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = S.chooseGeMode;
  addModalCloseX(box, () => { document.removeEventListener('keydown', onEsc); back.remove(); });
  // Playback speed lives in the dialog rather than the toolbar: it only means
  // anything at export time, and the pick is remembered for the next export.
  const speedRow = document.createElement('label');
  speedRow.className = 'modal-row';
  speedRow.id = 'ge-tour-speed-row';
  const speedLabel = document.createElement('span');
  speedLabel.textContent = S.geTourSpeed;
  const speedSel = document.createElement('select');
  speedSel.id = 'ge-tour-speed';
  for (const m of GE_TOUR_SPEEDS) {
    const o = document.createElement('option');
    o.value = String(m);
    o.textContent = S.geTourSpeedOpt(m);
    speedSel.appendChild(o);
  }
  speedSel.value = String(geTourSpeed());
  speedSel.onchange = () => { speedSel.value = String(setGeTourSpeed(speedSel.value)); };
  speedRow.append(speedLabel, speedSel);
  const btns = document.createElement('div');
  btns.className = 'modal-btns';
  function onEsc(e) { if (e.key === 'Escape') close(); }
  function close() { document.removeEventListener('keydown', onEsc); back.remove(); }
  back._navaidClose = close;
  for (const [label, mode] of [[S.geModeWeb, 'web'], [S.geModeApp, 'app']]) {
    const b = document.createElement('button');
    b.textContent = label;
    b.dataset.mode = mode;
    b.onclick = () => { close(); onPick(mode); };
    btns.appendChild(b);
  }
  const cancel = document.createElement('button');
  cancel.textContent = S.cancel;
  cancel.className = 'modal-cancel';
  cancel.onclick = close;
  btns.prepend(cancel);
  box.append(title, speedRow, btns);
  back.appendChild(box);
  back.onclick = e => { if (e.target === back) close(); };
  document.body.appendChild(back);
  document.addEventListener('keydown', onEsc);
}

// --- route persistence ----------------------------------------------
const STORE_KEY = 'navaid.route';
let persistTimer = null;
let quotaWarned = false;                // stop scheduling after a quota failure
// An empty route is stored as the *absence* of the key, not an empty object, so
// a fresh boot (or a clear-store reload) leaves navaid.route truly cleared
// rather than re-writing "{waypoints:[]…}".
function routeIsEmpty() {
  if (state.waypoints.length || state.legs.length || state.notes.length) return false;
  // Also persist when only suppressions / a non-calm wind remain, so the
  // empty-route key-removal doesn't silently drop them (both are in the snapshot).
  const sup = (typeof routeCommChangeSuppressions === 'function') ? routeCommChangeSuppressions() : null;
  if (sup && sup.length) return false;
  if (Array.isArray(state.vorCourses) && state.vorCourses.length) return false;
  const w = (typeof encodeWind === 'function') ? encodeWind(state.wind) : null;
  if (w && w.speed > 0) return false;
  return true;
}
function writeRoute() {
  if (routeIsEmpty()) localStorage.removeItem(STORE_KEY);
  else localStorage.setItem(STORE_KEY, JSON.stringify(routeSnapshotForStorage()));
}
function persist() {
  // When boot detects a corrupt saved blob, refuse to overwrite
  // it with the empty in-memory state — that's silent data loss. Once the
  // user adds a waypoint / note the state is no longer empty and the normal
  // save path resumes, replacing the corrupt blob with their new work.
  if (NavAid.corruptCache &&
      state.waypoints.length === 0 &&
      state.legs.length === 0 &&
      state.notes.length === 0) return;
  // Snapshot for undo runs synchronously on every state change (not on the
  // debounced write) so a quick succession of edits collapses into one undo
  // step the same way it collapses into one save.
  recordUndoSnapshot(JSON.stringify(routeSnapshotForStorage()));
  // Sharing a position shares the plan beside it, so a diversion agreed in the air reaches
  // the people watching. Debounced inside: this runs on every edit.
  if (window.NavAid && NavAid.followMe && typeof NavAid.followMe.routeChanged === 'function') {
    NavAid.followMe.routeChanged();
  }
  // The nav table is worked out FROM the route, so a waypoint dragged on the map is a sheet
  // that has just gone wrong. It redraws itself if it is open, and costs nothing if it is not.
  if (window.NavAid && NavAid.navLog && typeof NavAid.navLog.routeChanged === 'function') {
    NavAid.navLog.routeChanged();
  }
  // The watch map draws the route, Location on or off: sent the moment it changes (wear.js).
  if (window.NavAid && NavAid.wear && typeof NavAid.wear.routeChanged === 'function') {
    NavAid.wear.routeChanged();
  }
  // The pilot's other devices (live-route.js).
  if (window.NavAid && NavAid.liveRoute) NavAid.liveRoute.routeChanged();
  // Save's label and its unsaved-changes dot follow the route.
  if (typeof window.refreshRouteFileRows === 'function') window.refreshRouteFileRows();
  if (persistTimer || quotaWarned) return;
  persistTimer = setTimeout(function tick() {
    // Export started after this timer was scheduled. Don't write (the export mutates
    // state; those mutations must not reach storage. Do not drop
    // the write either: RE-ARM and let the same pending timer land once the export ends.
    // Returning outright would lose whatever the pilot changed just before exporting
    // unless something happened to call persist() again afterwards, and clearing the
    // handle first means every state change during a long export schedules another
    // fires-and-skips timer. One re-armed timer covers both.
    if (NavAid.exporting) { persistTimer = setTimeout(tick, 500); return; }
    persistTimer = null;
    try {
      // center / zoom are not restored (load fits the route) — not saved.
      writeRoute();
    } catch (e) {
      // A full quota used to fail silently. Surface it once so the
      // user knows to export the route; other storage-unavailable errors
      // (private mode, disabled storage) stay silent as before.
      if (e && (e.name === 'QuotaExceededError' || e.code === 22 ||
                e.code === 1014 /* NS_ERROR_DOM_QUOTA_REACHED */)) {
        quotaWarned = true;
        refuse(S.errStorageFull);
      }
    }
  }, 500);
}

function flushPersist() {
  if (NavAid.corruptCache &&
      state.waypoints.length === 0 &&
      state.legs.length === 0 &&
      state.notes.length === 0) return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (quotaWarned) return;
  try {
    writeRoute();
  } catch (e) {
    if (e && (e.name === 'QuotaExceededError' || e.code === 22 ||
              e.code === 1014 /* NS_ERROR_DOM_QUOTA_REACHED */)) {
      quotaWarned = true;
      refuse(S.errStorageFull);
    }
  }
}

// --- undo -----------------------------------------------------------
// undoStack holds serialized route snapshots of *prior*
// committed states. lastCommitted is the serialization of the state as it
// currently stands; when a change makes the new serialization differ, the
// previous one is pushed so undo() can return to it. The first call after
// boot only establishes the baseline (no push). `undoing` suppresses the
// snapshot while undo() is restoring, so an undo never becomes its own entry.
// Steps handed over by an update that reloaded the page (ota.js reloadOnReturn): taken once. That
// reload is no new start: the safety notice accepted at the last one stands (disclaimer.js).
const undoStack = (() => {
  try {
    const kept = JSON.parse(sessionStorage.getItem('navaid.quietReload'));
    sessionStorage.removeItem('navaid.quietReload');
    window.__quietReload = Array.isArray(kept);
    return kept || [];
  } catch (e) { return []; }
})();
let lastCommitted = null;
let undoing = false;
// A live pointer/touch drag repaints (and persists) on every move; the
// interaction layer flags that here so the dozens of intermediate frames of
// one drag don't each become an undo entry (which used to flood the stack and
// evict real history). On drag end it flips back and commits ONE snapshot of
// the final dragged state.
let liveDragging = false;
function setLiveDragging(v) {
  const was = liveDragging;
  liveDragging = !!v;
  if (was && !liveDragging) recordUndoSnapshot(JSON.stringify(routeSnapshotForStorage()));
}

function recordUndoSnapshot(serialized) {
  if (lastCommitted === null) {           // baseline — nothing to undo to yet
    lastCommitted = serialized;
    if (undoStack.length) refreshUndoButton();
    return;
  }
  if (undoing || liveDragging || serialized === lastCommitted) return;
  undoStack.push(lastCommitted);
  if (undoStack.length > tune('undoLimit')) undoStack.shift();
  lastCommitted = serialized;
  refreshUndoButton();
}

// A route change that is not an edit -- the route following the aircraft -- so Undo skips
// it: a hundred position updates are not a hundred steps back to the plan. The baseline
// moves with it, so the next real edit's undo step lands on the route as it is now.
function persistWithoutUndo(fn) {
  undoing = true;
  try { fn(); } finally { undoing = false; }
  lastCommitted = JSON.stringify(routeSnapshotForStorage());
}
window.persistWithoutUndo = persistWithoutUndo;

function refreshUndoButton() {
  const btn = document.getElementById('undo');
  if (btn) btn.disabled = undoStack.length === 0;
  // The edit column's Undo stays tappable and says why (setButtonWhy, ui.js).
  if (typeof window.refreshEditColumn === 'function') window.refreshEditColumn();
}

function undo() {
  if (!undoStack.length) return;
  const prev = undoStack.pop();
  let snap;
  try { snap = JSON.parse(prev); } catch (_) { refreshUndoButton(); return; }
  undoing = true;
  lastCommitted = prev;            // align baseline so the redraw won't re-push
  try {
    applyRouteSnapshot(snap);
  } finally {
    undoing = false;
  }
  refreshUndoButton();
}

// Put a routeSnapshotForStorage() snapshot back on the map and redraw. Undo uses it with the
// undo record suppressed; comm failure's Cancel uses it as an ordinary edit, because its
// snapshot has to survive a reload that the undo stack does not.
function applyRouteSnapshot(snap) {
  state.waypoints = Array.isArray(snap.waypoints) ? snap.waypoints : [];
  state.legs = Array.isArray(snap.legs)
    ? snap.legs.map(leg => ({
      ...leg,
      inboundAltitude: decodeRouteAltitude(leg.inboundAltitude),
      outboundAltitude: decodeRouteAltitude(leg.outboundAltitude),
    })) : [];
  state.notes = Array.isArray(snap.notes) ? snap.notes : [];
  state.commChangeSuppressions = storedCommChangeSuppressions(snap);
  state.vorCourses = sanitizeVorCourses(snap && snap.vorCourses);
  // Restore the snapshot's altitude-layer pin (null for pre-pin snapshots)
  // so the restored route is not re-pinned to — and rewritten from —
  // whichever layer happens to be displayed at undo time.
  routeAltPrefix = typeof snap.altPin === 'string' ? snap.altPin : null;
  // Restore route-wide wind + map bearing too (the snapshot carries both, and
  // restoreRoute/applyRouteData restore them) — otherwise an undo across a wind
  // or rotation change leaves the current values feeding the heading/ETA math.
  state.wind = storedWind(snap);
  applyMapBearing(snap);
  // The restored snapshot may predate (or differ from) the loaded library
  // entry, so drop the tracked id — Save then opens the menu instead of
  // silently overwriting a saved route with unrelated content.
  currentRouteLibraryId = null;
  state.selected = null;
  draw();
  if (typeof showInspector === 'function') showInspector();
}
window.applyRouteSnapshot = applyRouteSnapshot;

// Returns one of:
//   true       — saved route restored into state.
//   false      — no saved route (clean first-time boot, safe to persist).
//   'corrupt'  — a saved blob exists but is unparseable or has bad coords;
//                state is left empty and the blob is preserved on disk so
//                the user can copy it out.
function restoreRoute() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORE_KEY);
  } catch (e) {
    return false;                         // storage unavailable
  }
  if (!raw) return false;
  let d;
  try {
    d = JSON.parse(raw);
  } catch (e) {
    NavAid.corruptCacheError = e.message;
    return 'corrupt';                     // bad JSON — preserve raw blob
  }
  // Strict schema check. Legacy saved blobs lacking a newer
  // field (e.g. notes added later) will fail here. The caller treats
  // 'corrupt' as the preserve-on-failure path: the raw blob is
  // left untouched in localStorage and the boot continues with empty
  // state, so no user work is lost (they can hand-edit / re-import).
  const verr = validateRoute(d);
  if (verr !== null) {
    NavAid.corruptCacheError = verr;
    return 'corrupt';
  }
  state.waypoints = d.waypoints.map(w => ({
    lat: r5(w.lat), lng: r5(w.lng), name: w.name,
    ...(w._defaultWpName ? { _defaultWpName: 1 } : {}),
    ...(w._bend ? { _bend: 1 } : {}),
    // Third place waypoints are rebuilt field by field (serializeRoute and applyRouteData
    // are the other two). Anything not named here is dropped, which is how a marked
    // turning point vanished on every reload -- and switching language IS a reload.
    ...(w.turn ? { turn: 1 } : {}),
    ...(w.timerStart ? { timerStart: 1 } : {}),
    // A clock reset, or an override of the automatic one at an airfield: 1 on, 0 off.
    ...(w.timerReset === 1 || w.timerReset === 0 ? { timerReset: w.timerReset } : {}),
    ...(Object.prototype.hasOwnProperty.call(w, 'hotspot') ? { hotspot: w.hotspot === true } : {}),
    ...(sanitizeVorTail(w.vorTail) ? { vorTail: sanitizeVorTail(w.vorTail) } : {}),
    ...(w.vorFixHide ? { vorFixHide: 1 } : {}),
    ...(typeof w.vorRef === 'string' && w.vorRef.length <= 8 ? { vorRef: w.vorRef } : {}),
    ...(typeof w.ccId === 'string' && /^@[a-z0-9]{1,12}$/.test(w.ccId) ? { ccId: w.ccId } : {}),
  }));
  // Normalise inLabel/outLabel offsets to a zoom-12 reference so they
  // scale proportionally with zoom. Legacy blobs lack `_m` and hold raw
  // pixel offsets, which `_normalizeLegLabel` divides by `legacyArrowSize`
  // (one-shot, idempotent — the `_m: 1` stamp blocks any re-migration). If
  // the saved blob carries its own legArrowSize we honour it; otherwise we
  // fall back to the current setting.
  const legacyAS = (typeof d.legArrowSize === 'number' && d.legArrowSize > 0)
    ? d.legArrowSize : legArrowSize;
  state.legs = d.legs.map(l => ({
    inboundAltitude: decodeRouteAltitude(l.inboundAltitude),
    outboundAltitude: decodeRouteAltitude(l.outboundAltitude),
    flightSpeed: l.flightSpeed,
    outboundSpeed: l.outboundSpeed != null ? l.outboundSpeed : l.flightSpeed,
    inLabel:  _normalizeLegLabel(l.inLabel,  legacyAS),
    outLabel: _normalizeLegLabel(l.outLabel, legacyAS),
    // The dragged cumulative-time kites and the leg's reference VOR are pilot-authored
    // route layout, exactly like inLabel/outLabel: the snapshot carried all three, but
    // rebuilding the leg without them silently reset the kites to their default place
    // and the Radial/DME back to the global VOR on every reload.
    cumLabel: l.cumLabel ? _normalizeLegLabel(l.cumLabel, legacyAS)
                         : { a: 0, _default: 1, _m: 1 },
    cumLabelRet: l.cumLabelRet ? _normalizeLegLabel(l.cumLabelRet, legacyAS)
                               : { a: 0, _default: 1, _m: 1 },
    ...(sanitizeVorRef(l.vorRef) ? { vorRef: sanitizeVorRef(l.vorRef) } : {}),
      ...(sanitizeVorRef(l.vorRef2) ? { vorRef2: sanitizeVorRef(l.vorRef2) } : {}),
    ...(l.hideKite ? { hideKite: 1 } : {}),
      ...(l.showKite ? { showKite: 1 } : {}),
    ...(l.hideDrift ? { hideDrift: 1 } : {}),
      ...(l.showDrift ? { showDrift: 1 } : {}),
    // Reloading the tab is not a speed edit, so a leg still tracking the default
    // keeps tracking it -- otherwise one refresh would freeze the whole route.
    ...(l._legSpeedAuto ? { _legSpeedAuto: 1 } : {}),
    ...(l._legSpeedAutoRet ? { _legSpeedAutoRet: 1 } : {}),
    ...(encodeWind(l.wind) ? { wind: encodeWind(l.wind) } : {}),
  }));
  state.notes = d.notes.map(n => ({
    lat: r5(n.lat), lng: r5(n.lng),
    text: n.text, color: n.color, shape: n.shape,
    ...(n.shape === 'line' ? { endLat: r5(n.endLat), endLng: r5(n.endLng) } : {}),
    ...(n.cc ? { cc: n.cc } : {}),
    ...(n.fa ? { fa: 1, ...(n.fs ? { fs: n.fs } : {}), ...(n.flen > 0 ? { flen: n.flen } : {}) } : {}),
    ...(n.freqName ? { freqName: n.freqName } : {}),
    ...(n.freq ? { freq: n.freq } : {}),
    ...(n.freqAuto === true ? { freqAuto: true } : {}),
    ...(n.cc && n.ret ? { ret: 1 } : {}),
    ...(Number.isFinite(n.size) && n.size !== 1 ? { size: n.size } : {}),
    ...(Number.isFinite(n.rot) && n.rot ? { rot: n.rot } : {}),
    ...(n.rp && Number.isInteger(n.rp.leg)
      ? { rp: { leg: n.rp.leg, t: Number.isFinite(n.rp.t) ? n.rp.t : 0.5 } } : {}),
    ...(n.rp && sanitizeVorTail(n.vorTail) ? { vorTail: sanitizeVorTail(n.vorTail) } : {}),
    ...(n.rp && n.vorFixHide ? { vorFixHide: 1 } : {}),
    ...(!n.rp && n.noFrame === 1 ? { noFrame: 1 } : {}),
    ...(!n.rp && typeof n.alpha === 'number' && n.alpha >= 0 && n.alpha <= 1 ? { alpha: n.alpha } : {}),
    ...(n.rp && typeof n.vorRef === 'string' && n.vorRef.length <= 8 ? { vorRef: n.vorRef } : {}),
  }));
  state.commChangeSuppressions = storedCommChangeSuppressions(d);
  state.vorCourses = sanitizeVorCourses(d && d.vorCourses);
  state.wind = storedWind(d);
  // Restore the altitude-layer pin before syncLegs so the restored route
  // derives (and re-derives on endpoint changes) only from its own layer.
  routeAltPrefix = typeof d.altPin === 'string' ? d.altPin : null;
  if (typeof window.refreshWindInputs === 'function') window.refreshWindInputs();
  syncLegs();
  applyMapBearing(d);            // restore the saved map orientation on boot
  return true;
}

// --- Airfield plates viewer ------------------------------------------
// Plate PDFs (~133 MB) ship as a SINGLE copy at the deployed artifact root;
// staging / PR / branch previews don't carry their own copy and resolve
// plates against that shared root. Deriving the base from location at load
// time makes the same source work on every host the site is served from —
// the custom domain (served at '/') and raw GitHub Pages (served under
// '/NavigationApp/') — so the deploy pipeline no longer has to rewrite a
// per-environment absolute path (which 404'd on the custom domain).
function plateBase(pathname) {
  // The embedded app does not ship the plates (mobile/scripts/bundle-web.mjs). On Android it is
  // served at navaid.supino.org itself, so a request there never leaves the phone: the plates
  // come from the repository they are published from instead (public, CORS *).
  if (window.__navaidEmbedded === true) {
    return 'https://raw.githubusercontent.com/msupino/NavigationApp/main/docs/byop/';
  }
  let dir = (pathname || location.pathname).replace(/[^/]*$/, '');  // drop filename, keep trailing '/'
  // Preview suffix → shared root. `branch/.+` (not `[^/]+`) so branch names
  // that contain a slash (e.g. feat/loading-charts-indicator) strip fully,
  // otherwise byop resolves under the branch dir and 404s on previews.
  dir = dir.replace(/(staging|pr\/[^/]+|branch\/.+)\/$/, '');
  return dir + 'byop/';
}

function plateUrl(filename) {
  return plateBase() + encodeURIComponent(filename);
}

// Plates are shown as pre-rendered PNGs (scripts/render-plates.sh, poppler):
// poppler renders their embedded Hebrew CID fonts correctly (PDF.js garbled
// them) and images work in the Android WebView, which has no native PDF
// renderer. The manifest maps each plate → its page count so the viewer knows
// how many page PNGs to load; the original PDF stays for download.
const PLATES_VER = '2';   // bump when plates are re-rendered (busts PNG + manifest cache)
let _platesManifest = null, _platesManifestPromise = null;
function loadPlatesManifest() {
  if (_platesManifest) return Promise.resolve(_platesManifest);
  if (_platesManifestPromise) return _platesManifestPromise;
  _platesManifestPromise = fetch(plateBase() + 'plates-manifest.json?v=' + PLATES_VER, { credentials: 'omit' })
    .then(r => (r.ok ? r.json() : {}))
    .then(m => (_platesManifest = m || {}))
    .catch(() => (_platesManifest = {}));
  return _platesManifestPromise;
}
// The plate's own designation, as the CAA publishes it: "נספח ד' — הצטרפות בתקלת קשר
// מנתיבי CVFR". Written by scripts/aip-plate-titles.mjs from the CAA's index; a plate the
// index does not know falls back to its file name (prettyPlateLabel), which is what every
// chip used to show.
let _plateTitles = null;
let _plateTitlesPromise = null;
function loadPlateTitles() {
  if (_plateTitles) return Promise.resolve(_plateTitles);
  if (_plateTitlesPromise) return _plateTitlesPromise;
  const url = new URL('data/plate-titles.json?v=' + PLATES_VER, document.baseURI).href;
  _plateTitlesPromise = fetch(url, { credentials: 'omit' })
    .then(r => (r.ok ? r.json() : {}))
    .then(m => (_plateTitles = window.plateTitles = m || {}))
    .catch(() => (_plateTitles = {}));
  return _plateTitlesPromise;
}
window.loadPlateTitles = loadPlateTitles;
// What to print on the chip, in the interface language. The domestic AIP is Hebrew-only, so
// an English session still gets the Hebrew designation for most fields -- it is what the
// plate is called, and what a controller will say.
function plateDesignation(filename) {
  const row = (_plateTitles && _plateTitles[filename]) || null;
  if (!row) return { annex: '', title: prettyPlateLabel(filename), modified: '' };
  const he = (typeof window !== 'undefined' && window.__navLang === 'he');
  const title = (he ? (row.he || row.en) : (row.en || row.he)) || prettyPlateLabel(filename);
  return { annex: row.annex || '', title, modified: row.modified || '' };
}
// "נספח ד'" -> "ד'": the word is the same on every badge in the column, so it is the letter
// that does the work.
// Annexes run א, ב, ג … י, יא, יב — Hebrew letters, not a Latin sort. Ordering them by string
// puts יא before ב and א' before א. This is the number a pilot asks for ("give me נספח ד'"),
// so the list has to run in that order.
const HEB_LETTERS = 'אבגדהוזחטיכלמנסעפצקרשת';
function annexOrder(annex) {
  const raw = String(annex || '').replace(/^נספח\s*/, '').replace(/['"״׳]/g, '').trim();
  if (!raw) return Number.MAX_SAFE_INTEGER;          // no annex number: after the numbered ones
  const m = raw.match(/^([\u05d0-\u05ea]{1,3})(?:\s*-\s*(\d+))?/);
  if (!m) return Number.MAX_SAFE_INTEGER;
  // Hebrew numerals: single letters are 1..10 by position, and the teens are י + a letter
  // (יא = 11, יב = 12 …), which is how the annexes themselves are numbered.
  const letters = m[1];
  let value;
  if (letters.length === 1) value = HEB_LETTERS.indexOf(letters) + 1;
  else value = 10 + HEB_LETTERS.indexOf(letters.slice(1)) + 1;
  if (value <= 0) return Number.MAX_SAFE_INTEGER;
  return value * 100 + (m[2] ? Number(m[2]) : 0);    // נספח יא'-2 sorts just after נספח יא'
}
function plateAnnexBadge(annex) {
  return String(annex || '').replace(/^נספח\s*/, '').trim();
}
// The date the CAA last amended this plate, shown as 2026-08. Not "8/26": that reads as an
// amendment NUMBER (which is what a plate prints in its corner, and is not what this is), and
// in a Hebrew line bidi turned it round into "21/8".
function plateAmendment(modified) {
  const m = String(modified || '').match(/^(\d{4})-(\d{2})/);
  return m ? m[1] + '-' + m[2] : '';
}

// URL of one rendered plate page (1-based).
function platePngUrl(filename, page) {
  const base = filename.replace(/\.pdf$/i, '');
  const nn = String(page).padStart(2, '0');
  return plateBase() + encodeURIComponent(base + '-p' + nn + '.png') + '?v=' + PLATES_VER;
}

// Prefetch a plate's first page (+ the manifest) on chip hover/focus so the
// click opens from cache. Deduped; failures ignored.
const _platePrefetched = new Set();
function prefetchPlate(filename) {
  if (!filename || _platePrefetched.has(filename)) return;
  _platePrefetched.add(filename);
  loadPlatesManifest();
  try {
    fetch(platePngUrl(filename, 1), { credentials: 'omit' }).catch(() => {});
  } catch (_) { /* fetch unavailable — ignore */ }
}

function plateCategory(filename) {
  const rest = filename.replace(/^[A-Z]{4}_/, '');
  const cat = rest.split('_')[0];
  if (cat === 'APPROACH') return 'approach';
  if (cat === 'SID') return 'sid';
  if (cat === 'STAR') return 'star';
  if (cat === 'Ground' || cat === 'parking') return 'ground';
  if (cat === 'VAC' || cat === 'airport') return 'vfr';
  return 'other';
}

function prettyPlateLabel(filename) {
  const noIcao = filename.replace(/^[A-Z]{4}_/, '').replace(/\.pdf$/i, '');
  return noIcao.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function showPlateViewer(filename, label) {
  const back = document.createElement('div');
  back.className = 'modal-back plate-viewer';
  const box = document.createElement('div');
  box.className = 'modal plate-viewer-box';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = label;
  box.appendChild(title);

  const pdfUrl = plateUrl(filename);   // original PDF, kept for download / open-in-tab

  const viewer = document.createElement('div');
  viewer.className = 'plate-canvas-wrap';

  const loading = document.createElement('div');
  loading.className = 'plate-loading';
  loading.textContent = (S.plateLoading || 'Loading…');

  // Show each page as its pre-rendered PNG (poppler). The manifest gives the
  // page count; if it's missing, fall back to a single page.
  loadPlatesManifest().then(man => {
    const pages = Math.max(1, (man && man[filename]) || 1);
    let firstDone = false;
    for (let p = 1; p <= pages; p++) {
      const img = document.createElement('img');
      img.className = 'plate-canvas';
      img.alt = label + ' — ' + p + '/' + pages;
      img.loading = p === 1 ? 'eager' : 'lazy';
      if (p === 1) {
        img.addEventListener('load', () => { if (!firstDone) { firstDone = true; loading.style.display = 'none'; } });
        img.addEventListener('error', () => { loading.textContent = S.plateLoadError + '\n' + pdfUrl; });
      }
      img.src = platePngUrl(filename, p);
      viewer.appendChild(img);
    }
  }).catch(() => { loading.textContent = S.plateLoadError + '\n' + pdfUrl; });

  box.appendChild(loading);
  box.appendChild(viewer);

  // --- Zoom ---------------------------------------------------------------
  // An approach plate is a dense A4 sheet scaled to a phone's width; the minima
  // table and the frequencies are the parts a pilot actually needs off it, and at
  // fit-width they are a few pixels tall. Page zoom cannot help here -- the app
  // ships user-scalable=no so a stray two-finger touch cannot leave the whole
  // cockpit UI scaled and offset -- so the viewer owns the gesture itself.
  //
  // Zoom is applied as the image's WIDTH rather than a transform, so the existing
  // overflow:auto wrapper keeps doing the panning and the scroll position stays
  // meaningful. Anchoring keeps the point under the fingers (or the double tap)
  // still while the scale changes.
  const ZOOM_MIN = 1, ZOOM_MAX = tune('plateZoomMax');
  let zoom = 1;

  function plateImgs() { return viewer.querySelectorAll('.plate-canvas'); }

  function applyZoom(next, ax, ay) {
    const z0 = zoom;
    const z1 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
    if (z1 === z0) return;
    zoom = z1;
    for (const img of plateImgs()) img.style.width = (z1 * 100) + '%';
    // Keep the anchor point under the finger: it sits at (scroll + a) in content
    // space, which scales with the zoom.
    if (typeof ax === 'number') {
      viewer.scrollLeft = (viewer.scrollLeft + ax) * (z1 / z0) - ax;
      viewer.scrollTop = (viewer.scrollTop + ay) * (z1 / z0) - ay;
    }
    pct.textContent = Math.round(z1 * 100) + '%';
    // Dimmed, never hidden: the pilot can see the limit has been reached rather
    // than reaching for a control that vanished.
    zoomOut.disabled = z1 <= ZOOM_MIN;
    zoomIn.disabled = z1 >= ZOOM_MAX;
    viewer.classList.toggle('plate-zoomed', z1 > 1);
  }

  function centreAnchor() {
    return [viewer.clientWidth / 2, viewer.clientHeight / 2];
  }

  const zoomBar = document.createElement('div');
  zoomBar.className = 'plate-zoom';
  const zoomOut = document.createElement('button');
  zoomOut.type = 'button';
  zoomOut.className = 'plate-zoom-btn';
  zoomOut.textContent = '\u2212';
  zoomOut.title = S.zoomOut || 'Zoom out';
  zoomOut.setAttribute('aria-label', zoomOut.title);
  zoomOut.onclick = () => applyZoom(zoom / tune('plateZoomStep'), ...centreAnchor());
  const pct = document.createElement('button');
  pct.type = 'button';
  pct.className = 'plate-zoom-pct';
  pct.textContent = '100%';
  pct.title = S.plateZoomReset || 'Fit width';
  pct.onclick = () => applyZoom(1, ...centreAnchor());
  const zoomIn = document.createElement('button');
  zoomIn.type = 'button';
  zoomIn.className = 'plate-zoom-btn';
  zoomIn.textContent = '+';
  zoomIn.title = S.zoomIn || 'Zoom in';
  zoomIn.setAttribute('aria-label', zoomIn.title);
  zoomIn.onclick = () => applyZoom(zoom * tune('plateZoomStep'), ...centreAnchor());
  zoomBar.append(zoomOut, pct, zoomIn);
  box.appendChild(zoomBar);
  zoomOut.disabled = true;

  // Pinch. Two fingers only: one finger stays a plain scroll of the wrapper.
  let pinchDist = 0, pinchZoom = 1, pinchAx = 0, pinchAy = 0;
  const touchDist = t =>
    Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  viewer.addEventListener('touchstart', e => {
    if (e.touches.length !== 2) return;
    const t = [e.touches[0], e.touches[1]];
    const r = viewer.getBoundingClientRect();
    pinchDist = touchDist(t);
    pinchZoom = zoom;
    pinchAx = (t[0].clientX + t[1].clientX) / 2 - r.left;
    pinchAy = (t[0].clientY + t[1].clientY) / 2 - r.top;
  }, { passive: true });

  viewer.addEventListener('touchmove', e => {
    if (e.touches.length !== 2 || !pinchDist) return;
    e.preventDefault();                      // the browser would try to scroll both axes
    const d = touchDist([e.touches[0], e.touches[1]]);
    applyZoom(pinchZoom * (d / pinchDist), pinchAx, pinchAy);
  }, { passive: false });

  const endPinch = e => { if (e.touches.length < 2) pinchDist = 0; };
  viewer.addEventListener('touchend', endPinch, { passive: true });
  viewer.addEventListener('touchcancel', endPinch, { passive: true });

  // Double tap toggles between fit-width and a readable magnification, anchored
  // where the pilot tapped -- usually straight onto the minima box.
  let lastTap = 0, lastX = 0, lastY = 0;
  viewer.addEventListener('touchend', e => {
    if (e.touches.length || e.changedTouches.length !== 1 || pinchDist) return;
    const t = e.changedTouches[0];
    const now = Date.now();
    const near = Math.abs(t.clientX - lastX) < 30 && Math.abs(t.clientY - lastY) < 30;
    if (now - lastTap < 300 && near) {
      const r = viewer.getBoundingClientRect();
      applyZoom(zoom > 1 ? 1 : tune('plateZoomDoubleTap'), t.clientX - r.left, t.clientY - r.top);
      lastTap = 0;
      return;
    }
    lastTap = now; lastX = t.clientX; lastY = t.clientY;
  }, { passive: true });

  // Desktop: ctrl/cmd + wheel, the gesture every map and PDF reader already uses.
  viewer.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const r = viewer.getBoundingClientRect();
    applyZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  const att = document.createElement('div');
  att.className = 'plate-attribution';
  att.textContent = S.plateAttribution;
  box.appendChild(att);

  const btns = document.createElement('div');
  btns.className = 'modal-btns';
  const openTab = document.createElement('button');
  openTab.className = 'btn-secondary';
  openTab.textContent = S.plateOpenTab;
  openTab.onclick = () => window.open(pdfUrl, '_blank', 'noopener');
  btns.appendChild(openTab);
  const download = document.createElement('button');
  download.textContent = S.plateDownload;
  download.onclick = () => { saveFileFromUrl(pdfUrl, filename); };
  btns.appendChild(download);
  // Some of these sheets are drawn on the map. Reading one in the viewer and then hunting
  // through Extra layers for the toggle that shows it -- and, for an instrument chart, for
  // its name in a list of twenty -- is a long way round from the chart already open.
  const placeable = typeof plateMapLayer === 'function' ? plateMapLayer(filename) : null;
  if (placeable) {
    const place = document.createElement('button');
    place.id = 'plate-place-on-map';
    place.textContent = S.platePlaceOnMap || 'Show on map';
    place.title = S.platePlaceOnMapTitle || '';
    place.onclick = () => {
      teardown();
      // The Charts modal underneath opened this one; it is in the way of what was asked for.
      const charts = document.querySelector('.modal-back.charts-modal');
      if (charts && charts._navaidClose) charts._navaidClose();
      placeable.show();
    };
    btns.appendChild(place);
  }
  box.appendChild(btns);
  function teardown() {
    window.removeEventListener('keydown', onEsc, true);
    back.remove();
  }
  back._navaidClose = teardown;
  addModalCloseX(box, teardown);

  // The plate viewer opens on top of the Charts modal. Both the Charts
  // modal and the global handler in interact.js close a `.modal-back` on
  // Escape, so a plain bubble listener here would let one Escape close the
  // plate AND the chart underneath it. Listen in the capture phase and stop
  // the event so only the topmost (plate) viewer closes.
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    e.stopImmediatePropagation();
    teardown();
  }
  back.appendChild(box);
  back.onclick = e => { if (e.target === back) teardown(); };
  document.body.appendChild(back);
  window.addEventListener('keydown', onEsc, true);
}

function createDraggableModal(titleText, className, onClose, options = {}) {
  const back = document.createElement('div');
  back.className = options.nonBlocking ? 'modal-back flight-plan' : 'modal-back';
  if (options.chartKind) back.dataset.chartModal = options.chartKind;
  // The airport charts/plates viewer is a full window over the map; opening it dismisses the
  // point inspector rather than stacking on it (same as the legend key). The freq-table and
  // altitude-pairs panels are deliberately companions of the open inspector -- you edit a leg's
  // altitude in the inspector and watch the pairs chart refresh -- so they leave it alone.
  if (options.chartKind === 'airport-charts' && typeof window.closeInspectorIfOpen === 'function') {
    window.closeInspectorIfOpen();
  }
  const box = document.createElement('div');
  box.className = className || 'modal wide';
  // Say what this is. Three hand-built windows (the SIGWX and PWX viewers, the offline
  // manager) declared role="dialog" and the nine built here declared nothing, so the same
  // kind of window announced itself differently depending on which file made it.
  //
  // aria-modal only when the backdrop really does block. The factory traps Tab either way,
  // so a keyboard user cannot leave any of these -- but a non-blocking one leaves the map
  // live under the pointer on purpose, and telling assistive tech the rest of the page is
  // inert would be a claim the window does not keep.
  box.setAttribute('role', 'dialog');
  if (!options.nonBlocking) box.setAttribute('aria-modal', 'true');

  const title = document.createElement('div');
  title.className = 'modal-title';
  // The dialog's accessible name. Every one of these has a visible title and not one was
  // pointing at it, so they all opened as an unnamed "dialog".
  title.id = 'modal-title-' + (createDraggableModal._n = (createDraggableModal._n || 0) + 1);
  box.setAttribute('aria-labelledby', title.id);
  if (options.titleDir) title.dir = options.titleDir;
  if (options.titleBidi) title.style.unicodeBidi = options.titleBidi;
  // The strings keep their glyph ("📡 Freq table"); the window shows the drawn icon instead --
  // emoji render in the platform's colour set, not NavAid's line set.
  const plainTitle = typeof window.navPlainLabel === 'function' ? window.navPlainLabel(titleText) : (titleText || '');
  const titleIcon = typeof window.navLabelIcon === 'function' && typeof navIconSvg === 'function'
    ? window.navLabelIcon(titleText) : '';
  title.textContent = plainTitle;
  if (titleIcon && plainTitle !== (titleText || '')) {
    const ic = document.createElement('span');
    ic.className = 'mi-icon';
    ic.setAttribute('aria-hidden', 'true');
    ic.innerHTML = navIconSvg(titleIcon, 16);
    title.prepend(ic);
  }
  box.appendChild(title);

  let closed = false;
  // Keyboard reach. Only the hand-rolled shortcuts sheet moved focus, trapped Tab and
  // gave focus back; every modal built here -- freq table, altitude pairs, airport
  // charts, NOTAM list, share, saved routes, the flight plan -- opened with focus still
  // on the toolbar button behind the backdrop, so Tab walked the page underneath
  // instead of the dialog. Doing it in the factory covers all of them at once.
  let prevFocus = null;
  function focusables() {
    return [...box.querySelectorAll(
      'button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter(el => !el.disabled && el.offsetParent !== null);
  }
  function onTrapTab(e) {
    if (e.key !== 'Tab') return;
    const f = focusables();
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function close() {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onEsc);
    box.removeEventListener('keydown', onTrapTab);
    if (back.parentNode) back.remove();
    // Put focus back where it came from, so closing a dialog does not dump the caret at
    // the top of the document. Opening a modal closes the toolbar dropdown, so the
    // trigger is usually hidden by now and focus() on it is a silent no-op -- fall back
    // to the section head that owns it, which is visible and is where a keyboard user
    // would continue from.
    const restore = el => {
      if (!el || !document.contains(el)) return false;
      try { el.focus(); } catch (e) { return false; }
      return document.activeElement === el;
    };
    if (!restore(prevFocus) && prevFocus && prevFocus.closest) {
      const sec = prevFocus.closest('.tb-section');
      restore(sec && sec.querySelector('.tb-section-head'));
    }
    prevFocus = null;
    if (typeof onClose === 'function') onClose();
  }
  back._navaidClose = close;
  addModalCloseX(box, close, { actions: options.closeActions || [] });

  let drag = null;
  title.addEventListener('mousedown', function (e) {
    const r = box.getBoundingClientRect();
    drag = { ox: e.clientX - r.left, oy: e.clientY - r.top };
    box.style.position = 'fixed';
    box.style.left = r.left + 'px';
    box.style.top = r.top + 'px';
    box.style.margin = '0';
    const onMove = function (e) {
      if (!drag) return;
      // Clamp to the visible frame (the backdrop: under the strip, above the deck on a phone)
      // so the title bar + ✕ stay reachable.
      const v = back.getBoundingClientRect();
      const x = Math.max(v.left, Math.min(v.right - box.offsetWidth, e.clientX - drag.ox));
      const y = Math.max(v.top, Math.min(v.bottom - box.offsetHeight, e.clientY - drag.oy));
      box.style.left = x + 'px';
      box.style.top = y + 'px';
    };
    const onUp = function () {
      drag = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    e.preventDefault();
  });

  function onEsc(e) {
    if (e.key !== 'Escape') return;
    // Only the top-most modal reacts to Escape, so closing a picture stacked
    // over another modal (e.g. a satellite view over the route mosaic) doesn't
    // also close the one underneath. Each open modal registers its own onEsc;
    // without this guard they'd all close on a single Escape.
    const backs = document.querySelectorAll('.modal-back');
    if (backs.length && backs[backs.length - 1] !== back) return;
    close();
  }
  back.onclick = e => { if (e.target === back) close(); };
  function show() {
    if (!box.parentNode) back.appendChild(box);
    document.body.appendChild(back);
    // Opening any modal closes the toolbar dropdowns so they don't overlap it.
    if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
    window.addEventListener('keydown', onEsc);
    box.addEventListener('keydown', onTrapTab);
    prevFocus = document.activeElement;
    // Prefer the close button (a harmless first stop) over whatever control happens
    // to be first in the DOM -- Tab from there reaches everything anyway.
    const firstStop = box.querySelector('.modal-close-x') || focusables()[0];
    if (firstStop) { try { firstStop.focus(); } catch (e) { /* */ } }
  }
  return { back, box, title, close, show };
}

function afterFreqTableEdit() {
  draw();
  refreshInspectorIfVisible();
}

function renderFreqTable(freqSection) {
  const existingSearch = freqSection.querySelector('.charts-freq-search');
  const searchQuery = existingSearch ? existingSearch.value : '';
  freqSection.innerHTML = '';
  const titleRow = document.createElement('div');
  titleRow.className = 'charts-freq-title';
  const heading = document.createElement('h3');
  heading.textContent = S.freqTableTitle || 'Frequency defaults';
  const restoreAll = document.createElement('button');
  restoreAll.type = 'button';
  restoreAll.className = 'charts-freq-restore-all';
  restoreAll.textContent = S.freqTableRestoreAll || 'Restore originals';
  restoreAll.title = S.freqTableRestoreAll || 'Restore originals';
  restoreAll.setAttribute('aria-label', restoreAll.title);
  titleRow.append(heading, restoreAll);
  freqSection.appendChild(titleRow);

  const usedIds = new Set();
  if (commChangeMap && typeof commChangeMap === 'object') {
    for (const row of Object.values(commChangeMap)) {
      if (!row || !Array.isArray(row.callSigns)) continue;
      for (const id of row.callSigns) {
        const key = typeof commCallSignIdKey === 'function'
          ? commCallSignIdKey(id) : String(id || '').trim().toUpperCase();
        if (key) usedIds.add(key);
      }
    }
  }
  const idToIcao = {};
  if (typeof AIRFIELD_CALL_SIGN_IDS === 'object' && AIRFIELD_CALL_SIGN_IDS) {
    for (const [icao, csId] of Object.entries(AIRFIELD_CALL_SIGN_IDS)) {
      if (!csId) continue;
      idToIcao[typeof commCallSignIdKey === 'function' ? commCallSignIdKey(csId) : String(csId).toUpperCase()] = icao;
    }
  }
  const opts = (typeof commAllCallSignOptions === 'function'
    ? commAllCallSignOptions() : [])
    .filter(o => o && o.id)
    .filter(o => {
      const key = typeof commCallSignIdKey === 'function'
        ? commCallSignIdKey(o.id) : String(o.id || '').trim().toUpperCase();
      // Keep a call sign that a route references (usedIds), and always an airfield's own primary
      // (idToIcao maps it to an ICAO). Otherwise the table showed a field's secondary/clearance
      // but not its tower -- Eilat 122.00 with no 119.00 -- for fields no route happens to cross.
      return key && (usedIds.has(key) || !!idToIcao[key]);
    })
    .sort((a, b) => {
      // By ICAO, which is what the row shows and what a pilot looks up. A call sign with no
      // field of its own (area control, information) has no code to sort on, so it falls to
      // the end of the block under its own name rather than jumping the airports.
      const ka = idToIcao[typeof commCallSignIdKey === 'function' ? commCallSignIdKey(a.id) : String(a.id || '').toUpperCase()] || '';
      const kb = idToIcao[typeof commCallSignIdKey === 'function' ? commCallSignIdKey(b.id) : String(b.id || '').toUpperCase()] || '';
      if (ka !== kb) return (ka || '\uffff').localeCompare(kb || '\uffff');
      return (a.label || a.id).localeCompare(b.label || b.id);
    });
  // Reverse map: call-sign id (key) -> airfield ICAO, so an airfield-primary
  // call sign reads with the airport's ICAO code + "Primary" label (consistent
  // with that airport's Clearance / ATIS rows below) instead of its own code.
  // Airfield clearance / ATIS frequencies — one row per labelled numeric part.
  // By ICAO too, so the airfield block reads in the same order as the call-sign block above
  // and a pilot scanning for LLHZ finds its rows in one place.
  const afList = ((typeof airfields !== 'undefined' && Array.isArray(airfields)) ? airfields : [])
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const afFreqRows = [];
  for (const af of afList) {
    // A NOTAM that states a new clearance frequency outright. The inspector has shown these
    // since #1934; this table read af.clearance straight from the dataset, so it went on
    // printing the superseded number -- or nothing at all where the AIP publishes none, as
    // at Haifa. A frequency table that disagrees with the panel beside it is worse than one
    // that is merely incomplete: the pilot has to work out which to believe.
    const chg = (typeof airfieldFreqChangeFor === 'function')
      ? airfieldFreqChangeFor(af, 'clearance') : null;
    for (const fld of [['clearance', S.clearance || 'Clearance'], ['atis', S.atis || 'ATIS']]) {
      const parts = typeof airfieldFieldParts === 'function' ? airfieldFieldParts(af, fld[0]) : [];
      const notam = fld[0] === 'clearance' ? chg : null;
      for (const part of parts) {
        afFreqRows.push({ af, flabel: fld[1], part,
          notam: (notam && part === parts[0]) ? notam : null,
          publishedDef: part.def });
      }
      // Nothing published, but a NOTAM installed one: the row is the NOTAM's, and read-only
      // here -- there is no dataset default to edit or restore it to.
      if (notam && !parts.length) {
        afFreqRows.push({ af, flabel: fld[1], notam, readOnly: true,
          part: { label: '', freq: notam.freq, def: notam.freq, key: '', overridden: false } });
      }
    }
    // The call-sign catalog carries more than the primary -- a secondary tower frequency, and
    // ground / approach / TMA at Ben Gurion. The inspector shows them editable; mirror that here
    // so every published frequency can be found and corrected in one table. Same override map and
    // "<ICAO>|cat:<field>" key as the inspector, so an edit in one shows in the other.
    const csId = (typeof AIRFIELD_CALL_SIGN_IDS === 'object' && AIRFIELD_CALL_SIGN_IDS
      && Object.prototype.hasOwnProperty.call(AIRFIELD_CALL_SIGN_IDS, af.name))
      ? AIRFIELD_CALL_SIGN_IDS[af.name] : null;
    const crow = (csId && typeof commCatalogCallSignRow === 'function')
      ? commCatalogCallSignRow(csId) : null;
    if (crow) {
      const extra = [
        ['secondary', S.secondary || 'Secondary'], ['ground', S.ground || 'Ground'],
        ['groundWest', S.groundWest || 'Ground W'], ['groundEast', S.groundEast || 'Ground E'],
        ['appPrimary', S.approach || 'Approach'], ['appSecondary', S.approachSecondary || 'Approach 2'],
        ['tmaPrimary', S.tma || 'TMA'], ['tmaSecondary', S.tmaSecondary || 'TMA 2'],
      ];
      const ovr = typeof airfieldFreqOverrides === 'function' ? airfieldFreqOverrides() : {};
      for (const [field, flabel] of extra) {
        const base = crow[field] && String(crow[field]).trim();
        if (!base) continue;
        const def = typeof commFormatFreq === 'function' ? commFormatFreq(base) : base;
        const key = af.name + '|cat:' + field;
        const o = ovr[key];
        afFreqRows.push({ af, flabel, notam: null, publishedDef: def,
          part: { label: '', freq: (o || def), def, key, overridden: !!o && o !== def } });
      }
    }
  }
  // VOR frequencies (one editable row each).
  const vorList = (typeof vors !== 'undefined' && Array.isArray(vors)) ? vors : [];
  const vorFreqRows = vorList.map(v => ({
    v,
    def: typeof freqClean === 'function' ? freqClean(v.freq) : String(v.freq || ''),
    get overridden() { return !!(typeof vorFreqOverrides === 'function' && vorFreqOverrides()[v.ident]); },
  }));
  const updateRestoreAll = () => {
    restoreAll.disabled = !(opts.some(o => !!o.overrideFreq) ||
      afFreqRows.some(r => r.part.overridden) || vorFreqRows.some(r => r.overridden));
  };
  updateRestoreAll();
  restoreAll.onclick = e => {
    e.preventDefault();
    if (typeof commResetAllCallSignFreqOverrides === 'function') {
      commResetAllCallSignFreqOverrides();
    } else {
      for (const opt of opts) {
        if (opt.templateFreq && typeof commApplyCallSignFreqOverride === 'function') {
          commApplyCallSignFreqOverride(opt.id, opt.templateFreq);
        }
      }
    }
    try { localStorage.removeItem('navaid.airfieldFreqOverrides'); } catch (err) { /* ignore */ }
    try { localStorage.removeItem('navaid.vorFreqOverrides'); } catch (err) { /* ignore */ }
    renderFreqTable(freqSection);
    afterFreqTableEdit();
  };

  if (!opts.length && !afFreqRows.length && !vorFreqRows.length) {
    const empty = document.createElement('p');
    empty.className = 'charts-freq-empty';
    empty.textContent = S.freqTableEmpty || 'No frequency catalog available';
    freqSection.appendChild(empty);
    return;
  }

  const searchWrap = document.createElement('div');
  searchWrap.className = 'charts-freq-search-row';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'charts-freq-search';
  search.placeholder = S.freqTableSearch || 'Search frequencies';
  search.value = searchQuery;
  search.setAttribute('aria-label', S.freqTableSearch || 'Search frequencies');
  searchWrap.appendChild(search);
  freqSection.appendChild(searchWrap);

  const tableWrap = document.createElement('div');
  tableWrap.className = 'charts-freq-table-wrap';
  const table = document.createElement('table');
  table.className = 'flight-table charts-freq-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of [
    S.freqTableCallSign || 'Call sign',
    // The value in force first: it is what a pilot reads and what they edit. Then where it
    // came from, then what the book says it was -- provenance and reference, behind the
    // answer rather than in front of it.
    S.freqTableOverride || 'Override',
    S.freqTableSource || 'Source',
    S.freqTableDefault || S.commChangeTemplateFreq || 'Default',
    '',
  ]) {
    const th = document.createElement('th');
    th.textContent = label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  // Rows are collected rather than appended as they are built, so the three kinds -- the
  // call sign, the aerodrome's clearance/ATIS, the VORs -- can be laid out grouped by
  // aerodrome instead of as three separate blocks. Looking up LLHZ meant finding its Primary
  // row under H in one block and its Clearance row under L in another.
  // Where the value in force came from. AIP for anything published -- the aerodrome packs,
  // the call-sign catalog, ENR 4.1 for the VORs -- and NOTAM, named, for a frequency a
  // NOTAM put in force. The ring says "this is not the published one"; this says what it is
  // instead, and stays readable in a printed or exported table where colour does not.
  const sourceCell = (notam) => {
    const td = document.createElement('td');
    td.className = 'charts-freq-source' + (notam ? ' charts-freq-source-notam' : '');
    td.dir = 'ltr';
    if (!notam) {
      td.textContent = S.freqSourceAip || 'AIP';
      return td;
    }
    // Naming the NOTAM and then making the pilot go and find it is half an answer. The cell
    // is the way in: it opens that NOTAM, and only that one, the same as the badge in the
    // airfield inspector. A button rather than a click handler on the cell, so it is
    // reachable by keyboard and reads as something you can press.
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'charts-freq-source-btn';
    btn.textContent = S.freqSourceNotam || 'NOTAM';
    btn.title = notam.id;
    btn.setAttribute('aria-label', (S.freqSourceNotam || 'NOTAM') + ' ' + notam.id);
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const all = (typeof activeNotams === 'function') ? activeNotams({ allCharts: true }) : [];
      const hit = all.filter(n => n && n.id === notam.id);
      // If it has gone from the feed between render and click, say so rather than opening an
      // empty list: the row is about to stop existing anyway.
      if (hit.length && typeof showNotamModal === 'function') showNotamModal(hit, { keepCharts: true });
      else if (typeof showToast === 'function') {
        showToast((S.freqSourceNotamGone || 'NOTAM no longer in the feed') + ' (' + notam.id + ')',
          { warn: true });
      }
    };
    td.appendChild(btn);
    return td;
  };
  // "הרצליה" on one row and "קלירנס" on another asks the pilot to hold the airport in their
  // head while reading down a list of services. The charts window names the field and shows
  // its code underneath; this does the same, and adds what the frequency is FOR: Herzliya
  // Tower, Herzliya Clearance. A call sign with no field of its own keeps its own name --
  // there is no field to put in front of it.
  // Same rule the charts window's localFieldName uses -- that one is scoped to its own modal,
  // so the rule is repeated rather than reached for.
  const fieldName = (af) => {
    if (!af) return '';
    const heUi = (typeof window !== 'undefined' && window.__navLang === 'he');
    return ((heUi ? (af.he || af.en) : (af.en || af.he)) || '').trim();
  };
  const fieldLabel = (icao, service) => {
    const af = (typeof airfieldByIcao === 'function' && icao) ? airfieldByIcao(icao) : null;
    const name = fieldName(af);
    if (!name) return service;
    return service ? name + ' ' + service : name;
  };
  const pending = [];
  for (const opt of opts) {
    const tr = document.createElement('tr');
    tr.className = opt.overrideFreq ? 'overridden' : '';
    // The value already follows the NOTAM -- commCallSignTemplateFreq answers with it -- but
    // nothing said so, and a number that moved for a reason should carry the reason.
    const optChg = (typeof commCallSignFreqChange === 'function')
      ? commCallSignFreqChange(opt.id) : null;
    if (optChg) {
      tr.classList.add('freq-notam-changed');
      tr.title = (typeof airfieldFreqNotamTitle === 'function')
        ? airfieldFreqNotamTitle(optChg, (typeof commCallSignPublishedFreq === 'function'
          ? commCallSignPublishedFreq(opt.id) : ''))
        : 'NOTAM ' + optChg.id;
    }
    // Airfield-primary call signs show the airport ICAO as their code, so the
    // same airport reads consistently with its Clearance / ATIS rows (LLHZ),
    // not two codes (HERZLIYA vs LLHZ).
    const optKey = typeof commCallSignIdKey === 'function' ? commCallSignIdKey(opt.id) : String(opt.id || '').toUpperCase();
    const optIcao = idToIcao[optKey] || '';
    const searchText = [
      opt.id, optIcao,
      opt.label,
      opt.templateFreq,
      opt.freq,
      opt.overrideFreq,
      opt.row && opt.row.he,
    ].filter(Boolean).join(' ').toLocaleLowerCase();
    tr.dataset.search = searchText;
    tr.dataset.icao = optIcao || '';
    const name = document.createElement('td');
    const label = document.createElement('span');
    label.className = 'charts-freq-label';
    label.textContent = optIcao
      ? fieldLabel(optIcao, S.freqServiceTower || 'Tower')
      : (opt.label || opt.id);
    name.appendChild(label);
    const codeText = optIcao || ((opt.label && opt.label !== opt.id) ? opt.id : '');
    if (codeText) {
      const code = document.createElement('span');
      code.className = 'charts-freq-code';
      code.textContent = codeText;
      name.appendChild(code);
    }
    const template = document.createElement('td');
    template.className = 'charts-freq-template';
    // The Default column is the published frequency and nothing else. A NOTAM is not a new
    // default -- it is a change in force today, which is what the editable value beside it
    // shows. Writing it here would have left the pilot no way to see what the change
    // replaced, and "Restore originals" restoring to something a NOTAM chose.
    template.textContent = (typeof commCallSignPublishedFreq === 'function'
      ? commCallSignPublishedFreq(opt.id) : opt.templateFreq) || '';
    const local = document.createElement('td');
    const inp = document.createElement('input');
    inp.className = 'charts-freq-input';
    if (typeof commConfigureFreqInput === 'function') {
      commConfigureFreqInput(inp);
    } else {
      inp.type = 'number';
      inp.inputMode = 'decimal';
      inp.step = '0.005';
    }
    inp.value = opt.freq || opt.templateFreq || '';   // opt.freq already prefers a hand override
    inp.dataset.callSign = opt.id;
    inp.setAttribute('aria-invalid', 'false');
    inp.setAttribute('aria-label', (opt.label || opt.id) + ' ' +
      (S.commChangeFreq || 'Frequency'));
    let reset = null;
    function syncFreqInputValidity() {
      const normalized = typeof commNormalizeFreqInput === 'function'
        ? commNormalizeFreqInput(inp.value) : String(inp.value || '').trim();
      const invalid = normalized === null;
      inp.classList.toggle('invalid', invalid);
      inp.classList.toggle('is-default',
        !invalid && !!opt.templateFreq && (normalized || '') === opt.templateFreq);
      inp.setAttribute('aria-invalid', invalid ? 'true' : 'false');
      if (reset) reset.disabled = !opt.templateFreq || (!opt.overrideFreq && !invalid);
      return normalized;
    }
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
    });
    inp.addEventListener('input', syncFreqInputValidity);
    inp.addEventListener('change', () => {
      const normalized = syncFreqInputValidity();
      if (normalized === null) return;
      let eff = normalized;
      if (typeof commApplyCallSignFreqOverride === 'function') {
        eff = commApplyCallSignFreqOverride(opt.id, normalized) || normalized || inp.value;
      }
      inp.value = eff;
      // Update this row in place rather than rebuilding the whole table — a full
      // re-render destroys the focused input and scrolls back to the first row.
      opt.freq = eff;
      opt.overrideFreq = typeof commCallSignOverrideFreq === 'function'
        ? commCallSignOverrideFreq(opt.id) : (eff !== opt.templateFreq ? eff : '');
      tr.classList.toggle('overridden', !!opt.overrideFreq);
      syncFreqInputValidity();
      updateRestoreAll();
      afterFreqTableEdit();
    });
    local.appendChild(inp);
    const actions = document.createElement('td');
    actions.className = 'charts-freq-actions';
    reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'commchange-freq-reset';
    reset.textContent = '↻';
    reset.title = S.resetFreqOverride || S.sliderReset || 'Reset to default';
    reset.setAttribute('aria-label', reset.title);
    reset.disabled = !opt.overrideFreq || !opt.templateFreq;
    function resetTableFreq() {
      if (typeof commResetCallSignFreqOverride === 'function') {
        commResetCallSignFreqOverride(opt.id);
      } else if (opt.templateFreq && typeof commApplyCallSignFreqOverride === 'function') {
        commApplyCallSignFreqOverride(opt.id, opt.templateFreq);
      }
      // Update in place (keep scroll position) — no full table rebuild.
      opt.overrideFreq = '';
      opt.freq = opt.templateFreq || '';
      inp.value = opt.templateFreq || '';
      tr.classList.remove('overridden');
      syncFreqInputValidity();
      updateRestoreAll();
      afterFreqTableEdit();
    }
    // pointerdown handles pointer activation; click handles keyboard. Suppress
    // the click that trails a pointerdown so the reset doesn't fire twice.
    let resetPointerHandled = false;
    reset.onpointerdown = e => {
      if (reset.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      resetPointerHandled = true;
      resetTableFreq();
    };
    // The reset disables the button, so the click that trails a pointerdown often never
    // arrives and the flag stayed set -- swallowing the next keyboard Enter/Space. A keyboard
    // click has detail 0, so only a pointer click is suppressed, and the flag always clears.
    reset.onclick = e => {
      e.preventDefault();
      const trailing = resetPointerHandled && e.detail !== 0;
      resetPointerHandled = false;
      if (trailing) return;
      if (!reset.disabled) resetTableFreq();
    };
    actions.appendChild(reset);
    syncFreqInputValidity();
    tr.append(name, local, sourceCell(optChg), template, actions);
    pending.push({ code: optIcao || '', order: 0, sub: opt.label || opt.id, tr });
  }
  // Airfield clearance / ATIS rows (editable numeric parts).
  for (const r of afFreqRows) {
    const part = r.part;
    const tr = document.createElement('tr');
    tr.className = part.overridden ? 'overridden' : '';
    if (r.notam) {
      tr.classList.add('freq-notam-changed');
      tr.title = (typeof airfieldFreqNotamTitle === 'function')
        ? airfieldFreqNotamTitle(r.notam, r.readOnly ? '' : part.def)
        : 'NOTAM ' + r.notam.id;
    }
    // Same data-derived label as the inspector's comm rows, and it needs the same
    // translation: this table was still printing "ATIS Arrival" in a Hebrew session while
    // the row beside it read "בן גוריון מגדל". The search index below keeps the RAW label
    // too, so typing either language still finds the row.
    const partName = (part.label
      ? ' ' + ((typeof commPartLabel === 'function') ? commPartLabel(part.label) : part.label)
      : '');
    tr.dataset.search = [r.af.name, r.af.en, r.af.he, r.flabel, part.label,
      (typeof commPartLabel === 'function' ? commPartLabel(part.label) : ''), part.freq, part.def]
      .filter(Boolean).join(' ').toLocaleLowerCase();
    tr.dataset.icao = r.af.name || '';
    const name = document.createElement('td');
    const label = document.createElement('span');
    label.className = 'charts-freq-label';
    label.textContent = fieldLabel(r.af.name, r.flabel + partName);
    name.appendChild(label);
    const code = document.createElement('span');
    code.className = 'charts-freq-code';
    code.textContent = r.af.name;
    name.appendChild(code);
    const template = document.createElement('td');
    template.className = 'charts-freq-template';
    // Published, not the NOTAM -- see the call-sign rows above. Where a NOTAM created the
    // row there is no published value, and the column is honestly blank.
    template.textContent = (r.notam ? (r.readOnly ? '' : r.publishedDef) : part.def) || '';
    const local = document.createElement('td');
    const inp = document.createElement('input');
    inp.className = 'charts-freq-input';
    inp.setAttribute('aria-label', label.textContent + ' ' + (S.commChangeFreq || 'Frequency'));
    inp.dir = 'ltr';
    if (typeof commConfigureFreqInput === 'function') commConfigureFreqInput(inp);
    else { inp.type = 'number'; inp.inputMode = 'decimal'; inp.step = '0.005'; }
    // The pilot's own stored edit wins over the NOTAM, as in the inspector. Showing the NOTAM
    // here while the row was marked overridden hid that edit: it was still what got used.
    inp.value = (r.notam ? (part.overridden ? part.freq : r.notam.freq)
      : (part.freq || part.def)) || '';
    // A row only a NOTAM created has no dataset key to store an edit under: an edit was
    // saved under '' and silently dropped. Read-only, as the comment above promises.
    if (r.readOnly) inp.disabled = true;
    const actions = document.createElement('td');
    actions.className = 'charts-freq-actions';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'commchange-freq-reset';
    reset.textContent = '↻';
    reset.title = S.resetFreqOverride || S.sliderReset || 'Reset to default';
    // What reset returns to, and what counts as "not edited". A NOTAM in force is the
    // frequency to call, so it is what remains when the pilot undoes their own edit -- the
    // call-sign rows have always behaved this way (commCallSignTemplateFreq answers with the
    // NOTAM), and the airfield rows reset to part.def, which is not NOTAM-aware. So LLHZ
    // tower reset to 125.60 and LLHZ clearance reset to 121.70, in the same table, from the
    // same NOTAM. Reset undoes YOUR edit; it does not undo the NOTAM.
    const inForce = (r.notam ? r.notam.freq : part.def) || '';
    const normOf = () => (typeof commNormalizeFreqInput === 'function'
      ? commNormalizeFreqInput(inp.value) : String(inp.value || '').trim());
    function syncAf() {
      const n = normOf();
      const invalid = n === null;
      inp.classList.toggle('invalid', invalid);
      inp.classList.toggle('is-default', !invalid && !!inForce && (n || '') === inForce);
      inp.setAttribute('aria-invalid', invalid ? 'true' : 'false');
      reset.disabled = !inForce || (!part.overridden && !invalid);
    }
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    inp.addEventListener('input', syncAf);
    inp.addEventListener('change', () => {
      if (r.readOnly) return;
      const n = normOf();
      if (n === null) { syncAf(); return; }
      setAirfieldFreqOverride(part.key, n === inForce ? '' : n);
      part.freq = n; part.overridden = n !== inForce;
      inp.value = n;
      tr.classList.toggle('overridden', part.overridden);
      syncAf(); updateRestoreAll(); afterFreqTableEdit();
    });
    reset.onclick = e => {
      e.preventDefault();
      if (reset.disabled) return;
      setAirfieldFreqOverride(part.key, '');
      part.freq = inForce; part.overridden = false;
      inp.value = inForce;
      tr.classList.remove('overridden');
      syncAf(); updateRestoreAll(); afterFreqTableEdit();
    };
    local.appendChild(inp);
    actions.appendChild(reset);
    syncAf();
    tr.append(name, local, sourceCell(r.notam), template, actions);
    pending.push({ code: r.af.name || '', order: 1, sub: r.flabel + partName, tr });
  }
  // VOR rows (editable single frequency each).
  for (const r of vorFreqRows) {
    const v = r.v;
    const tr = document.createElement('tr');
    tr.className = r.overridden ? 'overridden' : '';
    tr.dataset.search = [v.ident, v.name, v.he, 'vor', r.def].filter(Boolean).join(' ').toLocaleLowerCase();
    tr.dataset.icao = '';                       // a VOR belongs to no aerodrome
    const name = document.createElement('td');
    const label = document.createElement('span');
    label.className = 'charts-freq-label';
    label.textContent = (v.name || v.ident) + ' VOR';
    name.appendChild(label);
    const code = document.createElement('span');
    code.className = 'charts-freq-code';
    code.textContent = v.ident;
    name.appendChild(code);
    const template = document.createElement('td');
    template.className = 'charts-freq-template';
    template.textContent = r.def || '';
    const local = document.createElement('td');
    const inp = document.createElement('input');
    inp.className = 'charts-freq-input';
    inp.setAttribute('aria-label', label.textContent + ' ' + (S.commChangeFreq || 'Frequency'));
    inp.dir = 'ltr';
    if (typeof vorConfigureFreqInput === 'function') vorConfigureFreqInput(inp);
    else { inp.type = 'number'; inp.inputMode = 'decimal'; inp.step = '0.05'; }
    inp.value = (typeof vorEffectiveFreq === 'function' ? vorEffectiveFreq(v) : r.def) || r.def || '';
    const actions = document.createElement('td');
    actions.className = 'charts-freq-actions';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'commchange-freq-reset';
    reset.textContent = '↻';
    reset.title = S.resetFreqOverride || S.sliderReset || 'Reset to default';
    const normOf = () => (typeof vorNormalizeFreqInput === 'function'
      ? vorNormalizeFreqInput(inp.value) : String(inp.value || '').trim());
    function syncVor() {
      const n = normOf();
      const invalid = n === null;
      inp.classList.toggle('invalid', invalid);
      inp.classList.toggle('is-default', !invalid && !!r.def && (n || '') === r.def);
      inp.setAttribute('aria-invalid', invalid ? 'true' : 'false');
      reset.disabled = !r.def || (!r.overridden && !invalid);
    }
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    inp.addEventListener('input', syncVor);
    inp.addEventListener('change', () => {
      const n = normOf();
      if (n === null) { syncVor(); return; }
      if (typeof setVorFreqOverride === 'function') setVorFreqOverride(v.ident, n === r.def ? '' : n);
      inp.value = n;
      tr.classList.toggle('overridden', r.overridden);
      syncVor(); updateRestoreAll(); afterFreqTableEdit();
    });
    reset.onclick = e => {
      e.preventDefault();
      if (reset.disabled) return;
      if (typeof setVorFreqOverride === 'function') setVorFreqOverride(v.ident, '');
      inp.value = r.def || '';
      tr.classList.remove('overridden');
      syncVor(); updateRestoreAll(); afterFreqTableEdit();
    };
    local.appendChild(inp);
    actions.appendChild(reset);
    syncVor();
    tr.append(name, local, sourceCell(null), template, actions);
    pending.push({ code: '', order: 2, sub: v.ident || '', tr });
  }
  // By ICAO, and within a code by kind: the call sign first, then clearance / ATIS. A row
  // with no aerodrome of its own -- area control, a VOR -- sorts after every airport rather
  // than in among them.
  pending.sort((a, b) => (a.code || '\uffff').localeCompare(b.code || '\uffff')
    || a.order - b.order
    || String(a.sub).localeCompare(String(b.sub)));
  for (const row of pending) tbody.appendChild(row.tr);
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  freqSection.appendChild(tableWrap);

  // Say when there is more table off the edge. Measured rather than assumed: the fade is on
  // whichever side still has content, so it goes away at the end of the scroll instead of
  // promising more that is not there. Re-measured on scroll and on resize, because the modal
  // is draggable and the phone can be turned.
  const markOverflow = () => {
    const max = tableWrap.scrollWidth - tableWrap.clientWidth;
    if (max <= 1) {
      tableWrap.classList.remove('scroll-start', 'scroll-end');
      return;
    }
    // scrollLeft is negative in RTL on every engine that matters now; distance from each end
    // is what the fades want, and abs() gets both directions with one measurement.
    const from = Math.abs(tableWrap.scrollLeft);
    tableWrap.classList.toggle('scroll-start', from > 1);
    tableWrap.classList.toggle('scroll-end', from < max - 1);
  };
  tableWrap.addEventListener('scroll', markOverflow, { passive: true });
  // renderFreqTable() runs again in place (restoring defaults rebuilds the table), and each
  // pass used to add another window listener that nothing removed -- three re-renders, three
  // listeners, each holding on to the detached tableWrap it closed over. Drop the previous
  // one before registering this pass, and hand the close path something to release.
  if (freqSection._navaidMarkOverflow) {
    window.removeEventListener('resize', freqSection._navaidMarkOverflow);
  }
  freqSection._navaidMarkOverflow = markOverflow;
  window.addEventListener('resize', markOverflow);
  requestAnimationFrame(markOverflow);

  const noMatches = document.createElement('p');
  noMatches.className = 'charts-freq-empty charts-freq-no-matches';
  noMatches.textContent = S.freqTableNoMatches || 'No matching frequencies';
  noMatches.hidden = true;
  freqSection.appendChild(noMatches);

  // Filter by aerodrome, the same control the NOTAM list uses: every code that has rows,
  // with its count, and All first. A long table is mostly other people's airports, and
  // typing a code into the search box only works if you remember it -- the list is the
  // answer to "which fields are even in here".
  const codes = Array.from(new Set(Array.from(tbody.querySelectorAll('tr'))
    .map(tr => tr.dataset.icao).filter(Boolean))).sort();
  let filterIcao = '';
  let sel = null;
  if (codes.length > 1) {
    sel = document.createElement('select');
    sel.className = 'charts-freq-filter-sel';
    sel.dir = 'ltr';
    sel.setAttribute('aria-label', S.freqTableFilterLabel || 'Filter frequencies by aerodrome');
    const optAll = document.createElement('option');
    optAll.value = '';
    optAll.textContent = (S.notamFilterAll || 'All') + ' ('
      + tbody.querySelectorAll('tr').length + ')';
    sel.appendChild(optAll);
    for (const c of codes) {
      const o = document.createElement('option');
      o.value = c;
      o.textContent = c + ' (' + tbody.querySelectorAll('tr[data-icao="' + c + '"]').length + ')';
      sel.appendChild(o);
    }
    sel.onchange = () => { filterIcao = sel.value; applySearchFilter(); };
    searchWrap.appendChild(sel);
  }

  function applySearchFilter() {
    const q = search.value.trim().toLocaleLowerCase();
    let shown = 0;
    for (const tr of tbody.querySelectorAll('tr')) {
      const hit = (!q || (tr.dataset.search || '').includes(q))
        && (!filterIcao || tr.dataset.icao === filterIcao);
      tr.hidden = !hit;
      if (hit) shown += 1;
    }
    noMatches.hidden = shown > 0;
  }
  search.addEventListener('input', applySearchFilter);
  applySearchFilter();
}

function showFreqTableModal() {
  if (!prepareChartModal('freq-table')) return;
  const modal = createDraggableModal(S.tbFreqTable || S.freqTableTitle || 'Freq table',
    'modal wide', () => {
      // The table's resize listener is on window, so closing the modal has to take it off
      // or one stays behind holding a detached table for the rest of the session.
      if (freqSection._navaidMarkOverflow) {
        window.removeEventListener('resize', freqSection._navaidMarkOverflow);
        freqSection._navaidMarkOverflow = null;
      }
      clearOpenChartModal('freq-table');
    },
    { nonBlocking: true, chartKind: 'freq-table' });
  const scrollArea = document.createElement('div');
  scrollArea.className = 'fp-scroll';
  const body = document.createElement('div');
  body.className = 'charts-modal-body';
  const freqSection = document.createElement('div');
  freqSection.className = 'charts-freq-section charts-freq-section-only';
  body.appendChild(freqSection);
  const loadingFreq = document.createElement('p');
  loadingFreq.textContent = '…';
  freqSection.appendChild(loadingFreq);
  // Load the catalog + airfields + VORs so the table can list every frequency.
  Promise.all([
    loadCommChange(),
    typeof loadAirfields === 'function' ? loadAirfields() : null,
    typeof loadVors === 'function' ? loadVors() : null,
  ]).then(() => renderFreqTable(freqSection));
  scrollArea.appendChild(body);
  modal.box.appendChild(scrollArea);
  modal.show();
}

// Settings > Storage: how much of the browser's per-site room this device's saved data
// uses, what it is, and a one-tap clear of the rebuildable cache. Opens as a plain modal
// (a maintenance action, not a chart), and rebuilds its own body after a clear so the
// figures update without reopening.
function showStorageModal() {
  const fmt = (b) => (typeof navStorageFmtBytes === 'function' ? navStorageFmtBytes(b) : (b + ' B'));
  // A number+unit ("28 KB", "5 MB", "1%") is a Latin run. Several of them in one line with a
  // Hebrew word between (the "28 KB מתוך 5 MB · 1%" readout) reorder under bidi unless each run
  // is isolated, which turned the Hebrew line into "MB · 1% 5 מתוך KB 28". Each measurement goes
  // in its own isolated LTR span so the runs keep their order in both directions.
  const ltr = (txt) => {
    const s = document.createElement('span');
    s.dir = 'ltr';
    s.style.unicodeBidi = 'isolate';
    s.textContent = txt;
    return s;
  };
  const modal = createDraggableModal(S.tbStorage || 'Storage', 'modal');
  const body = document.createElement('div');
  body.className = 'storage-modal-body';
  modal.box.appendChild(body);

  function render() {
    body.textContent = '';
    const u = (typeof navStorageUsage === 'function')
      ? navStorageUsage()
      : { total: 0, cats: {}, reclaimable: 0, budget: 5 * 1024 * 1024 };
    const pct = u.budget > 0 ? Math.min(100, Math.round(u.total / u.budget * 100)) : 0;

    // The headline: a bar that fills as the store fills, turning amber then red as it nears
    // the cap, with the used-of-total figure beside it. Colour is never the only signal --
    // the figure and the percent say the same.
    const bar = document.createElement('div');
    bar.className = 'storage-bar';
    const fill = document.createElement('div');
    fill.className = 'storage-bar-fill' + (pct >= 90 ? ' is-full' : pct >= 70 ? ' is-high' : '');
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    body.appendChild(bar);

    const usedLine = document.createElement('div');
    usedLine.className = 'storage-used';
    usedLine.appendChild(ltr(fmt(u.total)));
    usedLine.appendChild(document.createTextNode(' ' + (S.storageOf || 'of') + ' '));
    usedLine.appendChild(ltr(fmt(u.budget)));
    usedLine.appendChild(document.createTextNode(' · '));
    usedLine.appendChild(ltr(pct + '%'));
    body.appendChild(usedLine);

    const note = document.createElement('p');
    note.className = 'storage-note';
    note.textContent = S.storageBudgetNote || '';
    body.appendChild(note);

    // Breakdown: the pilot's own data first, the rebuildable cache last, each shown only
    // when it holds something. Sizes are right-aligned (tabular) so they line up.
    const rows = [
      ['routes', S.storageCatRoutes], ['freqs', S.storageCatFreqs],
      ['aircraft', S.storageCatAircraft], ['other', S.storageCatOther],
      ['cache', S.storageCatCache], ['preview', S.storageCatPreview],
    ].filter(([k]) => (u.cats[k] || 0) > 0);
    if (rows.length) {
      const h = document.createElement('div');
      h.className = 'storage-breakdown-title';
      h.textContent = S.storageBreakdownTitle || '';
      body.appendChild(h);
      const list = document.createElement('div');
      list.className = 'storage-breakdown';
      rows.forEach(([k, label]) => {
        const row = document.createElement('div');
        row.className = 'storage-row';
        const name = document.createElement('span');
        name.className = 'storage-row-name';
        name.textContent = label || k;
        const size = ltr(fmt(u.cats[k]));
        size.className = 'storage-row-size';
        row.appendChild(name);
        row.appendChild(size);
        list.appendChild(row);
      });
      body.appendChild(list);
    }

    const actions = document.createElement('div');
    actions.className = 'storage-actions';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'storage-clear-btn';
    clear.textContent = S.storageClearCache || 'Clear cache';
    if (u.reclaimable <= 0) {
      clear.disabled = true;
      clear.title = S.storageNothingToClear || '';
    }
    clear.onclick = async () => {
      if (typeof appConfirm === 'function'
        && !(await appConfirm(S.storageClearConfirm || 'Clear the rebuildable cache?',
          S.storageClearCache, S.tbStorage))) return;
      const freed = (typeof navClearReclaimable === 'function') ? navClearReclaimable() : 0;
      if (typeof showToast === 'function') {
        showToast((typeof S.storageCleared === 'function')
          ? S.storageCleared(fmt(freed)) : ('Cleared ' + fmt(freed)));
      }
      render();
    };
    actions.appendChild(clear);
    body.appendChild(actions);

    const hint = document.createElement('p');
    hint.className = 'storage-hint';
    hint.textContent = S.storageTrimHint || '';
    body.appendChild(hint);

    // The nuclear reset, kept apart below a rule and in the danger style so it never reads as
    // the safe clear above: wipe everything on this device (the same action, and the same
    // confirm, as the toolbar's Clear local store). A last resort when the safe reclaim and
    // deleting old recordings are not enough.
    const sep = document.createElement('hr');
    sep.className = 'storage-danger-sep';
    body.appendChild(sep);
    const wipe = document.createElement('button');
    wipe.type = 'button';
    wipe.className = 'storage-wipe-btn danger';
    // navPlainLabel drops the leading glyph: this is a plain in-window button, not a toolbar
    // one the icon pass redraws, and it sits beside the icon-less safe clear above it.
    wipe.textContent = (typeof navPlainLabel === 'function')
      ? navPlainLabel(S.tbClearStore || 'Clear local store')
      : (S.tbClearStore || 'Clear local store');
    wipe.onclick = () => {
      if (typeof navClearLocalStore === 'function') navClearLocalStore();   // asks, then wipes + reloads
    };
    body.appendChild(wipe);
    const wipeNote = document.createElement('p');
    wipeNote.className = 'storage-hint';
    wipeNote.textContent = S.storageWipeNote || '';
    body.appendChild(wipeNote);
  }

  render();
  modal.show();
}
window.showStorageModal = showStorageModal;

// Settings > Memory: the running app's live RAM picture -- the JS heap where the browser
// reports it, then the counts of what is loaded. It mirrors the Storage window's look (bar +
// used-of line + breakdown) and reuses its CSS, but reads nothing persistent: a Refresh button
// re-measures in place, since the heap moves under GC while the window is open. See
// navMemoryHeap / navMemoryCounts in core.js for the platform note (no heap on iOS WebKit).
function showMemoryModal() {
  const fmt = (b) => (typeof navStorageFmtBytes === 'function' ? navStorageFmtBytes(b) : (b + ' B'));
  // Same bidi guard as the Storage window: a number+unit run ("41 MB", "63%") isolated so the
  // Hebrew line keeps the figures in order instead of reflowing them under RTL.
  const ltr = (txt) => {
    const s = document.createElement('span');
    s.dir = 'ltr';
    s.style.unicodeBidi = 'isolate';
    s.textContent = txt;
    return s;
  };
  const modal = createDraggableModal(S.tbMemory || 'Memory', 'modal');
  const body = document.createElement('div');
  body.className = 'storage-modal-body';
  modal.box.appendChild(body);

  function render() {
    body.textContent = '';
    const heap = (typeof navMemoryHeap === 'function') ? navMemoryHeap() : { available: false };
    const counts = (typeof navMemoryCounts === 'function') ? navMemoryCounts() : {};

    if (heap.available && heap.limit > 0) {
      const pct = Math.min(100, Math.round(heap.used / heap.limit * 100));
      // Same bar as Storage: fills and turns amber then red as the heap nears its ceiling.
      // Colour is never the only signal -- the figure and percent say the same.
      const bar = document.createElement('div');
      bar.className = 'storage-bar';
      const fill = document.createElement('div');
      fill.className = 'storage-bar-fill' + (pct >= 90 ? ' is-full' : pct >= 70 ? ' is-high' : '');
      fill.style.width = pct + '%';
      bar.appendChild(fill);
      body.appendChild(bar);

      const usedLine = document.createElement('div');
      usedLine.className = 'storage-used';
      usedLine.appendChild(ltr(fmt(heap.used)));
      usedLine.appendChild(document.createTextNode(' ' + (S.storageOf || 'of') + ' '));
      usedLine.appendChild(ltr(fmt(heap.limit)));
      usedLine.appendChild(document.createTextNode(' · '));
      usedLine.appendChild(ltr(pct + '%'));
      body.appendChild(usedLine);
    } else {
      // Dim, never hide: on iOS WebKit there is no heap readout, so the slot stays and says so
      // rather than vanishing and leaving the window looking broken.
      const na = document.createElement('p');
      na.className = 'storage-note memory-heap-na';
      na.textContent = S.memoryHeapUnavailable || 'Live memory is not reported on this device.';
      body.appendChild(na);
    }

    const devGb = (typeof navMemoryDeviceGb === 'function') ? navMemoryDeviceGb() : 0;
    const note = document.createElement('p');
    note.className = 'storage-note';
    note.textContent = (devGb > 0 && typeof S.memoryDeviceNote === 'function')
      ? S.memoryDeviceNote(devGb) : (S.memoryNote || '');
    body.appendChild(note);

    // Breakdown: what is loaded in RAM now, each row shown only when it holds something. These
    // are counts, not bytes -- right-aligned tabular so they line up like the Storage sizes.
    const rows = [
      ['waypoints', S.memoryCatWaypoints], ['legs', S.memoryCatLegs],
      ['notes', S.memoryCatNotes], ['track', S.memoryCatTrack],
      ['navwp', S.memoryCatNavWp], ['airfields', S.memoryCatAirfields],
      ['vors', S.memoryCatVors], ['notams', S.memoryCatNotams],
    ].filter(([k]) => (counts[k] || 0) > 0);
    const h = document.createElement('div');
    h.className = 'storage-breakdown-title';
    h.textContent = S.memoryBreakdownTitle || '';
    body.appendChild(h);
    if (rows.length) {
      const list = document.createElement('div');
      list.className = 'storage-breakdown';
      rows.forEach(([k, label]) => {
        const row = document.createElement('div');
        row.className = 'storage-row';
        const name = document.createElement('span');
        name.className = 'storage-row-name';
        name.textContent = label || k;
        const val = ltr(String(counts[k]));
        val.className = 'storage-row-size';
        row.appendChild(name);
        row.appendChild(val);
        list.appendChild(row);
      });
      body.appendChild(list);
    } else {
      const empty = document.createElement('p');
      empty.className = 'storage-hint';
      empty.textContent = S.memoryNothingLoaded || '';
      body.appendChild(empty);
    }

    const actions = document.createElement('div');
    actions.className = 'storage-actions';
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'storage-clear-btn';
    refresh.textContent = S.memoryRefresh || 'Refresh';
    refresh.onclick = () => render();
    actions.appendChild(refresh);
    body.appendChild(actions);

    const hint = document.createElement('p');
    hint.className = 'storage-hint';
    hint.textContent = S.memoryHint || '';
    body.appendChild(hint);
  }

  render();
  modal.show();
}
window.showMemoryModal = showMemoryModal;

function altitudePairSegmentsForChart() {
  if (legAltitudeDataset && Array.isArray(legAltitudeDataset.segments)) {
    return legAltitudeDataset.segments.slice();
  }
  return Object.values(legAltitudeMap || {}).map(segment => ({
    from: segment.from,
    to: segment.to,
    inboundAltitude: segment.inboundAltitude,
    outboundAltitude: segment.outboundAltitude,
    ...(segment.oneWay ? { oneWay: true } : {}),
    ...(segment.status ? { status: segment.status } : {}),
  }));
}

function altitudePairsDataForCopy() {
  const live = (legAltitudeDataset && Array.isArray(legAltitudeDataset.segments))
    ? legAltitudeDataset
    : { version: 1, segments: altitudePairSegmentsForChart() };
  for (const segment of live.segments || []) normalizeAltitudePairSegment(segment);
  // A CLONE in exactly the shape the app ships: the copy exists so a maintainer can diff
  // it against the leg-altitude projection of the route graph and fold edits back in.
  // directionPool is not part of that shape any more (always derived, never stored), and
  // the old version also mutated the live dataset just to build its own output.
  const out = {};
  for (const k of ['version', 'source', 'sourceCharts', 'schema']) {
    if (live[k] !== undefined) out[k] = live[k];
  }
  out.segments = (live.segments || []).map(segment => ({ ...segment }));
  out.segments.sort((a, b) => (a.from + a.to).localeCompare(b.from + b.to));
  return out;
}

function altitudePairsJsonForCopy() {
  const data = altitudePairsDataForCopy();
  return JSON.stringify(data, null, 2);
}

function normalizeAltitudePairSegment(segment) {
  normalizeLegAltitudePairSegment(segment);
}

function formatAltitudePairValue(segment, key) {
  if (!segment) return '';
  const v = segment[key];
  if (v === null && segment.oneWay === true) return S.altPairsBlocked || 'Blocked';
  if (v === null) return S.altPairsUnknown || 'Unknown';
  return Number.isFinite(v) ? String(v) : '';
}

function altitudePairStatus(segment) {
  if (!segment) return '';
  if (segment.inboundAltitude === null && segment.outboundAltitude === null) {
    return S.altPairsUnknown || 'Unknown';
  }
  return segment.oneWay === true
    ? (S.altPairsOneWay || 'One way')
    : (S.altPairsTwoWay || 'Two way');
}

function altitudePairCellPlaceholder(segment, key) {
  if (!segment || segment[key] !== null) return '';
  return segment.oneWay === true
    ? (S.altPairsBlocked || 'Blocked')
    : (S.altPairsUnknown || 'Unknown');
}

function altitudePairCellMatchesOrigin(segment, key) {
  const origin = legAltitudeOriginSegment(segment);
  if (!origin) return false;
  const current = segment[key];
  const original = origin[key];
  if (current === null || original === null) return current === original;
  return Number.isFinite(current) && Number.isFinite(original) &&
    Math.round(current) === Math.round(original);
}

function updateAltitudePairRowState(tr, segment, statusCell, inputs, resetButton,
  directionResetButtons) {
  normalizeAltitudePairSegment(segment);
  const origin = legAltitudeOriginSegment(segment);
  tr.classList.toggle('one-way', segment.oneWay === true);
  tr.classList.toggle('unknown',
    segment.inboundAltitude === null && segment.outboundAltitude === null);
  tr.classList.toggle('overridden', legAltitudePairDiffersFromOrigin(segment));
  if (statusCell) statusCell.textContent = altitudePairStatus(segment);
  if (inputs) {
    for (const input of inputs) {
      const key = input.dataset.altKey;
      const matchesOrigin = altitudePairCellMatchesOrigin(segment, key);
      input.placeholder = altitudePairCellPlaceholder(segment, input.dataset.altKey);
      input.value = Number.isFinite(segment[input.dataset.altKey])
        ? String(segment[input.dataset.altKey]) : '';
      input.classList.toggle('is-default', matchesOrigin);
      const directionReset = directionResetButtons && directionResetButtons[key];
      if (directionReset) directionReset.disabled = !origin || matchesOrigin;
    }
  }
  if (resetButton) resetButton.disabled = !legAltitudePairDiffersFromOrigin(segment);
  const fromAlt = formatAltitudePairValue(segment, 'inboundAltitude');
  const toAlt = formatAltitudePairValue(segment, 'outboundAltitude');
  const distance = Number.isFinite(segment.distanceNm)
    ? String(Math.round(segment.distanceNm * 10) / 10) : '';
  tr.dataset.search = [
    segment.from,
    segment.to,
    fromAlt,
    toAlt,
    altitudePairStatus(segment),
    distance,
    segment.note,
    segment.source,
  ].filter(Boolean).join(' ').toLocaleLowerCase();
}

function altitudePairNumberInput(segment, key) {
  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'charts-alt-input';
  input.min = '0';
  input.step = '100';
  input.inputMode = 'numeric';
  input.dataset.altKey = key;
  input.value = Number.isFinite(segment[key]) ? String(segment[key]) : '';
  input.placeholder = altitudePairCellPlaceholder(segment, key);
  input.setAttribute('aria-label',
    (key === 'inboundAltitude'
      ? (S.altPairsInbound || 'From to')
      : (S.altPairsOutbound || 'To from')) + ' ' + segment.from + ' ' + segment.to);
  return input;
}

function altitudePairResetButton(className, title) {
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = className;
  reset.textContent = '↻';
  reset.title = title;
  reset.setAttribute('aria-label', title);
  return reset;
}

function wireAltitudePairResetButton(reset, resetFn) {
  let pointerHandled = false;
  reset.onpointerdown = e => {
    if (reset.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    pointerHandled = true;
    resetFn();
  };
  // resetFn disables the button, so the trailing click often never comes and the flag
  // stayed set, swallowing the next keyboard Enter/Space. Keyboard clicks have detail 0.
  reset.onclick = e => {
    e.preventDefault();
    const trailing = pointerHandled && e.detail !== 0;
    pointerHandled = false;
    if (trailing) return;
    if (!reset.disabled) resetFn();
  };
}

var altitudePairFocusLayer = null;
var altitudePairFocusSource = null;

function clearAltitudePairFocus(source) {
  if (source && altitudePairFocusSource !== source) return false;
  if (altitudePairFocusLayer && map && map.removeLayer) {
    map.removeLayer(altitudePairFocusLayer);
  }
  altitudePairFocusLayer = null;
  altitudePairFocusSource = null;
  return true;
}

function altitudePairSearchPairKey(segment) {
  return String(segment && segment.from || '').trim().toLocaleLowerCase()
    + '\u001f' + String(segment && segment.to || '').trim().toLocaleLowerCase();
}

function altitudePairMatchesExactSearch(segment, terms) {
  if (!segment || terms.length !== 2) return false;
  const from = String(segment.from || '').trim().toLocaleLowerCase();
  const to = String(segment.to || '').trim().toLocaleLowerCase();
  return (terms[0] === from && terms[1] === to) || (terms[0] === to && terms[1] === from);
}

function altitudePairEndpoint(name) {
  const code = String(name || '').trim();
  if (!code) return null;
  const visit = p => p && p.name === code && Number.isFinite(p.lat) && Number.isFinite(p.lng);
  if (Array.isArray(navWP)) {
    const point = navWP.find(visit);
    if (point) return point;
  }
  if (Array.isArray(airfields)) {
    const point = airfields.find(visit);
    if (point) return point;
  }
  return null;
}

function showAltitudePairFocus(from, to, keepVisible, source) {
  clearAltitudePairFocus();
  const latlngs = [[from.lat, from.lng], [to.lat, to.lng]];
  const lineColor = tune('altPairFocusColor');
  const dotColor = tune('altPairFocusDotColor');
  const dotRadius = tune('altPairFocusDotRadiusPx');
  const dot = ll => L.circleMarker(ll, {
    className: 'alt-pair-focus-dot alt-pair-focus-blink',
    radius: dotRadius,
    color: lineColor,
    weight: 3,
    fillColor: dotColor,
    fillOpacity: tune('altPairFocusDotAlpha'),
    interactive: false,
  });
  const layer = L.layerGroup([
    L.polyline(latlngs, {
      className: 'alt-pair-focus-line alt-pair-focus-blink',
      color: lineColor,
      weight: tune('altPairFocusWidthPx'),
      opacity: tune('altPairFocusLineAlpha'),
      dashArray: tune('altPairFocusDashOnPx') + ' ' + tune('altPairFocusDashOffPx'),
      interactive: false,
    }),
    dot(latlngs[0]),
    dot(latlngs[1]),
  ]).addTo(map);
  altitudePairFocusLayer = layer;
  altitudePairFocusSource = source || null;
  if (keepVisible) return;
  window.setTimeout(() => {
    if (altitudePairFocusLayer === layer && map && map.hasLayer(layer)) {
      map.removeLayer(layer);
      altitudePairFocusLayer = null;
      altitudePairFocusSource = null;
    }
  }, tune('altPairFocusMs'));
}

async function focusAltitudePairSegment(segment, closeModal, keepFocusVisible, focusSource) {
  if (!segment) return false;
  if (navWP === null && typeof loadNavWaypoints === 'function') await loadNavWaypoints();
  if (airfields === null && typeof loadAirfields === 'function') await loadAirfields();
  const from = altitudePairEndpoint(segment.from);
  const to = altitudePairEndpoint(segment.to);
  if (!from || !to) {
    if (typeof showToast === 'function') {
      showToast(S.altPairsLocationMissing || 'Pair endpoints not found', { warn: true });
    }
    return false;
  }
  if (typeof closeModal === 'function') closeModal();
  const bounds = L.latLngBounds([[from.lat, from.lng], [to.lat, to.lng]]);
  map.fitBounds(bounds, fitOpts('fitAltPairPaddingPx', 'fitAltPairMaxZoom', { animate: false }));
  showAltitudePairFocus(from, to, keepFocusVisible, focusSource);
  return true;
}

function createAltitudePairsPinButton(opts) {
  opts = opts || {};
  if (typeof opts.keepOpenOnFocus !== 'boolean') opts.keepOpenOnFocus = false;
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'modal-close-action charts-alt-pin';
  if (typeof navIconSvg === 'function') pin.innerHTML = navIconSvg('location', 16);   // a drawn pin, not the emoji
  else pin.textContent = '\u25CF';
  const updatePinButton = () => {
    const title = opts.keepOpenOnFocus
      ? (S.altPairsPinnedTitle || S.altPairsPinTitle || 'Alt pairs stays open')
      : (S.altPairsPinTitle || 'Keep Alt pairs open');
    pin.title = title;
    pin.setAttribute('aria-label', title);
    pin.setAttribute('aria-pressed', opts.keepOpenOnFocus ? 'true' : 'false');
    pin.classList.toggle('is-pinned', opts.keepOpenOnFocus);
  };
  opts.updatePinButton = updatePinButton;
  updatePinButton();
  pin.onclick = e => {
    e.preventDefault();
    opts.keepOpenOnFocus = !opts.keepOpenOnFocus;
    updatePinButton();
  };
  return pin;
}

function renderAltitudePairsTable(altSection, opts) {
  opts = opts || altSection._altitudePairsRenderOpts || {};
  if (typeof opts.keepOpenOnFocus !== 'boolean') opts.keepOpenOnFocus = false;
  if (typeof opts.updatePinButton === 'function') opts.updatePinButton();
  altSection._altitudePairsRenderOpts = opts;
  const existingSearch = altSection.querySelector('.charts-alt-search');
  const searchQuery = existingSearch ? existingSearch.value : '';
  altSection.innerHTML = '';

  const titleRow = document.createElement('div');
  titleRow.className = 'charts-alt-title';
  const heading = document.createElement('h3');
  // Reflect the active base layer (CVFR / LSA / Helicopters) in the heading.
  const _apPfx = (typeof layerDataPrefix === 'function') ? layerDataPrefix() : 'cvfr';
  const _apLabel = typeof layerLabelForPrefix === 'function' ? layerLabelForPrefix(_apPfx) : 'CVFR';
  heading.textContent = typeof S.altPairsTitleFor === 'function'
    ? S.altPairsTitleFor(_apLabel)
    : (S.altPairsTitle || 'CVFR altitude pairs');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'charts-alt-copy';
  copy.textContent = S.altPairsCopyJson || 'Copy JSON';
  copy.title = copy.textContent;
  copy.setAttribute('aria-label', copy.title);
  const resetAll = document.createElement('button');
  resetAll.type = 'button';
  resetAll.className = 'charts-alt-reset-all';
  resetAll.textContent = S.altPairsResetAll || '↻ Reset all';
  resetAll.title = S.altPairsResetAllTitle || resetAll.textContent;
  resetAll.setAttribute('aria-label', resetAll.title);
  const actions = document.createElement('div');
  actions.className = 'charts-alt-title-actions';
  actions.append(resetAll, copy);
  titleRow.append(heading, actions);
  altSection.appendChild(titleRow);

  copy.onclick = async e => {
    e.preventDefault();
    const text = altitudePairsJsonForCopy();
    try {
      await navCopyText(text);
      copy.textContent = S.altPairsCopied || 'Copied';
      if (typeof showToast === 'function') showToast(S.altPairsCopied || 'Copied');
    } catch (err) {
      copy.textContent = S.altPairsCopyFailed || 'Copy failed';
      showCopyText(S.altPairsCopyJson || 'Copy JSON', text);
    } finally {
      setTimeout(() => { copy.textContent = S.altPairsCopyJson || 'Copy JSON'; }, 1200);
    }
  };

  const segments = altitudePairSegmentsForChart()
    .filter(segment => segment && segment.from && segment.to)
    .sort((a, b) => (a.from + '-' + a.to).localeCompare(b.from + '-' + b.to));
  const syncAltitudePairsAfterEdit = () => {
    applyLegAltitudesToRoute();
    draw();
    if (state.selected) showInspector();
    if (typeof refreshFlightPlan === 'function' && refreshFlightPlan) refreshFlightPlan();
  };
  const updateResetAll = () => {
    resetAll.disabled = !segments.some(segment => legAltitudePairDiffersFromOrigin(segment));
  };
  resetAll.onclick = e => {
    e.preventDefault();
    let changed = false;
    for (const segment of segments) {
      changed = restoreLegAltitudePairOrigin(segment) || changed;
    }
    if (!changed) {
      updateResetAll();
      return;
    }
    syncAltitudePairsAfterEdit();
    renderAltitudePairsTable(altSection, opts);
  };
  updateResetAll();
  if (!segments.length) {
    const empty = document.createElement('p');
    empty.className = 'charts-alt-empty';
    empty.textContent = S.altPairsEmpty || 'No altitude-pair data available';
    altSection.appendChild(empty);
    return;
  }

  const searchWrap = document.createElement('div');
  searchWrap.className = 'charts-alt-search-row';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'charts-alt-search';
  search.placeholder = S.altPairsSearch || 'Search altitude pairs';
  search.value = searchQuery;
  search.setAttribute('aria-label', S.altPairsSearch || 'Search altitude pairs');
  searchWrap.appendChild(search);
  altSection.appendChild(searchWrap);

  const tableWrap = document.createElement('div');
  tableWrap.className = 'charts-alt-table-wrap';
  const table = document.createElement('table');
  table.className = 'flight-table charts-alt-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const col of [
    { label: S.altPairsPair || 'Pair' },
    {
      label: S.altPairsInbound || 'From → to',
      title: S.altPairsInboundTitle || 'Altitude in the pair direction',
    },
    {
      label: S.altPairsOutbound || 'To → from',
      title: S.altPairsOutboundTitle || 'Altitude in the reverse direction',
    },
    { label: S.altPairsStatus || 'Status' },
    { label: S.altPairsDistance || 'NM' },
    { label: '', title: S.altPairsRevertOrigin || 'Revert to origin' },
  ]) {
    const th = document.createElement('th');
    th.textContent = col.label;
    if (!col.label) th.className = 'charts-alt-actions';
    if (col.title) {
      th.title = col.title;
      th.setAttribute('aria-label', col.title);
    }
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  for (const segment of segments) {
    const tr = document.createElement('tr');
    normalizeAltitudePairSegment(segment);
    const distance = Number.isFinite(segment.distanceNm)
      ? String(Math.round(segment.distanceNm * 10) / 10) : '';

    const pair = document.createElement('td');
    pair.className = 'charts-alt-pair';
    const pairButton = document.createElement('button');
    pairButton.type = 'button';
    pairButton.className = 'charts-alt-pair-button';
    pairButton.textContent = segment.from + ' ↔ ' + segment.to;
    pairButton.title = (typeof S.altPairsGoTo === 'function')
      ? S.altPairsGoTo(segment.from, segment.to)
      : 'Go to ' + segment.from + ' ↔ ' + segment.to;
    pairButton.setAttribute('aria-label', pairButton.title);
    pairButton.addEventListener('click', e => {
      e.preventDefault();
      const closeModal = opts.keepOpenOnFocus ? null : opts.closeModal;
      focusAltitudePairSegment(segment, closeModal, opts.keepOpenOnFocus,
        opts.keepOpenOnFocus ? 'pinned' : 'manual').catch(err => {
        console.warn('Failed to focus leg-altitude pair:', err);
        if (typeof showToast === 'function') {
          showToast(S.altPairsLocationMissing || 'Pair endpoints not found', { warn: true });
        }
      });
    });
    pair.appendChild(pairButton);
    const inbound = document.createElement('td');
    const inboundInput = altitudePairNumberInput(segment, 'inboundAltitude');
    const inboundReset = altitudePairResetButton(
      'commchange-freq-reset charts-alt-cell-reset',
      S.altPairsRevertDirection || S.altPairsRevertOrigin || 'Revert this direction to origin');
    const inboundControl = document.createElement('div');
    inboundControl.className = 'charts-alt-cell-control';
    inboundControl.append(inboundInput, inboundReset);
    inbound.appendChild(inboundControl);
    const outbound = document.createElement('td');
    const outboundInput = altitudePairNumberInput(segment, 'outboundAltitude');
    const outboundReset = altitudePairResetButton(
      'commchange-freq-reset charts-alt-cell-reset',
      S.altPairsRevertDirection || S.altPairsRevertOrigin || 'Revert this direction to origin');
    const outboundControl = document.createElement('div');
    outboundControl.className = 'charts-alt-cell-control';
    outboundControl.append(outboundInput, outboundReset);
    outbound.appendChild(outboundControl);
    const statusCell = document.createElement('td');
    statusCell.className = 'charts-alt-status';
    const distCell = document.createElement('td');
    distCell.className = 'charts-alt-distance';
    distCell.textContent = distance;
    const actions = document.createElement('td');
    actions.className = 'charts-alt-actions';
    const reset = altitudePairResetButton('commchange-freq-reset charts-alt-reset',
      S.altPairsRevertOrigin || 'Revert to origin');
    actions.appendChild(reset);
    tr.append(pair, inbound, outbound, statusCell, distCell, actions);
    const inputs = [inboundInput, outboundInput];
    const directionResetButtons = {
      inboundAltitude: inboundReset,
      outboundAltitude: outboundReset,
    };
    const syncPairEdit = () => {
      updateAltitudePairRowState(tr, segment, statusCell, inputs, reset, directionResetButtons);
      updateResetAll();
      applySearchFilter();
      syncAltitudePairsAfterEdit();
    };
    const commitInput = input => {
      const raw = input.value.trim();
      // A number input reports '' for a half-typed '35e' or '-' as well as for a cleared box;
      // only badInput tells them apart. Read as a clear, it wrote null over the pair on blur.
      if (input.validity && input.validity.badInput) {
        input.setAttribute('aria-invalid', 'true');
        return;
      }
      if (!raw) {
        input.setAttribute('aria-invalid', 'false');
        setLegAltitudePairValue(segment, input.dataset.altKey, null);
      } else {
        const next = Number(raw);
        if (!Number.isFinite(next)) {
          input.setAttribute('aria-invalid', 'true');
          return;
        }
        input.setAttribute('aria-invalid', 'false');
        setLegAltitudePairValue(segment, input.dataset.altKey, next);
        input.value = String(segment[input.dataset.altKey]);
        const ends = input.dataset.altKey === 'outboundAltitude' ? [segment.to, segment.from] : [segment.from, segment.to];
        if (NavAid.corrections) NavAid.corrections.altitude(ends[0], ends[1], next);
      }
      syncPairEdit();
    };
    const resetAltitudePairDirection = key => {
      const origin = legAltitudeOriginSegment(segment);
      if (!origin) return;
      setLegAltitudePairValue(segment, key, origin[key]);
      syncPairEdit();
    };
    for (const input of inputs) {
      input.addEventListener('change', () => commitInput(input));
      input.addEventListener('blur', () => commitInput(input));
    }
    function resetAltitudePair() {
      restoreLegAltitudePairOrigin(segment);
      syncPairEdit();
    }
    wireAltitudePairResetButton(inboundReset,
      () => resetAltitudePairDirection('inboundAltitude'));
    wireAltitudePairResetButton(outboundReset,
      () => resetAltitudePairDirection('outboundAltitude'));
    wireAltitudePairResetButton(reset, resetAltitudePair);
    updateAltitudePairRowState(tr, segment, statusCell, inputs, reset, directionResetButtons);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  altSection.appendChild(tableWrap);
  // Same edge fade as the Freq table: the second altitude column, Type and NM are off the edge
  // on a phone and nothing said the table scrolls. Self-removing on resize once the window is gone.
  const markAltOverflow = () => {
    if (!tableWrap.isConnected) { window.removeEventListener('resize', markAltOverflow); return; }
    const max = tableWrap.scrollWidth - tableWrap.clientWidth;
    const from = Math.abs(tableWrap.scrollLeft);
    tableWrap.classList.toggle('scroll-start', max > 1 && from > 1);
    tableWrap.classList.toggle('scroll-end', max > 1 && from < max - 1);
  };
  tableWrap.addEventListener('scroll', markAltOverflow, { passive: true });
  window.addEventListener('resize', markAltOverflow);
  requestAnimationFrame(markAltOverflow);
  const renderedRows = Array.from(tbody.querySelectorAll('tr')).map((tr, index) => ({
    tr,
    segment: segments[index],
  }));

  const noMatches = document.createElement('p');
  noMatches.className = 'charts-alt-empty charts-alt-no-matches';
  noMatches.textContent = S.altPairsNoMatches || 'No matching altitude pairs';
  noMatches.hidden = true;
  altSection.appendChild(noMatches);

  function applySearchFilter() {
    const terms = search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    let exactMatch = null;
    for (const row of renderedRows) {
      const tr = row.tr;
      const rowSearch = tr.dataset.search || '';
      const hit = !terms.length || terms.every(term => rowSearch.includes(term));
      tr.hidden = !hit;
      if (hit) shown += 1;
      if (!exactMatch && altitudePairMatchesExactSearch(row.segment, terms)) exactMatch = row.segment;
    }
    noMatches.hidden = shown > 0;
    const exactKey = exactMatch ? altitudePairSearchPairKey(exactMatch) : '';
    if (exactMatch && opts.autoSearchFocusKey !== exactKey) {
      opts.autoSearchFocusKey = exactKey;
      focusAltitudePairSegment(exactMatch, null, true, 'search').then(ok => {
        if (ok && opts.autoSearchFocusKey !== exactKey) clearAltitudePairFocus('search');
      }).catch(err => {
        console.warn('Failed to focus exact leg-altitude search:', err);
      });
    } else if (!exactMatch && opts.autoSearchFocusKey) {
      opts.autoSearchFocusKey = '';
      clearAltitudePairFocus('search');
    }
  }
  search.addEventListener('input', applySearchFilter);
  applySearchFilter();
}

function refreshAltitudePairsTableIfOpen() {
  for (const section of document.querySelectorAll('.charts-alt-section')) {
    renderAltitudePairsTable(section, section._altitudePairsRenderOpts || {});
  }
}

function showAltitudePairsModal() {
  if (!prepareChartModal('alt-pairs')) return;
  const renderOpts = { keepOpenOnFocus: false };
  const pin = createAltitudePairsPinButton(renderOpts);
  const modal = createDraggableModal(S.tbAltPairs || S.altPairsTitle || 'Alt pairs',
    'modal wide charts-alt-modal', () => {
      clearOpenChartModal('alt-pairs');
      clearAltitudePairFocus();
    },
    { nonBlocking: true, chartKind: 'alt-pairs', closeActions: [pin] });
  renderOpts.closeModal = modal.close;
  const scrollArea = document.createElement('div');
  scrollArea.className = 'fp-scroll';
  const body = document.createElement('div');
  body.className = 'charts-modal-body';
  const altSection = document.createElement('div');
  altSection.className = 'charts-alt-section charts-alt-section-only';
  body.appendChild(altSection);
  const loading = document.createElement('p');
  loading.textContent = '…';
  altSection.appendChild(loading);
  loadLegAltitudes().then(() => renderAltitudePairsTable(altSection, renderOpts));
  scrollArea.appendChild(body);
  modal.box.appendChild(scrollArea);
  modal.show();
}

function showChartsModal(focusIcao) {
  if (!prepareChartModal('airport-charts')) return;
  // Warm the plate manifest while the user scans the list, so the first open
  // already knows the page count.
  if (typeof loadPlatesManifest === 'function') loadPlatesManifest().catch(() => {});
  if (typeof loadPlateTitles === 'function') loadPlateTitles().catch(() => {});
  // Fixed width: the two screens (all fields, then one field's plates) hold different
  // content, and a box that resized between them made the pilot re-find every control.
  const modal = createDraggableModal(S.plates, 'modal wide charts-modal',
    () => clearOpenChartModal('airport-charts'),
    { nonBlocking: true, chartKind: 'airport-charts' });
  const scrollArea = document.createElement('div');
  scrollArea.className = 'fp-scroll';
  const body = document.createElement('div');
  body.className = 'charts-modal-body';
  const platesSection = document.createElement('div');
  platesSection.className = 'charts-plates-section';
  body.appendChild(platesSection);

  const catOrder = ['approach', 'sid', 'star', 'ground', 'vfr', 'other'];
  const catLabel = {
    approach: S.plateCategoryApproach,
    sid: S.plateCategorySid,
    star: S.plateCategoryStar,
    ground: S.plateCategoryGround,
    vfr: S.plateCategoryVfr,
    other: S.plateCategoryOther,
  };

  // Two screens, not twenty accordions. Every plate app a pilot already uses -- ForeFlight's
  // binders, Garmin's smart binders -- puts the field on one side and that field's charts on
  // the other, one tap apart. What we had was a scrolling column of collapsed sections with a
  // chevron each: on a phone that is a lot of small targets between the pilot and the chart,
  // and every field's list looked the same until it was opened.
  //
  // Screen one picks the field (big tiles, the route's own fields first, a filter box when
  // there are many). Screen two is that field's plates and nothing else, with a back button
  // the size of a thumb.
  let openIcao = null;

  function localFieldName(af) {
    const heUi = (typeof window !== 'undefined' && window.__navLang === 'he');
    return ((heUi ? (af.he || af.en) : (af.en || af.he)) || '').trim();
  }

  // The fields this flight actually touches, in route order -- the ones a pilot opening this
  // panel mid-planning wants, without hunting for them alphabetically.
  function routeIcaos() {
    const names = ((typeof state !== 'undefined' && state.waypoints) || [])
      .map(w => String((w && w.name) || '').trim().toUpperCase());
    return names.filter((n, i) => /^LL[A-Z]{2}$/.test(n) && names.indexOf(n) === i);
  }

  function fieldTile(af) {
    const tile = document.createElement('button');
    tile.className = 'charts-field';
    tile.dataset.icao = af.name;
    const name = document.createElement('span');
    name.className = 'charts-field-name';
    name.textContent = localFieldName(af) || af.name;
    const code = document.createElement('span');
    code.className = 'charts-field-code';
    code.textContent = af.name;
    code.dir = 'ltr';
    const count = document.createElement('span');
    count.className = 'charts-field-count';
    count.textContent = String(af.plates.length);
    count.dir = 'ltr';
    tile.appendChild(name);
    tile.appendChild(code);
    tile.appendChild(count);
    tile.onclick = () => { openIcao = af.name; render(); af.plates.forEach(prefetchPlate); };
    return tile;
  }

  function renderFields(withPlates) {
    platesSection.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'charts-fields-screen';

    const filter = document.createElement('input');
    filter.type = 'search';
    filter.className = 'charts-filter';
    filter.id = 'charts-filter';
    filter.placeholder = S.chartsFilterPlaceholder || 'Search airfield';
    filter.setAttribute('aria-label', S.chartsFilterPlaceholder || 'Search airfield');
    wrap.appendChild(filter);

    const groups = document.createElement('div');
    groups.className = 'charts-fields-groups';
    wrap.appendChild(groups);
    platesSection.appendChild(wrap);

    function paint(q) {
      groups.innerHTML = '';
      const needle = String(q || '').trim().toLowerCase();
      const match = (af) => !needle ||
        af.name.toLowerCase().includes(needle) ||
        localFieldName(af).toLowerCase().includes(needle) ||
        String(af.he || '').includes(needle) || String(af.en || '').toLowerCase().includes(needle);
      const shown = withPlates.filter(match);
      const onRoute = routeIcaos();
      const mine = shown.filter(af => onRoute.includes(af.name));
      const rest = shown.filter(af => !onRoute.includes(af.name));
      const section = (label, list) => {
        if (!list.length) return;
        if (label) {
          const h = document.createElement('div');
          h.className = 'charts-fields-label';
          h.textContent = label;
          groups.appendChild(h);
        }
        const grid = document.createElement('div');
        grid.className = 'charts-fields-grid';
        list.forEach(af => grid.appendChild(fieldTile(af)));
        groups.appendChild(grid);
      };
      section(mine.length ? (S.chartsOnRoute || 'On your route') : '', mine);
      section(mine.length ? (S.chartsAllFields || 'All airfields') : '', rest);
      if (!shown.length) {
        const none = document.createElement('p');
        none.textContent = S.platesNone;
        groups.appendChild(none);
      }
    }
    paint('');
    filter.oninput = () => paint(filter.value);
  }

  function plateRow(fn) {
    const d = plateDesignation(fn);
    const row = document.createElement('button');
    row.className = 'plate-row';
    const badge = document.createElement('span');
    badge.className = 'plate-annex';
    const letter = plateAnnexBadge(d.annex);
    if (letter) badge.textContent = letter;
    else badge.classList.add('plate-annex-empty');
    const label = document.createElement('span');
    label.className = 'plate-row-title';
    label.textContent = d.title;
    row.appendChild(badge);
    row.appendChild(label);
    const amd = plateAmendment(d.modified);
    if (amd) {
      const when = document.createElement('span');
      when.className = 'plate-row-amd';
      when.textContent = amd;
      when.dir = 'ltr';           // a date reads left to right in either language
      when.title = S.plateAmendedOn ? S.plateAmendedOn(d.modified) : d.modified;
      row.appendChild(when);
    }
    row.onclick = () => showPlateViewer(fn, d.title);
    // Prefetch on intent (hover / keyboard focus) so the click loads from cache. One-shot per
    // row via prefetchPlate's dedupe.
    const warm = () => prefetchPlate(fn);
    row.addEventListener('pointerenter', warm);
    row.addEventListener('focus', warm);
    return row;
  }

  function renderField(af, withPlates) {
    platesSection.innerHTML = '';
    const section = document.createElement('div');
    section.className = 'charts-airport';
    section.dataset.icao = af.name;

    // The way back and the category chips are one block that stays on screen: two sticky
    // elements stacked would need the first one's height as the second one's `top`, which
    // changes with the field name's wrapping.
    const head = document.createElement('div');
    head.className = 'charts-field-head';
    const bar = document.createElement('div');
    bar.className = 'charts-field-bar';
    const back = document.createElement('button');
    back.className = 'charts-back';
    back.textContent = (S.chartsBack || 'All airfields');
    back.onclick = () => { openIcao = null; render(); };
    const header = document.createElement('div');
    header.className = 'charts-airport-header';
    const nameEl = document.createElement('span');
    nameEl.className = 'charts-airport-name';
    nameEl.textContent = localFieldName(af) || af.name;
    const codeEl = document.createElement('span');
    codeEl.className = 'charts-airport-code';
    codeEl.textContent = af.name;
    codeEl.dir = 'ltr';               // the ICAO code is Latin in either language
    header.appendChild(nameEl);
    if (localFieldName(af)) header.appendChild(codeEl);
    bar.appendChild(back);
    bar.appendChild(header);
    head.appendChild(bar);
    section.appendChild(head);

    const groups = {};
    for (const fn of af.plates) {
      const cat = plateCategory(fn);
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(fn);
    }
    const cats = catOrder.filter(c => groups[c]);
    const body = document.createElement('div');
    body.className = 'charts-airport-body open';
    // A category filter only where there is something to filter: at a domestic field every
    // plate is filed under the same category, so a row of one chip would be furniture.
    let active = 'all';
    const list = document.createElement('div');
    if (cats.length > 1) {
      const chips = document.createElement('div');
      chips.className = 'charts-cat-chips';
      const mk = (key, label) => {
        const c = document.createElement('button');
        c.className = 'charts-cat-chip' + (key === active ? ' on' : '');
        c.textContent = label;
        c.onclick = () => {
          active = key;
          [...chips.children].forEach(x => x.classList.toggle('on', x === c));
          paintList();
        };
        return c;
      };
      chips.appendChild(mk('all', S.chartsAllPlates || 'All'));
      cats.forEach(cat => chips.appendChild(mk(cat, catLabel[cat])));
      head.appendChild(chips);
    }
    function paintList() {
      list.innerHTML = '';
      for (const cat of cats) {
        if (active !== 'all' && active !== cat) continue;
        const catDiv = document.createElement('div');
        catDiv.className = 'charts-cat';
        if (cats.length > 1 && active === 'all') {
          const catLbl = document.createElement('span');
          catLbl.className = 'charts-cat-label';
          catLbl.textContent = catLabel[cat];
          catDiv.appendChild(catLbl);
        }
        groups[cat]
          .slice()
          .sort((a, b) => annexOrder(plateDesignation(a).annex) - annexOrder(plateDesignation(b).annex)
            || a.localeCompare(b))
          .forEach(fn => catDiv.appendChild(plateRow(fn)));
        list.appendChild(catDiv);
      }
    }
    paintList();
    body.appendChild(list);
    section.appendChild(body);
    platesSection.appendChild(section);
    void withPlates;
  }

  function render() {
    const afs = airfields || [];
    const withPlates = afs.filter(af => af.plates && af.plates.length)
      .sort((a, b) => localFieldName(a).localeCompare(localFieldName(b), undefined, { sensitivity: 'base' })
        || a.name.localeCompare(b.name));
    if (!withPlates.length) {
      platesSection.innerHTML = '';
      const none = document.createElement('p');
      none.textContent = S.platesNone;
      platesSection.appendChild(none);
      return;
    }
    const open = openIcao && withPlates.find(af => af.name === openIcao);
    if (open) renderField(open, withPlates);
    else renderFields(withPlates);
  }

  function renderList(afs, focusIcao) {
    void afs;
    // Opened from an airfield's Charts button: go straight to that field's plates, which is
    // the whole reason the button carries an ICAO.
    if (focusIcao) openIcao = focusIcao;
    render();
  }

  if (airfields) {
    renderList(airfields, focusIcao);
    // The designations arrive a moment after the list on a cold cache; redraw once, so the
    // rows do not sit there showing file names.
    if (typeof loadPlateTitles === 'function') {
      loadPlateTitles().then(() => { if (airfields) renderList(airfields, focusIcao); }).catch(() => {});
    }
  } else {
    const loading = document.createElement('p');
    loading.textContent = '…';
    platesSection.appendChild(loading);
    Promise.all([loadAirfields(), loadPlateTitles().catch(() => {})])
      .then(() => { if (airfields) renderList(airfields, focusIcao); });
  }

  scrollArea.appendChild(body);
  modal.box.appendChild(scrollArea);

  const att = document.createElement('div');
  att.className = 'plate-attribution';
  att.textContent = S.plateAttribution;
  modal.box.appendChild(att);
  modal.show();
}

// --- shareable route link ------------------------------------------
// Encodes the current route into the URL so a pilot can paste a link
// into WhatsApp / Telegram and the receiver opens the same route.
//
// Wire format (chosen for URL-length budget — JSON+base64 of a 20-WP
// route blows past WhatsApp's ~2 KB preview render):
//   ?r=<polyline>         — Google Encoded Polyline of [lat,lng] pairs
//                            at 1e-5 precision (~1.1 m at 32 N)
//   &n=<base64url-names>  — names joined by U+001F, then base64url
//                            (UTF-8 safe — Hebrew names go through)
//   &l=<compact-legs>     — semicolon-separated `ia,oa,fs[,os]` triples
//                            where outboundSpeed is optional
const SHARE_NAME_SEP = '\x1f';

function _polyEncodeSigned(v) {
  v = v < 0 ? ~(v << 1) : (v << 1);
  let out = '';
  while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>>= 5; }
  out += String.fromCharCode(v + 63);
  return out;
}
function polylineEncode(points) {
  let out = '', prevLat = 0, prevLng = 0;
  for (const [lat, lng] of points) {
    const latE5 = Math.round(lat * 1e5), lngE5 = Math.round(lng * 1e5);
    out += _polyEncodeSigned(latE5 - prevLat) + _polyEncodeSigned(lngE5 - prevLng);
    prevLat = latE5; prevLng = lngE5;
  }
  return out;
}
function polylineDecode(str) {
  const out = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    let b, shift = 0, result = 0;
    do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += (result & 1) ? ~(result >>> 1) : (result >>> 1);
    shift = 0; result = 0;
    do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lng += (result & 1) ? ~(result >>> 1) : (result >>> 1);
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}
function _b64UrlEncode(s) {
  return btoa(unescape(encodeURIComponent(s)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function _b64UrlDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return decodeURIComponent(escape(atob(s)));
}

// Build the share URL from current state. Returns null if no route or if
// the route would exceed SHARE_MAX_WAYPOINTS.
function buildShareUrl() {
  if (state.waypoints.length < 2) return { err: 'errNeedWps' };
  if (state.waypoints.length > tune('shareMaxWaypoints')) return { err: 'errShareTooLong' };
  const r = polylineEncode(state.waypoints.map(w => [w.lat, w.lng]));
  const n = _b64UrlEncode(state.waypoints.map(w => w.name || '').join(SHARE_NAME_SEP));
  const l = state.legs.map(leg => {
    const triple = [
      encodeRouteAltitude(leg.inboundAltitude),
      encodeRouteAltitude(leg.outboundAltitude),
      leg.flightSpeed,
    ];
    if (leg.outboundSpeed != null && leg.outboundSpeed !== leg.flightSpeed) {
      triple.push(leg.outboundSpeed);
    }
    return triple.join(',');
  }).join(';');
  const base = publicAppUrl();
  const params = new URLSearchParams(location.search);
  // Preserve ?lang= so the receiver opens in the sender's language. Drop
  // any previous share params so re-shares don't double up.
  params.delete('r'); params.delete('n'); params.delete('l');
  params.delete('f'); params.delete('x'); params.delete('h');
  params.set('r', r); params.set('n', n); params.set('l', l);
  const hotspotOverrides = state.waypoints.map(w =>
    Object.prototype.hasOwnProperty.call(w, 'hotspot') ? (w.hotspot ? '1' : '0') : '_').join('');
  if (/[01]/.test(hotspotOverrides)) params.set('h', hotspotOverrides);
  // The way out's only: a share link's receiver seeds the way back for themselves.
  const freqNotes = state.notes.filter(n => n && n.cc && !n.ret);
  if (freqNotes.length) {
    // A point's own id goes as '#' + the point's place in the route; the receiver gives the
    // point an id again (decodeShareUrl).
    const shareCc = cc => {
      if (typeof isOwnCcKey !== 'function' || !isOwnCcKey(cc)) return cc;
      const i = state.waypoints.findIndex(w => w && w.ccId === cc);
      return i >= 0 ? '#' + i : '';
    };
    const f = _b64UrlEncode(freqNotes.map(n => [shareCc(n.cc), n.freqName || '', n.freq || ''])
      .filter(p => p[0]).map(p => p.join(',')).join(';'));
    params.set('f', f);
  }
  const supps = (state.commChangeSuppressions || [])
    .filter(v => !(typeof v === 'string' && v.startsWith(RET_COMM_SUP)));
  if (supps.length) {
    params.set('x', _b64UrlEncode(supps.join(',')));
  }
  return { url: base + '?' + params.toString() };
}

// Decode a share URL back into a route shape. Returns the route or null.
function decodeShareUrl(search) {
  const params = new URLSearchParams(search);
  const r = params.get('r'), n = params.get('n'), l = params.get('l');
  if (!r || n === null || l === null) return null;
  let coords, names, legParts;
  let freqNotes = [], suppressions = [], hotspotOverrides = null;
  try {
    coords = polylineDecode(r);
    names = _b64UrlDecode(n).split(SHARE_NAME_SEP);
    legParts = l === '' ? [] : l.split(';');
    const h = params.get('h');
    if (h !== null) {
      if (h.length !== coords.length || /[^_01]/.test(h)) return null;
      hotspotOverrides = Array.from(h, c => c === '_' ? undefined : c === '1');
    }
    const f = params.get('f');
    if (f) {
      const raw = _b64UrlDecode(f);
      freqNotes = raw.split(';').filter(Boolean).map(s => {
        const p = s.split(',');
        if (p.length < 3) return null;
        return { cc: p[0], freqName: p[1], freq: p[2] };
      }).filter(Boolean);
    }
    const x = params.get('x');
    if (x) {
      suppressions = _b64UrlDecode(x).split(',').filter(Boolean);
    }
  } catch (e) {
    return null;
  }
  if (!coords.length || names.length !== coords.length) return null;
  if (legParts.length !== Math.max(0, coords.length - 1)) return null;
  const waypoints = coords.map(([lat, lng], i) => ({
    lat, lng, name: names[i] || '',
    ...(hotspotOverrides && hotspotOverrides[i] !== undefined
      ? { hotspot: hotspotOverrides[i] } : {}),
  }));
  // A change at a point with no chart name came as '#' + its place: the point gets an id again.
  freqNotes = freqNotes.filter(fn => {
    const m = /^#(\d{1,4})$/.exec(fn.cc);
    if (!m) return true;
    const w = waypoints[Number(m[1])];
    if (!w) return false;
    w.ccId = '@s' + m[1];
    fn.cc = w.ccId;
    return true;
  });
  const legs = legParts.map(s => {
    const parts = s.split(',');
    // Treat an empty field as unset (NaN), NOT 0 — Number('') is 0, which would
    // silently load a truncated/tampered link as a 0 ft / 0 kt leg. Empty speed
    // → NaN → this leg is null → the whole link is rejected (guard below).
    const altitudePart = raw => (raw === 'NaN' || raw === '') ? NaN : Number(raw);
    const numericPart = raw => raw === '' ? NaN : Number(raw);
    if (parts.length < 3) return null;
    const ia = altitudePart(parts[0]);
    const oa = altitudePart(parts[1]);
    const fs = numericPart(parts[2]);
    const os = parts.length > 3 ? numericPart(parts[3]) : undefined;
    if ((!Number.isFinite(ia) && !Number.isNaN(ia)) ||
        (!Number.isFinite(oa) && !Number.isNaN(oa)) ||
        !Number.isFinite(fs) ||
        (os !== undefined && !Number.isFinite(os))) return null;
    // Short-URL share format doesn't carry per-leg label offsets — use the
    // size-independent default with `_m: 1` so the offsets render at the
    // same on-screen position as a freshly-created leg, independent of
    // legArrowSize, and so the migration in restoreRoute() / load() never
    // touches them on a later round trip.
    const d = _defaultLegLabels();
    return {
      inboundAltitude: ia,
      outboundAltitude: oa,
      flightSpeed: fs,
      outboundSpeed: os != null ? os : fs,
      inLabel: d.inLabel,
      outLabel: d.outLabel,
      cumLabel: d.cumLabel,
      cumLabelRet: d.cumLabelRet,
    };
  });
  if (legs.some(l => l === null)) return null;
  return { waypoints, legs, notes: [], freqNotes, suppressions };
}

// Called from ui.js boot, before restoreRoute(). Returns true if a route
// was loaded from the URL (boot should skip restoreRoute in that case).
function tryLoadRouteFromUrl() {
  const r = decodeShareUrl(location.search);
  if (!r) return false;
  const verr = validateRoute(r);
  if (verr) { console.warn('share-link schema error:', verr); return false; }
  state.waypoints = r.waypoints.map(w => ({
    lat: w.lat, lng: w.lng, name: w.name,
    ...(Object.prototype.hasOwnProperty.call(w, 'hotspot') ? { hotspot: w.hotspot === true } : {}),
    ...(typeof w.ccId === 'string' ? { ccId: w.ccId } : {}),
  }));
  state.legs = r.legs;
  state.notes = [];
  state.commChangeSuppressions = [];
  state.vorCourses = [];
  if (Array.isArray(r.suppressions) && r.suppressions.length) {
    state.commChangeSuppressions = r.suppressions.slice();
  }
  if (Array.isArray(r.freqNotes) && r.freqNotes.length) {
    for (const fn of r.freqNotes) {
      // Place tail at default position for the target waypoint.
      const wp = state.waypoints.find(w => w && (w.ccId === fn.cc ||
        (typeof canonicalNavWaypointName === 'function' &&
        canonicalNavWaypointName(w.name) === fn.cc)));
      // No waypoint matched (the waypoint catalogue is often not loaded yet at boot): the
      // note used to go in WITHOUT lat/lng, and the next launch's validateRoute rejected the
      // whole saved route as corrupt. Drop it, as route templates do; the comm-change seeding
      // puts the callout back once the catalogue is in.
      if (!wp || typeof commCalloutDefaultTail !== 'function') continue;
      const tail = commCalloutDefaultTail(wp);
      if (!tail || !Number.isFinite(tail.lat) || !Number.isFinite(tail.lng)) continue;
      state.notes.push({
        lat: tail.lat, lng: tail.lng,
        text: 'Freq change',
        color: (typeof NOTE_DEFAULT_COLOR !== 'undefined' ? NOTE_DEFAULT_COLOR : tune('labelFillColor')),
        shape: 'rect',
        cc: fn.cc, freqName: fn.freqName, freq: fn.freq,
      });
    }
  }
  // Take the share params out of the address bar now that the route is on the map. Left in,
  // every later reload (language switch, app update) loaded the shared route again over the
  // pilot's edits -- boot skips restoreRoute when a share loads -- and the next save then
  // overwrote those edits. Other params (?lang=) stay.
  try {
    const params = new URLSearchParams(location.search);
    for (const k of ['r', 'n', 'l', 'h', 'f', 'x']) params.delete(k);
    const q = params.toString();
    history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
  } catch (e) { /* no history API: the route is still loaded */ }
  // ...and keep it now: with the params gone, a reload restores the SAVED route, and a share
  // that was never saved (a phone discarding the tab before any edit) came back as the previous
  // route (review).
  try { if (typeof persist === 'function') persist(); } catch (e) { /* storage full: still on the map */ }
  return true;
}

// Lightweight non-blocking toast (no popup, no modal). The share action
// fires often enough that an refuse() was disproportionately disruptive —
// pilots want the link copied and to keep working. The toast self-removes
// after 2.5 s; clipboard failures still fall through to a window.prompt
// so the URL can be copied manually.
// `opts.ms` overrides how long the toast stays up, `opts.blink` makes it pulse. A warning
// a pilot must actually act on cannot share its dwell time with 'route saved'.
// How long this particular sentence needs: the beat before the eye finds it, plus the time
// to read it at a deliberate pace, held between a floor and a cap. `warn` only raises the
// floor -- a warning that happens to be two words is still a two-word read. An explicit ms
// from the caller wins over all of it.
function toastReadMs(msg, warn) {
  const t = (k, d) => {
    const v = (typeof tune === 'function') ? tune(k) : 0;
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  const words = String(msg == null ? '' : msg).trim().split(/\s+/).filter(Boolean).length;
  const read = (words / t('toastReadWpm', 180)) * 60000;
  const floor = warn ? t('toastWarnMinMs', 4000) : t('toastMinMs', 2500);
  return Math.round(Math.min(t('toastMaxMs', 20000), Math.max(floor, t('toastNoticeMs', 1000) + read)));
}
if (typeof window !== 'undefined') window.toastReadMs = toastReadMs;

// Toasts share one stack at the bottom of the screen, growing upward: each message has its own
// line, newest at the bottom. Reported: two toasts at once were drawn on top of each other.
// The same message again restarts its timer rather than adding a copy, and at most TOAST_MAX
// lines show -- the oldest goes first.
const TOAST_MAX = 3;
function toastStack() {
  let st = document.getElementById('toast-stack');
  if (!st) {
    st = document.createElement('div');
    st.id = 'toast-stack';
    st.setAttribute('role', 'status');
    st.setAttribute('aria-live', 'polite');
    document.body.appendChild(st);
  }
  return st;
}
function showToast(msg, opts) {
  const o = opts || {};
  const st = toastStack();
  const ms = Number.isFinite(o.ms) && o.ms > 0 ? o.ms : toastReadMs(msg, o.warn);
  const text = String(msg);
  const dismiss = (el) => {
    clearTimeout(el._toastTimer);
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  };
  const same = [...st.children].find(t => t.textContent === text && t.classList.contains('show'));
  if (same) {
    clearTimeout(same._toastTimer);
    same._toastTimer = setTimeout(() => dismiss(same), ms);
    return;
  }
  const el = document.createElement('div');
  el.className = 'toast' + (o.blink ? ' toast-blink' : '');
  el.textContent = text;
  // A toast that leads somewhere (opts.onClick): tappable, and reachable by keyboard. Tapping
  // it does the thing and dismisses it. Every other toast stays click-through.
  if (typeof o.onClick === 'function') {
    el.classList.add('toast-action');
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    const go = () => { dismiss(el); try { o.onClick(); } catch (e) { /* the target failed: the toast still goes */ } };
    el.addEventListener('click', go);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  }
  st.appendChild(el);
  const live = [...st.children].filter(t => t.classList.contains('show'));
  while (live.length >= TOAST_MAX) dismiss(live.shift());
  void el.offsetWidth;                  // force reflow so the fade-in runs
  el.classList.add('show');
  el._toastTimer = setTimeout(() => dismiss(el), ms);
}

// --- magnifying glass -------------------------------------------------
let _magDirty = true;                      // content needs rebuilding
let _magRAF = null;                        // requestAnimationFrame id
let _magX = 0, _magY = 0;                 // last known cursor (viewport px)
let _magFixed = false;                     // click-to-lock fixed position
// Cursor coords used for the most recent hi-res rebuild. Initialised to a
// sentinel so the first real mousemove always triggers a rebuild — without
// this the cursor-driven refetch in updateMagnifier would short-circuit when
// the user opens the loupe with a stale `_magX`.
let _magLastX = -Infinity, _magLastY = -Infinity;
// Visible CSS scale of the loupe content — ALWAYS equals `magnifierZoom`
// (the slider value). Refreshed by rebuildMagnifier();
// applyMagnifierTransform() reads it for the loupe's `scale()` transform.
//
// A previous iteration set this to `max(slider, sub)` so hi-res tiles
// rendered at native pixel density. That conflated two concepts: the
// USER-FACING magnification (slider) vs. the IMPLEMENTATION-DETAIL
// sub-tile zoom step. At base z=8 / slider 4.75 the loupe rendered at
// 16× — almost 4× the value the user dialled in — because `sub` (16)
// won the max(). The hi-res tiles are still fetched (see `sub` in
// rebuildMagnifier); they just get downsampled to slider density on
// display, which is far crisper than upscaling the cloned base tiles.
let _magScale = 1;
// Minimum loupe zoom — even when the base map is wide-out (z=8) the hi-res
// overlay aims for at least this zoom so VFR chart labels stay legible.
// Hard ceiling on the per-rebuild sub-tile grid (sub = 2^MAG_MAX_EXP).
// sub=16 → up to 4 zoom levels deeper than the displayed map tile, which is
// what `MAG_BASELINE_Z` needs at the lowest allowed map zoom (8 → 12).
// In-flight hi-res sub-tile counter for the current rebuild batch. The
// "Perfecting…" indicator is visible while this is > 0.
let _magPendingTiles = 0;
// Monotonically increasing rebuild id. Tile <img>s are tagged with the
// batch they were created in; load/error callbacks from a stale batch
// (e.g. cursor moved fast and a newer rebuild already ran) bail out so
// they don't decrement the current batch's counter.
let _magBatch = 0;

function magCenter() { return magnifierSize / 2; }

// Read Leaflet's `.leaflet-map-pane` CSS transform once and return its
// {dx, dy} translation. Reading `getComputedStyle(...).transform` forces
// a style flush; callers in the rAF-driven loupe path should call this
// once per frame and reuse the result. Returns {dx:0,dy:0} if the pane
// is missing or the matrix can't be parsed.
// The loupe clones live in two coordinate systems: the cloned base /
// hi-res tiles are positioned in `.leaflet-rotate-pane`-LOCAL pixels
// (unrotated), while the captured overlay canvas is in rotated CONTAINER
// pixels (drawn via `latLngToContainerPoint`, which accounts for bearing).
// To reconcile them we read the rotate-pane's full transform matrix: a
// `tileWrap` div carries it so the local-space tiles land in container
// space, and the loupe transform then works in pure container space. At
// bearing 0 the matrix is the identity, so this is a no-op for the common
// case. Falls back to `.leaflet-map-pane` (then identity) when the rotate
// plugin isn't present.
//
// BOTH panes count: the rotate pane sits inside `.leaflet-map-pane`, and a pan is kept as the
// map pane's translation until the next zoom resets it. Reading only the rotate pane left
// every cloned tile off by that pan -- reported: "magnifying glass shows points in wrong
// location", the waypoints (drawn in container space) correct, the imagery under them not.
function _readMagPaneMatrix() {
  const matrixOf = (el) => {
    if (!el) return new DOMMatrixReadOnly();
    const css = getComputedStyle(el).transform;
    if (!css || css === 'none') return new DOMMatrixReadOnly();
    try { return new DOMMatrixReadOnly(css); } catch (e) { return new DOMMatrixReadOnly(); }
  };
  const mapPane = document.querySelector('.leaflet-map-pane');
  const rotatePane = document.querySelector('.leaflet-rotate-pane');
  // Outer to inner: the map pane's pan, then the rotate pane's bearing (when it is there).
  const m = rotatePane && rotatePane !== mapPane
    ? matrixOf(mapPane).multiply(matrixOf(rotatePane))
    : matrixOf(mapPane);
  return { m, css: m.toString() };
}

function showMagLoading() {
  const el = document.querySelector('#magnifier .mag-loading');
  if (el) el.classList.add('show');
}

function hideMagLoading() {
  const el = document.querySelector('#magnifier .mag-loading');
  if (el) el.classList.remove('show');
}

function createMagnifier() {
  if (document.getElementById('magnifier')) return;
  const mag = document.createElement('div');
  mag.id = 'magnifier';
  mag.style.cssText = 'display:none;position:fixed;z-index:1000;width:' + magnifierSize +
    'px;height:' + magnifierSize + 'px;border-radius:50%;overflow:hidden;' +
    // The ring is an outline, not a border: a border moved the content box (and the
    // crosshair) 2 px off the box the lens is placed by, so the lens showed the map 2 px
    // away from the cursor. An outline takes no room and follows the radius.
    'pointer-events:none;outline:2px solid rgba(255,204,51,0.85);' +
    'box-shadow:0 0 20px rgba(0,0,0,0.6)';
  const content = document.createElement('div');
  content.id = 'mag-content';
  content.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;transform-origin:0 0';
  mag.appendChild(content);
  // crosshair
  const ch = document.createElement('div');
  ch.style.cssText = 'position:absolute;top:50%;left:50%;width:0;height:0;pointer-events:none';
  ch.innerHTML =
    '<div style="position:absolute;top:-1px;left:-24px;width:48px;height:2px;background:rgba(255,60,60,0.8)"></div>' +
    '<div style="position:absolute;top:-24px;left:-1px;width:2px;height:48px;background:rgba(255,60,60,0.8)"></div>';
  mag.appendChild(ch);
  // "Perfecting…" indicator — sibling of `content` so the loupe's scale()
  // transform doesn't affect it. Hidden by default; rebuildMagnifier
  // shows it when there are in-flight hi-res sub-tiles.
  const loading = document.createElement('div');
  loading.className = 'mag-loading';
  loading.textContent = (typeof S !== 'undefined' && S.magLoading) || 'Perfecting…';
  mag.appendChild(loading);
  document.body.appendChild(mag);
}

function rebuildMagnifier() {
  if (!magnifierOn) return;
  const content = document.getElementById('mag-content');
  if (!content) return;
  content.innerHTML = '';
  _magLastX = _magX;
  _magLastY = _magY;
  // Start a fresh hi-res batch. Any pending load/error callbacks from a
  // prior rebuild are now stale — they'll match a different `_magBatch`
  // value and bail out instead of decrementing the new batch's counter.
  const batch = ++_magBatch;
  _magPendingTiles = 0;

  // Read the rotate-pane matrix once. `tileWrap` carries it so every cloned
  // tile (positioned in rotate-pane-LOCAL pixels) is mapped into CONTAINER
  // space — the same space the captured overlay canvas lives in. Without
  // this the tiles ignored map bearing while the overlay honoured it, so
  // dots / lines drifted off the terrain whenever the map was rotated.
  const _pane = _readMagPaneMatrix();

  // Leaflet can have multiple `.leaflet-tile-container` levels visible
  // during a zoom transition or past maxNativeZoom. Each level has its own
  // CSS transform. We must preserve this hierarchy in the loupe, otherwise
  // tiles from different levels drift apart.
  const tilePane = document.querySelector('.leaflet-tile-pane');
  if (!tilePane) return;
  const containers = Array.from(tilePane.querySelectorAll('.leaflet-tile-container'));

  let activeLayer = null;
  for (const key in layers) {
    if (map.hasLayer(layers[key])) { activeLayer = layers[key]; break; }
  }

  let refX = null, refY = null, refZ = null;
  let refLocalX = 0, refLocalY = 0;
  let refTileWrap = null;
  let refWrapM = null;

  const coordsBySrc = new Map();
  if (activeLayer) {
    const tileCache = activeLayer._tiles || {};
    for (const k in tileCache) {
      const t = tileCache[k];
      if (t && t.el && t.el.src && t.coords) coordsBySrc.set(t.el.src, t.coords);
    }
  }

  for (const container of containers) {
    const lc = getComputedStyle(container).transform;
    let _levelMatrix = new DOMMatrixReadOnly();
    if (lc && lc !== 'none') {
      try { _levelMatrix = new DOMMatrixReadOnly(lc); } catch (e) { /* identity */ }
    }
    const _wrapM = _pane.m.multiply(_levelMatrix);

    const tileWrap = document.createElement('div');
    tileWrap.style.cssText =
      'position:absolute;left:0;top:0;width:0;height:0;' +
      'transform-origin:0 0;transform:' + _wrapM.toString();
    content.appendChild(tileWrap);

    const imgs = Array.from(container.querySelectorAll('img'));
    for (const img of imgs) {
      const c = img.cloneNode(true);
      c.style.visibility = 'visible';
      tileWrap.appendChild(c);

      // Pick the reference tile for hi-res positioning from the most relevant
      // level (ideally the one matching the map's current zoom).
      if (activeLayer && img.src) {
        const coords = coordsBySrc.get(img.src);
        if (coords) {
          const trStr = img.style.transform;
          let mat;
          try { mat = new DOMMatrixReadOnly(trStr); } catch (e) { continue; }
          const isBetter = refZ === null ||
            Math.abs(coords.z - map.getZoom()) < Math.abs(refZ - map.getZoom());
          if (isBetter) {
            refZ = coords.z; refX = coords.x; refY = coords.y;
            refLocalX = mat.is2D ? mat.e : mat.m41;
            refLocalY = mat.is2D ? mat.f : mat.m42;
            refWrapM = _wrapM;
            refTileWrap = tileWrap;
          }
        }
      }
    }
  }

  // CSS scale = the slider value, always. (See _magScale comment for
  // rationale.) `sub` below is the orthogonal hi-res tile zoom step.
  _magScale = Math.max(1, magnifierZoom);

  if (activeLayer && refZ !== null && refTileWrap) {
    const _paneInv = refWrapM.inverse();
    const maxNZ = activeLayer.options.maxNativeZoom ||
                  activeLayer.options.maxZoom || 19;
    // Local alias for the slider value. Named `slider` to avoid shadowing
    // the global i18n `S` (which a sibling block in this same file used
    // to read for the loading-pill label).
    const slider = magnifierZoom;
    const sliderExp = Math.ceil(Math.log2(Math.max(1, slider)));
    const baselineExp = tune('magBaselineZoom') - refZ;
    const desiredExp = Math.max(sliderExp, baselineExp);
    const targetExp = Math.max(0,
      Math.min(tune('magMaxExp'), Math.min(maxNZ - refZ, desiredExp)));
    if (targetExp > 0) {
      const tileTarget = refZ + targetExp;
      const sub = Math.pow(2, targetExp);
      const sz = 256 / sub;
      // NOTE: `_magScale` is NOT bumped to `sub` here — the loupe's
      // visible magnification stays exactly at the slider value. Hi-res
      // tiles fetched below get downsampled to slider density on display.

      // Cursor in rotate-pane-LOCAL source pixels (same coord system as the
      // clones' transforms). The cursor is a CONTAINER point; invert the
      // rotate-pane matrix to get its local position so the fetch stays
      // centred under the cursor even when the map is rotated.
      const mapRect = map.getContainer().getBoundingClientRect();
      const _curLocal = _paneInv.transformPoint(
        new DOMPoint(_magX - mapRect.left, _magY - mapRect.top));
      const cursorX = _curLocal.x;
      const cursorY = _curLocal.y;

      // Loupe area + one loupe-radius margin so the cursor can drift a
      // little before `updateMagnifier` decides to schedule a refetch.
      // Sized using `_magScale` (= slider) so the fetched region matches
      // the visible source-pixel area: smaller slider → larger visible
      // source area → larger fetch span. Capped via `MAG_MAX_EXP` /
      // `maxNZ` above so the per-rebuild grid stays bounded.
      const loupeR = magnifierSize / 2 / _magScale;
      const radius = 2 * loupeR;
      const xMin = cursorX - radius, xMax = cursorX + radius;
      const yMin = cursorY - radius, yMax = cursorY + radius;

      // Map tile-pane-local pixels back to hi-res tile coords using the
      // reference clone we picked above.
      const refTxBase = refX * sub;
      const refTyBase = refY * sub;
      const txMin = Math.floor(refTxBase + (xMin - refLocalX) / sz);
      const txMax = Math.floor(refTxBase + (xMax - refLocalX) / sz);
      const tyMin = Math.floor(refTyBase + (yMin - refLocalY) / sz);
      const tyMax = Math.floor(refTyBase + (yMax - refLocalY) / sz);

      for (let ty = tyMin; ty <= tyMax; ty++) {
        if (ty < 0) continue;
        for (let tx = txMin; tx <= txMax; tx++) {
          if (tx < 0) continue;
          const localX = refLocalX + (tx - refTxBase) * sz;
          const localY = refLocalY + (ty - refTyBase) * sz;
          const tile = document.createElement('img');
          tile.style.cssText = 'position:absolute;left:' +
            localX + 'px;top:' + localY + 'px;' +
            'width:' + sz + 'px;height:' + sz + 'px';
          tile.dataset.batch = String(batch);
          _magPendingTiles++;
          // Settle handler shared by load + error. Stale-batch callbacks
          // (cursor moved fast → newer rebuild already ran) early-return
          // so they don't decrement the current batch's pending count.
          //
          // Idempotency: `tile.dataset.settled` guards against a
          // cached-image race where `tile.complete` is true synchronously
          // after `tile.src = …` (so we call `onSettle` manually below)
          // AND the still-pending async `load` event subsequently fires
          // anyway. Without this tag both calls would decrement
          // `_magPendingTiles`, masking the bug only because of the
          // `<= 0` clamp below. The clamp now never sees a true negative.
          const onSettle = (ev) => {
            const t = ev && ev.target ? ev.target : tile;
            if (t.dataset.settled === '1') return;
            t.dataset.settled = '1';
            if (t.dataset.batch !== String(_magBatch)) return;
            _magPendingTiles--;
            if (_magPendingTiles <= 0) hideMagLoading();
          };
          tile.addEventListener('load', onSettle, { once: true });
          tile.addEventListener('error', (ev) => {
            // Preserve the original cleanup behaviour for 404'd tiles.
            tile.remove();
            onSettle(ev);
          });
          const magUrl = tileLayerUrl(activeLayer, { z: tileTarget, x: tx, y: ty });
          if (window.NavAidNativeTiles && NavAidNativeTiles.enabled) {
            NavAidNativeTiles.imageUrl(magUrl).then(src => { tile.src = src; });
          } else tile.src = magUrl;
          // Cached images can fire `load` before listeners are attached.
          // `complete` + `naturalWidth > 0` ⇒ already loaded; `complete`
          // alone (with `naturalWidth === 0`) ⇒ already errored. Settle
          // synchronously here so the counter doesn't get stuck; the
          // `dataset.settled` guard in `onSettle` makes the (still
          // pending) async load callback a no-op.
          if (tile.getAttribute('src') && tile.complete) {
            if (tile.naturalWidth === 0) tile.remove();
            onSettle({ target: tile });
          }
          refTileWrap.appendChild(tile);
        }
      }
    }
  }
  // Show the "Perfecting…" pill iff there are still in-flight hi-res
  // tiles after the loop ran. At max native zoom (no hi-res fetched,
  // sub=1, 0 tiles) the counter stays at 0 and the pill never appears,
  // which is what we want — no flicker on already-crisp views.
  if (_magPendingTiles > 0) showMagLoading();
  else hideMagLoading();

  // Capture the overlay canvas (waypoint dots, leg lines, notes).
  //
  // Force a fresh `draw()` BEFORE `toDataURL()` so the capture reflects
  // the CURRENT map state, not whatever the canvas held when the user
  // last released a drag. `scheduleDraw` (interact.js) already redraws
  // on Leaflet's `move` event via rAF, but its callback and our rebuild
  // callback are independent rAFs — and during a drag, the map pane's
  // CSS transform updates synchronously while the overlay's canvas
  // pixels only update on the next rAF. Without this synchronous draw
  // the loupe captured a stale overlay one frame behind the tiles, so
  // waypoint dots / leg lines appeared to "float" off the underlying
  // terrain as the user dragged. Cheap (canvas overlay redraw) and the
  // duplicated work (scheduleDraw rAF will run again later this frame)
  // is bounded by the loupe's own rAF coalescing.
  if (typeof draw === 'function') {
    try { draw(); } catch (e) { /* never abort the loupe rebuild on a draw error */ }
  }
  const overlay = document.getElementById('overlay');
  if (overlay) {
    // Copy the overlay pixels into a same-sized `<canvas>` via
    // `drawImage` (~1 ms at 1080p) instead of re-encoding the canvas to
    // a base64 PNG via `toDataURL()` (~10–20 ms at 1080p, 50–100 ms at
    // 4K). The rebuild runs on every coalesced rAF during a pan so the
    // per-frame budget matters; the visual result is identical because
    // the loupe just blits the captured pixels through its `scale()`
    // transform.
    const cap = document.createElement('canvas');
    cap.width = overlay.width;
    cap.height = overlay.height;
    try {
      const cctx = cap.getContext('2d');
      if (cctx) cctx.drawImage(overlay, 0, 0);
    } catch (e) { /* never abort the loupe rebuild on a draw error */ }
    // The overlay canvas is already in CONTAINER pixels (drawn via
    // `latLngToContainerPoint`, which bakes in bearing), so it sits at the
    // content origin with no pane offset. `content`'s own transform handles
    // cursor-centring + the `scale(_magScale)` magnification; the cloned
    // tiles get into the same container space via `tileWrap`'s matrix.
    cap.style.cssText = 'position:absolute;left:0;top:0;width:' +
      overlay.style.width + ';height:' + overlay.style.height;
    content.appendChild(cap);
  }
  _magDirty = false;
}

function applyMagnifierTransform() {
  const mag = document.getElementById('magnifier');
  const content = document.getElementById('mag-content');
  if (!mag || !content) return;
  if (_magDirty) rebuildMagnifier();
  const mapRect = map.getContainer().getBoundingClientRect();
  const cp = { x: _magX - mapRect.left, y: _magY - mapRect.top };
  // Loupe's visible CSS scale = the slider (`magnifierZoom`). Hi-res
  // tiles get downsampled to slider density for display; the adaptive
  // sub-tile fetch in `rebuildMagnifier` only governs WHICH tiles are
  // fetched, not how big they appear.
  const effS = _magScale;
  // `content` works in CONTAINER space: tiles are mapped there via
  // `tileWrap`'s matrix and the overlay is captured there directly. So the
  // loupe transform is just "centre the cursor's container point in the
  // loupe, then scale" — no pane offset, which also keeps it correct under
  // map rotation.
  content.style.transform =
    'translate(' + (magCenter() - cp.x * effS) + 'px,' +
                   (magCenter() - cp.y * effS) + 'px) scale(' + effS + ')';
}

// Shared rAF queue: coalesces every refresh trigger (cursor move, map
// pan, map zoom, layer change, slider tweak…) into a single per-frame
// `applyMagnifierTransform` call, which itself runs `rebuildMagnifier`
// iff `_magDirty`. Centralising the schedule is what lets `map.on('move')`
// keep the loupe in lock-step with the underlying pan without re-typing
// the same rAF dance in every caller.
function scheduleMagRebuild() {
  if (!magnifierOn) return;
  if (_magRAF) return;                     // already queued this frame
  _magRAF = requestAnimationFrame(() => {
    _magRAF = null;
    const mag = document.getElementById('magnifier');
    const content = document.getElementById('mag-content');
    if (!mag || !content) return;
    // Locked loupe (`_magFixed`) keeps its on-screen position; only the
    // CONTENT refreshes when the underlying map moves. Without this
    // guard a pan would yank the locked loupe back to the live cursor.
    if (!_magFixed) {
      mag.style.left = (_magX - magCenter()) + 'px';
      mag.style.top = (_magY - magCenter()) + 'px';
    }
    applyMagnifierTransform();
  });
}

function updateMagnifier(e) {
  if (!magnifierOn || _magFixed) return;
  _magX = e.clientX;
  _magY = e.clientY;
  // Refetch threshold tied to the actual prefetched margin. rebuildMagnifier
  // fetches a region of radius `magnifierSize/scale` source pixels around
  // the cursor; source≈client px in this coord system, so we refetch once
  // the cursor's drifted past HALF that margin — the loupe view never
  // wanders into un-fetched territory. Lower-bound at 8 px so we don't
  // thrash on every micro-jitter at high slider values.
  //
  // Pre-fix this used `magnifierSize/3` (≈ 133 px on a 400 px loupe) —
  // a 60 px cursor drift didn't refetch, so the user saw stale clones
  // until they swung the cursor far enough. That matched the reported
  // "have to zoom to refresh" symptom.
  const moveThreshold = Math.max(8, magnifierSize / 2 / _magScale);
  if (Math.abs(_magX - _magLastX) > moveThreshold ||
      Math.abs(_magY - _magLastY) > moveThreshold) {
    _magDirty = true;
  }
  scheduleMagRebuild();
}

function applyMagBorder() {
  const mag = document.getElementById('magnifier');
  if (!mag) return;
  mag.style.outlineColor = _magFixed ? 'rgba(102,255,102,0.9)' : 'rgba(255,204,51,0.85)';
}

function toggleMagnifier() {
  magnifierOn = !magnifierOn;
  _magFixed = false;
  const mag = document.getElementById('magnifier');
  if (!mag) return;
  mag.style.display = magnifierOn ? 'block' : 'none';
  applyMagBorder();
  const magBtn = document.getElementById('tool-magnifier');
  magBtn.classList.toggle('active', magnifierOn);
  // Accessibility: expose toggle state to assistive tech (screen
  // readers announce "pressed" / "not pressed"). Same pattern applied
  // to every other toggle button in the toolbar (see ui.js setMode +
  // tool-reset-all-markers wiring).
  magBtn.setAttribute('aria-pressed', String(magnifierOn));
  const settings = document.getElementById('magnifier-settings');
  if (settings) settings.classList.toggle('hidden', !magnifierOn);
  if (magnifierOn) {
    // Always open at 1× — opening at a higher zoom left the loupe content
    // drifting from the cursor until the first move. Reset the slider + label
    // to match so the control reflects the actual zoom.
    window.magnifierZoom = 1;
    const zoomSlider = document.getElementById('mag-zoom');
    const zoomVal = document.getElementById('mag-zoom-val');
    if (zoomSlider) zoomSlider.value = '1';
    if (zoomVal) zoomVal.textContent = '1×';
    // Establish the cursor anchor BEFORE the first rebuild — the adaptive
    // hi-res fetch is centred on (_magX, _magY), so a stale 0/0 would put
    // every fetched sub-tile far off the loupe viewport on first open.
    _magX = _magX || window.innerWidth / 2;
    _magY = _magY || window.innerHeight / 2;
    _magLastX = -Infinity;       // force the next mousemove to refetch
    _magLastY = -Infinity;
    _magDirty = true;
    rebuildMagnifier();
    mag.style.left = (_magX - magCenter()) + 'px'; mag.style.top = (_magY - magCenter()) + 'px';
    applyMagnifierTransform();
    map.dragging.disable();
    document.addEventListener('mousemove', updateMagnifier);
    document.addEventListener('click', onMagClick, true);
  } else {
    map.dragging.enable();
    document.removeEventListener('mousemove', updateMagnifier);
    document.removeEventListener('click', onMagClick, true);
    if (_magRAF) { cancelAnimationFrame(_magRAF); _magRAF = null; }
    // Invalidate any in-flight hi-res callbacks and hide the indicator.
    // Bumping `_magBatch` is what guarantees onSettle handlers from the
    // closing batch early-return instead of poking a hidden indicator.
    _magBatch++;
    _magPendingTiles = 0;
    hideMagLoading();
  }
}

function onMagClick(e) {
  if (!magnifierOn) return;
  // Any click that lands inside a UI surface (toolbar, magnifier
  // settings panel, inspector, modal backdrop/box, or the search
  // overlay) must NOT toggle the loupe lock — those clicks are aimed
  // at the UI, not at the map underneath. `closest()` lets us match
  // either a singleton element (id) or a class shared by multiple
  // dynamically-created modals (.modal-back / .modal).
  if (e.target && typeof e.target.closest === 'function' &&
      e.target.closest(
        '#toolbar, #magnifier-settings, #inspector,' +
        ' .modal-back, .modal, #search-overlay'
      )) return;
  _magFixed = !_magFixed;
  applyMagBorder();
  // event passes through to map for selection
}

// Magnifier zoom: shared step for scroll wheel + +/− keys (interact.js).
function bumpMagnifierZoomKeyboard(step) {
  const zoomSlider = document.getElementById('mag-zoom');
  const zoomVal = document.getElementById('mag-zoom-val');
  if (!zoomSlider || !zoomVal) return;
  var v = parseFloat(zoomSlider.value) + step;
  v = Math.max(1, Math.min(5, Math.round(v * 4) / 4));
  if (v === parseFloat(zoomSlider.value)) return;
  zoomSlider.value = '' + v;
  window.magnifierZoom = v;
  zoomVal.textContent = v.toFixed(2).replace(/\.?0+$/, '') + '×';
  _magDirty = true;
  rebuildMagnifier();
  applyMagnifierTransform();
}

// Magnifier zoom slider + scroll-wheel control
(function () {
  const zoomSlider = document.getElementById('mag-zoom');
  const zoomVal = document.getElementById('mag-zoom-val');
  if (zoomSlider && zoomVal) {
    zoomSlider.addEventListener('input', function () {
      window.magnifierZoom = parseFloat(this.value);
      zoomVal.textContent = magnifierZoom.toFixed(2).replace(/\.?0+$/, '') + '×';
      _magDirty = true;
      if (magnifierOn) { rebuildMagnifier(); applyMagnifierTransform(); }
    });
  }
  // Scroll wheel changes magnifier zoom instead of map zoom.
  // Intercept on document during capture phase so we fire before Leaflet's
  // own wheel handler (which is attached to the map container in bubble phase).
  if (zoomSlider && zoomVal) {
    document.addEventListener('wheel', function (e) {
      if (!magnifierOn) return;
      if (!document.getElementById('map')?.contains(e.target)) return;
      e.stopPropagation();
      e.preventDefault();
      const step = e.deltaY > 0 ? -0.25 : 0.25;
      bumpMagnifierZoomKeyboard(step);
    }, { capture: true, passive: false });
  }
  // Settings close button
  const closeBtn = document.getElementById('mag-settings-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', function () {
      if (magnifierOn) toggleMagnifier();
    });
  }
})();

// Keep the loupe in lock-step with the underlying map. `move` / `zoom`
// fire CONTINUOUSLY while a drag or zoom is in progress; `moveend` /
// `zoomend` fire on release. The previous `moveend zoomend rotate`
// wiring only dirtied the flag — it didn't schedule a rebuild — so
// during a drag the loupe showed stale clones until the user happened
// to wiggle the cursor far enough to clear the (also-too-large)
// mousemove threshold. That matched the reported "have to zoom to
// force a refresh" symptom. We now dirty AND schedule on every map
// motion, including in-progress events, so the hi-res tiles re-fetch
// as the user pans.
//
// `layeradd` covers base-layer switches (CVFR ↔ Satellite ↔ OSM …) —
// the active tile layer is what feeds rebuildMagnifier's hi-res URL.
map.on('move zoom moveend zoomend rotate layeradd', () => {
  if (!magnifierOn) return;
  _magDirty = true;
  scheduleMagRebuild();
});

// --- Simulator live aircraft -----------------------------------------
let _simInterval = null;
// Status element is set by ui.js via window._simStatusEl after DOM is ready.

// The window closes on Connect, so its status line is not where the pilot is looking: a change
// of state while the window is closed is said in a toast -- once per change, not every poll.
let _simLastOk = null;
function _simSetStatus(ok) {
  const el = window._simStatusEl || null;
  if (el) {
    // Words with a drawn mark: the status colour already says ok / not ok.
    const plain = (s) => (typeof window.navPlainLabel === 'function' ? window.navPlainLabel(s) : s);
    el.textContent = ok ? plain(S.tbSimStatusOk || 'Connected')
                        : plain(S.tbSimStatusErr || 'No data');
    el.style.color = ok ? tune('simStatusOkColor') : tune('simStatusErrColor');
  }
  if (ok === _simLastOk) return;
  _simLastOk = ok;
  refreshSimTrigger();
  if (typeof window.simControlOnConnection === 'function') window.simControlOnConnection();
  const modal = document.getElementById('sim-modal');
  if ((!modal || modal.classList.contains('hidden')) && typeof showToast === 'function') {
    if (ok) showToast(S.tbSimToastOk || 'Simulator connected: its aircraft is on the map');
    else showToast(S.tbSimToastErr || 'No data from the simulator bridge. Check that it is running and the URL is right.', { warn: true });
  }
}

// AbortSignal.timeout() is recent enough that a WebView with working fetch and
// AbortController can still lack it -- and the expression THROWS before fetch is even
// called, which the catch below turns into "No data". The simulator link then never
// attempted a connection and looked exactly like a simulator that was not running.
function _simAbort(ms) {
  // An AbortController either way, so simStop() can cancel an in-flight poll rather than
  // waiting out its timeout. AbortSignal.timeout() alone gave no handle to do that.
  if (typeof AbortController !== 'function') {
    return { signal: undefined, done: () => {}, abort: () => {} };
  }
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  return {
    signal: c.signal,
    done: () => clearTimeout(t),
    abort: () => { clearTimeout(t); c.abort(); },
  };
}

// Every start gets a new session id, and a poll only applies its result if its own session
// is still the current one. Without it, a request already in flight when the pilot pressed
// Stop still repopulated the aircraft and wrote "Connected" when it settled -- and a quick
// stop/start let the OLD session's fix overwrite the new session's position.
let _simSession = 0;
let _simAborter = null;
// A jump bigger than this between two consecutive 1-second polls is not a real (or
// plausibly fast simulated) aircraft moving -- it's the bridge process having restarted
// out from under an already-connected session. See the comment at its one use in _simFetch.
const SIM_DISCONTINUITY_NM = 5;

async function _simRequestData(url, signal) {
  const cap = window.Capacitor;
  const nativePlatform = cap && typeof cap.isNativePlatform === 'function' &&
    cap.isNativePlatform() && typeof cap.getPlatform === 'function' ? cap.getPlatform() : '';
  const nativeLocalHttp = nativePlatform === 'ios' || nativePlatform === 'android';
  const nativeHttp = cap && cap.Plugins && cap.Plugins.CapacitorHttp;
  if (nativeLocalHttp && /^http:\/\//i.test(url) && nativeHttp && typeof nativeHttp.get === 'function') {
    const res = await nativeHttp.get({
      url,
      connectTimeout: 900,
      readTimeout: 900,
      responseType: 'json',
    });
    const status = Number(res && res.status);
    if (!Number.isFinite(status) || status < 200 || status >= 300) {
      throw new Error('HTTP ' + (Number.isFinite(status) ? status : 'error'));
    }
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

async function _simFetch() {
  const session = _simSession;
  const ab = _simAbort(900);
  _simAborter = ab;
  try {
    const url = (typeof simUrl === 'string' && simUrl.trim()) || 'http://localhost:2020';
    const d = await _simRequestData(url, ab.signal);
    if (typeof d.latitude !== 'number' || typeof d.longitude !== 'number') throw new Error('bad data');
    // Stopped, or restarted, while this request was in flight: its answer is about a
    // session the pilot has already ended, so it must not touch the map or the status.
    if (session !== _simSession) return;
    // d.heading is already MAGNETIC -- schema.json computes it as
    // (rpos_heading_true - variation) % 360, same convention a real backend uses too --
    // but every geometric consumer of this hdg (the own-ship icon's rotation, and
    // especially the heading-line predictor's lat/lng trigonometry, which is inherently
    // TRUE-north-referenced) needs TRUE. Converting back here, once, at the point where
    // the value's provenance is actually known, keeps simAircraft.hdg in the same TRUE
    // convention gpsOwn.hdg already uses from a real GPS fix (coords.heading is true per
    // the Geolocation API spec) -- reported live: "that line still uses true north, not
    // magnetic" (the predictor line was drawn rotated off by the local variation).
    // toMagnetic() at any DISPLAY site converts back for a pilot-facing number, same as
    // every other heading readout in the app.
    const hdgTrue = (Number.isFinite(d.heading) && Number.isFinite(d.variation))
      ? (d.heading + d.variation + 360) % 360 : (d.heading || 0);
    window.simAircraft = {
      lat: d.latitude,
      lng: d.longitude,
      alt: d.altitude || 0,
      hdg: hdgTrue,
      ias: d.ias || 0,
      t: Date.now(),
    };
    // Follow me treats the connected simulator as a live position source, so it must carry
    // the same fixes the map control promises. The bridge uses ft/kt; the encrypted feed uses
    // metres/kt, matching the Geolocation path in gps.js. A real device fix keeps precedence.
    // A recording of the simulator's own flight (gpsSimRecording) is the simulator too.
    const simDrives = !gpsLiveOn && (!gpsRecording || (typeof gpsSimRecording === 'function' && gpsSimRecording()));
    if (simDrives && window.NavAid && NavAid.followMe && NavAid.followMe.sharing()) {
      NavAid.followMe.publish({
        lat: window.simAircraft.lat,
        lng: window.simAircraft.lng,
        // The numbers this screen is showing, in its units: the simulator reports feet and
        // knots, and its altitude is already an indicated one -- no geoid or temperature term
        // belongs on it. A follower prints them; it does not convert them.
        af: Number.isFinite(window.simAircraft.alt) ? Math.round(window.simAircraft.alt) : null,
        kt: Number.isFinite(window.simAircraft.ias) ? Math.round(window.simAircraft.ias) : null,
        mh: (typeof toMagnetic === 'function' && Number.isFinite(window.simAircraft.hdg))
          ? toMagnetic(window.simAircraft.hdg) : null,
        // True, for the geometry that points the icon on a map that can itself be rotated.
        trk: window.simAircraft.hdg,
      }).catch(() => { /* sharing must never break the simulator poll */ });
    }
    // How much faster than real time the reporting aircraft's own clock is running (cvfr-
    // bridge's speed_factor field; 1 = real time, and always 1 from a real X-Plane backend).
    // gpsCheckDrift runs on a fixed REAL-TIME interval, with no idea a connected simulator
    // might be flying many times faster -- see gpsMaybeStartDriftTimer in gps.js, which
    // reads this to scale its own real-time cadence to match.
    window.simSpeedFactor = (Number.isFinite(d.speed_factor) && d.speed_factor > 0)
      ? d.speed_factor : 1;
    _simSetStatus(true);
    if (typeof window.simControlOnPose === 'function') window.simControlOnPose(d);
    // Feed the same watch-alert pipeline the real device-GPS paths do (gpsCheckLegAlerts in
    // gps.js), so flying a planned route in a connected simulator is a real way to test --
    // or use -- the leg-approach / altitude alerts without a phone. altitude/ias assumed
    // already in ft/kt (aviation units), unlike the raw Geolocation API's metres/(m/s) --
    // confirm against your actual bridge if it reports SI units instead.
    //
    // Real GPS wins if both happen to be on at once (recording or live location) -- same
    // precedent draw.js already set for the own-ship MARKER (simAircraft only drawn when
    // neither gpsRecording nor gpsLiveOn is active); this is that same rule applied to the
    // alert pipeline, which the marker's own guard never covered. Without it, a real fix
    // and a sim poll racing to overwrite gpsOwn/gpsLastGS/gpsLastAlt would fight over
    // which one's position the alerts react to, however briefly each one wins between fixes.
    if (typeof gpsCheckLegAlerts === 'function' && simDrives) {
      const prevOwn = gpsOwn;
      // Recording the simulator's flight: this fix is a point on the recorded line, as a GPS
      // fix is on a GPS recording (bridge ft/kt -> metres, m/s; its altitude is an altimeter's).
      if (gpsRecording && typeof gpsAppendTrackPoint === 'function') {
        gpsAppendTrackPoint({ coords: { latitude: window.simAircraft.lat, longitude: window.simAircraft.lng,
          altitude: window.simAircraft.alt * 0.3048, accuracy: 5, heading: window.simAircraft.hdg,
          speed: window.simAircraft.ias / 1.94384 }, timestamp: Date.now(), altitudeMsl: true, source: 'sim' });
      }
      gpsOwn = { lat: window.simAircraft.lat, lng: window.simAircraft.lng,
        hdg: window.simAircraft.hdg, t: Date.now() };
      gpsLastGS = window.simAircraft.ias || null;
      gpsLastAlt = window.simAircraft.alt || null;
      // A simulator already reports the altitude an altimeter would show, so the geoid /
      // temperature correction that a raw GNSS height needs must not run over it.
      window.gpsAltIsGeometric = false;
      // The bridge process restarting mid-session (its own clock resets, position jumps
      // back to the start of its route) never calls simStart() again -- the browser-side
      // poll just keeps running -- so gpsResetLegAlerts() never re-fires and the pointer
      // is left pointing at a leg the OLD session had long since passed, comparing fresh
      // near-the-beginning fixes against it (reported live: "getting notifications about
      // FRDIS when i am in BAZRA after restart"). An implausible jump between two
      // consecutive 1-second polls -- far beyond anything a real aircraft (or a fast
      // simulated one; --speed-factor still moves nm per poll, not tens of them) -- is
      // that same signal gpsSnapLegAlertsToPosition() already knows how to recover from.
      if (prevOwn && typeof geo === 'function' && typeof gpsSnapLegAlertsToPosition === 'function') {
        const jumpNm = geo(prevOwn, gpsOwn).dist;
        if (Number.isFinite(jumpNm) && jumpNm > SIM_DISCONTINUITY_NM) gpsSnapLegAlertsToPosition();
      }
      gpsCheckLegAlerts();
      if (window.NavAid && NavAid.wear) NavAid.wear.publish();   // the watch companion (wear.js)
      // Same footer readout a GPS recording/live session shows (speed, altitude) --
      // gpsUpdateReadout() otherwise only ever ran from the real-GPS paths, so a
      // connected simulator left #gps-readout blank the whole time. Reported live:
      // "show alt like gps mode shows alt in sim mode".
      if (typeof gpsUpdateReadout === 'function') gpsUpdateReadout();
    }
    // Through the same helpers the real-fix path uses, not a bare setView: the follow lock,
    // its pan/zoom grace and the heading-up rotation all live in those, and calling setView
    // here went round every one of them -- the two map buttons did nothing at all in sim.
    // gpsFollow alone: the map's lock is the one switch. The sim panel used to carry a second
    // copy of it, and requiring both meant the lock could never resume following after a pan
    // when the panel's flag was off -- the button looked live and did nothing. The panel's
    // duplicates are gone; the map buttons are the controls.
    if ((typeof gpsOwnshipFollowActive !== 'function' || gpsOwnshipFollowActive()) &&
        (typeof gpsFollowSuspended !== 'function' || !gpsFollowSuspended())) {
      if (typeof gpsFollowRecenter === 'function') {
        gpsFollowRecenter(window.simAircraft.lat, window.simAircraft.lng);
      } else {
        map.setView([window.simAircraft.lat, window.simAircraft.lng], map.getZoom());
      }
    }
    if (typeof gpsApplyHeadingUp === 'function') gpsApplyHeadingUp();
    draw();
  } catch (e) {
    if (session === _simSession) _simSetStatus(false);
  } finally {
    ab.done();          // the fallback's timer would otherwise fire after every poll
    if (_simAborter === ab) _simAborter = null;
  }
}

// The footer plane icon carries the connection state, the way the GPS buttons carry
// theirs: a pilot glancing at the bar should not have to open the panel to find out
// whether the simulator is feeding the map. Same latched treatment (aria-pressed +
// .gps-footer-btn colouring), so one look reads all three sources the same way.
function refreshSimTrigger() {
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('sim-trigger');
  if (!btn) return;
  const on = typeof simOn !== 'undefined' && !!simOn;
  btn.classList.add('gps-footer-btn');            // borrow the latched styling, not a new one
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  const label = on ? ((S && S.tbSimConnectedTap) || 'Simulator connected — tap to disconnect')
                   : ((S && S.tbSecSim) || 'Simulator');
  btn.title = label;
  btn.setAttribute('aria-label', label);
  // The instructor station's map button (simcontrol.js) comes and goes with the simulator.
  if (typeof window.simControlRefreshMapButton === 'function') window.simControlRefreshMapButton();
}
if (typeof window !== 'undefined') window.refreshSimTrigger = refreshSimTrigger;

// The map controls that exist only while something is flying the route. gps.js calls these
// itself on start/stop; the simulator has to do the same, or connecting leaves the column
// hidden until an unrelated redraw happens to refresh it.
function simRefreshFlightControls() {
  // The pan/zoom grace is wired by the real-fix paths (startLiveLocation / startGpsRecording).
  // Without it here, a sim session had no grace at all: the next sample snatched the view back
  // the instant the pilot dragged the map to look at something.
  if (typeof gpsWatchUserMapMoves === 'function') gpsWatchUserMapMoves();
  if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
  if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
  if (typeof refreshOrientControl === 'function') refreshOrientControl();
  if (typeof refreshGpsFollowControl === 'function') refreshGpsFollowControl();
  if (typeof scheduleDraw === 'function') scheduleDraw();   // the ATIS marker follows too
}

function simStart() {
  if (_simInterval) return;
  _simSession++;                 // anything still in flight belongs to the previous session
  simOn = true;
  refreshSimTrigger();
  // A recording running on a Location that Record turned on carries on from the simulator.
  if (typeof gpsRecordingSwitchToSim === 'function') gpsRecordingSwitchToSim();
  // A simulator is a position source like the GPS: the screen stays on while it flies.
  if (typeof gpsAcquireWakeLock === 'function') gpsAcquireWakeLock();
  // The in-flight column follows ANY live position now (gpsPositionLive), and the simulator
  // is one -- but nothing here told those controls the state had changed, so they only
  // appeared after some other refresh happened to run. Reported as the buttons not appearing
  // on connect.
  simRefreshFlightControls();
  window.simAircraft = null;
  // Snap to wherever gpsOwn's last known position actually falls on the route, not a
  // blind reset to leg 0 -- see the identical comment at startLiveLocation() in gps.js
  // for why: a blind reset here compared the very next poll's real altitude against a
  // stale, wrong leg's planned altitude, the instant simStart() ran on anything other
  // than a genuinely fresh session (reconnecting, or resuming after a reload, while
  // the aircraft's real position never went anywhere). Falls back to the old plain
  // reset when there is no prior gpsOwn to project.
  if (typeof gpsSnapLegAlertsToPosition === 'function') gpsSnapLegAlertsToPosition();
  else if (typeof gpsResetLegAlerts === 'function') gpsResetLegAlerts();
  if (typeof gpsMaybeStartDriftTimer === 'function') gpsMaybeStartDriftTimer();
  // Ask for the notification permission the real alerts need; send nothing to prove it.
  // The "load a route" nudge here was the twin of the one in startLiveLocation, and went
  // for the same reason -- see the comment there.
  if (typeof gpsRequestNotifyPermission === 'function') gpsRequestNotifyPermission();
  if (typeof resetHeadingPredictor === 'function') resetHeadingPredictor();
  try { localStorage.setItem('navaid.simOn', '1'); } catch (e) { /* */ }
  _simFetch();
  _simInterval = setInterval(_simFetch, 1000);
}

function simStop() {
  // A recording of the simulator's flight ends with the simulator, saved -- as a recording
  // ends with Location (stopLiveLocation).
  if (typeof gpsSimRecording === 'function' && gpsSimRecording() && typeof stopGpsRecordingAndSave === 'function') {
    stopGpsRecordingAndSave();
    if (typeof window.refreshRouteLibrary === 'function') window.refreshRouteLibrary();
  }
  simOn = false;
  _simLastOk = null;              // the next connection reports its first state again
  if (typeof window.simControlOnConnection === 'function') window.simControlOnConnection();
  if (typeof gpsWakeLockWanted === 'function' && !gpsWakeLockWanted() && typeof gpsReleaseWakeLock === 'function') gpsReleaseWakeLock();
  refreshSimTrigger();
  simRefreshFlightControls();          // ...and away again on disconnect

  if (typeof gpsMaybeStopDriftTimer === 'function') gpsMaybeStopDriftTimer();
  _simSession++;                 // invalidate any in-flight poll's result
  window.simAircraft = null;
  if (_simInterval) { clearInterval(_simInterval); _simInterval = null; }
  // ...and don't wait for its timeout: abort it now so the socket and the fallback timer
  // go with it.
  if (_simAborter) { try { _simAborter.abort(); } catch (e) { /* already settled */ } }
  try { localStorage.setItem('navaid.simOn', '0'); } catch (e) { /* */ }
  const _el = window._simStatusEl;
  if (_el) _el.textContent = '';
  // Otherwise the last sim speed/altitude reading sat in the footer readout forever --
  // same "real GPS wins" guard _simFetch's own write already follows, so a real GPS
  // session's own numbers (if one happens to also be running) are left alone.
  if (!gpsRecording && !gpsLiveOn) {
    gpsLastGS = null; gpsLastAlt = null;
    if (typeof gpsUpdateReadout === 'function') gpsUpdateReadout();
  }
  draw();
}
window.simStart = simStart;
window.simStop  = simStop;

// --- Toolbar button handler — copy share URL to clipboard. ------------
function shareRoute() {
  const r = buildShareUrl();
  if (r.err) { refuse(S[r.err]); return; }
  // The link carries no free notes; an arrow is a frequency the receiver would miss, so say so.
  const arrows = state.notes.some(isFreqArrow) ? S.shareNoFreqArrows : '';
  // The button click is the user gesture the web clipboard needs; navCopyText (clipboard.js)
  // uses the native clipboard in the app and falls back on the web.
  navCopyText(r.url)
    .then(() => showToast(S.shareCopied + (arrows ? '. ' + arrows : '')))
    .catch(() => {
      if (arrows) showToast(arrows, { warn: true });
      // Fallback: show the URL, selected, so the user can copy it by hand.
      showCopyText(S.tbShare || 'Share', r.url);
    });
}

// Latin runs inside a Hebrew sentence (ICAO, NavAid, ZZZZ, DEST/, an address, a
// section number) reorder under bidi and the line comes out scrambled. Setting the
// text through here puts every Latin/numeric run in its own <bdi>, so each keeps its
// own direction and cannot drag its neighbours around. textContent alone cannot do
// this -- the isolation has to be in the markup.
const FPL_LATIN_RUN = /([A-Za-z][A-Za-z0-9@._/'\-]*(?:\s+[A-Za-z0-9@._/'\-]+)*)/g;
function fplIsolate(text) {
  return String(text == null ? '' : text)
    .replace(FPL_LATIN_RUN, run => '\u2068' + run + '\u2069');
}
function fplSetBidiText(el, text) {
  el.textContent = '';
  let str = String(text == null ? '' : text);
  // A leading warning sign is drawn, not the emoji (the callers all write '⚠ ' + message).
  if (/^\u26A0\uFE0F?\s/.test(str) && typeof navIconSvg === 'function') {
    str = str.replace(/^\u26A0\uFE0F?\s+/, '');
    const ic = document.createElement('span');
    ic.className = 'mi-icon fpl-warn-icon';
    ic.setAttribute('aria-hidden', 'true');
    ic.innerHTML = navIconSvg('warn', 14);
    el.appendChild(ic);
  }
  let last = 0;
  str.replace(FPL_LATIN_RUN, (run, _g, idx) => {
    if (idx > last) el.appendChild(document.createTextNode(str.slice(last, idx)));
    const bdi = document.createElement('bdi');
    bdi.textContent = run;
    el.appendChild(bdi);
    last = idx + run.length;
    return run;
  });
  if (last < str.length) el.appendChild(document.createTextNode(str.slice(last)));
  return el;
}

// --- FPL dialog -------------------------------------------------------
// Two steps, mirroring how a pilot actually files: fill the aircraft/pilot
// details once (they persist), then review the exact message and hand it to
// your own mail app. NavAid never sends: filing carries the PIC's name and
// licence, and the approval has to come back to the pilot (AIP א'-11 §4).
const FPL_PROFILE_PREFIX = 'navaid.fpl.';
const FPL_DEFAULT_ENDURANCE = '0500';
// True while the FPL dialog is up. The flight-plan panel's own Escape listener and
// the global one both live on nodes above this dialog, and listener order between
// them is not something to rely on -- so the panel checks this flag instead of
// looking for the dialog in the DOM (by then the dialog may already be removed).
let fplDialogOpen = false;
// True while the cross-country form is stacked on top of the FPL dialog. The dialog's
// own Escape listener was registered first, so it fires FIRST in the capture phase --
// the form's stopImmediatePropagation cannot save it. The dialog therefore checks this
// flag instead of relying on listener order.
let fplXcOpen = false;
// Dropped fields whose stored values must not linger: `pilotEmail` existed while the
// dialog asked for the pilot's own address, and an early build let that same address be
// typed into the filing address -- which then silently outranked the published one.
const FPL_DEAD_FIELDS = ['pilotEmail', 'ias'];
// The ICAO letters a plan falls back to when the pilot has never set them: a light
// aeroplane with standard radio/nav and a Mode A+C transponder. Shared by the profile
// reader and the dialog's "restore defaults" action so the two cannot drift apart --
// a reset that put back a different letter than a fresh profile starts with would file
// a different aircraft than the pilot expects. `aisEmail` is deliberately absent: its
// default is the PUBLISHED address for the chosen flight type (fplFileTo), not a
// constant, and it is never persisted (see fplProfileWrite).
const FPL_ADV_DEFAULTS = { wake: 'L', equip: 'S', surv: 'C' };
function fplProfileRead() {
  const p = {};
  for (const f of FPL_PROFILE_FIELDS) {
    try { p[f] = localStorage.getItem(FPL_PROFILE_PREFIX + f) || ''; }
    catch (e) { p[f] = ''; }
  }
  try {
    const dead = {};
    for (const f of FPL_DEAD_FIELDS) {
      dead[f] = localStorage.getItem(FPL_PROFILE_PREFIX + f);
      if (dead[f] !== null) localStorage.removeItem(FPL_PROFILE_PREFIX + f);
    }
    // A filing address that is really the pilot's own address is the old mistake, not
    // a deliberate override: clear it so the published address applies again.
    const to = String(p.aisEmail || '').trim();
    if (to && Object.values(FPL_DEAD_FIELDS.map(f => dead[f])).some(v => v && v.trim() === to)) {
      p.aisEmail = '';
      localStorage.removeItem(FPL_PROFILE_PREFIX + 'aisEmail');
    }
  } catch (e) { /* storage unavailable */ }
  if (!p.kind) p.kind = 'routes';
  if (!p.wake) p.wake = FPL_ADV_DEFAULTS.wake;
  if (!p.equip) p.equip = FPL_ADV_DEFAULTS.equip;
  if (!p.surv) p.surv = FPL_ADV_DEFAULTS.surv;
  return p;
}
function fplProfileWrite(p) {
  for (const f of FPL_PROFILE_FIELDS) {
    let v = String(p[f] == null ? '' : p[f]);
    // Never persist the published filing address as if it were the pilot's choice --
    // otherwise a future AIP change would be shadowed by this copy of the old one.
    if (f === 'aisEmail' && fplIsPublishedAddress(v)) v = '';
    try { localStorage.setItem(FPL_PROFILE_PREFIX + f, v); }
    catch (e) { /* storage unavailable */ }
  }
}
// Local date/time defaults: today, and the filing lead (an hour) out, rounded UP to the
// next quarter hour -- the granularity a pilot picks an EOBT in and the one the desk reads
// back. Rounding UP, not to nearest: the proposed time must never open already inside the
// 60-minute rule, which is what rounding down would do for most of every quarter.
function fplDefaultWhen(now) {
  const d = now instanceof Date ? new Date(now.getTime()) : new Date();
  // The seconds count towards the lead, and the rounding below drops them. Without this
  // a dialog opened at 10:00:30 would propose 11:00 -- 59.5 minutes out -- and trip
  // warnFplLead on its own default.
  const part = (d.getSeconds() || d.getMilliseconds()) ? 1 : 0;
  d.setMinutes(d.getMinutes() + FPL_MIN_LEAD_MIN() + part, 0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  const pad = n => String(n).padStart(2, '0');
  return {
    date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
    time: pad(d.getHours()) + ':' + pad(d.getMinutes()),
  };
}
function fplErrText(code) {
  // Producers push 'code', 'code:field', or { code, ...payload }. The object form used to
  // fall straight through String(), so a warning carrying data rendered as the literal
  // "[object Object]" -- the error list had a normaliser for exactly this and the warning
  // list never got one.
  const obj = (code && typeof code === 'object') ? code : null;
  const key = obj ? String(obj.code || '') : String(code).split(':')[0];
  if (!key) return '';
  const text = window.S && S[key];
  // Some entries are functions of their payload (warnFplExpandGap, errFplMidAirfield). Call
  // one only when the payload it wants is actually here, and never let a throw from a
  // language table take the dialog down with it.
  if (typeof text === 'function') {
    if (obj) {
      try {
        const out = text(Array.isArray(obj.names) && obj.names.length ? obj.names : obj);
        if (typeof out === 'string' && out) return out;
      } catch (e) { /* fall through to the plain wording */ }
    }
    // No payload, or the table refused it: the neutral wording says the same thing without
    // the specifics, and beats rendering a function's source into the dialog.
    const plain = window.S && S[key + 'Plain'];
    return (typeof plain === 'string' && plain) ? plain : key;
  }
  return (typeof text === 'string' && text) ? text : key;
}
function showFplDialog(opts) {
  const dialogOpts = opts || {};
  const back = document.createElement('div');
  back.className = 'modal-back fpl-modal';
  const box = document.createElement('div');
  box.className = 'modal';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = S.fplTitle || 'ICAO flight plan';
  function close() {
    // Same capture flag as the registration below, or the listener never detaches.
    document.removeEventListener('keydown', onEsc, true);
    stopDrag();                  // detach the window-level drag listeners
    back.remove();
    // Cleared next tick so the very Escape that closed this dialog cannot also be
    // read as "no dialog open" by a listener further along the same event.
    setTimeout(() => { fplDialogOpen = false; }, 0);
  }
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    // A dialog stacked on this one owns Escape while it is up: the cross-country form, or the
    // parking request opened from this step. Without the second check this handler is the one
    // registered first, so Escape closed THIS dialog out from under the request sitting on it.
    if (fplXcOpen) return;
    if (document.querySelector('.modal-back[data-chart-modal="parking-request"]')) return;
    // stopImmediatePropagation, not stopPropagation: the flight-plan panel's Escape
    // listener sits on `document` too, and stopPropagation does not stop another
    // listener on the SAME node -- so the panel closed underneath this dialog and
    // took the half-filled plan with it.
    e.stopImmediatePropagation();
    e.preventDefault();
    close();
  }
  addModalCloseX(box, close);
  const body = document.createElement('div');
  body.className = 'fpl-body';
  box.append(title, body);
  // Movable by its title bar. No storage key: this dialog deliberately does not
  // remember a moved position -- it is short-lived and always opens centred.
  const stopDrag = makeModalDraggable(box, title, null);
  back.appendChild(box);
  back.onclick = e => { if (e.target === back) close(); };
  back._navaidClose = close;
  document.body.appendChild(back);
  makeWindowAccessible(back, box, title);
  fplDialogOpen = true;
  document.addEventListener('keydown', onEsc, true);

  const profile = fplProfileRead();
  // The departure already planned on the flight-plan panel (#667), whenever it is still ahead
  // -- even inside the filing lead, where the dialog's own lead warning says so. One that has
  // already passed cannot be filed: the usual default is proposed instead, and a line under the
  // field says why (it used to swap the time silently, which read as "the ETD was ignored").
  const when = fplDefaultWhen();
  const planned = typeof etdRead === 'function' ? etdRead() : null;
  const plannedAt = planned && typeof etdInstant === 'function' ? etdInstant(planned) : null;
  const etdAhead = !!(plannedAt && plannedAt.getTime() > Date.now());
  // Opened with "Open anyway" on a departure the app believes has passed: that time, as set.
  const useEtd = !!(plannedAt && (etdAhead || dialogOpts.forcePast));
  // Sending a time the app believes has passed: allowed once the pilot says so, either from the
  // question that opened this dialog or from the checkbox under the refusal.
  let allowPast = !!dialogOpts.forcePast;
  const etdPassed = !!(plannedAt && !useEtd);
  const state1 = useEtd ? { date: planned.date, time: planned.time } : { date: when.date, time: when.time };

  const row = (labelText, el) => {
    const wrap = document.createElement('label');
    wrap.className = 'fpl-row';
    const span = document.createElement('span');
    span.textContent = labelText;
    wrap.append(span, el);
    return wrap;
  };
  const input = (value, type, attrs) => {
    const el = document.createElement('input');
    el.type = type || 'text';
    el.value = value == null ? '' : String(value);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  };

  // Human units in, ICAO codes out. A pilot does not think "E/0400" or "P/002",
  // and wake/equipment/transponder are the same on every flight they ever file --
  // so the derived facts read as sentences, the per-flight choices are pickers in
  // real units, and the raw ICAO fields sit under Advanced with working defaults.
  const ENDURANCE_CHOICES = [];
  for (let m = 30; m <= 480; m += 30) ENDURANCE_CHOICES.push(m);
  const hhmmFromMinutes = m => fplPad(Math.floor(m / 60), 2) + fplPad(m % 60, 2);
  function enduranceLabel(mins) {
    const h = Math.floor(mins / 60), m = mins % 60;
    if (!h) return S.fplMinutes ? S.fplMinutes(m) : m + ' min';
    if (!m) return S.fplHours ? S.fplHours(h) : h + ' h';
    return (S.fplHoursMins ? S.fplHoursMins(h, m) : h + ' h ' + m + ' min');
  }
  function personsLabel(n) {
    return n === 1 ? (S.fplPilotOnly || 'pilot only')
      : (S.fplPilotPlus ? S.fplPilotPlus(n - 1) : 'pilot + ' + (n - 1));
  }
  // "Fill in the aircraft and pilot details" says nothing about WHICH is blank. This
  // names them, in the UI language, and outlines the boxes so the eye lands on them.
  function fplFieldLabel(key) {
    const map = {
      reg: S.fplReg, type: S.fplType, wake: S.fplWake, equip: S.fplEquip, surv: S.fplSurv,
      pic: S.fplPic, license: S.fplLicense, cell: S.fplCell, endurance: S.fplEndurance,
      persons: S.fplPersons, replyTo: S.fplReplyTo,
    };
    return map[key] || key;
  }
  // 'code' | 'code:field' | { code, names } -> { key, field, names }. One shape, so a
  // message that needs a list can never be handed one that has none.
  function fplErrEntry(entry) {
    if (entry && typeof entry === 'object') {
      return { key: String(entry.code || ''), field: String(entry.field || ''),
        names: Array.isArray(entry.names) ? entry.names : [] };
    }
    const [key, field] = String(entry).split(':');
    return { key: key || '', field: field || '', names: [] };
  }
  function showFieldErrors(errBox, errs, elsByKey) {
    errBox.textContent = '';
    for (const el of Object.values(elsByKey || {})) {
      if (el && el.classList) el.classList.remove('fpl-input-missing');
    }
    const missing = [];
    const others = [];
    for (const entry of errs) {
      // Every entry is normalised to one shape here, so no renderer has to ask what it was
      // given. Producers may push 'code', 'code:field', or { code, names } -- a list travels
      // as data, never as text inside the code, where a ':' would truncate it and every
      // language table would have to know how it was joined.
      const { key, field, names } = fplErrEntry(entry);
      if (!key) continue;               // nothing to say; never render a bare marker
      if (key === 'errFplProfile' && field) missing.push(field);
      else if (key === 'errFplAtcApprovalLeg') {
        const li = document.createElement('div');
        fplSetBidiText(li, '⚠ ' + (S.errFplAtcApprovalLeg && names.length
          ? S.errFplAtcApprovalLeg(names)
          : (S.errFplAtcApprovalLegPlain || 'A leg of this route may only be flown when '
            + 'control clears it in real time, so it cannot be filed as a planned route.')));
        errBox.appendChild(li);
      }
      else if (key === 'errFplMidAirfield') {
        const li = document.createElement('div');
        fplSetBidiText(li, '⚠ ' + (S.errFplMidAirfield && names.length
          ? S.errFplMidAirfield(names)
          : (S.errFplMidAirfieldPlain || 'This route lands at an airfield on the way, '
            + 'so it is not a single flight plan.')));
        errBox.appendChild(li);
      } else if (!others.includes(key)) others.push(key);
      // The email has its own error codes, but it is a field like any other: mark it.
      if (key === 'errFplReplyToRequired' || key === 'errFplReplyToInvalid') {
        const el = elsByKey && elsByKey.replyTo;
        if (el && el.classList) el.classList.add('fpl-input-missing');
        if (el && el.focus) el.focus();
      }
      // ...and so is the filing address, which sits inside the collapsed Advanced section:
      // mark it, open the section, and focus it, or the refusal names a box nobody can see.
      if (key === 'errFplBadAddress') {
        const el = elsByKey && elsByKey.aisEmail;
        if (el && el.classList) el.classList.add('fpl-input-missing');
        const det = el && el.closest && el.closest('details');
        if (det) det.open = true;
        if (el && el.focus) el.focus();
      }
    }
    if (missing.length) {
      const li = document.createElement('div');
      const names = missing.map(fplFieldLabel).join(', ');
      fplSetBidiText(li, '⚠ ' + (S.errFplProfileList ? S.errFplProfileList(names)
        : fplErrText('errFplProfile') + ' ' + names));
      errBox.appendChild(li);
      for (const f of missing) {
        const el = elsByKey && elsByKey[f];
        if (el && el.classList) el.classList.add('fpl-input-missing');
      }
    }
    for (const code of others) {
      const li = document.createElement('div');
      fplSetBidiText(li, '⚠ ' + fplErrText(code));
      errBox.appendChild(li);
    }
    const first = missing[0] && elsByKey && elsByKey[missing[0]];
    if (first && first.focus) first.focus();
  }
  function renderDetails() {
    body.textContent = '';
    // Which artifact are we producing? That governs everything below it -- the
    // address, whether there is a submit button at all -- so it leads. Default is
    // the ICAO message, which is what a routes flight files.
    const kind = document.createElement('select');
    kind.id = 'fpl-kind';
    for (const [val, label, tip] of [
      ['routes', S.fplKindRoutes, S.fplKindRoutesTip],
      ['crosscountry', S.fplKindCross, S.fplKindCrossTip],
    ]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = fplIsolate(label || val);
      if (tip) o.title = fplIsolate(tip);
      kind.appendChild(o);
    }
    // Every waypoint a published point (airfield or reporting point) means this is a
    // flight along the published infrastructure -- א'-11 §2.ח -- so the cross-country
    // option does not apply and is not selectable.
    const allPublished = (state.waypoints || []).length > 1 &&
      (state.waypoints || []).every(w => {
        const code = String((w && w.name) || '').trim().toUpperCase();
        if (!code) return false;
        if (typeof airfieldByIcao === 'function' && airfieldByIcao(code)) return true;
        return typeof findNavWpToken === 'function' && !!findNavWpToken(code);
      });
    const crossOpt = kind.querySelector('option[value="crosscountry"]');
    const routesOpt = kind.querySelector('option[value="routes"]');
    const offNetwork = (state.waypoints || []).length > 1 && !allPublished;
    if (allPublished && crossOpt) {
      crossOpt.disabled = true;
      crossOpt.title = fplIsolate(S.fplKindCrossNa || '');
    }
    // ...and a point outside the published set rules out the ICAO message: that plan
    // says the flight is along the published infrastructure, and it is not.
    if (offNetwork && routesOpt) {
      routesOpt.disabled = true;
      routesOpt.title = fplIsolate(S.fplKindRoutesNa || '');
    }
    kind.value = offNetwork ? 'crosscountry'
      : (allPublished ? 'routes' : (profile.kind === 'crosscountry' ? 'crosscountry' : 'routes'));
    const kindNoteText = offNetwork ? S.fplKindRoutesNa
      : (allPublished ? S.fplKindCrossNa
        : (kind.value === 'crosscountry' ? S.fplKindCrossTip : S.fplKindRoutesTip));
    if (kindNoteText) {
      const kindNote = document.createElement('div');
      kindNote.className = 'fpl-hint';
      kindNote.id = 'fpl-kind-note';
      fplSetBidiText(kindNote, kindNoteText);
      body.appendChild(kindNote);
      // Keep the explanation in step with the choice.
      if (!offNetwork && !allPublished) {
        kind.addEventListener('change', () => fplSetBidiText(kindNote,
          kind.value === 'crosscountry' ? (S.fplKindCrossTip || '') : (S.fplKindRoutesTip || '')));
      }
    }
    const kindRow = row(S.fplKind || 'Flight type', kind);
    kindRow.classList.add('fpl-row-major', 'fpl-row-stacked');
    body.appendChild(kindRow);

    // Departure: just the two fields. A "Change" link here only hid them behind a
    // click. The UTC the message will actually carry is shown beside the time, since
    // that is the one thing a pilot cannot work out at a glance.
    const dateEl = input(state1.date, 'date');
    // Quarter hours, as the proposed default already is (quarterTimePicker).
    const timePicker = quarterTimePicker('fpl-time', state1.time,
      { label: S.fplTime || 'Departure (local)' });
    const timeEl = timePicker.input;
    dateEl.id = 'fpl-date';
    // Today and forward only, as in the flight plan's departure date. A date already set
    // earlier (the plan's departure, opened with "Open anyway") stays as it came; only a new
    // choice is held to the floor.
    const fplDateFloor = () => {
      const n = new Date();
      const p = v => String(v).padStart(2, '0');
      dateEl.min = n.getFullYear() + '-' + p(n.getMonth() + 1) + '-' + p(n.getDate());
      return dateEl.min;
    };
    fplDateFloor();
    dateEl.addEventListener('focus', fplDateFloor);
    dateEl.addEventListener('pointerdown', fplDateFloor);
    dateEl.addEventListener('change', () => {
      const floor = fplDateFloor();
      if (dateEl.value && dateEl.value < floor) dateEl.value = floor;
    });
    const utcHint = document.createElement('span');
    utcHint.className = 'fpl-inline-hint';
    utcHint.id = 'fpl-utc-hint';
    const timeBox = document.createElement('span');
    timeBox.className = 'fpl-time-box';
    timeBox.append(timePicker.el, utcHint);
    // Said as the time is chosen, under the field, not only when Continue refuses it.
    const pastNote = document.createElement('div');
    pastNote.className = 'fpl-hint fpl-time-past';
    pastNote.id = 'fpl-time-past';
    pastNote.setAttribute('role', 'status');
    pastNote.hidden = true;
    const syncWhen = () => {
      state1.date = dateEl.value;
      state1.time = timeEl.value;
      const utc = fplUtcFromLocal(state1.date, state1.time);
      utcHint.textContent = utc ? utc.eobt + 'Z' : '';
      // Quiet once the pilot has chosen to send it anyway ("Open anyway").
      const past = !!(utc && fplLeadMinutes(utc.when) < 0) && !dialogOpts.forcePast;
      pastNote.hidden = !past;
      pastNote.textContent = past ? fplErrText('errFplPast') : '';
      timeBox.classList.toggle('fpl-input-missing', past);
      const ids = (timeBox.getAttribute('aria-describedby') || '').split(' ').filter(x => x && x !== pastNote.id);
      if (past) ids.push(pastNote.id);
      if (ids.length) timeBox.setAttribute('aria-describedby', ids.join(' ')); else timeBox.removeAttribute('aria-describedby');
    };
    // A departure the pilot types here is the plan's departure too: the flight-plan panel's
    // ETAs and last-landing check follow it.
    const typedWhen = () => {
      if (passedNote) { passedNote.remove(); passedNote = null; timeBox.removeAttribute('aria-describedby'); }
      syncWhen();
      if (utcHint.textContent && typeof etdWrite === 'function') {
        etdWrite(state1.date, state1.time);
        if (typeof refreshFlightPlan === 'function') refreshFlightPlan();
      }
    };
    dateEl.onchange = typedWhen;
    timeEl.onchange = typedWhen;
    // The time and the lines about it share the field column, so a note sits under the field
    // it explains, not under the labels.
    const timeCol = document.createElement('div');
    timeCol.className = 'fpl-time-col';
    timeCol.append(timeBox, pastNote);
    body.append(row(S.fplDate || 'Date', dateEl), row(S.fplTime || 'Departure (local)', timeCol));
    // From the flight plan: shown, dimmed, not editable here -- it is changed in the plan's
    // departure, so what is filed and what the plan's ETAs count from are one time. (Opened with
    // no planned departure -- not from the plan's button -- the fields stay editable.)
    if (useEtd) {
      dateEl.disabled = true;
      timePicker.el.querySelectorAll('select').forEach(sel => { sel.disabled = true; });
      timeBox.classList.add('fpl-from-plan');
      const fromPlan = document.createElement('div');
      fromPlan.className = 'fpl-hint fpl-etd-from-plan';
      fromPlan.id = 'fpl-etd-from-plan';
      fromPlan.textContent = (S.fplEtdFromPlan || 'From the flight plan\u2019s departure (ETD) \u2014 change it there.')
        + (etdAhead ? '' : ' ' + (S.fplEtdForced || 'It has passed by this device\u2019s clock; it is sent as you asked.'));
      timeCol.appendChild(fromPlan);
      timeBox.setAttribute('aria-describedby', fromPlan.id);
      dateEl.setAttribute('aria-describedby', fromPlan.id);
    }
    // Under the field it is about, as information rather than an error, read with the field
    // (aria-describedby), and gone once a time is chosen here.
    let passedNote = null;
    if (etdPassed) {
      const d = new Date();
      const todayIso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
        String(d.getDate()).padStart(2, '0');
      // Today's departure by its time alone; another day's with the day (13/10 09:00).
      const was = planned.date === todayIso ? planned.time
        : planned.date.split('-').reverse().slice(0, 2).join('/') + ' ' + planned.time;
      passedNote = document.createElement('div');
      passedNote.className = 'fpl-hint fpl-etd-passed';
      passedNote.id = 'fpl-etd-passed';
      fplSetBidiText(passedNote, S.fplEtdPassed ? S.fplEtdPassed(was, state1.time)
        : 'The planned departure (' + was + ') has passed \u2014 proposed ' + state1.time + '.');
      pastNote.after(passedNote);
      timeBox.setAttribute('aria-describedby', passedNote.id);
    }
    syncWhen();

    // Call sign: the one field that changes most, so it leads and it is big.
    // "4X-" is fixed for every Israeli registration, so it is printed beside the
    // field instead of being something to type (or to forget).
    // One of the pilot's own aircraft IS its call sign (Flight plan -> Aircraft): filed as it is,
    // read-only here like its type. With a listed type in use, typed here as before.
    const ownAc = typeof activeAircraftProfile === 'function' ? activeAircraftProfile() : null;
    const reg = input(ownAc ? ownAc.name : profile.reg.replace(/^4X-?/i, ''), 'text',
      { maxlength: '4', placeholder: 'HLH', autocapitalize: 'characters', 'aria-label': S.fplReg || 'Call sign' });
    reg.id = 'fpl-reg';
    latinCallSignInput(reg);
    reg.className = 'fpl-reg-input' + (ownAc ? ' fpl-readonly' : '');
    if (ownAc) {
      reg.readOnly = true;
      reg.title = S.fplRegFromPlan || 'From the flight plan\u2019s Aircraft';
      reg.setAttribute('aria-describedby', 'fpl-type-hint');
    }
    const regBox = document.createElement('span');
    regBox.className = 'fpl-reg-box';
    const regPrefix = document.createElement('span');
    regPrefix.className = 'fpl-reg-prefix';
    regPrefix.textContent = '4X-';
    regBox.append(regPrefix, reg);
    const regRow = row(S.fplReg || 'Call sign', regBox);
    regRow.classList.add('fpl-row-major');
    body.appendChild(regRow);

    // Aircraft type: ONE row. The dropdown covers the common designators; picking
    // "Other…" turns that same row into a text box for any other ICAO code, rather than
    // adding a second field asking for what the dropdown already asked for.
    // The type filed is the flight plan's aircraft, read-only here: one place to choose the
    // aircraft, and a filed type that cannot disagree with the figures the plan was worked out
    // with. Changed in the flight plan's Aircraft row (a listed type, or one of the pilot's own).
    const prof = typeof activeAircraftProfile === 'function' ? activeAircraftProfile() : null;
    const filedType = String((aircraft && aircraft.type) || profile.type || '').toUpperCase();
    const type = input(filedType, 'text',
      { maxlength: '4', readonly: 'readonly', 'aria-label': S.fplType || 'Aircraft type',
        'aria-describedby': 'fpl-type-hint' });
    type.id = 'fpl-type';
    type.readOnly = true;
    type.className = (type.className ? type.className + ' ' : '') + 'fpl-readonly';
    const typeHint = document.createElement('span');
    typeHint.id = 'fpl-type-hint';
    typeHint.className = 'fpl-type-hint';
    // Not fplIsolate: it isolates Latin runs one by one and split a name like 4X-CRW in two;
    // the Hebrew string isolates the whole name itself.
    typeHint.textContent = typeof S.fplTypeFromPlan === 'function'
      ? S.fplTypeFromPlan(prof ? prof.name : '') : 'From the flight plan\u2019s Aircraft';
    const typeBox = document.createElement('span');
    typeBox.className = 'fpl-type-box';
    typeBox.append(type, typeHint);
    body.appendChild(row(S.fplType || 'Aircraft type', typeBox));

    // Cruise speed for field 15. Pre-filled with the route's OWN speed (the first leg's,
    // same number buildIcaoFpl uses by default) so an untouched field changes nothing --
    // this is an override, not a second place to answer a question the route already
    // answered. Read fresh at each Build click, so it always starts from the CURRENT route
    // unless the pilot has typed something else in the meantime.
    //
    // Deliberately NOT persisted like reg/pic/license: those have no natural default and
    // exist to be remembered device-wide. This one does have a default, derived from
    // whatever route is open, so carrying an old override into an unrelated future route
    // would silently misstate that flight's declared speed. It only lives for this filing.
    const naturalSpeedKt = Math.round(Number((state.legs[0] || {}).flightSpeed) || 0);
    const speedOverride = input(naturalSpeedKt > 0 ? String(naturalSpeedKt) : '', 'number',
      { min: '1', max: '999', step: '1', placeholder: String(naturalSpeedKt || ''),
        'aria-label': S.fplSpeed || 'Speed (kt)' });
    speedOverride.id = 'fpl-speed';
    body.appendChild(row(S.fplSpeed || 'Speed (kt)', speedOverride));

    // Endurance in hours, not "0400".
    const endurance = document.createElement('select');
    endurance.id = 'fpl-endurance';
    for (const mins of ENDURANCE_CHOICES) {
      const o = document.createElement('option');
      o.value = hhmmFromMinutes(mins);
      o.textContent = enduranceLabel(mins);
      endurance.appendChild(o);
    }
    // Five hours is the usual tankful, and the default; the pilot's own choice wins once made.
    // Never more than the aircraft's tanks hold, though: usable fuel less taxi, at its burn, rounded
    // DOWN to the half hour the list offers. A C152 or a microlight files what it can fly. It used to
    // be the tanks' figure itself, which filed a C172 at 6 h (asked: the default is 5).
    const acEndurance = () => {
      const fiveH = 5 * 60;
      const u = aircraft && Number(aircraft.usableGal), g = aircraft && Number(aircraft.gph);
      if (!(u > 0 && g > 0)) return null;
      const tanks = Math.floor(((u - (Number(aircraft.taxiGal) || 0)) / g) * 60 / 30) * 30;
      const m = Math.max(30, Math.min(fiveH, tanks));
      return hhmmFromMinutes(m);
    };
    endurance.value = /^[0-9]{4}$/.test(profile.endurance) ? profile.endurance : (acEndurance() || FPL_DEFAULT_ENDURANCE);
    if (!endurance.value || endurance.selectedIndex < 0) endurance.value = FPL_DEFAULT_ENDURANCE;
    body.appendChild(row(S.fplEndurance || 'Fuel endurance', endurance));

    // Persons as "pilot + n", which is how anyone actually counts them.
    const persons = document.createElement('select');
    persons.id = 'fpl-persons';
    for (let n = 1; n <= 10; n++) {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = personsLabel(n);
      persons.appendChild(o);
    }
    persons.value = String(Math.min(10, Math.max(1, parseInt(profile.persons, 10) || 1)));
    body.appendChild(row(S.fplPersons || 'Persons on board', persons));

    // Pilot details, shown. They persist, so this is a once-per-device chore.
    const pic = input(profile.pic, 'text');
    // A licence number is digits, like the mobile below it: 'tel' brings up the phone keypad
    // instead of a full keyboard, and does it without type="number"'s spinner arrows or its
    // habit of eating a leading zero.
    const license = input(profile.license, 'tel', { inputmode: 'numeric' });
    const cell = input(profile.cell, 'tel');
    pic.id = 'fpl-pic';
    license.id = 'fpl-license';
    cell.id = 'fpl-cell';
    pic.setAttribute('lang', 'en');
    pic.setAttribute('placeholder', 'ISRAEL ISRAELI');
    // The pilot's own address, required and in the open: the approval comes back by
    // mail, and on a machine whose account is not theirs it would otherwise land in the
    // owner's inbox. It rides along as cc on the message.
    const replyTo = input(profile.replyTo, 'email', { placeholder: 'you@example.com' });
    replyTo.id = 'fpl-reply-to';
    const replyRow = row(S.fplReplyTo || 'Your email', replyTo);
    replyRow.title = fplIsolate(S.fplReplyToTip || '');
    replyTo.title = replyRow.title;
    body.append(
      row(S.fplPic || 'Pilot in command', pic),
      row(S.fplLicense || 'License', license));
    // Right under the fields it describes -- after the email row it read as being
    // about the address.
    const latinHint = document.createElement('div');
    latinHint.className = 'fpl-hint';
    fplSetBidiText(latinHint, S.fplLatinHint || '');
    body.append(latinHint, row(S.fplCell || 'Mobile', cell), replyRow);

    // A U-turn sortie is two NavAid routes: the drawn outbound, and a saved return. They
    // stay separate so each keeps its own nav log and exports; picking one here joins them
    // for field 15 only. Blank = today's behaviour, byte for byte.
    const retSel = document.createElement('select');
    retSel.className = 'fpl-field';
    retSel.id = 'fpl-return-route';
    const retNone = document.createElement('option');
    retNone.value = '';
    retNone.textContent = S.fplReturnNone || '— none (one-way plan) —';
    retSel.appendChild(retNone);
    for (const e of (typeof loadRouteLibrary === 'function' ? loadRouteLibrary() : [])) {
      if (!e || e.deleted || !e.data) continue;
      // Only routes that can actually BE the return: one that starts where this route ends.
      // Anything else is refused at Continue with errFplJoinGap, so listing it is offering
      // a choice that cannot work -- better to answer the question before it is asked.
      const rw = e.data.waypoints || [];
      const here = state.waypoints || [];
      const last = here[here.length - 1];
      if (rw.length < 2 || !last || !fplSameJoinPoint(rw[0], last)) continue;
      // ...and not the route being filed. A LOOP starts where it ends, so it passes the
      // test above and would fly the whole sortie twice.
      //
      // Identity is the WAYPOINTS, not the tracked library id: currentRouteLibraryId is set
      // by saving and is not cleared when the route is replaced, so after saving a return
      // and then building the outbound it still points at the return -- and using it hid a
      // perfectly valid candidate. It also misses the same route saved twice under two
      // names, which comparing waypoints catches.
      if (rw.length === here.length &&
          rw.every((w, i) => fplSameJoinPoint(w, here[i]))) continue;
      const opt = document.createElement('option');
      opt.value = e.id;
      // The name plus the route's own endpoints. Picking the wrong direction here files
      // the wrong route, and a name whose arrow sits between a Hebrew name and a Latin
      // code reorders under bidi -- so the endpoints are stated from the data, isolated,
      // and always first-to-last. (rw is the candidate's waypoints, from the filter above.)
      const endName = (w) => {
        const raw = (w && w.name) || '';
        return ((raw && typeof navName === 'function') ? navName(raw) : raw).toString().trim();
      };
      const from = endName(rw[0]), to = endName(rw[rw.length - 1]);
      const nm = (e.name || e.id);
      // Only spell the endpoints out when the NAME does not already carry them. An
      // auto-named route reads "מ־LLHZ אל צומת אשדוד" -- appending "(LLHZ → צומת אשדוד)"
      // said the same thing twice, and did it with the very arrow whose direction is
      // ambiguous in RTL. A renamed route ("morning nav ex") still gets the endpoints.
      // Raw codes count too: "בדיקה BAZRA DEROR" already names its endpoints.
      const rawOf = (w) => ((w && w.name) || '').toString().trim();
      const hasEnd = (w, disp) => {
        const r = rawOf(w);
        return !!((r && nm.includes(r)) || (disp && nm.includes(disp)));
      };
      const named = from && to && hasEnd(rw[0], from) && hasEnd(rw[rw.length - 1], to);
      const label = (from && to && !named) ? (nm + '  (' + from + ' \u2192 ' + to + ')') : nm;
      // Strip any isolates the name already carries before adding our own: an auto-named
      // route arrives pre-isolated, and wrapping it again nested them ("מ־⁨⁨LLHZ⁩⁩").
      const bare = label.replace(/[\u2068\u2069]/g, '');
      opt.textContent = (typeof fplIsolate === 'function') ? fplIsolate(bare) : bare;
      retSel.appendChild(opt);
    }
    // A route that ENDS at a field cannot take a return: joining another route there is a
    // landing, and a landing means a separate plan per leg (AIP א'-11; the filing desk says
    // the same). Offering the picker would invite a plan that gets rejected, so it is
    // disabled with the reason rather than left to fail at Continue.
    const endsAtField = (() => {
      const wps = state.waypoints || [];
      const last = wps[wps.length - 1];
      return !!(last && typeof fplAerodrome === 'function' && fplAerodrome(last));
    })();
    if (endsAtField) {
      retSel.disabled = true;
      retSel.value = '';
    }
    const retRow = row(S.fplReturnRoute || 'Return route', retSel);
    if (endsAtField) retRow.classList.add('fpl-row-disabled');
    retRow.title = fplIsolate(S.fplReturnRouteTip ||
      'For an out-and-back: the saved route flown home. It must start where this route ends.');
    // Fill in the published points between the drawn ones. On by default because that is
    // what the AIP's annex א' sample shows, and reviewable because a routes plan may also be
    // filed by phone (§3.ב.1), where nobody recites seventeen codes.
    const expandCb = document.createElement('input');
    expandCb.type = 'checkbox';
    expandCb.id = 'fpl-expand-points';
    expandCb.checked = true;
    const expandLbl = document.createElement('label');
    expandLbl.className = 'fpl-check';
    expandLbl.htmlFor = expandCb.id;
    expandLbl.append(expandCb, document.createTextNode(' ' +
      (S.fplExpandPoints || 'Name every reporting point on the way')));

    // What the two routes add up to, shown before filing rather than after.
    const retPreview = document.createElement('div');
    retPreview.className = 'fpl-hint fpl-return-preview';
    retPreview.id = 'fpl-return-preview';
    retPreview.hidden = true;
    const returnRouteData = () => {
      if (!retSel.value || typeof loadRouteLibrary !== 'function') return null;
      const e = loadRouteLibrary().find(x => x && x.id === retSel.value && !x.deleted);
      return (e && e.data) || null;
    };
    // The preview runs the SAME expansion the plan will, so what is shown is what is filed.
    const refreshPreview = async () => {
      const d = returnRouteData();
      let seq = (state.waypoints || []).slice();
      if (d) seq = seq.concat((d.waypoints || []).slice(1));
      seq = seq.filter(w => !isBend(w));
      if (!d && !expandCb.checked) { retPreview.hidden = true; return; }
      let note = '';
      if (expandCb.checked) {
        const graph = await fplLoadRouteGraph();
        if (graph) {
          const when = (state1.date && state1.time) ? new Date(state1.date + 'T' + state1.time) : null;
          const ex = fplExpandRoute(graph, seq,
            { when: (when && !isNaN(when.getTime())) ? when : null });
          seq = ex.points;
          if (ex.unresolved.length) {
            note = '  ' + (S.fplExpandGapShort || '(no published chain for: ') +
              ex.unresolved.map(p => p[0] + '\u2192' + p[1]).join(', ') + ')';
          }
        }
      }
      const names = seq.map(w =>
        (typeof fplRoutePoint === 'function' && fplRoutePoint(w)) || (w && w.name) || '?');
      retPreview.hidden = false;
      fplSetBidiText(retPreview, names.join(' ') + note);
    };
    retSel.onchange = refreshPreview;
    expandCb.onchange = refreshPreview;
    // The open chain depends on the DEPARTURE TIME (weekday gates, weekend corridors), so
    // changing it must re-run the preview -- "what is shown is what is filed" is the whole
    // point of the preview, and it went stale the moment the pilot moved the clock.
    // addEventListener: syncWhen already owns .onchange on both inputs.
    dateEl.addEventListener('change', refreshPreview);
    timeEl.addEventListener('change', refreshPreview);
    setTimeout(refreshPreview, 0);          // show the drawn route expanded straight away
    // Only offer the return picker when there is something to pick. The loop above lists
    // only saved routes that START where this one ENDS -- on most plans that is nothing, and
    // a dropdown whose sole entry is "none" is a question with no answers. Hidden rather
    // than disabled: unlike the leg-direction picker, whose absence would be puzzling on a
    // route that simply has no turn, this one is a niche joining tool and its row is pure
    // noise when empty.
    // See featureFplReturnJoin in core.js for why this is off by default: an out-and-back is
    // one route now, and such a route ends at its departure field, where this picker
    // disables itself regardless. Forcing the value clear means the join cannot apply while
    // the row is not on screen -- a hidden control must not still be deciding anything.
    const returnJoinOffered = (typeof tune !== 'function' || tune('featureFplReturnJoin') === true);
    if (!returnJoinOffered) retSel.value = '';
    const hasReturnChoices = returnJoinOffered && retSel.options.length > 1;
    if (hasReturnChoices) body.append(retRow, expandLbl, retPreview);
    if (endsAtField && returnJoinOffered) {
      const why = document.createElement('div');
      why.className = 'fpl-hint';
      fplSetBidiText(why, S.fplReturnAtFieldHint ||
        'This route lands at a field, so it is one plan on its own — a return from there is a separate plan.');
      body.append(why);
    }

    // Advanced: the ICAO letters and where the plan is filed. Right by default.
    const adv = document.createElement('details');
    adv.className = 'fpl-advanced';
    const sum = document.createElement('summary');
    sum.textContent = S.fplAdvanced || 'Advanced';
    adv.appendChild(sum);
    // Field 9/10 have FIXED vocabularies, so free text here only ever produces a plan the
    // AIS parser rejects. The controls offer what exists; the stored value stays the same
    // letter string, so nothing downstream changes.
    const wake = document.createElement('select');
    wake.className = 'fpl-field';
    wake.id = 'fpl-wake';
    for (const [v, label] of [['L', 'L'], ['M', 'M'], ['H', 'H'], ['J', 'J']]) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label + ' \u2014 ' + (S['fplWake_' + v] || v);
      wake.appendChild(o);
    }
    wake.value = /^[LMHJ]$/.test(String(profile.wake || '').toUpperCase())
      ? String(profile.wake).toUpperCase() : 'L';

    // A letter set, not one choice: field 10 carries several. Letters the pilot already has
    // that are not offered here are KEPT -- an equipment string is the pilot's declaration,
    // and a control that quietly dropped 'Y' or 'R' would file a different aircraft.
    const letterGroup = (id, current, options, exclusive) => {
      // A disclosure, not a wall of checkboxes: closed it reads like a field showing the
      // letters that will be filed, and it opens only when the pilot wants to change them.
      const wrap = document.createElement('details');
      wrap.className = 'fpl-letters';
      wrap.id = id;
      const sum = document.createElement('summary');
      sum.className = 'fpl-letters-sum';
      wrap.appendChild(sum);
      const have = new Set(String(current || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
      const known = new Set(options.map(o => o[0]));
      const extra = [...have].filter(c => !known.has(c));
      const boxes = [];
      for (const [letter, label] of options) {
        const lab = document.createElement('label');
        lab.className = 'fpl-check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = letter;
        cb.checked = have.has(letter);
        cb.onchange = () => {
          // "None" cannot be combined with equipment that exists.
          if (exclusive && cb.value === exclusive && cb.checked) {
            for (const b of boxes) if (b !== cb) b.checked = false;
          } else if (exclusive && cb.checked) {
            const none = boxes.find(b => b.value === exclusive);
            if (none) none.checked = false;
          }
          refresh();
        };
        boxes.push(cb);
        lab.append(cb, document.createTextNode(' ' + letter + ' \u2014 ' + label));
        wrap.appendChild(lab);
      }
      wrap.__value = () => {
        const picked = boxes.filter(b => b.checked).map(b => b.value);
        return [...new Set(picked.concat(extra))].sort().join('');
      };
      const labelOf = new Map(options);
      const refresh = () => {
        const v = wrap.__value();
        // The letters, then what they mean -- the value is what gets filed, so it leads.
        const names = [...v].map(c => labelOf.get(c)).filter(Boolean);
        sum.textContent = v ? (v + (names.length ? '  \u2014 ' + names.join(', ') : ''))
                            : (S.fplLettersNone || 'nothing selected');
      };
      // Restoring a default is a change to what THIS control offers, so it only touches
      // the boxes. `extra` (letters the pilot carries that this control does not list)
      // is deliberately untouched -- it is kept by __value on every other path too, and
      // silently dropping it here would file a different aircraft.
      wrap.__reset = (letters) => {
        const want = new Set(String(letters || '').toUpperCase());
        for (const b of boxes) b.checked = want.has(b.value);
        refresh();
      };
      refresh();
      if (extra.length) {
        const note = document.createElement('div');
        note.className = 'fpl-hint';
        note.textContent = (S.fplLettersKept || 'Also filed, from your profile:') + ' ' + extra.join('');
        wrap.appendChild(note);
      }
      return wrap;
    };

    // A letter set needs the full width; the narrow value column a text input sits in wraps
    // every label onto its own line.
    const rowWide = (label, el) => {
      const r = row(label, el);
      r.classList.add('fpl-row-letters');
      return r;
    };
    const equip = letterGroup('fpl-equip', profile.equip || 'S', [
      ['S', S.fplEquipS || 'standard (VHF, VOR, ILS)'],
      ['G', S.fplEquipG || 'GNSS'],
      ['D', S.fplEquipD || 'DME'],
      ['F', S.fplEquipF || 'ADF'],
      ['O', S.fplEquipO || 'VOR'],
      ['V', S.fplEquipV || 'VHF RTF'],
      ['Y', S.fplEquipY || '8.33 kHz radio'],
      ['R', S.fplEquipR || 'PBN approved'],
      ['N', S.fplEquipN || 'none'],
    ], 'N');
    const surv = letterGroup('fpl-surv', profile.surv || 'C', [
      ['A', S.fplSurvA || 'transponder Mode A'],
      ['C', S.fplSurvC || 'Mode A and C'],
      ['S', S.fplSurvS || 'Mode S, altitude and ident'],
      ['E', S.fplSurvE || 'Mode S, altitude, ident and ADS-B'],
      ['L', S.fplSurvL || 'Mode S with ADS-B and ADS-C'],
      ['N', S.fplSurvN || 'none'],
    ], 'N');
    // The published address for this flight type IS the value, not a hint: it comes
    // from AIP א'-11 §3.ב, so it should be what gets used unless the pilot changes it.
    const aisEmail = input(profile.aisEmail || fplFileTo(kind.value), 'email');
    aisEmail.id = 'fpl-ais-email';

    kind.onchange = () => {
      // Follow the flight type while the field still holds a published address;
      // a hand-typed one is the pilot's and is left alone.
      if (!aisEmail.value.trim() || fplIsPublishedAddress(aisEmail.value)) {
        aisEmail.value = fplFileTo(kind.value);
      }
    };
    // Each of these has a default with no obvious "normal" value to type back from memory,
    // so each gets its own restore -- the same per-field ↻ the waypoint inspector uses. One
    // button for the whole section would be less capable, not simpler: resetting a
    // transponder letter would also throw away a deliberate equipment set like SG.
    //
    // The ↻ goes OUTSIDE the row: `row()` builds a <label>, and a button inside a label
    // gets the label's forwarded activation -- clicking ↻ would also open the select it
    // sits next to.
    const withReset = (rowEl, id, restore) => {
      const wrap = document.createElement('div');
      wrap.className = 'fpl-adv-row';
      // A letters row stacks internally -- its label is a block, the box sits under it --
      // so no alignment on this wrapper can put the ↻ beside the box: it would always land
      // level with the label, or float between the two. Lift the label out to its own line
      // here, leaving the box and the ↻ as the second line, so the ↻ sits with the control
      // it restores exactly as it does on a single-line row.
      if (rowEl.classList.contains('fpl-row-letters')) {
        wrap.classList.add('fpl-adv-row-tall');
        const span = rowEl.querySelector(':scope > span');
        if (span) {
          span.classList.add('fpl-adv-label');
          wrap.appendChild(span);
        }
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fpl-adv-reset';
      btn.id = id;
      btn.textContent = '↻';
      const tip = fplIsolate(S.fplAdvResetTip || 'Restore the default');
      btn.title = tip;
      btn.setAttribute('aria-label', tip);
      btn.onclick = restore;
      wrap.append(rowEl, btn);
      return wrap;
    };
    // These are single letters from an ICAO table; without a tooltip they mean nothing
    // to anyone who has not filed a plan by hand before.
    const advRows = [
      [row(S.fplWake || 'Wake category', wake), S.fplWakeTip,
        'fpl-wake-reset', () => { wake.value = FPL_ADV_DEFAULTS.wake; }],
      [rowWide(S.fplEquip || 'Equipment', equip), S.fplEquipTip,
        'fpl-equip-reset', () => equip.__reset(FPL_ADV_DEFAULTS.equip)],
      [rowWide(S.fplSurv || 'Transponder', surv), S.fplSurvTip,
        'fpl-surv-reset', () => surv.__reset(FPL_ADV_DEFAULTS.surv)],
      // Not a constant: the published address depends on the flight type chosen above,
      // so this restores whatever that type publishes rather than a fixed string.
      [row(S.fplAisEmail || 'File to', aisEmail), S.fplAisEmailTip,
        'fpl-ais-email-reset', () => { aisEmail.value = fplFileTo(kind.value); }],
    ];
    for (const [rowEl, tip, resetId, restore] of advRows) {
      if (tip) {
        // title attributes cannot carry markup, so the isolation goes in as Unicode.
        rowEl.title = fplIsolate(tip);
        const field = rowEl.querySelector('input, select');
        if (field) field.title = fplIsolate(tip);
      }
      adv.appendChild(withReset(rowEl, resetId, restore));
    }
    body.appendChild(adv);

    const fieldEls = { aisEmail, reg, type, wake, equip, surv, pic, license, cell, endurance,
      persons, replyTo };
    const errBox = document.createElement('div');
    errBox.className = 'fpl-errs';
    // Under the "already passed" refusal: a checkbox to send it anyway, for when the app's idea
    // of now is the thing that is wrong. Ticked, Continue goes ahead.
    function addPastOverride() {
      const lbl = document.createElement('label');
      lbl.className = 'fpl-past-override';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = 'fpl-allow-past';
      cb.checked = allowPast;
      cb.onchange = () => { allowPast = cb.checked; };
      const t = document.createElement('span');
      t.textContent = S.fplAllowPast || 'Send anyway \u2014 I have checked the time';
      lbl.append(cb, t);
      errBox.appendChild(lbl);
    }
    body.appendChild(errBox);

    const btns = document.createElement('div');
    btns.className = 'modal-btns';
    const next = document.createElement('button');
    next.type = 'button';
    next.id = 'fpl-next';
    next.className = 'fpl-primary';
    next.textContent = S.fplNext || 'Continue';
    next.onclick = async () => {
      Object.assign(profile, {
        reg: reg.value.trim(), type: type.value.trim(), wake: wake.value.trim(),
        equip: equip.__value(), surv: surv.__value(), pic: pic.value.trim(),
        license: license.value.trim(), cell: cell.value.trim(), endurance: endurance.value,
        replyTo: replyTo.value.trim(),
        persons: persons.value, kind: kind.value, aisEmail: aisEmail.value.trim(),
      });
      fplProfileWrite(profile);
      if (kind.value === 'crosscountry') {
        // Same required details as the ICAO plan, checked the same way, before the form
        // is drawn -- the form is the printable output, not a second place to type.
        // The SAME list the ICAO plan requires -- not a subset. The form has no boxes for
        // the wake/equipment/transponder letters, but they are part of the aircraft's
        // details either way and they always carry a default, so there is no case where
        // one plan accepts what the other rejects.
        const errsXc = fplMissingProfileFields(profile).map(f => 'errFplProfile:' + f);
        // The email is required here too: the form is mailed to the FPL desk, and the
        // sheet offers to open that mail with the pilot copied in.
        const replyXc = String(profile.replyTo || '').trim();
        if (!replyXc) errsXc.push('errFplReplyToRequired');
        else if (!FPL_EMAIL_RE.test(replyXc)) errsXc.push('errFplReplyToInvalid');
        // ...and the same refusal of a filing address that is not an address, since this
        // path honours the override too.
        if (fplBadFilingOverride(profile)) errsXc.push('errFplBadAddress');
        // ...the same date/time check, since the sheet prints both...
        const utcXc = fplUtcFromLocal(state1.date, state1.time);
        if (!utcXc) errsXc.push('errFplEobt');
        else if (fplLeadMinutes(utcXc.when) < 0 && !allowPast) errsXc.push('errFplPast');
        // ...and the same field-to-field rule: a field in the middle is two plans.
        const midXc = fplMidRouteAirfields();
        if (midXc.length) errsXc.push({ code: 'errFplMidAirfield', names: midXc.slice() });
        if (errsXc.length) {
          showFieldErrors(errBox, errsXc, fieldEls);
          if (errsXc.includes('errFplPast')) addPastOverride();
          return;
        }
        showFplXcForm({ dateLocal: state1.date, timeLocal: state1.time });
        return;
      }
      // A departure that has already gone cannot be filed -- "now" or later can (inside the
      // hour it is the lead warning's case: an update phoned or sent late). Checked here, where
      // "now" is the pilot's clock, not in buildIcaoFpl, which only writes the message.
      const utcNow = fplUtcFromLocal(state1.date, state1.time);
      if (utcNow && fplLeadMinutes(utcNow.when) < 0 && !allowPast) {
        showFieldErrors(errBox, ['errFplPast'], fieldEls);
        addPastOverride();
        return;
      }
      const retData = returnRouteData();
      // Whatever is in the Speed box right now -- untouched, it's the route's own speed
      // (see the field's own comment), so passing it through unconditionally changes
      // nothing unless the pilot actually edited it.
      const speedOverrideKt = Number(speedOverride.value);
      const res = buildIcaoFpl(profile, { dateLocal: state1.date, timeLocal: state1.time,
        returnRouteData: retData, speedOverrideKt,
        routeGraph: expandCb.checked ? await fplLoadRouteGraph() : null });
      if (res.errs) {
        showFieldErrors(errBox, res.errs, fieldEls);
        return;
      }
      renderReview(res, retData);
    };
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'modal-cancel';
    cancel.textContent = S.cancel || 'Cancel';
    cancel.onclick = close;
    btns.append(cancel, next);
    body.appendChild(btns);
  }

  // `retData` is the selected return route's serialized data (or null): renderReview is a
  // sibling of the form function, so the picker's closure is not in scope here, and the
  // landing acknowledgement has to be told where the flight actually ends.
  function renderReview(res, retData) {
    const profileForSubject = profile;
    body.textContent = '';
    const head = document.createElement('div');
    head.className = 'fpl-step';
    head.textContent = S.fplStepReview || 'Review and file';
    body.appendChild(head);

    const from = document.createElement('div');
    from.className = 'fpl-derived';
    // res.speedKt is what actually landed in field 15 -- the route's own speed unless the
    // dialog's Speed box overrode it. Reading it off res, not state.legs[0], is what makes
    // the review reflect an override instead of silently showing the un-overridden number.
    for (const line of [
      (S.fplSpeedRow ? S.fplSpeedRow(res.speedKt) : ''),
      (S.fplEetRow ? S.fplEetRow(res.eet, enduranceLabel(res.eetMinutes || 0)) : ''),
      (S.fplUtcRow ? S.fplUtcRow(res.dof, res.eobtUtc) : ''),
    ]) {
      if (!line) continue;
      const d = document.createElement('div');
      fplSetBidiText(d, line);
      from.appendChild(d);
    }
    body.appendChild(from);

    for (const code of res.warns || []) {
      const w = document.createElement('div');
      w.className = 'fpl-warn';
      fplSetBidiText(w, '⚠ ' + fplErrText(code));
      body.appendChild(w);
    }

    const pre = document.createElement('pre');
    pre.className = 'fpl-text';
    pre.id = 'fpl-text';
    pre.textContent = res.text;
    body.appendChild(pre);

    // Both acknowledgements, as the official filing page requires, and for the same
    // reason: NavAid is a planning aid, not a briefing. Only shown when something is
    // actually being filed -- opening the authority's form files nothing, and the form
    // carries its own signature line.
    const acks = [];
    const wantAcks = !(res.warns || []).includes('warnFplCrossForm');
    const ackList = wantAcks ? [
      ['fpl-ack-aip', S.fplAckAip || 'I checked this plan against the AIP and the published NOTAMs'],
      ['fpl-ack-wx', S.fplAckWx || 'I checked the weather forecast'],
    ] : [];
    // An expired document (Settings -> Pilot) is filed only knowingly: one more box, never a block.
    if (wantAcks && (res.warns || []).some(w => w && w.code === 'warnFplPilotExpired')) {
      ackList.push(['fpl-ack-pilot', S.fplAckPilot || 'I know my documents above have expired, and I am filing anyway']);
    }
    // Third box when the flight lands at a site we can name. Controlled fields get the
    // tower wording (א׳-11 §2.ח: coordinated with the tower, continuous radio contact);
    // everywhere else it is the site's operator, as the filing page words it.
    const retLast = retData && Array.isArray(retData.waypoints) && retData.waypoints.length
      ? retData.waypoints[retData.waypoints.length - 1] : null;
    const landing = wantAcks ? fplLandingSite(retLast) : null;
    if (landing) {
      // English literal fallbacks, as every other string in this file has: a submission
      // gate labelled with its own DOM id would ask the pilot to confirm something they
      // cannot read.
      ackList.push(['fpl-ack-landing', landing.controlled
        ? (S.fplAckTower ? S.fplAckTower(landing.label)
          : 'I coordinated the landing with ' + landing.label +
            ' tower, and will keep continuous radio contact')
        : (S.fplAckLanding ? S.fplAckLanding(landing.label)
          : 'I coordinated the landing with the operator of ' + landing.label)]);
    }
    // Fourth box, only when the number about to be filed does not match every leg --
    // whether that is because the Speed box was overridden away from a uniform route, or
    // because the route itself was flown at more than one speed and no override was even
    // typed. Either way, this is what actually reaches a controller, so it is a
    // confirmation to make before submitting, not a warning left in a corner.
    if (wantAcks && res.speedFileMismatch) {
      ackList.push(['fpl-ack-speed', S.fplAckSpeed ? S.fplAckSpeed(res.speedKt)
        : 'The filed speed (' + res.speedKt + ' kt) does not match every leg’s actual speed']);
    }
    for (const [id, label] of ackList) {
      const wrap = document.createElement('label');
      wrap.className = 'fpl-ack';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = id;
      const span = document.createElement('span');
      span.textContent = label || id;
      wrap.append(cb, span);
      body.appendChild(wrap);
      acks.push(cb);
    }

    const note = document.createElement('div');
    note.className = 'fpl-hint';
    fplSetBidiText(note, [S.fplMailNote || '', S.fplWindowNote || ''].filter(Boolean).join(' '));
    body.appendChild(note);

    // A recipient that is not the published one is worth seeing before pressing submit.
    // The note above carries no address on purpose (one inside RTL text reordered), so
    // without this a device-local override would redirect the plan silently.
    if (res.to && !fplIsPublishedAddress(res.to, profile && profile.kind)) {
      const custom = document.createElement('div');
      custom.className = 'fpl-warn';
      custom.id = 'fpl-custom-recipient';
      const lead = document.createElement('span');
      const leadIc = document.createElement('span');
      leadIc.className = 'mi-icon fpl-warn-icon';
      leadIc.setAttribute('aria-hidden', 'true');
      leadIc.innerHTML = typeof navIconSvg === 'function' ? navIconSvg('warn', 14) : '';
      lead.textContent = (S.fplCustomRecipient || '') + ' ';
      lead.prepend(leadIc);
      const addr = document.createElement('bdi');      // an address inside RTL text
      addr.className = 'fpl-custom-addr';
      addr.textContent = res.to;
      custom.append(lead, addr);
      body.appendChild(custom);
    }

    const btns = document.createElement('div');
    btns.className = 'modal-btns';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.id = 'fpl-copy';
    copy.className = 'btn-secondary';       // secondary: submitting is the primary action
    copy.textContent = S.fplCopy || 'Copy';
    copy.onclick = () => {
      if (!requireAcks()) return;
      navCopyText(res.text).then(() => showToast(S.fplCopied))
        .catch(() => showCopyText(S.fplCopy || 'Copy', res.text));
    };
    const formOnly = (res.warns || []).includes('warnFplCrossForm');
    const mail = document.createElement('button');
    mail.type = 'button';
    mail.id = 'fpl-mail';
    mail.className = 'fpl-primary';
    mail.textContent = S.fplOpenMail || 'Submit flight plan';
    mail.onclick = () => {
      // A cross-country plan never reaches this step (Continue opens the form
      // instead), but the guard stays: this button must never mail one.
      if (formOnly) return;
      if (!requireAcks()) return;
      // mailto only: a static site has no sender of its own, and the pilot must be
      // the one who files. cc keeps the pilot on the thread the approval returns on.
      // The AIP prescribes no subject line (א'-11 §3.ב only names the address), so this
      // is our own convention: registration, the two fields, and the date of flight --
      // enough for the desk, and for the pilot's own sent folder, to identify the plan.
      if (typeof navaidEvent === 'function') navaidEvent('fpl_mail_open');
      location.href = fplMailtoUrl(res, {
        reg: profileForSubject.reg,
        replyTo: profileForSubject.replyTo,
        depTimeLocal: state1.time,
      });
      // A machine with no mail client registered (or webmail that never registered a
      // handler) drops mailto: on the floor with no error of any kind. There is nothing
      // to detect, so say what should have happened and leave the address and the plan
      // on screen to send by hand.
      fallback.hidden = false;
    };
    // The button stays ENABLED with the boxes unticked: a disabled control explains
    // nothing, so the click is what says what is missing, and the boxes are marked.
    const fallback = document.createElement('div');
    fallback.className = 'fpl-hint fpl-fallback';
    fallback.id = 'fpl-mail-fallback';
    fallback.hidden = true;
    const fbText = document.createElement('span');
    fplSetBidiText(fbText, (S.fplNoMailApp || '') + ' ');
    const fbAddr = document.createElement('bdi');       // an address inside RTL text
    fbAddr.className = 'fpl-fallback-addr';
    fbAddr.textContent = res.to;
    fallback.append(fbText, fbAddr);
    body.appendChild(fallback);

    const ackNote = document.createElement('div');
    ackNote.className = 'fpl-warn';
    ackNote.id = 'fpl-ack-required';
    ackNote.hidden = true;
    // No count in the wording: a landing site adds a third check, so "both" was wrong
    // exactly when the third one appeared.
    fplSetBidiText(ackNote, '⚠ ' + (S.fplAckRequired || 'Confirm the checks before submitting.'));
    // appendChild, not insertBefore(ackNote, btns): btns is not in the DOM yet at
    // this point, and insertBefore threw -- which aborted the render and left the
    // review step with no buttons at all.
    body.appendChild(ackNote);
    const acksDone = () => acks.every(cb => cb.checked);
    // Marks appear only after a submit was actually attempted, and each box clears its
    // own mark as it is ticked -- the note goes once nothing is outstanding.
    let ackAsked = false;
    const sync = () => {
      for (const cb of acks) {
        cb.closest('.fpl-ack').classList.toggle('fpl-ack-missing', ackAsked && !cb.checked);
      }
      if (acksDone()) ackNote.hidden = true;
    };
    for (const cb of acks) cb.addEventListener('change', sync);
    // Shared by Mail AND Copy: an unticked box is exactly as much a problem for a plan
    // copied into a paper form or another app as for one mailed straight from here --
    // the checks exist because the pilot has not actually confirmed them yet, not
    // because of which button happens to send the text somewhere. Returns whether it is
    // safe to proceed; false has already marked the missing boxes and focused the first.
    const requireAcks = () => {
      if (acksDone()) return true;
      ackAsked = true;
      ackNote.hidden = false;
      sync();
      const first = acks.find(cb => !cb.checked);
      if (first) first.focus();
      return false;
    };
    // Several Israeli fields require parking to be arranged BEFORE you depart (AIP: Herzliya
    // over an hour or overnight, Haifa's helicopter apron, Megiddo/Habonim/Kiryat Shmona
    // visiting aircraft). The plan already holds everything such a request needs, so offer to
    // write it here rather than making the pilot retype it into a mail client.
    //
    // The button is always here for an aerodrome destination, even one we hold nothing for:
    // its absence used to read as "nothing to arrange", which is not something this dataset
    // can promise -- the first scan of the AIP missed five fields that do require it. Saying
    // "check the AIP" is honest; showing nothing is a claim.
    const parkAf = (typeof airfieldParkingRule === 'function') ? airfieldParkingRule(res.dest) : null;
    const destIsAerodrome = (typeof airfieldByIcao === 'function')
      ? !!airfieldByIcao(res.dest)
      : !!parkAf;
    const parkBtn = document.createElement('button');
    parkBtn.type = 'button';
    parkBtn.id = 'fpl-parking';
    parkBtn.textContent = S.fplParking || 'Request parking';
    if (!destIsAerodrome) {
      // Landing away from an aerodrome: there is no operator to write to. Dimmed rather than
      // removed, so the control keeps its place and says why it cannot be used.
      parkBtn.disabled = true;
      parkBtn.title = S.fplParkingNotAerodrome || 'The destination is not an aerodrome';
    } else {
      parkBtn.title = parkAf && parkAf.email
        ? (S.fplParkingTitle || 'Email a parking request to the destination') + ' — ' + parkAf.email
        : (S.fplParkingPhoneOnly || 'Parking is coordinated by phone with the operator') +
          (parkAf && parkAf.phone ? ' — ' + parkAf.phone : '');
      parkBtn.onclick = () => {
        // Only an address can be written to. A field that publishes a phone gets the number;
        // a field we hold nothing for says so and points at the AIP, rather than opening a
        // draft addressed to nobody or implying there is nothing to arrange.
        const icao = (parkAf && parkAf.icao) || String(res.dest || '').toUpperCase();
        // Name the field the way the rest of the interface does, with the code beside it: the
        // pilot reads "Megiddo", the AIP and the plan are keyed by LLMG.
        const named = (parkAf && parkAf.label && parkAf.label !== icao)
          ? parkAf.label + ' (' + icao + ')' : icao;
        if (!parkAf || !parkAf.email) {
          const heading = (S.fplParking || 'Request parking') + ' — ' + named;
          const body = (parkAf && parkAf.phone)
            ? ((typeof S.fplParkingNoEmail === 'function')
              ? S.fplParkingNoEmail(named) : 'No email defined in AIP for ' + named)
            : ((typeof S.fplParkingNoInfo === 'function')
              ? S.fplParkingNoInfo(named)
              : 'No parking contact on file for ' + named + ' — check the AIP');
          showParkingContactModal(heading, body, parkAf && parkAf.phone);
          return;
        }
        showParkingRequestModal(res, parkAf, { depTimeLocal: state1.time });
      };
    }
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.id = 'fpl-back';
    backBtn.className = 'modal-cancel';
    backBtn.textContent = S.fplBack || 'Back';
    backBtn.onclick = renderDetails;
    parkBtn.className = 'btn-secondary';
    btns.append(backBtn, copy, parkBtn, mail);
    body.appendChild(btns);
  }

  renderDetails();
}

// --- Cross-country (מרחב) plan form ----------------------------------
// AIP א'-11 נספח ב' is a tabular form, not an ICAO message: registration, IAS,
// fuel time, every route point with WGS-84 coordinates, plus signatures. It
// cannot be filed by email as a text message, and NavAid must not stuff the
// authority's own PDF (copyrighted, and not an AcroForm). So this renders the
// same rows as an editable on-screen form: everything NavAid knows is filled in,
// the pilot completes the rest and saves it as a PDF to send and sign.
// Form-only fields, kept beside the shared profile under the same navaid.fpl.* prefix.
const FPL_XC_KEYS = ['company', 'purpose', 'altField'];
// The fields this form shares with the ICAO dialog (reg, type, pic, license, cell,
// persons, endurance) need no list of their own: the dialog is the single place they are
// entered, and every one of them is drawn here locked (`fromDialog`), so there is nothing
// on this sheet to write back.
function fplXcRow(label, el) {
  const wrap = document.createElement('label');
  wrap.className = 'xc-field';
  const span = document.createElement('span');
  span.className = 'xc-label';
  span.textContent = label;
  wrap.append(span, el);
  return wrap;
}
function fplXcInput(value, opts) {
  const el = document.createElement('input');
  el.type = (opts && opts.type) || 'text';
  el.className = 'xc-input';
  el.value = value == null ? '' : String(value);
  if (opts && opts.placeholder) el.placeholder = opts.placeholder;
  // Locked only when it actually carries a value. A blank locked box would be a field
  // the pilot can neither see nor fill (the departure time, when the sheet is opened
  // without going through the dialog).
  if (opts && opts.fromDialog && String(el.value).trim()) {
    el.readOnly = true;
    el.classList.add('xc-ro');
    el.tabIndex = -1;
    el.title = (window.S && S.xcFromDialogTip) || '';
  } else {
    el.classList.add('xc-rw');
  }
  return el;
}
// One row per waypoint: the point, its WGS-84 position, and the leg time to it.
// This is the part that is pure drudgery on paper and that NavAid already knows.
function fplXcRouteRows() {
  const wps = state.waypoints || [];
  const legs = state.legs || [];
  const rows = [];
  let cum = 0;
  for (let i = 0; i < wps.length; i++) {
    const w = wps[i];
    const name = (typeof waypointDisplayLabel === 'function')
      ? waypointDisplayLabel(w, i)
      : ((typeof navName === 'function' && navName(w.name)) || w.name || '');
    let legMin = 0;
    if (i > 0) {
      const g = (typeof geo === 'function') ? geo(wps[i - 1], wps[i]) : null;
      const kt = Number((legs[i - 1] || {}).flightSpeed) || 0;
      if (g && kt > 0) legMin = Math.round((g.dist / kt) * 60);
      cum += legMin;
    }
    // Altitude of the leg arriving at this point (the departure point takes the first
    // leg's), which is the "גובה טיסה משוער" the form asks for alongside the position.
    const altLeg = i === 0 ? legs[0] : legs[i - 1];
    const altFt = altLeg && Number.isFinite(altLeg.inboundAltitude) ? altLeg.inboundAltitude : null;
    rows.push({
      name,
      altFt,
      code: String(w.name || '').toUpperCase(),
      // Degrees + decimal minutes, the same readout the app shows elsewhere, which is
      // the form the AIP asks for (נ.צ. רשת WGS-84).
      pos: (typeof fmtLatLng === 'function')
        ? (fmtLatLng(w.lat, 'N', 'S') + ' ' + fmtLatLng(w.lng, 'E', 'W'))
        : (Number(w.lat).toFixed(4) + ' ' + Number(w.lng).toFixed(4)),
      legMin: i === 0 ? '' : String(legMin),
      cumMin: i === 0 ? '0' : String(cum),
    });
  }
  return rows;
}
function showFplXcForm(opts) {
  if ((state.waypoints || []).length < 2) { refuse(S.errFplNeedRoute); return; }
  const o = opts || {};
  const back = document.createElement('div');
  back.className = 'modal-back fpl-xc-modal';
  const box = document.createElement('div');
  box.className = 'modal xc-sheet';
  // The form is an official Hebrew document: it is reproduced as-is, in Hebrew and
  // RTL, whatever language the app is running in. A translated facsimile would not be
  // the form the authority asked for.
  box.setAttribute('dir', 'rtl');
  box.setAttribute('lang', 'he');
  function close() {
    document.removeEventListener('keydown', onEsc, true);
    // The pads' rect invalidation listens on window, so it is unhooked with the sheet --
    // which is rebuilt on every open.
    window.removeEventListener('scroll', dropAllSigRects, true);
    window.removeEventListener('resize', dropAllSigRects);
    document.body.classList.remove('printing-xc');
    back.remove();
    // Next tick, so the very Escape that closed this form is not also read as
    // "no form open" by a listener further along the same event.
    setTimeout(() => { fplXcOpen = false; }, 0);
  }
  function onEsc(e) {
    if (e.key !== 'Escape') return;
    e.stopImmediatePropagation();
    e.preventDefault();
    close();
  }
  back._navaidClose = close;

  const profile = fplProfileRead();
  const stored = {};
  for (const k of FPL_XC_KEYS) {
    try { stored[k] = localStorage.getItem(FPL_PROFILE_PREFIX + k) || ''; }
    catch (e) { stored[k] = ''; }
  }
  const wps = state.waypoints;
  const rows = fplXcRouteRows();
  const pad2 = n => String(n).padStart(2, '0');
  const now = new Date();
  const todayLocal = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());
  // Times: the departure the pilot already entered in the dialog, and the landing that
  // follows from the route's own total -- both local, which is what this form carries.
  const prof = (typeof routeProfile === 'function') ? routeProfile() : null;
  const depLocal = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(String(o.timeLocal || ''))
    ? String(o.timeLocal) : '';
  const rawEetMin = prof && prof.totalTimeH > 0 ? Math.round(prof.totalTimeH * 60) : 0;
  // 0 means "no route total to add", not "a zero-length flight" -- guard before calling
  // the shared arrival helper, which (correctly, for its other caller) treats 0 as a real
  // EET and would compute arrival == departure instead of leaving the field blank.
  const arrLocal = rawEetMin ? fplArrivalLocal(depLocal, rawEetMin) : '';
  const flightDate = /^\d{4}-\d{2}-\d{2}$/.test(String(o.dateLocal || ''))
    ? String(o.dateLocal) : todayLocal;

  const cell = (el, cls) => {
    const td = document.createElement('td');
    if (cls) td.className = cls;
    td.appendChild(el);
    return td;
  };
  const headCell = (text, opts) => {
    const th = document.createElement('th');
    th.textContent = text;
    if (opts && opts.colSpan) th.colSpan = opts.colSpan;
    if (opts && opts.rowSpan) th.rowSpan = opts.rowSpan;
    if (opts && opts.cls) th.className = opts.cls;
    return th;
  };
  // Wraps a table in its own horizontal scroll region, so a narrow screen scrolls the
  // form instead of compressing its columns.
  const scrollWrap = t => {
    const w = document.createElement('div');
    w.className = 'xc-scroll';
    w.appendChild(t);
    return w;
  };
  const mkTable = () => {
    const t = document.createElement('table');
    t.className = 'xc-t';
    t.appendChild(document.createElement('thead'));
    t.appendChild(document.createElement('tbody'));
    return t;
  };
  const thead = t => t.tHead;
  const tbody = t => t.tBodies[0];

  // --- page header, as printed on the form -----------------------------

  const header = document.createElement('div');
  header.className = 'xc-head';
  for (const [right, left] of [['פמ"ת פנים ארצי', 'נספח ב\''], ['תוכנית לטיסת מרחב', 'א\' - 11']]) {
    const line = document.createElement('div');
    line.className = 'xc-head-line';
    const r = document.createElement('strong');
    r.textContent = right;
    const l = document.createElement('strong');
    l.textContent = left;
    line.append(r, l);
    header.appendChild(line);
  }

  // The sheet itself is RTL because the form is; text in the APP's language (this note,
  // the buttons) needs the app's direction, or an English sentence inside the RTL box
  // comes out reordered.
  const uiDir = (document.documentElement.getAttribute('dir') === 'rtl') ? 'rtl' : 'ltr';
  const legend = document.createElement('div');
  legend.className = 'xc-note xc-legend';
  legend.dir = uiDir;
  fplSetBidiText(legend, S.xcLegend || '');
  // The pilot's documents against this form's date (Settings -> Pilot): a line on screen only,
  // never on the printed sheet.
  const pilotWarns = [];
  if (typeof window.pilotDocStatus === 'function') {
    const fl = window.pilotFlagged(window.pilotDocStatus(flightDate));
    for (const [state, code] of [['expired', 'warnFplPilotExpired'], ['soon', 'warnFplPilotSoon']]) {
      const these = fl.filter(x => x.state === state);
      if (!these.length) continue;
      const w = document.createElement('div');
      w.className = 'fpl-warn xc-pilot-warn';
      w.dir = uiDir;
      fplSetBidiText(w, '\u26a0 ' + fplErrText({ code, text: window.pilotIssuesText(these) }));
      pilotWarns.push(w);
    }
  }

  const dateLine = document.createElement('div');
  dateLine.className = 'xc-date-line';
  const dateLabel = document.createElement('span');
  dateLabel.textContent = 'לתאריך :';
  const dateInput = fplXcInput(flightDate, { type: 'date', fromDialog: true });
  dateInput.id = 'xc-date';
  dateLine.append(dateLabel, dateFieldShow(dateInput));

  // --- block 1: aircraft and pilot ------------------------------------
  const t1 = mkTable();
  // Column widths as the paper has them: names wide, codes narrow.
  const t1cols = document.createElement('colgroup');
  for (const w of ['12%', '13%', '11%', '22%', '13%', '15%', '14%']) {
    const c = document.createElement('col');
    c.style.width = w;
    t1cols.appendChild(c);
  }
  t1.appendChild(t1cols);
  const t1head = document.createElement('tr');
  const t1row = document.createElement('tr');
  const fields = {};
  for (const [key, label, value] of [
    ['callsign', 'אות קריאה', fplRegistration(profile.reg)],
    ['reg', 'רישום מטוס', fplRegistration(profile.reg)],
    ['type', 'סוג מטוס', profile.type],
    ['pic', 'שם הטייס', profile.pic],
    ['license', 'מס\' הרישיון', profile.license],
    ['company', 'שם החברה', stored.company],
    ['purpose', 'מטרת הטיסה', stored.purpose],
  ]) {
    t1head.appendChild(headCell(label));
    const ownRow1 = ['company', 'purpose'].includes(key);
    fields[key] = fplXcInput(value, ownRow1 ? {} : { fromDialog: true });
    fields[key].id = 'xc-' + key;
    fields[key].setAttribute('aria-label', label);
    t1row.appendChild(cell(fields[key]));
  }
  thead(t1).appendChild(t1head);
  tbody(t1).appendChild(t1row);

  // --- block 2: times, fields, fuel, speed, persons, declarations ------
  const t2 = mkTable();
  const t2head = document.createElement('tr');
  const t2row = document.createElement('tr');
  const lastRaw = String((wps[wps.length - 1] || {}).name || '').trim();
  const lastName = ((typeof navName === 'function' && navName(lastRaw)) || lastRaw || '');
  for (const [key, label, value] of [
    ['eobt', 'זמן המראה משוער', depLocal],
    ['eta', 'זמן נחיתה סופית', arrLocal],
    ['dest', 'שדה יעד סופי', lastName],
    ['altField', 'שדה משנה', stored.altField],
    ['fuel', 'זמן דלק', profile.endurance],
    // Always the Default speed under View/Set -- the setting is the source, not a copy of
    // it remembered here (a stored value would shadow the setting for good). Editable on
    // the sheet for a one-off, but not carried to the next flight.
    ['ias', 'מהירות בקשר IAS',
      (typeof tune === 'function' ? String(Math.round(Number(tune('defaultLegSpeedKt')) || 0) || '') : '')],
    ['persons', 'מס\' נפשות במטוס', profile.persons],
    ['caaEntry', 'יש חדירה לרת"א', ''],
    ['caaApproval', 'יש אישור רת"א', ''],
    ['aerialWork', 'עבודות אויר', ''],
  ]) {
    t2head.appendChild(headCell(label));
    const ownField = ['dest', 'eta', 'altField',
      'caaEntry', 'caaApproval', 'aerialWork'].includes(key);
    fields[key] = fplXcInput(value, ownField ? {} : { fromDialog: true });
    fields[key].id = 'xc-' + key;
    fields[key].setAttribute('aria-label', label);
    t2row.appendChild(cell(fields[key]));
  }
  thead(t2).appendChild(t2head);
  tbody(t2).appendChild(t2row);

  // --- block 3: route detail -------------------------------------------
  const t3 = mkTable();
  t3.classList.add('xc-t-route');
  // Column widths via <colgroup>: the header's first row spans (point rowspan, זמן
  // colspan 2, detail rowspan), so nth-child rules were sizing the group cell instead
  // of the time columns -- which is what threw the table out of alignment.
  const cg = document.createElement('colgroup');
  for (const cls of ['xc-col-point', 'xc-col-time', 'xc-col-time', 'xc-col-detail']) {
    const col = document.createElement('col');
    col.className = cls;
    cg.appendChild(col);
  }
  t3.insertBefore(cg, t3.tHead);
  const r1 = document.createElement('tr');
  r1.appendChild(headCell('שדה יציאה/ אתר', { rowSpan: 2 }));
  r1.appendChild(headCell('זמן', { colSpan: 2 }));
  const detailHead = document.createElement('th');
  detailHead.rowSpan = 2;
  detailHead.className = 'xc-detail-head';
  const dh1 = document.createElement('div');
  dh1.textContent = 'פירוט הנתיבים';
  const dh2 = document.createElement('div');
  dh2.className = 'xc-detail-sub';
  dh2.textContent = '(יש לפרט מיקום וגובה טיסה משוער - ישובים, צמתים, נ.צ. רשת WGS-84, שעה משוערת) ';
  detailHead.append(dh1, dh2);
  r1.appendChild(detailHead);
  const r2 = document.createElement('tr');
  r2.appendChild(headCell('המראה'));
  r2.appendChild(headCell('נחיתה'));
  thead(t3).append(r1, r2);
  // One row per waypoint, prefilled with what NavAid knows; the blank form has eight
  // ruled rows, so short routes still get the same page furniture.
  const routeInputs = [];
  const rowCount = Math.max(8, rows.length);
  for (let i = 0; i < rowCount; i++) {
    const r = rows[i];
    const tr = document.createElement('tr');
    // The form has its own time columns, so the time goes there -- not into the route
    // detail, which is for position and planned altitude.
    // The waypoint's own name, always -- for a custom point the name IS the code, and
    // pairing them printed it twice ("התחלה התחלה").
    const latinOnly = t => /^[\x20-\x7E]*$/.test(String(t || ''));
    const siteName = r ? (r.name || r.code || '') : '';
    const site = fplXcInput(siteName);
    if (siteName && latinOnly(siteName)) site.dir = 'ltr';
    // Estimated clock time over this point, from the departure the pilot entered.
    const eta = (!depLocal || !r || r.cumMin === '')
      ? '' : fplArrivalLocal(depLocal, Number(r.cumMin || 0));
    // The two זמן columns are the actual takeoff and landing, so only the first and
    // last rows carry them. The per-point ESTIMATE goes in the detail column, which is
    // what that column's own header asks for ("שעה משוערת").
    const dep = fplXcInput(i === 0 ? (depLocal || '') : '');
    const arr = fplXcInput(r && rows.length && i === rows.length - 1 ? (arrLocal || '') : '');
    dep.dir = 'ltr';
    arr.dir = 'ltr';
    site.setAttribute('aria-label', 'שדה יציאה/ אתר');
    dep.setAttribute('aria-label', 'המראה');
    arr.setAttribute('aria-label', 'נחיתה');
    // A wrapping editable cell, not an <input>: a single-line field clipped the text on
    // screen and printed it clipped too, which is worse than ugly on a filed form.
    const detail = document.createElement('div');
    detail.className = 'xc-input xc-detail-input';
    detail.contentEditable = 'true';
    detail.setAttribute('role', 'textbox');
    detail.dir = 'ltr';
    // Position, altitude and the estimate; the name is in the point column, not repeated.
    detail.textContent = r
      ? [
        r.pos,
        Number.isFinite(r.altFt) ? r.altFt + 'ft' : '',
        eta || (r.cumMin ? '+' + r.cumMin : ''),
      ].filter(Boolean).join('   ')
      : '';
    detail.dir = 'ltr';
    tr.append(cell(site), cell(dep), cell(arr), cell(detail));
    tbody(t3).appendChild(tr);
    routeInputs.push({ site, dep, arr, detail });
  }

  // --- labelled lines and the notes box --------------------------------
  const lines = document.createElement('div');
  lines.className = 'xc-lines';
  const textEls = {};
  for (const [key, label, big] of [
    ['rules', 'כללי טיסה :', false],
    ['approvals', 'אישורים מצורפים :', false],
    ['coord', 'תיאומים שבוצעו ע"י המפעיל/טייס :', false],
    ['aisNotes', 'הערות מודיעין טיס והגבלות :', true],
    ['cell', 'טלפון נייד לבירורים :', false],
  ]) {
    const wrap = document.createElement('div');
    wrap.className = 'xc-line' + (big ? ' xc-line-big' : '');
    const lab = document.createElement('span');
    lab.className = 'xc-line-label';
    lab.textContent = label;
    // The free-text lines belong to this sheet and the notes box is filled in by AIS, so
    // those stay editable. The mobile does NOT: it is the same number the dialog already
    // required, so it is locked and greyed like every other dialog value -- otherwise the
    // sheet offers a second place to change one number, and Clear form wipes a value the
    // pilot never typed here.
    const prefill = key === 'cell' ? profile.cell : (key === 'rules' ? 'VFR' : '');
    const el = big ? document.createElement('textarea')
      : fplXcInput(prefill, key === 'cell' ? { fromDialog: true } : {});
    if (big) { el.className = 'xc-input xc-textarea'; el.rows = 4; }
    el.id = 'xc-' + key;
    el.setAttribute('aria-label', label.replace(/\s*:$/, ''));
    wrap.append(lab, el);
    lines.appendChild(wrap);
    textEls[key] = el;
  }

  // Signature pads: draw with a finger or a mouse, so the form can be signed before it
  // is saved as a PDF rather than printed, signed by hand and scanned back in.
  const sigs = document.createElement('div');
  sigs.className = 'xc-sigs';
  const sigPads = [];
  // Every pad's cached rect is dropped together, by ONE listener pair for the sheet -- see
  // dropAllSigRects below. The sheet is a scrolling box and touch-action: none only stops
  // gestures that start on a pad, so a wheel or a second finger moves a pad mid-stroke.
  const sigRectDroppers = [];
  const dropAllSigRects = () => { for (const drop of sigRectDroppers) drop(); };
  window.addEventListener('scroll', dropAllSigRects, true);   // capture: any ancestor
  window.addEventListener('resize', dropAllSigRects);
  for (const [key, label] of [['pilot', 'חתימת הטייס :'], ['briefer', 'חתימת התדריכן :']]) {
    const d = document.createElement('div');
    d.className = 'xc-sig';
    const sp = document.createElement('span');
    sp.textContent = label;
    const pad = document.createElement('canvas');
    pad.className = 'xc-sig-pad';
    pad.id = 'xc-sig-' + key;
    // Backing store at 2x for a signature that still looks like ink when printed.
    const cssW = 200, cssH = 52;
    pad.width = cssW * 2;
    pad.height = cssH * 2;
    pad.style.width = cssW + 'px';
    pad.style.height = cssH + 'px';
    const ctx = pad.getContext('2d');
    ctx.scale(2, 2);
    ctx.lineWidth = tune('fplSignatureWidthPx');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Presentation values come from the tuning registry, not from literals in here.
    ctx.strokeStyle = (typeof tune === 'function' && tune('fplSignatureInk')) || '#111111';
    let drawing = false;
    // Map from the CONTENT box, not the border box: getBoundingClientRect() includes the
    // border whatever box-sizing says, so dividing by r.width put the ink ~1px off the
    // finger at the edges. clientLeft/clientWidth are the border width and the drawing area,
    // so this stays right if the border ever changes.
    // The rect is cached per stroke rather than read between ctx.lineTo and ctx.stroke on
    // every touch sample -- but it is dropped on scroll and resize, because the sheet is a
    // scrolling box: touch-action: none only stops gestures that START on the pad, so a
    // wheel or a second finger moves the pad mid-stroke and a frozen rect painted the rest
    // of the signature at the old position (or off the canvas entirely).
    let rect = null;
    sigRectDroppers.push(() => { rect = null; });
    const at = e => {
      const r = rect || (rect = pad.getBoundingClientRect());
      const w = pad.clientWidth || cssW;
      const h = pad.clientHeight || cssH;
      return { x: (e.clientX - r.left - pad.clientLeft) * (cssW / w),
        y: (e.clientY - r.top - pad.clientTop) * (cssH / h) };
    };
    pad.addEventListener('pointerdown', e => {
      drawing = true;
      rect = null;
      pad.setPointerCapture(e.pointerId);
      const p = at(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      e.preventDefault();
    });
    pad.addEventListener('pointermove', e => {
      if (!drawing) return;
      const p = at(e);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      e.preventDefault();
    });
    const stop = () => { drawing = false; rect = null; };
    pad.addEventListener('pointerup', stop);
    pad.addEventListener('pointercancel', stop);
    pad.addEventListener('pointerleave', stop);
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'fpl-link xc-sig-clear';
    clear.textContent = S.xcSigClear || 'Clear';
    clear.onclick = () => ctx.clearRect(0, 0, cssW, cssH);
    d.append(sp, pad, clear);
    sigs.appendChild(d);
    sigPads.push({ key, pad, clear: () => ctx.clearRect(0, 0, cssW, cssH) });
  }

  const footer = document.createElement('div');
  footer.className = 'xc-foot';
  for (const t of ['18 מאי 2023', 'רשות התעופה האזרחית', 'עדכון 1/23']) {
    const d = document.createElement('div');
    d.textContent = t;
    footer.appendChild(d);
  }
  const attribution = document.createElement('div');
  attribution.className = 'xc-navaid-foot';
  const attributionLead = document.createElement('span');
  attributionLead.textContent = (S.fplAttribution || 'Created using NavAid') + ' — ';
  const attributionUrl = document.createElement('bdi');
  attributionUrl.textContent = FPL_ATTRIBUTION_URL;
  const attributionFeedback = document.createElement('span');
  attributionFeedback.textContent = ' — ' + (S.fplFeedback || 'comments and feedback:') + ' ';
  const attributionAddress = document.createElement('bdi');
  attributionAddress.textContent = FPL_ATTRIBUTION_EMAIL;
  attribution.append(attributionLead, attributionUrl, attributionFeedback, attributionAddress);

  // --- controls (screen only) ------------------------------------------
  const btns = document.createElement('div');
  btns.className = 'modal-btns xc-controls';
  btns.dir = uiDir;
  const save = document.createElement('button');
  save.type = 'button';
  save.id = 'xc-save';
  save.className = 'fpl-primary';
  save.textContent = S.xcSavePdf || 'Print / Save as PDF';
  // Say what the button does: a static page cannot write a PDF itself, so this is the
  // browser's print dialog with "Save as PDF" as the destination.
  save.title = fplIsolate(S.xcSavePdfTip || '');
  save.onclick = () => {
    // The form's own fields are remembered for next time; the dialog's are changed there.
    for (const k of FPL_XC_KEYS) {
      try { localStorage.setItem(FPL_PROFILE_PREFIX + k, fields[k] ? fields[k].value.trim() : ''); }
      catch (e) { /* storage unavailable */ }
    }
    document.body.classList.add('printing-xc');
    // Back to the form once the print is done: afterprint (a browser raises it as print()
    // returns; the Android app when its print dialog closes), with a fallback that waits out
    // the app's dialog.
    const restore = () => document.body.classList.remove('printing-xc');
    window.addEventListener('afterprint', restore, { once: true });
    setTimeout(() => {
      window.print();
      const later = () => (window.NavAidNativePrint && NavAidNativePrint.busy()) ? setTimeout(later, 1000) : restore();
      setTimeout(later, 1000);
    }, 50);
  };
  const mailBtn = document.createElement('button');
  mailBtn.type = 'button';
  mailBtn.id = 'xc-mail';
  navIconText(mailBtn, 'mail', S.xcMailDesk || 'Mail to the FPL desk');
  mailBtn.title = fplIsolate(S.xcMailDeskTip || '');
  mailBtn.onclick = () => {
    // No attachment is possible from a page, so the mail is opened with the address, the
    // subject and a reminder; the pilot attaches the PDF they saved. The pilot's own
    // address is copied in, as on the ICAO path.
    const to = mailTo;
    const reply = String(profile.replyTo || '').trim();
    const subject = 'FPL ' + fplRegistration(profile.reg) + ' ' +
      (fields.dest ? fields.dest.value.trim() : '') + ' ' + (dateInput.value || '') +
      (depLocal ? ' ' + depLocal : '');
    const q = ['subject=' + encodeURIComponent(subject),
      'body=' + encodeURIComponent(S.xcMailBody || '')];
    if (reply && FPL_EMAIL_RE.test(reply)) {
      q.push('cc=' + fplMailtoAddress(reply));
      q.push('reply-to=' + fplMailtoAddress(reply));
    }
    if (typeof navaidEvent === 'function') navaidEvent('xc_mail_open');
    location.href = 'mailto:' + fplMailtoAddress(to) + '?' + q.join('&');
  };
  // The address this sheet will mail to, named on the sheet when it is not the published
  // desk -- the pilot is still reading NavAid here; once the mail app is open they have
  // left. Same rule as the ICAO review step, and the tooltip stops claiming "the FPL desk"
  // when the plan is going somewhere else.
  const mailTo = fplFilingAddress(profile, 'crosscountry');
  let recipientNote = null;
  if (!fplIsPublishedAddress(mailTo, 'crosscountry')) {
    mailBtn.title = fplIsolate((S.fplCustomRecipient || '') + ' ' + mailTo);
    recipientNote = document.createElement('div');
    recipientNote.className = 'fpl-warn';
    recipientNote.id = 'xc-custom-recipient';
    recipientNote.dir = (document.documentElement.getAttribute('dir') === 'rtl') ? 'rtl' : 'ltr';
    const lead = document.createElement('span');
    lead.textContent = '\u26a0 ' + (S.fplCustomRecipient || '') + ' ';
    const addr = document.createElement('bdi');
    addr.className = 'fpl-custom-addr';
    addr.textContent = mailTo;
    recipientNote.append(lead, addr);
  }
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.id = 'xc-clear';
  clearBtn.textContent = S.xcClearForm || 'Clear form';
  clearBtn.title = fplIsolate(S.xcClearFormTip || '');
  clearBtn.onclick = async () => {
    if (!(await appConfirm(S.xcClearFormConfirm || 'Clear the fields you filled in on this form?'))) return;
    // Only what the pilot typed here: the form's own boxes, the free-text lines and the
    // signatures. The dialog's values and the generated route stay.
    for (const el of Object.values(fields)) {
      if (el && !el.readOnly) el.value = '';
    }
    for (const [key, el] of Object.entries(textEls)) {
      // A locked line came from the dialog (the mobile), so it is not the pilot's
      // typing here and Clear form leaves it -- same rule as the table cells above.
      if (!el || el.readOnly) continue;
      // The rules line is a value the app fills, not something the pilot typed, so
      // clearing the form restores it rather than blanking it.
      el.value = (key === 'rules') ? 'VFR' : '';
    }
    for (const pad of sigPads) pad.clear();
  };
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'modal-cancel';
  cancel.textContent = S.cancel || 'Cancel';
  cancel.onclick = close;
  mailBtn.classList.add('btn-secondary');
  clearBtn.classList.add('btn-secondary');
  btns.append(cancel, clearBtn, mailBtn, save);
  addModalCloseX(box, close);

  box.append(header, legend, ...pilotWarns, dateLine, scrollWrap(t1), scrollWrap(t2), scrollWrap(t3),
    lines, sigs, footer, attribution);
  if (recipientNote) box.appendChild(recipientNote);
  box.appendChild(btns);
  back.appendChild(box);
  back.onclick = e => { if (e.target === back) close(); };
  fplXcOpen = true;
  document.body.appendChild(back);
  document.addEventListener('keydown', onEsc, true);
  return { fields, textEls, routeInputs, sigPads };
}
