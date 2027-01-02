'use strict';
/* NavAid — toolbar wiring, toolbar drag, boot, PWA.
   Shares globals with core.js; loaded last. */

// --- toolbar ---------------------------------------------------------
// Floating "you are in a mode" chip. The mode buttons live inside a dropdown that
// closes as soon as one is clicked, so their .active highlight is hidden and the only
// remaining cue was the crosshair cursor — easy to miss, and every later map click
// kept adding waypoints (a click meant to dismiss a panel silently added one).
// One-time nudge over the map while the route is empty. The core action had no
// discoverable entry point: a plain click did nothing and the add tool is two levels
// into a menu. Once is the point: it is onboarding, not a status readout, so it is
// shown to a given browser exactly once (navaid.hintEmptyRoute) and never returns --
// not on the next visit, and not after a later Clear map.
const EMPTY_HINT_KEY = 'navaid.hintEmptyRoute';
function emptyRouteHintSeen() {
  try { return lsGet(EMPTY_HINT_KEY) === '1'; }
  catch (e) { return false; }          // storage unavailable -> show it, harmless
}
// The intro (hint + click priming) can be switched off wholesale from the tuning gist.
function routeIntroOn() {
  // A Follow Me URL is a viewing task, not a route-building session. Suppress the first-route
  // wizard before followme.js loads so it never flashes or primes a map click as an edit.
  try {
    const id = new URLSearchParams(location.search).get('follow');
    const key = new URLSearchParams(location.hash.replace(/^#/, '')).get('k');
    if (id && /^[A-Za-z0-9_-]{43}$/.test(key || '')) return false;
  } catch (e) { /* malformed URL: fall back to the ordinary intro rule */ }
  return typeof tune !== 'function' || tune('featureRouteIntro') !== false;
}
// A small "(n)" badge beside a layer control, so a pilot sees how many items are in force
// without opening it. Always shown, including (0) -- the count is information, and hiding it
// at zero would be a control that comes and goes, which the layer buttons deliberately do not.
// A button that cannot act right now stays tappable and says why, instead of swallowing the
// tap: a `disabled` button gives no feedback at all, and on a phone that reads as broken.
// `why` is the toast; empty/null means the button is live again.
function setButtonWhy(btn, why) {
  if (!btn) return;
  btn.disabled = false;
  btn.classList.toggle('is-dim', !!why);
  // The reason is also the hover tooltip and the accessible description, so a mouse or a screen
  // reader gets it without having to tap. The normal title is kept aside and put back when the
  // button is live again.
  if (why) {
    if (btn.dataset.whyTitle === undefined) btn.dataset.whyTitle = btn.getAttribute('title') || '';
    btn.setAttribute('aria-disabled', 'true'); btn.dataset.why = why;
    btn.setAttribute('title', why); btn.setAttribute('aria-description', why);
  } else {
    btn.removeAttribute('aria-disabled'); delete btn.dataset.why;
    btn.removeAttribute('aria-description');
    if (btn.dataset.whyTitle !== undefined) {
      if (btn.dataset.whyTitle) btn.setAttribute('title', btn.dataset.whyTitle); else btn.removeAttribute('title');
      delete btn.dataset.whyTitle;
    }
  }
}
window.setButtonWhy = setButtonWhy;
// One listener for all of them, in the capture phase so it runs before the button's own handler.
window.addEventListener('click', (e) => {
  // Route actions dim from draw(); a tap in the same frame as an edit must not be refused on a
  // stale answer, so ask again first (cheap: a few attribute reads).
  if (typeof window.refreshRouteButtons === 'function') window.refreshRouteButtons();
  const b = e.target && e.target.closest && e.target.closest('[aria-disabled="true"][data-why]');
  if (!b) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  // A refusal, not an acknowledgement: the longer floor, like refuse().
  if (typeof showToast === 'function') showToast(b.dataset.why, { warn: true });
}, true);
// Dim a hazard layer's Extra-layers row when nothing is in force across the look-ahead. Dimmed
// means not usable: the box does not toggle, and a tap says why (setButtonWhy's listener). The
// pilot's saved on/off choice is left as it is, so the layer shows by itself once something is
// in force again -- the data never rewrites the choice.
function setLayerIdle(cbId, idle, why) {
  const cb = document.getElementById(cbId);
  const row = cb && cb.closest('.navtoggle');
  if (row) row.classList.toggle('navtoggle-idle', !!idle);
  if (cb) setButtonWhy(cb, idle ? (why || 'Nothing in force in the next 24 hours') : null);
}
window.setLayerIdle = setLayerIdle;
function setLayerCount(id, n, coming) {
  const el = document.getElementById(id);
  // "(52 +20)": in force, then to come. Isolated, or Hebrew swaps the two.
  if (el) el.textContent = !Number.isFinite(n) ? '' : coming ? ' \u2066(' + n + ' +' + coming + ')\u2069' : ' (' + n + ')';
}
window.setLayerCount = setLayerCount;
function refreshEmptyRouteHint() {
  const empty = !state.waypoints || !state.waypoints.length;
  let el = document.getElementById('empty-route-hint');
  if (!routeIntroOn()) { if (el) el.remove(); refreshPrimingCursor(); return; }
  if (!empty || state.mode) { if (el) el.remove(); refreshPrimingCursor(); return; }
  if (!el) {
    // The flag is written when the hint is CREATED, and an element already on screen
    // is left alone, so marking it seen cannot make it vanish mid-read.
    if (emptyRouteHintSeen()) { refreshPrimingCursor(); return; }
    // Not under the safety notice: it would be hidden there, and marked seen all the same.
    if (!(window.NavAid && NavAid.disclaimerDone)) { refreshPrimingCursor(); return; }
    el = document.createElement('div');
    el.id = 'empty-route-hint';
    document.body.appendChild(el);
    try { localStorage.setItem(EMPTY_HINT_KEY, '1'); } catch (e) { /* storage unavailable */ }
  }
  // A touch screen has no click: "Tap" where the primary pointer is coarse.
  const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  el.textContent = (coarse && S.emptyRouteHintTouch) || S.emptyRouteHint || 'Click the map to add your first waypoint';
  refreshPrimingCursor();
}
// While the map is primed to start a route (see routePrimingArmed in interact.js) a plain
// click drops the first waypoint -- but the pointer was still the pan hand, promising a
// drag and delivering a waypoint. Same crosshair as add mode, since it is the same action.
function refreshPrimingCursor() {
  const m = document.getElementById('map');
  if (!m) return;
  const armed = typeof routePrimingArmed === 'function' && routePrimingArmed();
  m.classList.toggle('priming', !!armed);
  // While primed, a click adds a waypoint -- which is what Add does. The button said
  // otherwise: the map behaved like a mode nobody had entered, so there was nothing lit to
  // explain the crosshair and nothing to press to leave. Show it as the mode it behaves like.
  const addBtn = document.getElementById('tool-add');
  if (addBtn && !state.mode) {
    addBtn.classList.toggle('active', !!armed);
    addBtn.setAttribute('aria-pressed', String(!!armed));
  }
}
// Put the priming away: the hint goes, the crosshair goes, and a plain click is a plain click
// again. Escape does this, like it leaves any other mode.
function dismissRoutePriming() {
  const el = document.getElementById('empty-route-hint');
  if (!el) return false;
  el.remove();
  refreshPrimingCursor();
  return true;
}
window.dismissRoutePriming = dismissRoutePriming;
window.addEventListener('navaid-disclaimer-done', () => refreshEmptyRouteHint());

function setMode(mode) {
  // Clicking the currently-active mode button toggles back to inspect (null).
  if (state.mode === mode) mode = null;
  // A locked route does not grow either: adding a point changes the plan exactly as much as
  // dragging one, and a tool that arms and then silently refuses every click is worse than one
  // that will not arm. Leaving a mode is always allowed.
  if (mode && typeof routeEditLocked === 'function' && routeEditLocked()) {
    if (typeof showToast === 'function') {
      showToast(S.editLockBlockedToast || 'Route is locked', { warn: true });
    }
    mode = null;
  }
  // One map tool at a time: arming a map editor puts the ruler away (a tap cannot be both a
  // waypoint and a measure point), and turning the ruler on leaves all map editors (measureToggle).
  if (mode && window.measure && window.measure.on) measureToggle(false);
  if (typeof connectorDraft !== 'undefined') connectorDraft = null;
  state.mode = mode;
  const addBtn = document.getElementById('tool-add');
  const noteBtn = document.getElementById('tool-note');
  const lineBtn = document.getElementById('tool-line');
  const freqBtn = document.getElementById('tool-freq');
  addBtn.classList.toggle('active', mode === 'add');
  noteBtn.classList.toggle('active', mode === 'note');
  lineBtn.classList.toggle('active', mode === 'line');
  freqBtn.classList.toggle('active', mode === 'freq');
  // Accessibility: aria-pressed mirrors the .active class so screen
  // readers announce the toggle state. The mode buttons are exclusive, so
  // updating each here keeps them in sync no matter which mode we entered or left.
  addBtn.setAttribute('aria-pressed', String(mode === 'add'));
  noteBtn.setAttribute('aria-pressed', String(mode === 'note'));
  lineBtn.setAttribute('aria-pressed', String(mode === 'line'));
  freqBtn.setAttribute('aria-pressed', String(mode === 'freq'));
  document.getElementById('map').classList.toggle('add', mode === 'add' || mode === 'note' || mode === 'freq');
  document.getElementById('map').classList.toggle('line', mode === 'line');
  if (typeof window.refreshEditColumn === 'function') window.refreshEditColumn();
  if (typeof refreshEmptyRouteHint === 'function') refreshEmptyRouteHint();
}
// Menu section icons and the Save / My routes icons, from the shared line set (core.js
// NAV_ICONS): one family with the map buttons, no emoji.
document.querySelectorAll('[data-nav-icon]').forEach((el) => {
  if (typeof navIconSvg !== 'function') return;
  if (el.classList.contains('footer-link-icon') || el.classList.contains('follow-me-button-icon')) { setNavIcon(el, el.dataset.navIcon, 16); return; }
  el.innerHTML = navIconSvg(el.dataset.navIcon, el.classList.contains('rf-icon') ? 18 : 20);
});
// The quick language switch: a globe and the OTHER language's own name ("English" while the
// app is in Hebrew, "עברית" while it is in English). The picker lives in Settings, a word in
// the current language -- someone who cannot read it still recognises a globe and their own
// language's name. Its title is in the target language too, for the same reader.
function langQuickInfo() {
  const other = window.__navLang === 'en' ? 'he' : 'en';
  return { other, label: other === 'en' ? 'English' : 'עברית',
    title: other === 'en' ? 'Switch to English' : 'מעבר לעברית' };
}
function dressLangQuick(btn) {
  if (!btn || btn.dataset.langQuick) return;
  btn.dataset.langQuick = '1';
  const q = langQuickInfo();
  const lab = btn.querySelector('.lang-quick-label');
  if (lab) { lab.textContent = q.label; lab.lang = q.other; lab.dir = q.other === 'he' ? 'rtl' : 'ltr'; }
  btn.title = q.title;
  btn.setAttribute('aria-label', q.title);
  btn.setAttribute('lang', q.other);
  btn.addEventListener('click', () => {
    if (typeof window.navSwitchLanguage === 'function') window.navSwitchLanguage(q.other);
  });
}
dressLangQuick(document.getElementById('lang-quick'));
// Menu entries: a line icon in front, and the emoji that used to stand there taken off. The
// strings keep their glyphs (other surfaces read them), so the menu strips what it shows; an
// entry that rewrites its own text later (counts, Dark/Light mode) is re-dressed by the observer.
const MENU_ICONS = {
  'tool-add': 'addWp', 'tool-note': 'addNote', 'tool-line': 'connector', 'tool-freq': 'freqArrow',
  'search-trigger': 'search', reverse: 'reverse',
  undo: 'undo', clear: 'trash', fit: 'fit', 'tool-reset-all-markers': 'reset',
  'tool-reset-all-wp-names': 'reset', 'tool-magnifier': 'magnifier',
  'autoroute-btn': 'map', 'force-snap-btn': 'addWp', 'ret-btn': 'direct',
  'route-templates': 'templates', 'freq-table': 'antenna', 'aircraft-settings': 'plane', 'pilot-settings': 'pilot', 'alt-pairs': 'altPairs',
  'nav-log': 'form', charts: 'charts', 'sigwx-btn': 'globe', 'pwx-btn': 'wind',
  'sigmet-btn': 'warn', 'airmet-btn': 'warn', 'route-check-btn': 'check', 'notam-list-btn': 'list',
  'lsa-list-btn': 'list', 'mosaic-btn': 'mosaic', 'offline-tiles-btn': 'download',
  load: 'upload', 'route-library': 'folder', share: 'link', 'live-route': 'sync', fly: 'plane', 'follow-me-new': 'key',
  'clear-store': 'trash', 'print-fit-screen': 'fit', 'print-fit': 'expand', print: 'print',
  'tour-replay': 'map', 'storage-manage': 'storage', 'memory-status': 'memory', 'ble-gps-btn': 'broadcast',
};
// "+" and the full-width "＋" too: both are mapped to the plus icon (GLYPH_ICONS), and a label
// that kept its own plus showed two ("+ + Add identification-point marker").
const LEADING_GLYPHS = /^[\s+\uFF0B\u2190-\u2BFF\u2600-\u27BF\uFE0F\u200D\p{Extended_Pictographic}]+/u;
let menuDressing = false;
function dressMenuItem(btn) {
  const spec = MENU_ICONS[btn.id];
  if (!spec || typeof navIconSvg !== 'function') return;
  const name = typeof spec === 'function' ? spec(btn) : spec;
  menuDressing = true;
  try {
    // The first words of the entry, wherever they sit (a bare text node, or inside a label
    // span next to a count badge): the glyph in front of them goes.
    const walk = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement && n.parentElement.closest('.mi-icon')
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const v = n.nodeValue.replace(LEADING_GLYPHS, '');
      if (v !== n.nodeValue) n.nodeValue = v;
      if (!v.trim()) continue;
      // "Find (Ctrl-F)": the shortcut in a span of its own, which the phone's menu does not show.
      const key = /\s*\((?:Ctrl-)?[A-Z]\)\s*$/.exec(v);
      if (key && !n.parentElement.closest('.mi-key')) {
        const k = document.createElement('span'); k.className = 'mi-key'; k.textContent = key[0];
        n.nodeValue = v.slice(0, key.index); n.after(k);
      }
      break;
    }
    let ic = btn.querySelector(':scope > .mi-icon');
    if (!ic) { ic = document.createElement('span'); ic.className = 'mi-icon'; ic.setAttribute('aria-hidden', 'true'); btn.prepend(ic); }
    if (ic.dataset.icon !== name) { ic.innerHTML = navIconSvg(name, 16); ic.dataset.icon = name; }
  } finally { menuDressing = false; }
}
function dressMenus() {
  for (const id of Object.keys(MENU_ICONS)) {
    const b = document.getElementById(id);
    if (b && b.closest('#toolbar')) dressMenuItem(b);
  }
}
window.dressMenus = dressMenus;
dressMenus();
// The waypoint panel's actions and the dialogs' action rows: same idea, keyed by the glyph the
// label starts with (these are built afresh each time, by many branches).
const GLYPH_ICONS = { '🗑': 'trash', '↻': 'reset', '🔥': 'hotspot', '⏱': 'timer', '📡': 'antenna',
  '✈': 'plane', '+': 'plus', '➕': 'plus', '＋': 'plus', '📍': 'location', '⇄': 'reverse', '🧭': 'compass',
  '🔑': 'key', '📋': 'list', '🔗': 'link', '💾': 'save', '📂': 'folder', '⬇': 'download', '⬆': 'upload',
  '🖨': 'print', '⊘': 'hide', '◉': 'show', '✓': 'check', '✔': 'check', '⚠': 'warn', '✅': 'check' };
// Every button carries an icon ("every button should have an icon, new or existing"). The ones
// whose label has no glyph to key on are named by their id or class instead.
const BUTTON_ICONS = { 'insp-direct-to': 'direct', 'insp-sim-place': 'plane', 'insp-add-to-route': 'plus', 'insp-note-here': 'addNote', 'insp-distance-here': 'ruler', 'insp-add-rp': 'plus', 'insp-vor-use-ref': 'compass', 'insp-vor-use-ref-2': 'compass',
  'satellite-expand-hint': 'expand', 'insp-charts-btn': 'charts', 'add-freq-change-btn': 'antenna',
  'hours-toggle': 'list' };
function buttonIconName(btn) {
  if (!btn) return '';
  const t = (btn.textContent || '').trim();
  const g = Object.keys(GLYPH_ICONS).find(k => t.startsWith(k));
  if (g) return GLYPH_ICONS[g];
  if (btn.id && BUTTON_ICONS[btn.id]) return BUTTON_ICONS[btn.id];
  for (const c of btn.classList || []) if (BUTTON_ICONS[c]) return BUTTON_ICONS[c];
  return '';
}
window.navButtonIconName = buttonIconName;
// A label that keeps its glyph in the string (other surfaces read it) but is SHOWN without it
// where an icon stands beside it or none is needed: window titles, toasts, status lines.
// navPlainLabel (core.js) strips the glyph set the menus strip; this maps it to the same icon the buttons get.
window.navLabelIcon = (s) => buttonIconName({ textContent: String(s == null ? '' : s) });
function dressByGlyph(btn) {
  if (!btn || btn.querySelector(':scope > .mi-icon') || typeof navIconSvg !== 'function') return;
  const name = buttonIconName(btn);
  if (!name) return;
  MENU_ICONS[btn.id || (btn.id = 'gi-' + Math.random().toString(36).slice(2, 8))] = name;
  dressMenuItem(btn);
}
window.dressByGlyph = dressByGlyph;
if (typeof MutationObserver === 'function') {
  // A row's visible label names its field for a screen reader too (the panel's rows were
  // built as label + input side by side, unconnected).
  let rowSeq = 0;
  const linkRowLabels = (root) => root.querySelectorAll && root.querySelectorAll('.row > label:not([for])').forEach((lab) => {
    const f = lab.nextElementSibling;
    if (!f || !/^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName) || f.getAttribute('aria-label')) return;
    if (!f.id) f.id = 'row-field-' + (++rowSeq);
    lab.htmlFor = f.id;
  });
  const scan = (root) => {
    if (!root.querySelectorAll) return;
    root.querySelectorAll('.insp-btn, .modal-btns button, #insp-body button').forEach(dressByGlyph);
    linkRowLabels(root);
  };
  const ins = document.getElementById('insp-body');
  if (ins) new MutationObserver(() => scan(ins)).observe(ins, { childList: true, subtree: true });
  new MutationObserver((list) => {
    for (const m of list) m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); });
  }).observe(document.body, { childList: true });
}
if (typeof MutationObserver === 'function') {
  const mo = new MutationObserver((list) => {
    if (menuDressing) return;
    const touched = new Set();
    for (const m of list) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      const b = el && el.closest && el.closest('button');
      if (b && MENU_ICONS[b.id]) touched.add(b);
    }
    touched.forEach(dressMenuItem);
  });
  const tb = document.getElementById('toolbar');
  if (tb) mo.observe(tb, { childList: true, characterData: true, subtree: true });
}
// The Export dropdown reads as one more entry: the same icon in front, no box around it.
(function dressExportSelect() {
  const sel = document.getElementById('export-select');
  if (!sel || sel.parentElement.classList.contains('mi-select')) return;
  const wrap = document.createElement('span');
  wrap.className = 'mi-select';
  sel.parentElement.insertBefore(wrap, sel);
  const ic = document.createElement('span');
  ic.className = 'mi-icon';
  ic.setAttribute('aria-hidden', 'true');
  if (typeof navIconSvg === 'function') ic.innerHTML = navIconSvg('download', 16);
  // The face the phone shows: icon and the current entry's name centred, like the buttons
  // beside it, with the real select laid over it (see .mi-face in the stylesheet).
  const face = document.createElement('span');
  face.className = 'mi-face';
  face.setAttribute('aria-hidden', 'true');
  wrap.append(ic, face, sel);
  // The list too: each format reads by its name, without the glyph in front.
  for (const o of sel.options) o.textContent = o.textContent.replace(LEADING_GLYPHS, '');
  const syncFace = () => {
    const o = sel.options[sel.selectedIndex] || sel.options[0];
    face.textContent = o ? o.textContent.trim() : '';
  };
  syncFace();
  sel.addEventListener('change', () => setTimeout(syncFace, 0));
  if (typeof MutationObserver === 'function')
    new MutationObserver(syncFace).observe(sel, { childList: true, subtree: true, characterData: true });
})();
document.getElementById('tool-add').onclick = () => setMode('add');
document.getElementById('tool-note').onclick = () => setMode('note');
document.getElementById('tool-line').onclick = () => setMode('line');
document.getElementById('tool-freq').onclick = () => setMode('freq');
// Initial aria-pressed sync — both modes start off so each button is
// explicitly "not pressed" in the a11y tree on first paint.
document.getElementById('tool-add').setAttribute('aria-pressed', 'false');
document.getElementById('tool-note').setAttribute('aria-pressed', 'false');
document.getElementById('tool-line').setAttribute('aria-pressed', 'false');
document.getElementById('tool-freq').setAttribute('aria-pressed', 'false');
document.getElementById('app-version').textContent = 'v' + NavAid.version;
// Mirror the version under the map legend (shown on the desktop layout, where
// the menu bar hides #app-version).
{
  const lv = document.getElementById('legend-version');
  if (lv) lv.textContent = 'v' + NavAid.version;
}
// In the native app, the package's own version beside the web one: the web version says which
// build is running, the package version which APK / App Store release is installed -- the one
// that decides which native features (plugins, permissions) there are.
async function showNativeAppVersion() {
  const cap = window.Capacitor;
  const app = cap && cap.Plugins && cap.Plugins.App;
  if (!app || typeof app.getInfo !== 'function' ||
      typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return '';
  try {
    const info = await app.getInfo();
    if (!info || !info.version) return '';
    NavAid.storeVersion = info.version;      // the Settings row says it too
    if (typeof window.refreshRouteLibrary === 'function') window.refreshRouteLibrary();   // "Notify me" depends on it
    const kind = typeof cap.getPlatform === 'function' && cap.getPlatform() === 'ios' ? 'iOS' : 'APK';
    const text = 'v' + NavAid.version + ' · ' + kind + ' ' + info.version;
    for (const id of ['app-version', 'legend-version']) {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    }
    return text;
  } catch (e) { return ''; }
}
NavAid.showNativeAppVersion = showNativeAppVersion;
showNativeAppVersion();

// App version row (installed app only): up to date, an update to download now -- on mobile data
// too, after asking -- or one waiting for the next start. ota.js does the work; this says it.
const appUpdate = (function () {
  const row = document.getElementById('app-update');
  if (!row) return null;
  const text = row.querySelector('.app-update-text');
  const btn = row.querySelector('.app-update-btn');
  const bar = row.querySelector('.app-update-progress');
  let last = null;
  let pct = null;                    // download progress 0-100 while downloading, from the plugin
  const ota = () => (window.NavAid && NavAid.ota && typeof NavAid.ota.status === 'function') ? NavAid.ota : null;
  // Whole megabytes, and tenths below one: a delta update is often a few hundred kB, and
  // rounding it up to "1 MB" overstates it.
  const mb = (bytes) => {
    if (!bytes) return 0;
    const v = bytes / 1048576;
    return v < 1 ? Math.max(0.1, Math.round(v * 10) / 10) : Math.round(v);
  };
  // A number with its unit, and a build id, read left to right inside a Hebrew sentence: isolated,
  // or "26 MB" comes out "MB 26" and "1.0-90a0542" breaks around its hyphen.
  const ltr = (t) => '\u2066' + t + '\u2069';
  function paint(st, busy) {
    // 1.0-849107e: the web build's id, which the row called the app's version (reported). That is the
    // store's number, 1.66, and an update over the air changes the one and not the other.
    const build = String((window.NavAid && NavAid.version) || '').replace(/^[\d.]+-/, '');
    const store = (window.NavAid && NavAid.storeVersion) || '';
    // A download under way, whether the automatic one on Wi-Fi or one asked for here: shown
    // with its progress, and nothing to press (reported: it was not shown, and Download could
    // start the same download again).
    if (st && st.state === 'downloading') { busy = 'downloading'; pct = st.pct != null ? st.pct : pct; }
    let line = '', action = null;
    if (busy === 'checking') line = S.appUpdateChecking || 'Checking…';
    else if (busy === 'downloading') {
      line = pct != null && typeof S.appUpdateDownloadingPct === 'function'
        ? S.appUpdateDownloadingPct(pct) : (S.appUpdateDownloading || 'Downloading…');
    }
    else if (st.state === 'current') { line = S.appUpdateCurrent || 'Up to date'; action = 'check'; }
    else if (st.state === 'available') {
      line = typeof S.appUpdateAvailable === 'function' ? S.appUpdateAvailable(mb(st.bytes) ? ltr(mb(st.bytes) + ' MB') : '') : 'Update available';
      // Why it is not downloading by itself: the button below does it now anyway.
      if (st.wait === 'wifi') line += ' \u2014 ' + (S.appUpdateWaitWifi || 'downloads by itself on Wi-Fi');
      else if (st.wait === 'charts') line += ' \u2014 ' + (S.appUpdateWaitCharts || 'after the charts finish copying');
      action = 'download';
    } else if (st.state === 'pending') {
      line = st.wait === 'flight'
        ? S.appUpdatePendingFlight
        : S.appUpdatePending;
      action = 'restart';
    }
    else { line = S.appUpdateUnknown || 'Could not check for updates'; action = 'check'; }
    text.textContent = line;
    const sub = document.createElement('small');
    sub.textContent = S.appUpdateVersion(store && ltr(store), ltr(build));
    text.appendChild(sub);
    if (bar) {
      bar.hidden = busy !== 'downloading';
      if (pct != null) bar.value = pct; else bar.removeAttribute('value');   // indeterminate until the first report
    }
    row.classList.toggle('has-update', action === 'download');
    // On the desktop layout the row sits inside the Settings menu, closed most of the time: a dot
    // on that menu says there is an update to take (download or restart).
    const settingsSec = document.querySelector('#toolbar .tb-section[data-sec="settings"]');
    if (settingsSec) settingsSec.classList.toggle('has-app-update', action === 'download' || action === 'restart');
    // Never hidden (never hide a button): while it checks or downloads it is dimmed, and says so.
    btn.hidden = false;
    setButtonWhy(btn, busy ? line : (action ? null : line));
    btn.textContent = action === 'download' ? (S.appUpdateDownload || 'Download now')
      : action === 'restart' ? (S.appUpdateRestart || 'Restart now') : (S.appUpdateCheck || 'Check again');
    btn.dataset.action = action || '';
  }
  // On screen and not covered: the menu still open where the pilot pressed Download.
  function rowInView() {
    if (row.hidden) return false;
    const r = row.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight) return false;
    const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
    const hit = document.elementFromPoint(r.left + r.width / 2, y);
    return !!hit && row.contains(hit);
  }
  let refreshing = null;
  let refreshedAt = 0;
  async function refresh() {
    const o = ota();
    if (!o) return;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      if (!row.hidden) paint(last || { state: 'unknown' }, 'checking');   // while it asks, not after
      const st = await o.status();
      if (st.state === 'none') { row.hidden = true; return; }
      row.hidden = false;
      last = st;
      refreshedAt = Date.now();
      paint(last);
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  // Whenever the row comes into view -- the menu opened again -- if the last look is a minute
  // old: an automatic download may have finished since, and "Update available" would then
  // offer the same 26 MB again.
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting) && !row.hidden && Date.now() - refreshedAt > 60000 &&
          btn.dataset.action !== '' ) refresh();
    }).observe(row);
  }
  btn.addEventListener('click', async () => {
    const o = ota();
    if (!o) return;
    if (btn.dataset.action === 'check') { paint(last || {}, 'checking'); last = await o.status(); paint(last); return; }
    // Pressed in Settings, so it is asked for: no second question, and not refused in flight --
    // the pilot can see what they are doing. ota.js only refuses to ASK while a position is live.
    if (btn.dataset.action === 'restart') { if (typeof o.restartNow === 'function') await o.restartNow(); return; }
    if (btn.dataset.action !== 'download') return;
    if (!(await o.onUnmeteredConnection())) {
      const size = last && last.bytes ? mb(last.bytes) : 26;   // 26: a full bundle, when unknown
      const ok = typeof window.askYesNo === 'function'
        ? await window.askYesNo(S.appUpdateCellularTitle || 'Download on mobile data?',
          typeof S.appUpdateCellularText === 'function' ? S.appUpdateCellularText(ltr(size + ' MB')) : 'About ' + size + ' MB of mobile data.',
          S.appUpdateDownload || 'Download now')
        : false;
      if (!ok) return;
    }
    // Progress comes from ota.js ('navaid-ota-download', below): it owns the download, the
    // automatic one included -- 26 MB on mobile data is long enough to wonder.
    pct = null;
    paint(last || {}, 'downloading');
    let r;
    try { r = await o.downloadNow({ manifest: last && last.manifest }); }
    finally { pct = null; }
    if (r && (r.updated || r.pending)) {
      last = { state: 'pending', version: r.version || '' }; paint(last);
      // Downloaded on request: the restart is offered now rather than at the next start -- by
      // this row's own Restart now while the menu is still open, by a question only when it was
      // closed meanwhile. Reported: on mobile data, after "Download on mobile data?", a second
      // question popped up outside the menu over the button that already said Restart now.
      if (!rowInView() && typeof o.offerRestart === 'function') o.offerRestart(r.version || '', { always: true });
      return;
    }
    last = await o.status();
    paint(last);
    if (r && r.reason && r.reason !== 'already running it' && typeof showToast === 'function') {
      showToast(typeof S.appUpdateFailed === 'function' ? S.appUpdateFailed(r.reason) : r.reason, { warn: true });
    }
  });
  // ota.js says when a download starts, moves on, and ends -- the automatic one on Wi-Fi too.
  window.addEventListener('navaid-ota-download', (e) => {
    const d = e && e.detail;
    if (d) { last = { state: 'downloading', version: d.version, pct: d.pct }; if (!row.hidden) paint(last); }
    else { pct = null; refresh(); }
  });
  return { refresh, paint };
}());
NavAid.appUpdate = appUpdate;
// After ota.js has loaded and the app is up; and whenever the menu is opened again.
window.addEventListener('load', () => setTimeout(() => { if (appUpdate) appUpdate.refresh(); }, 3000));

// Paint the legend's VOR swatch with drawVorSymbol() — the very function drawVors()
// uses — so the key cannot drift from the symbol it explains. Scaled to the 18px box:
// the radius leaves room for the ticks, and stroke/tick/dot follow the same ratios as
// the map because they are computed from that radius by the shared painter.
function paintLegendVor() {
  const cv = document.querySelector('canvas.legend-vor');
  if (!cv || typeof drawVorSymbol !== 'function') return;
  const dpr = window.devicePixelRatio || 1;
  const box = 18;
  cv.width = box * dpr;
  cv.height = box * dpr;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, box, box);
  const mapR = tune('vorMarkerRadiusPx');            // 9 on the map
  const r = 7;                                       // the square fits an 18px box
  const k = r / mapR;                                // keep every ratio the map uses
  // The VOR/DME symbol: nearly every station here is one.
  drawVorSymbol(ctx, box / 2, box / 2, r, tune('vorMarkerColor'),
    Math.max(1, tune('vorMarkerWidthPx') * k), 0, 'VOR/DME');
}
paintLegendVor();
// The airfield and reporting-point swatches, painted by the map's own symbol functions for
// the same reason as the VOR one. The airfield swatch is one runway with its ARP.
function paintLegendPoints() {
  const dpr = window.devicePixelRatio || 1;
  const box = 18;
  const paint = (sel, fn) => {
    const cv = document.querySelector(sel);
    if (!cv || typeof fn !== 'function') return;
    cv.width = box * dpr;
    cv.height = box * dpr;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box, box);
    fn(ctx);
  };
  if (typeof drawAirfieldSymbol === 'function') {
    // One east-west runway; the swatch has no map position, so its angle is given.
    paint('canvas.legend-airfield', ctx =>
      drawAirfieldSymbol(ctx, { x: box / 2, y: box / 2 }, 6.5, { runways: ['09/27'] }, [0]));
    paint('canvas.legend-airfield-military', ctx =>
      drawAirfieldSymbol(ctx, { x: box / 2, y: box / 2 }, 7, { type: 'military' }));
  }
  if (typeof drawReportingPointSymbol === 'function') {
    for (const [sel, compulsory] of [['canvas.legend-report-compulsory', true], ['canvas.legend-waypoint', false]]) {
      paint(sel, ctx => {
        ctx.lineWidth = tune('navWaypointStrokeWidthPx');
        drawReportingPointSymbol(ctx, box / 2, box / 2 + 1.5, 7, compulsory);
      });
    }
    if (typeof drawCommChangeDot === 'function') {
      paint('canvas.legend-comm', ctx => {
        ctx.lineWidth = tune('navWaypointStrokeWidthPx');
        drawReportingPointSymbol(ctx, box / 2, box / 2 + 1.5, 7, true);
        drawCommChangeDot(ctx, box / 2, box / 2 + 1.5, 7);
      });
    }
  }
  // LSA bubbles: the map's own fill and outline, as a small parallelogram like the chart's legend.
  const bubble = (weekend) => ctx => {
    ctx.beginPath();
    ctx.moveTo(5, 3); ctx.lineTo(16, 3); ctx.lineTo(13, 15); ctx.lineTo(2, 15); ctx.closePath();
    ctx.fillStyle = weekend ? colorWithAlpha(tune('lsaWeekendFillColor'), tune('lsaLegendWeekendFillAlpha'))
      : colorWithAlpha(tune('lsaAreaFillColor'), tune('lsaLegendFillAlpha'));
    ctx.fill();
    ctx.lineWidth = tune('lsaLegendLineWidthPx');
    ctx.strokeStyle = tune(weekend ? 'lsaWeekendColor' : 'lsaAlwaysColor');
    ctx.stroke();
  };
  paint('canvas.legend-lsa-daily', bubble(false));
  paint('canvas.legend-lsa-weekend', bubble(true));
  if (typeof drawActivitySymbol === 'function') {
    paint('canvas.legend-parachute', ctx => drawActivitySymbol(ctx, box / 2, box / 2 - 1, 'parachute', 3.6));
    paint('canvas.legend-paraglider', ctx => drawActivitySymbol(ctx, box / 2, box / 2 - 2, 'paraglider', 6));
  }
}
paintLegendPoints();

// Nav-data source picker: "Follow chart" (default) or an explicit chart. The value
// drives layerDataPrefix(), so one change swaps waypoints, comm changes and leg
// altitudes together -- they belong to one chart, and mixing them (heli waypoints with
// CVFR altitudes) would quietly produce a wrong plan.
const NAVWP_SOURCE_KEY = 'navaid.navDataPrefix';
(function wireNavWpSource() {
  const sel = document.getElementById('navwp-source');
  if (!sel) return;
  try {
    const stored = lsGet(NAVWP_SOURCE_KEY);
    if (['cvfr', 'lsa', 'heli', 'ats'].includes(stored)) window.navDataPrefix = stored;
  } catch (e) { /* storage unavailable */ }
  // Only charts the app actually offers: a layer switched off in the gist is gone from the
  // base-layer picker, and offering its waypoints here anyway let a pilot pick a dataset for
  // a chart they cannot draw -- reported as "i disabled heli layer, but it still shows up in
  // nav waypoint from dropdown". CVFR is always offered; it is the fallback.
  const offered = (name) => typeof layerOffered !== 'function' || layerOffered(name);
  const opts = [['', S.tbNavWpSourceFollow || 'Follow chart'],
    ['cvfr', (S.layerLabels && S.layerLabels.CVFR) || 'CVFR', 'CVFR'],
    ['lsa', (S.layerLabels && S.layerLabels['Low Alt']) || 'Low Alt', 'Low Alt'],
    ['heli', (S.layerLabels && S.layerLabels.Helicopters) || 'Helicopters', 'Helicopters'],
    ['ats', (S.layerLabels && S.layerLabels.ATS) || 'ATS routes', 'ATS']];
  const buildOptions = () => {
    sel.textContent = '';
    for (const [value, label, layer] of opts) {
      if (layer && !offered(layer)) continue;
      const o = document.createElement('option');
      o.value = value; o.textContent = label;
      sel.appendChild(o);
    }
    // A stored choice for a chart that is no longer offered falls back to Follow chart,
    // the same way a saved base layer falls back to CVFR.
    if (navDataPrefix && !Array.from(sel.options).some(o => o.value === navDataPrefix)) {
      window.navDataPrefix = null;
      try { localStorage.removeItem(NAVWP_SOURCE_KEY); } catch (e) { /* storage unavailable */ }
    }
    sel.value = navDataPrefix || '';
  };
  buildOptions();
  // The gist lands after boot and is what turns layers on and off, so rebuild then too --
  // the base-layer picker does the same.
  window.rebuildNavWpSource = buildOptions;
  sel.onchange = () => {
    window.navDataPrefix = sel.value || null;
    try {
      if (navDataPrefix) localStorage.setItem(NAVWP_SOURCE_KEY, navDataPrefix);
      else localStorage.removeItem(NAVWP_SOURCE_KEY);
    } catch (e) { /* storage unavailable */ }
    // Same path a base-layer switch takes, so every dataset and the open alt-pairs
    // table follow, and a route pinned to another chart is not rewritten.
    if (typeof reloadLayerDatasets === 'function') reloadLayerDatasets();
  };
})();

// What sits UNDER the chart (Display). The picker above chooses the chart; this chooses the
// map beneath it, which is what fills in around a chart that covers only the FIR and what
// shows through one that is dimmed. Any chart can take the place, so "ATS over CVFR" and
// "ATS over Satellite" are both a two-control answer rather than a new stacking model.
(function wireBaseLayerPicker() {
  const sel = document.getElementById('base-layer-select');
  if (!sel) return;
  const build = () => {
    const chosen = window.baseLayerName;
    sel.textContent = '';
    const opts = [['none', S.tbBaseLayerNone || '— none —']];
    for (const name of Object.keys(layers)) {
      if (!layerOffered(name)) continue;
      opts.push([name, (S.layerLabels && S.layerLabels[name]) || name]);
    }
    for (const [value, label] of opts) {
      const o = document.createElement('option');
      o.value = value; o.textContent = label;
      sel.appendChild(o);
    }
    // A stored choice for a chart the gist has since withdrawn falls back to the default,
    // the same way a withdrawn base layer does.
    if (!Array.from(sel.options).some(o => o.value === chosen)) {
      setBaseLayerName(tune('defaultBaseLayer'));
    }
    sel.value = window.baseLayerName;
  };
  build();
  window.rebuildBaseLayerPicker = build;      // the gist lands after boot
  sel.onchange = () => {
    setBaseLayerName(sel.value);
    if (typeof scheduleDraw === 'function') scheduleDraw();
  };
})();

// base map layer picker (replaces the Leaflet layers control)
const layerSelect = document.getElementById('layer-select');
// Flight charts first (CVFR / LSA / Heli), then a separator, then base maps.
// '---' is a non-selectable divider. Any layer not listed is appended after.
const LAYER_ORDER = ['CVFR', 'Low Alt', 'Helicopters', 'ATS', '---',
                     'Navigation', 'OpenFlightMaps', 'Satellite', 'OpenStreetMap', 'World'];
const orderedLayerNames = () => [
  ...LAYER_ORDER.filter(n => n === '---' || (layers[n] && layerOffered(n))),
  ...Object.keys(layers).filter(n => !LAYER_ORDER.includes(n) && layerOffered(n)),
];
// (Re)build the picker from the OFFERED layers. Runs at boot and again after the gist
// lands, because the gist is what turns layers on and off -- a chart pulled from service
// disappears from here without a build, and the map falls back to CVFR if it was active.
function rebuildLayerPicker() {
  const current = layerSelect.value;
  layerSelect.textContent = '';
  for (const name of orderedLayerNames()) {
    const opt = document.createElement('option');
    if (name === '---') { opt.disabled = true; opt.textContent = '──────────'; layerSelect.appendChild(opt); continue; }
    opt.value = name;
    opt.textContent = (S.layerLabels && S.layerLabels[name]) || name;
    if (map.hasLayer(layers[name])) opt.selected = true;
    layerSelect.appendChild(opt);
  }
  const active = (typeof currentLayerName === 'function') ? currentLayerName() : current;
  if (active && !layerOffered(active)) {
    // The active layer just got pulled: land on CVFR, datasets and all.
    layerSelect.value = 'CVFR';
    layerSelect.onchange && layerSelect.onchange();
  }
}
rebuildLayerPicker();
// A chart that has nothing to draw where the map is says so, whichever chart it is ("why not
// notify for every layer? CVFR in Europe is missing"). open flightmaps covers about twenty
// regions, mostly European; the Israeli charts cover Israel. Nothing is dimmed in the picker
// for it any more ("un-dim it, it's stupid"). How a chart is empty differs, and it is read
// from the chart itself, not from a list of regions:
//   - open flightmaps answers every tile it has no data for with the same fully transparent
//     PNG (it loads with crossOrigin, so its tiles can be read);
//   - the Israeli tile charts have no tile there at all: our mirror answers 404;
//   - the ATS sheet is one image with its own frame.
// The world-wide layers (OpenStreetMap, Satellite, World) are never empty. A tile that failed
// for any other reason -- no signal in the air -- is not "no data": then nothing is said.
const LAYERS_EVERYWHERE = ['OpenStreetMap', 'Satellite', 'World'];
// Where each chart does have data, for the message. A chart not listed is told without it.
const LAYER_COVERAGE_KEY = { OpenFlightMaps: 'OpenFlightMaps', CVFR: 'israel', Navigation: 'israel',
  'Low Alt': 'israel', Helicopters: 'israel', ATS: 'israel' };
function tileIsBlank(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 128, 128);
  const px = g.getImageData(0, 0, 128, 128).data;   // throws on a tile the canvas may not read
  for (let i = 3; i < px.length; i += 4) if (px[i]) return false;
  return true;
}
// Is there no tile at all here? Asked of our own mirror (the chart's exportUrl), which holds
// the same coverage as wherever the live tiles come from and answers CORS, so its status can
// be read. Only a 404 counts; anything else (offline, a server error) is "cannot tell".
async function tileMissing(layer, coords) {
  // Only our own mirror is asked -- never the third party a live tile came from -- and not
  // while the device says it is offline: in the air every pan would be a request that fails.
  const tpl = layer.options.exportUrl;
  if (!tpl || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null;
  try {
    const url = L.Util.template(tpl, Object.assign({ s: 'a', r: '' }, coords));
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return res.status === 404 ? true : (res.ok ? false : null);
  } catch (e) { return null; }
}
// true: the chart draws nothing in view. false: it draws something. null: cannot tell.
async function layerViewIsBlank(name) {
  const layer = layers[name];
  if (!layer || !map.hasLayer(layer) || LAYERS_EVERYWHERE.indexOf(name) !== -1) return null;
  if (layer instanceof L.ImageOverlay) return !map.getBounds().intersects(layer.getBounds());
  // A chart drawn only inside its own frame (the Israeli charts' bounds) asks for no tile at
  // all outside it -- so no tile can say anything, and the frame answers by itself.
  if (layer.options.bounds && !map.getBounds().intersects(L.latLngBounds(layer.options.bounds))) return true;
  const tiles = Object.values(layer._tiles || {}).filter(t => t && t.current && t.el && t.loaded);
  if (!tiles.length) return null;
  const failed = [];
  const errorSrc = layer.options.errorTileUrl;
  for (const t of tiles) {
    // A failed tile shows the layer's errorTileUrl (a transparent PNG): failed, not blank.
    if (!(t.el.naturalWidth > 0) || (errorSrc && t.el.src === errorSrc)) { failed.push(t); continue; }
    // Only a layer that loads its tiles crossOrigin (open flightmaps) can be read; any other
    // loaded tile is a drawn chart tile. Reading one would throw -- on every move, in the air.
    if (!layer.options.crossOrigin) return false;
    try { if (!tileIsBlank(t.el)) return false; }
    catch (e) { return false; }      // drawn, but not readable here: it is a chart tile
  }
  if (!failed.length) return true;   // every tile came back empty
  return tileMissing(layer, failed[0].coords);
}
let _layerBlankTold = false;
let _layerBlankSeq = 0;
async function noteLayerBlankHere() {
  const name = typeof currentLayerName === 'function' ? currentLayerName() : '';
  const seq = ++_layerBlankSeq;
  const blank = await layerViewIsBlank(name);
  if (seq !== _layerBlankSeq || blank === null) return;   // a later look has taken over
  // Once per arrival in an empty area, not once per pan: a pan is a GPS fix in the air.
  if (blank && !_layerBlankTold && typeof showToast === 'function') {
    const label = (S.layerLabels && S.layerLabels[name]) || name;
    const where = S.layerCoverage && S.layerCoverage[LAYER_COVERAGE_KEY[name]];
    showToast(typeof S.layerNoDataHere === 'function' ? S.layerNoDataHere(label, where)
      : label + ' has no data here.');
  }
  _layerBlankTold = blank;
}
for (const name of Object.keys(layers)) {
  if (LAYERS_EVERYWHERE.indexOf(name) !== -1) continue;
  if (layers[name] instanceof L.ImageOverlay) continue;
  layers[name].on('load', noteLayerBlankHere);
}
// A chart with a frame of its own -- the ATS sheet, the bounded tile charts -- loads no tile
// outside it, so no 'load' says the view left it: every move asks.
function layerHasFrame(name) {
  const l = layers[name];
  return !!l && (l instanceof L.ImageOverlay || !!(l.options && l.options.bounds));
}
map.on('moveend', () => {
  const name = typeof currentLayerName === 'function' ? currentLayerName() : '';
  if (layerHasFrame(name)) noteLayerBlankHere();
});
// The three charts a route can be planned ON. Each carries its own route graph, its own
// waypoints and its own reporting points, so a route drawn on one is a set of names the
// other two do not have -- carrying it across silently leaves the pilot reading a plan
// against a chart it was never built for. The rest of the picker is scenery over the same
// ground: Navigation, Satellite, OpenStreetMap and the helicopter chart change what is
// underneath, not what the route means, so they stay free.
const ROUTE_CHARTS = ['CVFR', 'ATS', 'Low Alt'];
// Which of them the drawn route belongs to. Remembered rather than read from the active
// layer, or a detour through Satellite would launder the switch the guard exists to stop.
let routeChart = null;
function layerSwitchAllowed(active, target) {
  const hasRoute = !!(typeof state !== 'undefined' && state.waypoints && state.waypoints.length);
  if (!hasRoute) { routeChart = null; return true; }        // nothing to strand
  if (ROUTE_CHARTS.includes(active)) routeChart = active;
  if (!ROUTE_CHARTS.includes(target)) return true;          // scenery: always free
  if (!routeChart || routeChart === target) return true;    // back to its own chart, or never left
  // A chart the gist has just withdrawn must still be able to fall back (rebuildLayerPicker
  // forces CVFR): a route may not outrank a chart that is no longer in service.
  if (active && typeof layerOffered === 'function' && !layerOffered(active)) return true;
  const named = (S.layerLabels && S.layerLabels[routeChart]) || routeChart;
  const say = typeof S.errRouteChartLocked === 'function'
    ? S.errRouteChartLocked(named)
    : 'This route was planned on the ' + named + ' chart. Clear or save it first.';
  if (typeof showToast === 'function') showToast(say, { warn: true });
  else refuse(say);
  return false;
}
NavAid.layerSwitchAllowed = layerSwitchAllowed;   // named so a test can reach the decision

layerSelect.onchange = () => {
  const active = (typeof currentLayerName === 'function') ? currentLayerName() : '';
  if (!layerSwitchAllowed(active, layerSelect.value)) {
    layerSelect.value = active;      // put the picker back where the map actually is
    return;
  }
  for (const name in layers) {
    if (name !== layerSelect.value && map.hasLayer(layers[name])) {
      map.removeLayer(layers[name]);
    }
  }
  map.addLayer(layers[layerSelect.value]);
  if (typeof updateBasemapUnderlay === 'function') updateBasemapUnderlay();
  applyMapOpacity();
  reloadLayerDatasets();                  // swap waypoints/comm/leg to the new layer's source
  draw();                                // keep the route overlay on top
  try { localStorage.setItem(LAYER_KEY, layerSelect.value); }
  catch (e) { /* storage unavailable */ }
  _layerBlankTold = false;                // a new choice is told afresh, once its tiles are in
  if (layerHasFrame(layerSelect.value)) noteLayerBlankHere();
};

// The active base layer decides which data files feed the overlays. On a layer
// switch, drop the per-layer caches and reload whatever is currently shown, so
// e.g. the LSA layer shows LSA waypoints while CVFR shows CVFR waypoints.
// Apply the new chart's own NOTAM choice. The overlay flag is per chart (see
// notamPrefKey), so a switch has to re-read it and bring the checkbox with it —
// otherwise the previous chart's state stays on screen under the new chart.
function applyNotamPrefForLayer() {
  const pref = notamPrefRead();
  const on = pref === null ? false : pref;
  if (window.showNotam === on) return Promise.resolve(false);
  window.showNotam = on;
  const cb = document.getElementById('notam-cb');
  if (cb && !cb.disabled) cb.checked = on;
  const after = () => { if (typeof refreshNotamListBtn === 'function') refreshNotamListBtn(); return true; };
  if (on && typeof ensureNotams === 'function') return Promise.resolve(ensureNotams()).then(after);
  return Promise.resolve(after());
}

function reloadLayerDatasets() {
  _layerGen++;               // invalidate any in-flight fetch from the previous layer
  // A selection backed by a per-layer dataset does not survive the switch: the bubble is
  // not on the new layer at all, and a nav-waypoint index would silently point at a
  // DIFFERENT layer's point once navWP repopulates. Close the inspector rather than let it
  // show either stale or wrong data. (Airfields and VORs are layer-independent and keep.)
  if (state.selected && (state.selected.type === 'lsaArea' || state.selected.type === 'navwp')) {
    state.selected = null;
    if (typeof showInspector === 'function') showInspector();
  }
  navWP = null;
  commChangeMap = null;
  commChangeCallSigns = {};
  legAltitudeMap = null;
  areas = null;
  // routeTemplates is a single shared list filtered per layer at render time —
  // no reload needed on layer switch.
  const jobs = [loadAreas(), applyNotamPrefForLayer()];
  // drawCommChangeRings() needs navWP even when only "show comm-change" is on
  // (not nav-waypoints/reporting) — include it here too, or rings silently
  // stop drawing after a layer switch until the user toggles nav-waypoints.
  if (showNavWP || showReporting || showCommChange) jobs.push(loadNavWaypoints());
  if (showCommChange || showReporting) jobs.push(loadCommChange());
  jobs.push(loadLegAltitudes());
  // Returned so callers (and tests) can await the reload settling instead of
  // polling globals or sleeping fixed intervals.
  return Promise.all(jobs).then(() => {
    // Refresh an open alt-pairs chart so it reflects the new layer's leg data.
    const altSec = document.querySelector('.charts-alt-section');
    if (altSec && typeof renderAltitudePairsTable === 'function') renderAltitudePairsTable(altSec);
    // Heal legs created while the reload was in flight (applyLegAltitudeToLeg
    // bails on a null table). Safe: applyLegAltitudesToRoute is pin-gated —
    // it only fills when the loaded table's prefix matches the route's pinned
    // layer, so a route built against another layer is never rewritten here.
    applyLegAltitudesToRoute();
    draw();
  });
}

// --- north up / heading up — above the follow lock --------------------
// A paper chart is read north-up; a moving map in the cockpit is easier to read heading-up,
// because what is ahead on the glass is what is ahead through the windscreen. The rotation
// dial can already point the map anywhere; this is the one setting a pilot actually wants
// mid-flight, so it gets a button of its own rather than a dial to aim.
//
// Only while a real fix is driving the own-ship: with no heading there is nothing to hold
// the map to, and a stale bearing frozen from the last fix would be worse than north-up.
const HEADING_UP_KEY = 'navaid.headingUp';
let headingUpOn = false;
try { headingUpOn = lsGet(HEADING_UP_KEY) === '1'; } catch (e) { /* storage unavailable */ }

// The bottom-right column, top to bottom. Every control in it used to insert itself as
// firstChild on every refresh, so whichever refreshed last owned the top and the buttons
// visibly swapped places as state changed -- reported as "buttons keep switching location".
// One rank per control, applied by one function: the DOM order follows the ranks, whoever
// refreshes and in whatever order.
//
// A control missing from this list ranks last, which is the right answer for Leaflet's own
// zoom and scale and the wrong one for ours: follow-me was never listed, so the moment
// sharing started its icon appeared BELOW the rotation dial, at the bottom of the column,
// and everything above it -- the dial included -- jumped up a row. Reported from the
// cockpit: the follow-me id pushes up the map dial. It belongs with the in-flight group it
// was built for, next to the follow lock.
// ATC radio heads the column: its slot is at the top whether the feature is on or off, so
// turning it on (from the gist, in the apps) drops the button into a slot that is already there
// and never pushes the buttons below it up (asked: "put the radio button on top, not push
// existing up"). While off the slot is the empty reserved gap that overflows out of sight.
const MAP_CONTROL_ORDER = ['atc-fab-control', 'voice-ctrl', 'orient-ctrl', 'follow-ctrl', 'follow-me-ctrl',
  'editlock-ctrl', 'measure-ctrl', 'assistant-fab-control', 'rotate-ctrl'];
// How far the bottom-right control column reaches in from the right edge, for what sits beside it
// (coordinates, the Zulu clock, the empty-route hint) -- measured on the phone deck, where a short
// screen wraps the column into a second one (style.css) and the fixed 52/66 px clearance let the
// second column land on the coordinates and the hint. One column: the CSS default, untouched.
function syncMapControlClearance() {
  const root = document.documentElement;
  const corner = document.querySelector('.leaflet-bottom.leaflet-right');
  // Scrolling (placeRightColumn), any of its controls may stand beside the coordinates, the dial too.
  if (corner && corner.classList.contains('right-col-scroll')) {
    const clear = 'calc(' + (document.body.classList.contains('deck-on') ? 74 : 62) + 'px + env(safe-area-inset-right, 0px))';
    root.style.setProperty('--navaid-map-ctrl-clear', clear);
    root.style.setProperty('--navaid-map-ctrl-clear-low', clear);
    root.style.removeProperty('--navaid-map-ctrl-wrapped');
    return;
  }
  if (!corner || !document.body.classList.contains('deck-on')) {
    root.style.removeProperty('--navaid-map-ctrl-clear');
    root.style.removeProperty('--navaid-map-ctrl-clear-low');
    root.style.removeProperty('--navaid-map-ctrl-wrapped');
    return;
  }
  const box = corner.getBoundingClientRect();
  // The bottom row -- the legend, its route totals, the coordinates -- only has to clear the
  // controls that come down to it. A wrapped second column starts at the top (#2932), so counting
  // it there squeezed the totals to two lines on a 360x640 phone once the in-flight buttons were
  // always shown (dim, never hide).
  const dock = document.querySelector('.legend-ctrl.legend-docked');
  const coords = document.getElementById('coord-readout');
  const tops = [box.bottom - 120];
  for (const el of [dock, coords]) if (el && el.getClientRects().length) tops.push(el.getBoundingClientRect().top);
  const bandTop = Math.min(...tops);
  let left = Infinity, right = -Infinity, leftLow = Infinity;
  for (const el of corner.children) {
    if (el.offsetParent === null || getComputedStyle(el).position === 'absolute') continue;   // readouts sit beside, not in, the column
    if (el.classList.contains('atc-fab-off')) continue;     // the ATC slot while off: empty, nothing to clear
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    left = Math.min(left, r.left); right = Math.max(right, r.right);
    if (r.bottom > bandTop) leftLow = Math.min(leftLow, r.left);
  }
  // Wrapped when the column is more than one control wide.
  const wrapped = Number.isFinite(left) && right - left > 70;
  if (wrapped) {
    root.style.setProperty('--navaid-map-ctrl-clear', Math.ceil(box.right - left + 8) + 'px');
    root.style.setProperty('--navaid-map-ctrl-wrapped', '1');
    if (Number.isFinite(leftLow)) root.style.setProperty('--navaid-map-ctrl-clear-low', Math.ceil(box.right - leftLow + 8) + 'px');
    else root.style.removeProperty('--navaid-map-ctrl-clear-low');
  } else {
    root.style.removeProperty('--navaid-map-ctrl-clear');
    root.style.removeProperty('--navaid-map-ctrl-clear-low');
    root.style.removeProperty('--navaid-map-ctrl-wrapped');
  }
}
// The right-hand column, as the left one (placeEditColumn): where the screen is too short for it, it
// scrolls. A phone wrapped it into a second column and a short desktop window pushed its top buttons
// off the screen (asked: "the left buttons scroll is great, do the same for the right side").
// A scroller clips what hangs out of it, so what lies BESIDE the column -- the coordinates, the clock,
// the VOR and wind lines, the credits -- moves to a corner of its own meanwhile (.map-readouts).
function placeRightColumn() {
  const all = document.querySelectorAll('.leaflet-control-container .leaflet-bottom.leaflet-right');
  const corner = [...all].find(c => !c.classList.contains('map-readouts'));
  if (!corner || typeof map === 'undefined' || !map) return;
  const mapBox = map.getContainer().getBoundingClientRect(), deck = document.body.classList.contains('deck-on');
  let side = document.querySelector('.map-readouts');
  const beside = (el) => el.classList.contains('leaflet-control-attribution') || getComputedStyle(el).position === 'absolute';
  // What the column needs, whether it scrolls now or not.
  let tall = 0;
  for (const el of corner.children) {
    if (el.offsetParent === null || el.classList.contains('atc-fab-off') || beside(el)) continue;
    const cs = getComputedStyle(el);
    tall += el.offsetHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
  }
  const bar = document.getElementById('deck-bar');
  const foot = deck && bar && bar.getClientRects().length ? bar.getBoundingClientRect().top : mapBox.bottom;
  // Under the phone's strip; on a desktop under what reaches over this edge: the menu bar, or the search
  // card in Hebrew.
  let top = mapBox.top + 8;
  const over = deck ? ['deck-strip'] : ['toolbar', 'search-overlay'];
  for (const id of over) {
    const el = document.getElementById(id), r = el && !el.classList.contains('hidden') && el.getClientRects().length ? el.getBoundingClientRect() : null;
    if (r && r.right > mapBox.right - 60 && r.top < mapBox.top + 160) top = Math.max(top, r.bottom + 8);
  }
  const room = Math.floor(foot - top - (deck ? 0 : 20)), scroll = tall > room + 1, was = corner.classList.contains('right-col-scroll');
  // A position being typed in the readout: moving it closes the keyboard and the typing with it (a phone's
  // keyboard is what shortens the screen). It is placed when the typing ends (focusout).
  const typing = document.activeElement;
  if (scroll !== was && typing && typing.tagName === 'INPUT' && (corner.contains(typing) || (side && side.contains(typing)))) return;
  if (scroll) {
    if (!side) { side = document.createElement('div'); side.className = 'leaflet-bottom leaflet-right map-readouts'; corner.after(side); if (window.watchReadouts) watchReadouts(side); }
    for (const el of [...corner.children]) if (beside(el)) side.appendChild(el);
    const h = Math.max(100, room) + 'px';
    if (corner.style.getPropertyValue('--right-col-h') !== h) corner.style.setProperty('--right-col-h', h);
  }
  if (scroll !== was) {
    corner.classList.toggle('right-col-scroll', scroll);
    if (!scroll && side) { corner.append(...side.children); side.remove(); orderMapControls(corner); }
    corner._fromTop = 0;             // it opens at its top button, as the left column
  }
  if (!scroll) return;
  if (!corner._moreWired) {
    corner._moreWired = true;
    corner.addEventListener('scroll', () => { corner._fromTop = rightColumnFromTop(corner); rightColumnMore(corner); }, { passive: true });
    if (window.L && L.DomEvent) L.DomEvent.disableScrollPropagation(corner);
  }
  // Its place is kept, not reset: only a column that became longer or shorter is put back where it was.
  // (Put to the top on every pass, it jumped back at each turn of the wheel: reported.)
  const len = corner.scrollHeight - corner.clientHeight;
  if (corner._len !== len || scroll !== was) { corner._len = len; keepRightColumnPlace(corner); }
  rightColumnMore(corner);
}
// How far it is scrolled from its top. The phone's column is reversed (style.css): it counts from 0 at the
// foot down to minus its length at the top.
function rightColumnFromTop(corner) {
  return getComputedStyle(corner).flexDirection === 'column-reverse' ? corner.scrollHeight - corner.clientHeight + corner.scrollTop : corner.scrollTop;
}
function keepRightColumnPlace(corner) {
  if (!corner.classList.contains('right-col-scroll')) return;
  const by = (corner._fromTop || 0) - rightColumnFromTop(corner);
  if (Math.abs(by) > 1) corner.scrollTop += by;
}
// Faded at either end while there is more that way.
function rightColumnMore(corner) {
  const up = rightColumnFromTop(corner), down = corner.scrollHeight - corner.clientHeight - up;
  for (const [k, more] of [['--more-up', up], ['--more-down', down]]) {
    const v = more > 6 ? '24px' : '0px';
    if (corner.style.getPropertyValue(k) !== v) corner.style.setProperty(k, v);
  }
}
window.placeRightColumn = placeRightColumn;
(function watchMapControlClearance() {
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; placeRightColumn(); syncMapControlClearance(); }); } };
  addEventListener('resize', later);
  const start = () => {
    const corner = document.querySelector('.leaflet-bottom.leaflet-right');
    if (!corner) { setTimeout(start, 500); return; }
    if (typeof ResizeObserver === 'function') new ResizeObserver(later).observe(corner);
    new MutationObserver(later).observe(corner, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    new MutationObserver(later).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    corner.parentElement.addEventListener('focusout', () => setTimeout(later, 0));
    // What it stands under on a desktop: the menu bar wraps, the search card opens and closes.
    for (const el of [document.getElementById('toolbar'), document.getElementById('search-overlay')]) {
      if (!el) continue;
      if (typeof ResizeObserver === 'function') new ResizeObserver(later).observe(el);
      new MutationObserver(later).observe(el, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    }
    later();
  };
  start();
})();

function orderMapControls(corner) {
  if (!corner) return;
  const rank = (el) => {
    // The ATC slot while the feature is off is an empty, reserved gap: at the top of the column,
    // so on a short screen it is what overflows, not the voice button (reported).
    if (el.classList && el.classList.contains('atc-fab-off')) return -1;
    for (let i = 0; i < MAP_CONTROL_ORDER.length; i++) {
      if (el.classList && el.classList.contains(MAP_CONTROL_ORDER[i])) return i;
    }
    return MAP_CONTROL_ORDER.length;      // anything unknown (zoom, scale) keeps the bottom
  };
  const rows = Array.prototype.slice.call(corner.children);
  const sorted = rows.slice().sort((a, b) => rank(a) - rank(b));
  // The phone's column is a reversed flex column (it wraps into a second column on a short
  // screen, see style.css), where the DOM order reads bottom-up: `order` puts it back.
  // Zoom, which ranks last, therefore stays at the bottom.
  sorted.forEach((el, i) => { el.style.order = String(sorted.length - i); });
  // Only touch the DOM when the order actually differs: this runs on every fix.
  for (let i = 0; i < sorted.length; i++) {
    // Taking them out and in again loses a scrolled column's place.
    if (rows[i] !== sorted[i]) { sorted.forEach(el => corner.appendChild(el)); keepRightColumnPlace(corner); return; }
  }
}
window.orderMapControls = orderMapControls;

// One line-icon set for the whole in-flight column: 24-unit box, 2-unit round strokes in
// currentColor, so the button's state colour (style.css, "The in-flight column") drives them.
// The follow target's centre fills while it is holding the map on the aircraft.
const MAP_ICON_OPEN = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"'
  + ' focusable="false" fill="none" stroke="currentColor" stroke-width="2"'
  + ' stroke-linecap="round" stroke-linejoin="round">';
const SPEAKER = '<path d="M3.5 9.5h3.5L11.5 5.5v13L7 14.5H3.5z" fill="currentColor" fill-opacity=".18"/>';
const MAP_ICONS = {
  // A ruler on the slant, with its marks.
  measure: '<path d="M3.5 16.5 16.5 3.5l4 4-13 13z"/><path d="M7 13l2 2M10 10l1.6 1.6M13 7l2 2"/>',
  voiceOn: SPEAKER + '<path d="M15 9a4.2 4.2 0 0 1 0 6M17.8 6.3a8 8 0 0 1 0 11.4"/>',
  voiceOff: SPEAKER + '<path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
  followOn: '<circle cx="12" cy="12" r="6.8"/><path d="M12 2.2v3M12 18.8v3M2.2 12h3M18.8 12h3"/>'
    + '<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
  followOff: '<circle cx="12" cy="12" r="6.8"/><path d="M12 2.2v3M12 18.8v3M2.2 12h3M18.8 12h3"/>'
    + '<circle cx="12" cy="12" r="2.2"/>',
  share: '<circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/>'
    + '<path d="M8.3 8.3a5.2 5.2 0 0 0 0 7.4M15.7 8.3a5.2 5.2 0 0 1 0 7.4'
    + 'M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4"/>',
  lockShut: '<rect x="5" y="10.5" width="14" height="10" rx="2.2" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"/>',
  lockOpen: '<rect x="5" y="10.5" width="14" height="10" rx="2.2" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.3-1.4"/>',
  // Headphones: the live ATC launcher, same outlined family.
  headset: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/>'
    + '<rect x="3.5" y="13.5" width="4" height="6.5" rx="1.5" fill="currentColor" fill-opacity=".18"/>'
    + '<rect x="16.5" y="13.5" width="4" height="6.5" rx="1.5" fill="currentColor" fill-opacity=".18"/>',
  // The phone's edit column (top left), same family.
  addWp: '<path d="M12 21.5s-6.5-5.9-6.5-11a6.5 6.5 0 0 1 13 0c0 5.1-6.5 11-6.5 11z"'
    + ' fill="currentColor" fill-opacity=".18"/><path d="M12 7.3v6.4M8.8 10.5h6.4"/>',
  addNote: '<path d="M5 4.5h14v10l-5 5H5z" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M14 19.5v-5h5M8.5 8.5h7M8.5 12h4.5"/>',
  connector: '<path d="M5 19 19 5"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/>',
  // Frequency arrow: the frequency-change callout's own lightning arrow.
  freqArrow: '<path d="M20.5 5.5 11 10l3.5 4.5L6.5 18"/><path d="M9.6 14.2 3.5 19.5l8 .3z" fill="currentColor"/>',
  // Quick layers: the map's sheets, stacked -- the chart and what lies on it.
  layers: '<path d="M12 4 3.5 8.5 12 13l8.5-4.5z" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="m3.5 12.2 8.5 4.5 8.5-4.5M3.5 15.9l8.5 4.6 8.5-4.6"/>',
  // Route check: the plan, checked -- a tick in the same outlined family.
  routeCheck: '<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="m8 12.4 2.7 2.7L16.2 9.4"/>',
  undo: '<path d="M9 14.5 4 9.5l5-5"/><path d="M4 9.5h10a5.5 5.5 0 0 1 0 11h-3.5"/>',
  clearMap: '<path d="M6.2 7.5 7.3 20h9.4l1.1-12.5" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M4 7.5h16M9.5 7.5V4.5h5v3M10.3 11v5.5M13.7 11v5.5"/>',
  // Fit: the four corners of a frame, "[ ]" -- the page, or the route, brought to the screen.
  fitFrame: '<rect x="8" y="8" width="8" height="8" rx="1" fill="currentColor" fill-opacity=".18" stroke="none"/>'
    + '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9'
    + 'M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  // Pilot details: a head and shoulders, the same outlined family. Opens Settings -> Pilot.
  pilotInfo: '<circle cx="12" cy="8" r="3.4" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M5.5 19.5a6.5 6.5 0 0 1 13 0"/>',
  // Hide route: a route itself -- waypoints joined by legs. The lit state and title say whether
  // it is hidden or shown; the icon names what the button acts on.
  route: '<path d="M4 18.5 10 8.5 15 14 20 5.5"/>'
    + '<circle cx="4" cy="18.5" r="1.9" fill="currentColor" stroke="none"/>'
    + '<circle cx="10" cy="8.5" r="1.9" fill="currentColor" stroke="none"/>'
    + '<circle cx="15" cy="14" r="1.9" fill="currentColor" stroke="none"/>'
    + '<circle cx="20" cy="5.5" r="1.9" fill="currentColor" stroke="none"/>',
  // The same route, struck through: shown on the button while the route is hidden.
  routeHidden: '<path d="M4 18.5 10 8.5 15 14 20 5.5"/>'
    + '<circle cx="4" cy="18.5" r="1.9" fill="currentColor" stroke="none"/>'
    + '<circle cx="10" cy="8.5" r="1.9" fill="currentColor" stroke="none"/>'
    + '<circle cx="15" cy="14" r="1.9" fill="currentColor" stroke="none"/>'
    + '<circle cx="20" cy="5.5" r="1.9" fill="currentColor" stroke="none"/>'
    + '<path d="M3.5 4.5 20.5 20"/>',
};
function setMapIcon(btn, name) {
  if (!btn || btn.dataset.icon === name) return;
  btn.innerHTML = MAP_ICON_OPEN + MAP_ICONS[name] + '</svg>';
  btn.dataset.icon = name;
}

// Voice alerts, as a map control rather than only a checkbox buried in View/Set: it is a
// thing a pilot turns on WHILE flying (the cabin got noisy, or a passenger is asleep), and a
// toggle you have to open a menu for is one you leave where it is. Same square as the
// orientation and follow-lock buttons, directly above them, and shown on the same condition:
// only while a fix is driving the map, since there is nothing to announce otherwise.
const voiceCtrl = L.control({ position: 'bottomright' });
voiceCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control voice-ctrl');
  wrap.innerHTML = '<button id="voice-toggle" type="button" aria-pressed="false"></button>';
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
voiceCtrl.addTo(map);
const voiceBtn = document.getElementById('voice-toggle');
// Why the voice button is dimmed, or '' when it is live. Every spoken alert follows the route --
// the leg and next-leg calls, altitude, TOP, drift and off-route, the destination's ATIS, hours
// and the last landing -- and is set off by the position, so both are needed (reported: "the voice
// button is enabled on my app even when no location"). No route first: it is the bigger gap.
function voiceDimWhy() {
  if (!(state.waypoints && state.waypoints.length >= 2)) return S.whyVoiceNoRoute || 'Spoken alerts follow your route: draw a route first.';
  const live = typeof gpsPositionLive === 'function' && gpsPositionLive();
  if (!live) return S.whyVoiceNoPosition || 'Spoken alerts follow your position along the route: turn on Location';
  return '';
}
window.voiceDimWhy = voiceDimWhy;
function refreshVoiceControl() {
  const wrap = voiceBtn && voiceBtn.parentNode;
  if (!wrap) return;
  // Always there (dim, never hide); dimmed, with the reason, until there is something to speak
  // about (voiceDimWhy): a route AND a position.
  wrap.style.display = '';
  if (typeof setButtonWhy === 'function') setButtonWhy(voiceBtn, voiceDimWhy() || null);
  orderMapControls(wrap.parentNode);
  const on = window.voiceAlerts === true;
  setMapIcon(voiceBtn, on ? 'voiceOn' : 'voiceOff');
  voiceBtn.classList.toggle('voice-on', on);
  // Every place that starts or stops a live position already calls this -- it is the app's
  // one notification that a fix has begun or ceased driving the map -- and the map clock
  // hides itself on the same transition.
  if (window.NavAid && NavAid.refreshMapClock) NavAid.refreshMapClock();
  voiceBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  const label = on ? (S.voiceOnTitle || 'Alerts are spoken — tap to silence them')
                   : (S.voiceOffTitle || 'Alerts are silent — tap to have them spoken');
  voiceBtn.setAttribute('aria-label', label);
  // While dimmed the title is the reason (setButtonWhy); the label waits to be put back.
  if (voiceBtn.dataset.why) voiceBtn.dataset.whyTitle = label; else voiceBtn.title = label;
}
window.refreshVoiceControl = refreshVoiceControl;
refreshVoiceControl();
voiceBtn.onclick = () => {
  window.voiceAlerts = !(window.voiceAlerts === true);
  try { localStorage.setItem(VOICE_ALERTS_KEY, window.voiceAlerts ? '1' : '0'); } catch (err) { /* */ }
  // Silence means silence, including whatever is mid-sentence or already queued behind it.
  // A pilot who presses this in a busy circuit is not asking for one more alert first.
  if (!window.voiceAlerts && typeof gpsStopSpeaking === 'function') gpsStopSpeaking();
  refreshVoiceControl();
  // Say which way it went. A speaker icon that has just changed state tells you nothing you
  // can check -- there is no sound to hear until the next alert, which may be ten minutes off,
  // so a pilot pressing it in flight has no way to know whether they just enabled or silenced
  // it. The toast is the confirmation; it costs one line and disappears on its own.
  if (typeof showToast === 'function') {
    showToast(window.voiceAlerts ? (S.voiceOnToast || 'Audio alerts on')
                                 : (S.voiceOffToast || 'Audio alerts off'));
  }
};

const orientCtrl = L.control({ position: 'bottomright' });
orientCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control orient-ctrl');
  wrap.innerHTML = '<button id="orient-toggle" type="button" aria-pressed="false"></button>';
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
orientCtrl.addTo(map);
const orientBtn = document.getElementById('orient-toggle');

// The in-flight controls draw their own icons rather than borrowing emoji, which rendered
// differently on every phone and said nothing about aviation. The follow button is a target
// -- a ring, four ticks and a centre -- because that is what it does: hold the chart on one
// point. The orientation button is a compass needle that points where the aircraft is going,
// the convention ForeFlight, Garmin Pilot and Google Maps all settled on.
// `deg` turns the needle: the track being flown when the chart is north-up, and north
// itself when the chart is turned to the track, so the needle always points at something
// real on the screen. `hdg` is the track in degrees, written under the needle while a fix
// is driving the map -- the number a pilot reads back, so the caller passes it magnetic.
// Both angles are wrapped into 0-359 before they are used: a device that reports -1 (or a
// computed course that has gone round the back) rendered as the readout '0-1'.
const compassDeg = (v) => ((Math.round(v) % 360) + 360) % 360;
function compassIconSvg(deg, hdg) {
  const readout = Number.isFinite(hdg)
    ? '<span class="orient-hdg">' + String(compassDeg(hdg)).padStart(3, '0') + '\u00b0</span>'
    : '';
  return '<span class="orient-face">'
    + '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" focusable="false">'
    + '<circle cx="12" cy="12" r="9.3" fill="none" stroke="currentColor" stroke-width="2"/>'
    + '<g transform="rotate(' + (Number.isFinite(deg) ? compassDeg(deg) : 0) + ' 12 12)">'
    + '<path d="M12 4.6 15 12H9z" fill="' + tune('compassNeedleColor') + '"/>'
    + '<path d="M12 19.4 9 12h6z" fill="currentColor" fill-opacity=".55"/>'
    + '</g></svg>' + readout + '</span>';
}

// One orientation control serves whichever aircraft currently drives the map. A follower link
// has no local GPS fix, so reading gpsOwn alone hid the button and could only rotate to an old
// device heading left from an earlier session.
function mapAircraftTrack() {
  const following = window.NavAid && NavAid.followMe &&
    typeof NavAid.followMe.viewing === 'function' && NavAid.followMe.viewing();
  if (following && typeof NavAid.followMe.viewerFix === 'function') {
    const fix = NavAid.followMe.viewerFix();
    return fix && Number.isFinite(fix.trk) ? fix.trk : null;
  }
  return (typeof gpsOwn === 'object' && gpsOwn && Number.isFinite(gpsOwn.hdg)) ? gpsOwn.hdg : null;
}

// Point the map so the aircraft's track is up the screen. Leaflet's bearing is the angle
// the MAP is rotated by, so holding a heading of h up means rotating by 360 - h.
function applyHeadingUp() {
  if (!headingUpOn || typeof map.setBearing !== 'function') return;
  const hdg = mapAircraftTrack();
  if (hdg == null) return;                       // no heading yet: leave the map as it is
  const want = ((360 - hdg) % 360 + 360) % 360;
  const now = map.getBearing ? map.getBearing() : 0;
  // A degree of GPS scatter is not worth redrawing the whole chart for -- and rotating on
  // every fix makes the map shimmer. Move when the difference is worth the redraw.
  const diff = Math.abs(((want - now + 540) % 360) - 180);
  if (diff < (typeof tune === 'function' ? tune('headingUpMinDeltaDeg') : 2)) return;
  map.setBearing(want);
}
window.applyHeadingUp = applyHeadingUp;

function refreshOrientControl() {
  // Location / recording / simulator on or off changes what the dial's number means. Through
  // the hook the dial publishes once it exists: this can run before its consts are set up.
  if (typeof window.refreshDialReady === 'function') window.refreshDialReady();
  const wrap = orientBtn && orientBtn.parentNode;
  if (!wrap) return;
  const ownShip = typeof gpsPositionLive === 'function' ? gpsPositionLive() : false;
  const following = !!(window.NavAid && NavAid.followMe &&
    typeof NavAid.followMe.viewing === 'function' && NavAid.followMe.viewing());
  const tracking = ownShip || following;
  wrap.style.display = '';
  orderMapControls(wrap.parentNode);
  // Three states, not two: the dial can leave the chart pointing anywhere, and a button
  // that still claimed "north up" over a map turned 40 degrees would be describing
  // something else. Rotated-by-hand reads as its own state, and tapping straightens up.
  const bearing = (typeof mapBearing === 'function') ? Math.round(mapBearing()) : 0;
  const rotated = !headingUpOn && ((bearing % 360) + 360) % 360 !== 0;
  // Heading-up turns the chart, so north is what moves: point the needle at north. North-up
  // leaves the chart still, so the needle points where the aircraft is going.
  const trk = mapAircraftTrack();
  const needle = headingUpOn ? ((bearing % 360) + 360) % 360 : (trk == null ? 0 : trk);
  // The needle is geometry on the chart, so it stays true. The number is the heading a pilot
  // reads back, so it is magnetic like the strip beside it: the button showed 354 while the
  // strip said 349, the variation between the two.
  orientBtn.innerHTML = compassIconSvg(needle, trk == null ? trk : toMagnetic(trk));
  orientBtn.classList.toggle('orient-on', headingUpOn);
  orientBtn.classList.toggle('orient-rotated', rotated);
  orientBtn.setAttribute('aria-pressed', headingUpOn ? 'true' : 'false');
  const label = headingUpOn ? (S.orientHeadingUp || 'Heading up — tap for north up')
                            : (rotated ? (S.orientRotated || 'Map rotated — tap for north up')
                                       : (S.orientNorthUp || 'North up — tap to hold your heading up'));
  orientBtn.title = label;
  orientBtn.setAttribute('aria-label', label);
  // Always shown (dim, never hide). With no aircraft there is no heading to hold up: dimmed, and a
  // tap says why -- unless the chart has been turned by hand, when a tap still straightens it.
  if (typeof setButtonWhy === 'function') {
    setButtonWhy(orientBtn, (tracking || rotated) ? null
      : (S.whyOrientNoPosition || 'Heading up turns the chart with your track: turn on Location'));
  }
}
window.refreshOrientControl = refreshOrientControl;

orientBtn.onclick = () => {
  const bearing = (typeof mapBearing === 'function') ? ((Math.round(mapBearing()) % 360) + 360) % 360 : 0;
  // From a hand-rotated chart the useful next step is straightening up, not jumping
  // into heading-up: the pilot who turned the dial is looking at something.
  // Same reason as the voice button: the icon changes, but on a chart that is already north-up
  // (or already turning with the aircraft) there is nothing visible to confirm WHICH state was
  // just chosen. One line, gone on its own.
  let toast = null;
  if (!headingUpOn && bearing !== 0) {
    if (typeof map.setBearing === 'function') map.setBearing(0);
    toast = S.orientNorthToast || 'North up';
  } else {
    headingUpOn = !headingUpOn;
    try { localStorage.setItem(HEADING_UP_KEY, headingUpOn ? '1' : '0'); } catch (e) { /* */ }
    if (headingUpOn) applyHeadingUp();
    else if (typeof map.setBearing === 'function') map.setBearing(0);
    toast = headingUpOn ? (S.orientHeadingToast || 'Heading up')
                        : (S.orientNorthToast || 'North up');
  }
  if (toast && typeof showToast === 'function') showToast(toast);
  refreshOrientControl();
  if (typeof refreshDial === 'function') refreshDial();
};
// Turning the dial by hand is taking control: heading-up stops fighting it, rather than
// snapping the chart back on the next fix and leaving the dial feeling broken.
function orientNoteManualRotation() {
  if (headingUpOn) {
    headingUpOn = false;
    try { localStorage.setItem(HEADING_UP_KEY, '0'); } catch (e) { /* */ }
  }
  refreshOrientControl();
}
window.orientNoteManualRotation = orientNoteManualRotation;
refreshOrientControl();
// Any rotation at all -- dial, keyboard, a restored view -- refreshes the button, so what
// it says and what the chart does cannot drift apart.
map.on('rotate rotateend', () => refreshOrientControl());

// --- follow lock — a map control next to the rotation dial -----------
// A standing choice, not a per-fix one: ON keeps the aircraft centred (after the pan/zoom
// grace, see followResumeMs), OFF leaves the map where the pilot put it. It only appears
// while a real fix is driving the own-ship -- with nothing to follow it would be a switch
// for nothing.
const followCtrl = L.control({ position: 'bottomright' });
followCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control follow-ctrl');
  wrap.innerHTML = '<button id="follow-lock" type="button" aria-pressed="true"></button>';
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
followCtrl.addTo(map);
const followBtn = document.getElementById('follow-lock');
// Shown only while tracking, and only in step with the switch itself: one function owns
// both, so the icon can never say one thing while the map does another.
function refreshGpsFollowControl() {
  // The share control appears and disappears with the same position source.
  if (typeof refreshFollowMeMapControl === 'function') refreshFollowMeMapControl();
  const wrap = followBtn && followBtn.parentNode;
  if (!wrap) return;
  const tracking = typeof gpsPositionLive === 'function' ? gpsPositionLive() : false;
  // Always shown (dim, never hide): with no position there is no aircraft to hold the map on.
  wrap.style.display = '';
  orderMapControls(wrap.parentNode);
  const on = typeof gpsFollow === 'undefined' ? true : gpsFollow;
  // The VOR symbol, not a padlock: this one holds the MAP ONTO the aircraft, and the padlock
  // belongs to the edit lock below, which is a lock in the ordinary sense -- it refuses
  // input. Red and lit when it is holding, grey when the map is the pilot's to move.
  setMapIcon(followBtn, on ? 'followOn' : 'followOff');
  followBtn.classList.toggle('follow-on', on);
  followBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  const label = on ? (S.followLockOn || 'Following the aircraft — tap to stop following')
                   : (S.followLockOff || 'Not following — tap to follow the aircraft');
  followBtn.title = label;
  followBtn.setAttribute('aria-label', label);
  if (typeof setButtonWhy === 'function') {
    setButtonWhy(followBtn, tracking ? null
      : (S.whyFollowNoPosition || 'Follow keeps your aircraft in view: turn on Location'));
  }
}
// --- Follow me — beside the follow lock, and only while there is a position to share -----
// It lived in the Export menu, which is where you go to save a file, not where you are
// looking while the aeroplane is moving. Sharing is something a pilot decides in the air, so
// the control belongs with the other two that only exist while a fix is driving the map.
const followMeCtrl = L.control({ position: 'bottomright' });
followMeCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control follow-me-ctrl');
  wrap.innerHTML = '<button id="follow-me-map" type="button" aria-pressed="false"></button>';
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
followMeCtrl.addTo(map);
const followMeBtn = document.getElementById('follow-me-map');
function refreshFollowMeMapControl() {
  const wrap = followMeBtn && followMeBtn.parentNode;
  if (!wrap) return;
  const F = (window.NavAid && window.NavAid.followMe) || null;
  const live = (typeof gpsPositionLive === 'function' && gpsPositionLive())
    || (typeof gpsRecording !== 'undefined' && gpsRecording);
  const offered = typeof tune === 'function' && tune('featureFollowMe') === true;
  // Only the gist removes it (featureFollowMe). Without a position there is nothing to share:
  // dimmed, and a tap says so -- unless a share is already running, which a tap must still stop.
  wrap.style.display = offered ? '' : 'none';
  orderMapControls(wrap.parentNode);
  const status = F && typeof F.status === 'function' ? F.status() : 'idle';
  const active = status !== 'idle';
  setMapIcon(followMeBtn, 'share');
  followMeBtn.classList.toggle('follow-me-on', status === 'connected');
  followMeBtn.classList.toggle('follow-me-pending', active && status !== 'connected');
  followMeBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  const label = status === 'connected'
    ? (S.followMeSharingNow || 'Sharing your position — tap to stop')
    : status === 'reconnecting'
      ? (S.followMeReconnecting || 'Follow me: reconnecting — tap to stop')
      : status === 'connecting'
        ? (S.followMeConnecting || 'Follow me: connecting — tap to stop')
        : status === 'stopping'
          ? (S.followMeStopping || 'Follow me: stopping — clearing the last position')
          : (S.tbFollowMeTitle || 'Share a best-effort live position link');
  followMeBtn.title = label;
  followMeBtn.setAttribute('aria-label', label);
  if (typeof setButtonWhy === 'function') {
    setButtonWhy(followMeBtn, (live || active) ? null
      : (S.followMeNoFix || 'Follow me needs a position: turn on Location or Record first.'));
  }
}
window.refreshFollowMeMapControl = refreshFollowMeMapControl;
followMeBtn.onclick = () => {
  const btn = document.getElementById('follow-me');
  if (btn) btn.click();                 // one behaviour, in the menu and on the map
  setTimeout(refreshFollowMeMapControl, 0);
};
refreshFollowMeMapControl();

followBtn.onclick = () => {
  const on = !gpsFollow;
  if (typeof gpsSetFollow === 'function') gpsSetFollow(on);
  // Turning it ON recentres, which is its own confirmation; turning it OFF looks like nothing
  // happening -- exactly when the pilot needs to know no fix will move the map from now on.
  if (typeof showToast === 'function') {
    showToast(on ? (S.followOnToast || 'Following the aircraft')
                 : (S.followOffToast || 'Not following — pan freely'));
  }
};
refreshGpsFollowControl();

// --- edit lock — nothing on the route moves while it is on -----------
// Distinct from the follow lock above: that one is about what the MAP does, this one is about
// what the ROUTE allows. A finger on a phone hits a waypoint disc or a kite as easily as the
// chart behind it, and a nudge rewrites the plan the alerts are measuring against. Locking
// while airborne already happened automatically (see dragLockedNow); this is the same thing on
// purpose, on the ground, for a plan that is finished and only being read.
//
// Always visible, unlike the three above: it is a standing choice about the route, not a
// control that needs a position to mean anything.
const editLockCtrl = L.control({ position: 'bottomright' });
editLockCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control editlock-ctrl');
  wrap.innerHTML = '<button id="edit-lock" type="button" aria-pressed="false"></button>';
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
editLockCtrl.addTo(map);

// --- measure: distance, bearing and time from the aircraft to a point ----------------------
// The legs carry their own distances; this is the other question -- "how far to that, from
// here?" -- without putting anything on the route. Press the ruler, tap a point: with a live
// position (GPS or the simulator) the line runs from the aircraft, follows it, and says the
// distance, the magnetic bearing and the time at the current ground speed. Without one, the
// first tap is the start and the second the end. A tap snaps to a published point the way
// adding a waypoint does. Measuring changes nothing, so the route lock does not stop it.
// Pressing the ruler again puts it away.
// Only from the aircraft: the ruler works while a position is showing (Location, recording or
// the simulator) and is dimmed otherwise, saying why -- while planning, two waypoints already
// give a distance. A measurement left on when the position stops is kept, not drawn, and comes
// back with the position (a reload, a GPS gap).
window.measure = { on: false, from: null, to: null };
function measureOn() { return !!window.measure.on && !!measureLiveFrom(); }
window.measureOn = measureOn;
const measureCtrl = L.control({ position: 'bottomright' });
measureCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control measure-ctrl');
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'measure-btn';
  b.setAttribute('aria-pressed', 'false');
  setMapIcon(b, 'measure');
  b.title = S.measureTitle || 'Measure from the aircraft: tap a point for its distance, bearing and time';
  b.setAttribute('aria-label', b.title);
  b.addEventListener('click', () => measureToggle());
  wrap.appendChild(b);
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
measureCtrl.addTo(map);

// Live ATC launcher. The button's shell is built here, at boot with the other map controls, so
// its slot in the bottom-right column is reserved before first paint -- built later (in the
// phase-2 radio module) it grew the column after paint and shifted every control (a layout
// shift lighthouse flags). atc-radio.js (phase 2) finds it by id and wires play/open and the
// feature gate; before that loads, a tap is a harmless no-op. Ranked by MAP_CONTROL_ORDER.
const atcRadioCtrl = L.control({ position: 'bottomright' });
atcRadioCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control atc-fab-control');
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'tool-atc-radio';
  b.className = 'atc-fab';
  b.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-expanded', 'false');
  setMapIcon(b, 'headset');
  b.title = (typeof S !== 'undefined' && S.atcRadioTitle) || 'ATC radio';
  b.setAttribute('aria-label', b.title);
  // ATC-IL owns playback; the map button opens or closes its embedded page.
  b.addEventListener('click', () => {
    const r = window.atcRadio;
    if (!r) return;
    const modal = document.getElementById('atc-modal');
    if (modal && !modal.classList.contains('hidden') && typeof r.close === 'function') r.close();
    else if (typeof r.open === 'function') r.open();
  });
  wrap.appendChild(b);
  // The wrapper reserves its slot from first paint; the phase-2 feature gate hides only the button.
  // Off (the default), the empty slot ranks at the top of the column from the start, so the
  // radio module arriving later moves nothing.
  const on = atcRadioOffered();
  wrap.classList.toggle('atc-fab-off', !on);
  b.hidden = !on;
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
atcRadioCtrl.addTo(map);

function measureLiveFrom() {
  if (typeof gpsOwn !== 'undefined' && gpsOwn && (gpsRecording || gpsLiveOn)) {
    return typeof gpsShownOwn === 'function' ? gpsShownOwn() : gpsOwn;
  }
  if (typeof simOn !== 'undefined' && simOn && window.simAircraft) return window.simAircraft;
  return null;
}
window.measureLiveFrom = measureLiveFrom;
// The measurement survives a reload (an APK restart, an update, a refresh): what is on screen
// when the app goes is on screen when it comes back. Device-local.
const MEASURE_KEY = 'navaid.measure';
function measureSave() {
  const m = window.measure;
  const pt = (p) => (p ? { lat: p.lat, lng: p.lng, name: p.name || '' } : null);
  try {
    if (m.on) localStorage.setItem(MEASURE_KEY, JSON.stringify({ on: true, from: pt(m.from), to: pt(m.to) }));
    else localStorage.removeItem(MEASURE_KEY);
  } catch (e) { /* storage off: the measurement just does not come back */ }
}
// The button and the body class follow whether measuring is in force: dimmed with its reason
// while no position shows, lit while on. Run with every draw, so a position starting or
// stopping is reflected at once; the DOM is only touched when something changed.
let measureShown = null;
function refreshMeasureControl() {
  const live = !!measureLiveFrom(), active = !!window.measure.on && live;
  const key = live + ':' + active;
  if (key === measureShown) return;
  measureShown = key;
  const b = document.getElementById('measure-btn');
  if (b) {
    setButtonWhy(b, live ? null : (S.whyMeasureNoPosition || 'Measure works from your position: turn on Location'));
    b.classList.toggle('measure-on', active);
    b.setAttribute('aria-pressed', String(active));
  }
  document.body.classList.toggle('measuring', active);
  if (typeof refreshPrimingCursor === 'function') refreshPrimingCursor();   // the primed Add is not lit while measuring
  if (typeof window.refreshEditColumn === 'function') window.refreshEditColumn();   // Clear also clears a measurement
}
window.refreshMeasureControl = refreshMeasureControl;
function measureToggle(on, quiet) {
  const m = window.measure;
  const want = typeof on === 'boolean' ? on : !m.on;
  if (want && !measureLiveFrom()) { refreshMeasureControl(); return; }      // dimmed: nothing to measure from
  m.on = want;
  m.from = null; m.to = null;
  if (m.on && state.mode) setMode(null);   // one map tool at a time
  measureSave();
  refreshMeasureControl();
  if (m.on && !quiet && typeof showToast === 'function') {
    showToast(S.measureHintLive || 'Tap a point: distance and time from the aircraft');
  }
  if (typeof draw === 'function') draw();
}
window.measureToggle = measureToggle;
function measureTap(latlng) {
  if (!measureOn()) return;
  const m = window.measure;
  const r = typeof applyNavSnap === 'function' ? applyNavSnap(latlng, '') : latlng;
  m.from = null;
  m.to = { lat: r.lat, lng: r.lng, name: r.name || '' };
  measureSave();
  if (typeof draw === 'function') draw();
}
window.measureTap = measureTap;
// After the page has loaded, not while ui.js is still being read: a draw from here reached
// code declared further down and threw, which stopped the rest of the file.
function measureRestore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(MEASURE_KEY) || 'null'); } catch (e) { saved = null; }
  if (!saved || !saved.on) return;
  const ok = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: p.lat, lng: p.lng, name: String(p.name || '') } : null;
  // As it was, without the hint -- and kept even before the position is back (Location comes
  // back on a moment after the page): it shows as soon as there is a position to measure from.
  window.measure.on = true;
  window.measure.from = null;
  window.measure.to = ok(saved.to);
  measureSave();
  refreshMeasureControl();
  if (typeof draw === 'function') draw();
}
if (document.readyState === 'complete') setTimeout(measureRestore, 0);
else window.addEventListener('load', () => setTimeout(measureRestore, 0));
const editLockBtn = document.getElementById('edit-lock');
// The button shows whether the route CAN be moved, not merely whether the pilot pressed it.
// Starting a recording or Location locks the route on its own, and a button still showing an
// open padlock while every drag is being refused is a button that lies.
function editLockAutoNow() {
  const ownPosition = typeof gpsMapLocked === 'function' && gpsMapLocked();
  const following = !!(window.NavAid && NavAid.followMe &&
    typeof NavAid.followMe.viewing === 'function' && NavAid.followMe.viewing());
  return ownPosition || following;
}
// The in-flight lock is a default, not a rule: a diversion gets planned in the air, and a
// pilot who means to move a waypoint has to be able to. The exception is deliberate (one tap)
// and lasts only this session -- window.editUnlockOverride is never stored, and every start of
// tracking clears it -- so the next flight begins locked again whatever happened on this one.
function routeEditLocked() {
  if (window.editUnlockOverride === true) return false;
  return editLockAutoNow() || window.editLocked === true;
}
window.routeEditLocked = routeEditLocked;
function refreshEditLockControl() {
  if (!editLockBtn) return;
  // Locking with a map tool armed leaves the pilot pointing at a chart that will refuse the
  // next tap. Drop the tool with the lock -- including when the lock arrives on its own,
  // because a recording started.
  if (typeof routeEditLocked === 'function' && routeEditLocked() &&
      typeof state !== 'undefined' && state.mode) {
    setMode(null);
    if (typeof draw === 'function') draw();
  }
  orderMapControls(editLockBtn.parentNode && editLockBtn.parentNode.parentNode);
  const auto = editLockAutoNow();
  const on = routeEditLocked();
  // The padlock, in its ordinary sense: shut, nothing on the route moves; open, it does.
  setMapIcon(editLockBtn, on ? 'lockShut' : 'lockOpen');
  editLockBtn.classList.toggle('editlock-on', on);
  editLockBtn.classList.toggle('editlock-auto', auto && on);
  editLockBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  const label = (auto && on)
    ? (S.editLockAuto || 'Route is locked while a position is showing — tap to allow moving it')
    : (on ? (S.editLockOn || 'Route is locked — tap to allow moving points and labels')
          : (S.editLockOff || 'Points and labels can be dragged — tap to lock the route'));
  editLockBtn.title = label;
  editLockBtn.setAttribute('aria-label', label);
  if (typeof window.refreshEditColumn === 'function') window.refreshEditColumn();
}
window.refreshEditLockControl = refreshEditLockControl;
refreshEditLockControl();
// --- edit column (top left) -------------------------------------------------------------
// The Build menu's first five commands, one tap away while the map is up: on a phone the menu
// covers the map, and adding a point meant opening it, choosing Add, and finding the map again;
// on the desktop it saves the trip to the menubar. Their lit Add / Add note button is also the
// mode cue and the way out (the blue "Adding waypoints" chip it replaced is gone).
// Same order as the menu (Add waypoint, Add note, Connect spots with Frequency arrow, Undo, Clear map), same round buttons as the
// in-flight column, on the other side of the screen from it. Each one presses the menu's own
// control, so lock rules, the clear question and the undo stack stay in one place.
const editColCtrl = L.control({ position: 'topleft' });
editColCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control edit-col-ctrl');
  // Route check heads the column: it reads the plan the buttons below build, and on a phone the
  // menu it otherwise lives in covers the very map it is about.
  const items = [
    // Quick layers above it: the chart and the overlays a pilot switches most, without the menu.
    ['edit-col-layers', 'layers', 'tbQuickLayersTitle', 'tbQuickLayers'],
    ['edit-col-check', 'routeCheck', 'tbRouteCheckTitle', 'tbRouteCheck'],
    ['edit-col-add', 'addWp', 'tbAddWpTitle', 'tbAddWp'],
    ['edit-col-note', 'addNote', 'tbAddNoteTitle', 'tbAddNote'],
    // One button for both things drawn on the chart, the line and the frequency arrow: the column
    // has no room for another (asked). It opens the two beside it (toggleDrawTools).
    ['edit-col-line', 'connector', 'tbDrawToolsTitle', 'tbDrawTools'],
    ['edit-col-undo', 'undo', 'tbUndoTitle', 'tbUndo'],
    ['edit-col-clear', 'clearMap', 'tbClearTitle', 'tbClear'],
    // Last, under Clear map: the F key's fit, for a phone that has no F key. The selected page
    // frame to the screen, or the route when no page is selected (fitToScreen).
    ['edit-col-fit', 'fitFrame', 'tbFitTitle', 'tbFit'],
    // Under Fit: hide everything the pilot drew (legs, waypoints, notes, labels) for a clean look
    // at the chart underneath, and show it again on a second tap. Lit while hiding; dim when there
    // is nothing drawn to hide (refreshRouteButtons).
    ['edit-col-route', 'route', 'tbRouteHideTitle', 'tbRouteHide'],
    // Under the route toggle: Pilot details (Settings -> Pilot), so the licence/medical/English
    // expiry dates are one tap from the map. A settings window, always usable -- never dimmed.
    ['edit-col-pilot', 'pilotInfo', 'pilotInfoBtnTitle', 'pilotInfoBtn'],
  ];
  // Handlers are attached HERE, on every build: Leaflet rebuilds a control when it moves corner
  // (placeEditColumn: top right on a Hebrew desktop), and buttons wired once by id after the
  // first build were replaced by bare ones -- the column looked right and did nothing.
  const actions = {
    'edit-col-layers': () => toggleQuickLayers(),
    'edit-col-check': () => document.getElementById('route-check-btn').click(),
    'edit-col-add': () => setMode('add'),
    'edit-col-note': () => setMode('note'),
    'edit-col-line': () => toggleDrawTools(),
    'edit-col-undo': () => document.getElementById('undo').click(),
    'edit-col-clear': () => document.getElementById('clear').click(),
    'edit-col-fit': () => { if (typeof fitToScreen === 'function') fitToScreen(); },
    'edit-col-route': () => toggleRouteHidden(),
    'edit-col-pilot': () => { if (typeof window.openPilotSettings === 'function') window.openPilotSettings(); },
  };
  for (const [id, icon, titleKey, nameKey] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = id;
    b.addEventListener('click', actions[id]);
    setMapIcon(b, icon);
    const name = String(S[nameKey] || '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s*\([^)]*\)\s*$/, '');
    b.setAttribute('aria-label', name || S[titleKey] || id);
    b.title = S[titleKey] || name;
    if (id === 'edit-col-pilot' && window.pilotMarkButton) window.pilotMarkButton(b);   // rebuilt: its colour and reason again
    if (id === 'edit-col-layers') { b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false'); }
    if (id === 'edit-col-line') { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); }
    wrap.appendChild(b);
  }
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
editColCtrl.addTo(map);

// On app open, if the pilot has set neither their name nor their licence, blink the Pilot button
// five times to draw attention to it (asked: "pilot name or license missing, blink to draw
// attention", "5 blinks"). Runs once per load; the class is removed when the animation ends.
function maybeBlinkPilotOnBoot() {
  window.__pilotBlinkChecked = true;
  let pic = '', lic = '';
  try {
    const p = (typeof fplProfileRead === 'function') ? fplProfileRead() : {};
    pic = String(p.pic || '').trim(); lic = String(p.license || '').trim();
  } catch (e) { return; }
  if (pic && lic) return;                                   // both set: nothing to nudge
  const b = document.getElementById('edit-col-pilot');
  if (!b) return;
  b.classList.remove('edit-col-blink'); void b.offsetWidth; // restart if already present
  b.classList.add('edit-col-blink');
  b.addEventListener('animationend', () => b.classList.remove('edit-col-blink'), { once: true });
  showPilotNudge(b);
}
// The blink alone was missed (asked: "not visible enough, add some arrow that points to it on
// boot"): a callout beside the button, its arrow at the button, on whichever side has the room
// (the column moves to the other edge in Hebrew). A tap on it opens Pilot. It goes on any other
// tap, a resize, or after pilotNudgeMs (gist; 0 = never shown).
function closePilotNudge() {
  const n = document.getElementById('pilot-nudge');
  if (n) n.remove();
  document.removeEventListener('pointerdown', pilotNudgeOutside, true);
  window.removeEventListener('resize', closePilotNudge);
  clearTimeout(closePilotNudge._t);
}
function pilotNudgeOutside(e) {
  const n = document.getElementById('pilot-nudge');
  if (n && !n.contains(e.target)) closePilotNudge();
}
function showPilotNudge(btn) {
  if (window.__navaidNoPilotNudge) return;                 // the test suite (tests/_setup.js)
  const ms = typeof tune === 'function' ? Number(tune('pilotNudgeMs')) : 5000;
  if (!(ms > 0)) return;
  closePilotNudge();
  const r = btn.getBoundingClientRect();
  if (!r.width || !r.height) return;                       // the column is hidden: nothing to point at
  const toRight = r.left + r.width / 2 < window.innerWidth / 2;
  const n = document.createElement('button');
  n.type = 'button';
  n.id = 'pilot-nudge';
  // The arrow goes on the side facing the button. A flex row starts at the right in Hebrew, so
  // which end that is depends on the writing direction as well as the side.
  const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
  n.className = 'pilot-nudge ' + (toRight ? 'pilot-nudge-right' : 'pilot-nudge-left')
    + (toRight === rtl ? ' pilot-nudge-rev' : '');
  const arrow = document.createElement('span');
  arrow.className = 'pilot-nudge-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'pilot-nudge-text';
  text.textContent = S.pilotNudge || 'Add your pilot details';
  n.append(arrow, text);
  n.addEventListener('click', () => {
    closePilotNudge();
    if (typeof window.openPilotSettings === 'function') window.openPilotSettings();
  });
  document.body.appendChild(n);
  const gap = 10;
  n.style.top = Math.round(r.top + r.height / 2 - n.offsetHeight / 2) + 'px';
  if (toRight) n.style.left = Math.round(r.right + gap) + 'px';
  else n.style.left = Math.round(r.left - gap - n.offsetWidth) + 'px';
  document.addEventListener('pointerdown', pilotNudgeOutside, true);
  window.addEventListener('resize', closePilotNudge);
  closePilotNudge._t = setTimeout(closePilotNudge, ms);
}
window.closePilotNudge = closePilotNudge;
// Wait for the safety notice (EULA) to be gone before nudging: it is a modal over the map, and a
// button blinking behind it is both invisible and wrong. NavAid.disclaimerDone is true once the
// notice is accepted, or at once when it is not shown this launch (same gate the tour/hint use).
// And after the first-launch tour, if there is one (asked: "it should show up only after
// tutorial.. if shown"): tour.js sets NavAid.tourPending before it starts and sends
// navaid-tour-done when it closes.
function blinkPilotWhenReady() {
  const afterTour = () => {
    const N = window.NavAid || {};
    if (N.tourPending || (N.tour && typeof N.tour.active === 'function' && N.tour.active())) {
      window.addEventListener('navaid-tour-done', () => setTimeout(maybeBlinkPilotOnBoot, 300), { once: true });
      return;
    }
    maybeBlinkPilotOnBoot();
  };
  const go = () => setTimeout(afterTour, 300);
  if (window.NavAid && window.NavAid.disclaimerDone) { go(); return; }
  window.addEventListener('navaid-disclaimer-done', go, { once: true });
}
if (document.readyState === 'complete') blinkPilotWhenReady();
else window.addEventListener('load', blinkPilotWhenReady, { once: true });

// --- Quick layers -----------------------------------------------------------------------------
// A popover beside the column's Layers button: the base chart (one of them, a radio list) and the
// overlays a pilot turns on and off most. Every row presses the menu's own control -- the base-map
// select, each layer's checkbox -- so the gist, the APK-only rules and each layer's own loading
// stay in one place, and the popover reads them again each time it opens. A layer the gist has
// taken away is not offered; one this device cannot show is dimmed, saying why.
const QUICK_LAYERS = ['notam-cb', 'airspace-cb', 'airways-cb', 'sigmet-cb', 'airmet-cb', 'show-wind-cb', 'surface-wx-cb', 'airfield-ceiling-cb', 'ims-pwx-cb', 'sigwx-ov-cb', 'traffic-cb', 'plate-enabled-cb'];
// The IMS charts: which one is up (level, valid time) is part of the row, and until their list
// has loaded the menu hides them -- here they are dimmed, saying so.
const QUICK_WX = {
  'ims-pwx-cb': { of: ['ims-pwx-level', 'ims-pwx-time'], none: 'pwxUnavailable' },
  'sigwx-ov-cb': { of: ['sigwx-time'], none: 'sigwxUnavailable' },
};
function quickLayersOpen() { return !!document.getElementById('quick-layers'); }
function closeQuickLayers() {
  const p = document.getElementById('quick-layers');
  if (!p) return false;
  p.remove();
  document.removeEventListener('pointerdown', quickLayersOutside, true);
  document.removeEventListener('keydown', quickLayersKey, true);
  window.removeEventListener('resize', closeQuickLayers);
  const b = document.getElementById('edit-col-layers');
  if (b) { b.classList.remove('edit-col-on'); b.setAttribute('aria-expanded', 'false'); }
  return true;
}
window.closeQuickLayers = closeQuickLayers;
window.quickLayersOpen = quickLayersOpen;
function quickLayersOutside(e) {
  const p = document.getElementById('quick-layers');
  const b = document.getElementById('edit-col-layers');
  if (p && !p.contains(e.target) && !(b && b.contains(e.target))) closeQuickLayers();
}
function quickLayersKey(e) {
  if (e.key !== 'Escape' || !quickLayersOpen()) return;
  e.stopImmediatePropagation(); e.preventDefault();
  closeQuickLayers();
  const b = document.getElementById('edit-col-layers');
  if (b) b.focus();
}
// The label a layer has in the menu (its own bilingual text), without the trailing count.
function quickLayerName(cb) {
  const label = cb.closest('label');
  const span = label && label.querySelector('span[data-i18n]');
  const text = ((span && span.textContent) || (label && label.textContent) || cb.id).trim();
  // The menu's checkbox says what it does ("Show NOTAMs"); a switch in a list of layers names it.
  const bare = text.replace(/^(Show|הצג|הצגת)\s+/u, '');
  return bare.charAt(0).toLocaleUpperCase() + bare.slice(1);
}
function renderQuickLayers(p) {
  p.replaceChildren();
  // The chart itself (View → Layer), not the base map under it: that is what a pilot switches.
  const sel = document.getElementById('layer-select');
  if (sel && sel.options.length) {
    const h = document.createElement('div');
    h.className = 'ql-head'; h.id = 'ql-head-chart';
    h.textContent = S.quickLayersChart || 'Chart';
    const g = document.createElement('div');
    g.className = 'ql-group'; g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-labelledby', h.id);
    for (const o of sel.options) {
      if (o.hidden || o.disabled || o.value === '---') continue;
      const r = document.createElement('button');
      r.type = 'button'; r.className = 'ql-row ql-radio';
      r.setAttribute('role', 'radio');
      r.setAttribute('aria-checked', String(o.value === sel.value));
      r.textContent = o.textContent;
      // Choosing the chart is the whole errand: the popover closes on it. The overlay switches
      // below leave it open, so several can be flipped in one visit.
      r.addEventListener('click', () => {
        if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        closeQuickLayers();
      });
      g.appendChild(r);
    }
    p.append(h, g);
  }
  const h2 = document.createElement('div');
  h2.className = 'ql-head'; h2.id = 'ql-head-layers';
  h2.textContent = S.quickLayersOverlays || 'Layers';
  const g2 = document.createElement('div');
  g2.className = 'ql-group'; g2.setAttribute('aria-labelledby', h2.id);
  for (const id of QUICK_LAYERS) {
    const cb = document.getElementById(id);
    if (!cb) continue;
    // Only the gist removes a control (it hides the layer's frame): such a layer is not offered.
    // Anything else -- nothing in force, this device cannot show it -- is dimmed, never hidden.
    // Some layers' rows are withdrawn one by one instead (row.hidden: surface weather, airfield
    // wind) -- withdrawn just the same.
    const frame = cb.closest('.tb-layer-frame');
    if (frame && frame.style.display === 'none') continue;
    const ownRow = cb.closest('label');
    if (ownRow && ownRow.hidden) continue;
    const t = document.createElement('button');
    t.type = 'button'; t.className = 'ql-row ql-switch';
    t.setAttribute('role', 'switch');
    t.setAttribute('aria-checked', String(!!cb.checked));
    t.dataset.for = id;
    const name = document.createElement('span'); name.textContent = quickLayerName(cb);
    const knob = document.createElement('span'); knob.className = 'ql-knob'; knob.setAttribute('aria-hidden', 'true');
    // A feed's age (NOTAM, AIRMET, SIGMET): the menu card's own Updated line, under the name,
    // so turning a layer on from here says how old its data is too. Same text, same caution.
    const upd = document.getElementById(id.replace(/-cb$/, '-updated'));
    const wx = QUICK_WX[id], noWx = !!wx && !!cb.closest('.tb-group-box[hidden]');
    const updTxt = wx ? (noWx ? '' : wx.of.map(s => { const o = document.getElementById(s).selectedOptions[0]; return o ? o.textContent.trim() : ''; }).filter(Boolean).join(' \u00b7 '))
      : upd && !upd.hidden ? (upd.textContent || '').trim() : '';
    if (updTxt) {
      const col = document.createElement('span'); col.className = 'ql-name';
      const sub = document.createElement('span'); sub.className = 'ql-sub';
      sub.classList.toggle('ql-stale', !!upd && upd.classList.contains('notam-stale'));
      sub.textContent = updTxt;
      col.append(name, sub);
      t.append(col, knob);
    } else {
      t.append(name, knob);
    }
    const label = cb.closest('label');
    // Dimmed as the menu dims it: disabled (not on this device), or idle (setLayerIdle: nothing in
    // force), each with the menu's own reason.
    if (noWx) setButtonWhy(t, S[wx.none]);
    else if (cb.disabled) setButtonWhy(t, (label && label.title) || S.whyUnavailableHere || 'Not available here');
    else if (cb.getAttribute('aria-disabled') === 'true') setButtonWhy(t, cb.dataset.why || S.whyUnavailableHere || 'Not available here');
    t.addEventListener('click', () => {
      if (t.classList.contains('is-dim')) return;          // the shared handler says why
      cb.click();
      renderQuickLayers(p);
    });
    g2.appendChild(t);
  }
  if (g2.children.length) p.append(h2, g2);
}
// Beside the button, on the map side of the column (right of it when the column is on the left,
// left of it on the right), its top at the button's, kept on screen.
function placeQuickLayers(p, b) {
  const r = b.getBoundingClientRect();
  // Room above the phone's bottom bar (deck.js measures it); the list scrolls inside the rest.
  const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--navaid-deck-bar-h')) || 0;
  const bottom = window.innerHeight - (document.body.classList.contains('deck-on') ? bar : 0) - 8;
  p.style.maxHeight = Math.max(160, bottom - Math.max(8, Math.min(r.top, bottom - 160))) + 'px';
  const w = p.offsetWidth, h = p.offsetHeight, gap = 10, m = 8;
  const right = r.left + r.width / 2 < window.innerWidth / 2;
  let x = right ? r.right + gap : r.left - gap - w;
  x = Math.max(m, Math.min(x, window.innerWidth - w - m));
  let y = Math.max(m, Math.min(r.top, bottom - h));
  p.style.left = x + 'px'; p.style.top = y + 'px';
}
function toggleQuickLayers() {
  if (closeQuickLayers()) return;
  const b = document.getElementById('edit-col-layers');
  if (!b) return;
  // The layers are about the chart, and the inspector covered both the popover and the map the
  // pilot was changing (reported on a tablet: LLHZ's panel over the list). Opening it dismisses
  // the inspector, as the legend does.
  if (typeof window.closeInspectorIfOpen === 'function') window.closeInspectorIfOpen();
  const p = document.createElement('div');
  p.id = 'quick-layers';
  p.className = 'quick-layers';
  p.setAttribute('role', 'dialog');
  p.setAttribute('aria-label', S.tbQuickLayersTitle || 'Map layers');
  renderQuickLayers(p);
  document.body.appendChild(p);
  placeQuickLayers(p, b);
  b.classList.add('edit-col-on'); b.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', quickLayersOutside, true);
  document.addEventListener('keydown', quickLayersKey, true);
  // A turn of the phone moves the column (and Leaflet may rebuild it): the popover would be left
  // pointing at nothing, so it closes, and the button opens it again in the right place.
  window.addEventListener('resize', closeQuickLayers);
  const first = p.querySelector('.ql-row[aria-checked="true"], .ql-row');
  if (first) first.focus();
}
// --- Line / frequency arrow -------------------------------------------------------------------
// The column's draw button: a tap opens its two tools beside it, in the Quick layers popover's
// look; choosing one arms it. While one is armed the button is lit, shows that tool's icon, and a
// tap puts it away, like Add and Add note.
function closeDrawTools() {
  const p = document.getElementById('draw-tools');
  if (!p) return false;
  p.remove();
  document.removeEventListener('pointerdown', drawToolsOutside, true);
  document.removeEventListener('keydown', drawToolsKey, true);
  window.removeEventListener('resize', closeDrawTools);
  const b = document.getElementById('edit-col-line');
  if (b) b.setAttribute('aria-expanded', 'false');
  return true;
}
function drawToolsOutside(e) {
  const p = document.getElementById('draw-tools');
  const b = document.getElementById('edit-col-line');
  if (p && !p.contains(e.target) && !(b && b.contains(e.target))) closeDrawTools();
}
function drawToolsKey(e) {
  const p = document.getElementById('draw-tools');
  if (!p) return;
  const b = document.getElementById('edit-col-line');
  if (e.key === 'Escape') {
    closeDrawTools();
    if (b) b.focus();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const rows = [...p.querySelectorAll('.ql-row')];
    const step = e.key === 'ArrowDown' ? 1 : -1;
    rows[(rows.indexOf(document.activeElement) + step + rows.length) % rows.length].focus();
  } else return;
  e.stopImmediatePropagation(); e.preventDefault();
}
function toggleDrawTools() {
  const b = document.getElementById('edit-col-line');
  if (!b || b.classList.contains('is-dim')) return;        // the shared handler says why
  if (closeDrawTools()) return;
  if (state.mode === 'line' || state.mode === 'freq') { setMode(state.mode); return; }   // again: off
  const p = document.createElement('div');
  p.id = 'draw-tools';
  p.className = 'quick-layers draw-tools';
  p.setAttribute('role', 'menu');
  p.setAttribute('aria-label', S.tbDrawTools);
  for (const [mode, icon, name, title] of [
    ['line', 'connector', S.tbAddLine, S.tbAddLineTitle],
    ['freq', 'freqArrow', S.tbAddFreqArrow, S.tbAddFreqArrowTitle],
  ]) {
    const r = document.createElement('button');
    r.type = 'button'; r.className = 'ql-row'; r.dataset.mode = mode; r.title = title;
    r.setAttribute('role', 'menuitem');
    const i = document.createElement('span'); i.setAttribute('aria-hidden', 'true');
    setMapIcon(i, icon);
    const t = document.createElement('span'); t.textContent = name;
    r.append(i, t);
    r.addEventListener('click', () => { closeDrawTools(); setMode(mode); });
    p.appendChild(r);
  }
  document.body.appendChild(p);
  placeQuickLayers(p, b);
  b.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', drawToolsOutside, true);
  document.addEventListener('keydown', drawToolsKey, true);
  window.addEventListener('resize', closeDrawTools);       // as Quick layers: the column moves
  p.querySelector('.ql-row').focus();
}
// Mirrors of the menu's state: map tools lit while armed, Undo dim when there is nothing to
// undo, and editing tools dim while the route is locked.
function refreshEditColumn() {
  const add = document.getElementById('edit-col-add');
  if (!add) return;
  const note = document.getElementById('edit-col-note');
  const line = document.getElementById('edit-col-line');
  const undoBtn = document.getElementById('edit-col-undo');
  const menuUndo = document.getElementById('undo');
  add.classList.toggle('edit-col-on', state.mode === 'add');
  note.classList.toggle('edit-col-on', state.mode === 'note');
  const drawing = state.mode === 'line' || state.mode === 'freq';
  line.classList.toggle('edit-col-on', drawing);
  setMapIcon(line, state.mode === 'freq' ? 'freqArrow' : 'connector');
  add.setAttribute('aria-pressed', String(state.mode === 'add'));
  note.setAttribute('aria-pressed', String(state.mode === 'note'));
  line.setAttribute('aria-pressed', String(drawing));
  const locked = typeof routeEditLocked === 'function' && routeEditLocked();
  // A locked route (the padlock, or a live position) locks all map-edit tools, with the message the
  // lock already uses; otherwise Undo / Clear say when there is nothing for them to do.
  const lockWhy = locked ? (S.editLockBlockedToast || 'Route is locked — unlock it to edit') : null;
  const empty = !(state.waypoints && state.waypoints.length) && !(state.notes && state.notes.length)
    && !(typeof measureOn === 'function' && measureOn())
    // LSA bubbles ticked on a chart other than Low Alt draw nothing (the box stays there, dimmed --
    // never hidden): not something on the map to clear.
    && !document.querySelector('.tb-section[data-sec="weather"] input[type="checkbox"]:checked:not(#lsa-cb[aria-disabled="true"])')
    // A recorded flight shown from Saved routes is cleared too (see the #clear handler).
    && !(typeof shownTracks !== 'undefined' && Array.isArray(shownTracks) && shownTracks.length)
    // So is the A3/A4 page frame: on an otherwise empty map it was the one thing left, and
    // Clear map stayed dimmed ("already empty") with the frame still drawn.
    && !(typeof pageSize !== 'undefined' && pageSize)
    // A reference VOR is cleared too: with only VOR 1 or VOR 2 set, Clear map has work to do.
    && !(typeof vorRef === 'string' && vorRef) && !(typeof vorRef2 === 'string' && vorRef2);
  setButtonWhy(add, lockWhy);
  setButtonWhy(note, lockWhy);
  setButtonWhy(line, lockWhy);
  setButtonWhy(undoBtn, lockWhy || ((menuUndo && menuUndo.disabled) ? (S.whyNothingToUndo || 'Nothing to undo') : null));
  setButtonWhy(document.getElementById('edit-col-clear'), lockWhy || (empty ? (S.whyNothingToClear || 'The map is already empty') : null));
  // The menu's Clear map is the same action: the same dim, the same reason.
  setButtonWhy(document.getElementById('clear'), lockWhy || (empty ? (S.whyNothingToClear || 'The map is already empty') : null));
  // Route check reads the plan, it does not edit it, so the lock leaves it alone; it dims when
  // there is no route to check (two points, as the check itself requires) or the gist has
  // withdrawn the feature.
  const checkBtn = document.getElementById('edit-col-check');
  if (checkBtn) {
    const featureOff = typeof tune === 'function' && tune('featureRouteCheck') === false;
    const noRoute = !(state.waypoints && state.waypoints.length >= 2);
    setButtonWhy(checkBtn, featureOff ? (S.whyRouteCheckOff || 'Route check is switched off')
      : (noRoute ? (S.routeCheckNeedRoute || S.errNeedWps || 'Draw a route first.') : null));
  }
}
window.refreshEditColumn = refreshEditColumn;
refreshEditColumn();
// Hide everything the pilot drew (legs, waypoints, notes, labels) to see the chart underneath,
// and show it again. A transient peek -- not persisted, so a reload always comes up showing the
// route. draw() reads window.routeHidden to skip the route draws; this flips it and redraws.
function setRouteHidden(hidden) {
  window.routeHidden = !!hidden;
  const b = document.getElementById('edit-col-route');
  if (b) {
    b.classList.toggle('edit-col-on', window.routeHidden);
    setMapIcon(b, window.routeHidden ? 'routeHidden' : 'route');   // struck through while hidden
  }
  if (typeof draw === 'function') draw();
}
function toggleRouteHidden() {
  // Nothing drawn means nothing to hide: the button is dimmed, so ignore a stray press.
  const hasDrawn = (state.waypoints && state.waypoints.length) || (state.notes && state.notes.length);
  if (!window.routeHidden && !hasDrawn) return;
  setRouteHidden(!window.routeHidden);
}
window.toggleRouteHidden = toggleRouteHidden;
window.setRouteHidden = setRouteHidden;
// Buttons that act on the route, dimmed while there is not enough route for them to do
// anything -- each with the reason a tap used to refuse with, so the tap still says it
// (setButtonWhy). Before, they all looked live and most answered an empty map with a refusal.
// Called from refreshPrintFit, which draw() runs after every edit.
function refreshRouteButtons() {
  const wps = (state.waypoints || []).length;
  const legs = (state.legs || []).length;
  // Written only when the answer changes: this runs on every draw (pan, zoom, drag), and
  // rewriting the same attributes each frame costs style work for nothing.
  const set = (el, reason) => {
    if (!el) return;
    const r = reason || '';
    if ((el.dataset.why || '') === r && el.hasAttribute('aria-disabled') === !!r) return;
    setButtonWhy(el, r);
  };
  const why = (id, reason) => set(document.getElementById(id), reason);
  const noLegs = legs === 0 ? (S.errNoLegs || 'No legs yet') : '';
  const needTwo = wps < 2 ? (S.errNeedWps || 'Add at least two waypoints first.') : '';
  // Fit frames the route -- or the print page when one is chosen, which needs no route.
  const noFit = !wps && !(typeof pageSize !== 'undefined' && pageSize)
    ? (S.whyNothingToFit || 'Nothing to fit yet — draw a route first.') : '';
  why('fit', noFit);
  why('edit-col-fit', noFit);
  // Hide route: live once anything is drawn (waypoints or notes), dim otherwise. When the drawing
  // is gone, drop the hidden state so a fresh route always comes up visible rather than invisible.
  const notes = (state.notes || []).length;
  const nothingToHide = !wps && !notes;
  // Already inside draw() here, so clear the flag directly rather than via setRouteHidden (which
  // would redraw). The emptied route has nothing to draw this frame anyway.
  if (nothingToHide && window.routeHidden) window.routeHidden = false;
  // Keep the lit state in step every draw: Leaflet rebuilds this control when it changes corner
  // (a Hebrew desktop puts the column top right), and a fresh button would otherwise lose it.
  const rb = document.getElementById('edit-col-route');
  if (rb) {
    rb.classList.toggle('edit-col-on', !!window.routeHidden);
    setMapIcon(rb, window.routeHidden ? 'routeHidden' : 'route');
  }
  why('edit-col-route', nothingToHide ? (S.whyNothingToHide || 'Nothing drawn to hide yet — draw a route first.') : '');
  why('plan', noLegs);
  // The phone bar's Plan also closes an open plan, so it dims only while the plan is closed.
  const deckPlan = document.querySelector('.deck-btn-plan');
  if (deckPlan) set(deckPlan, (typeof fpOpen !== 'undefined' && fpOpen) ? '' : noLegs);
  why('nav-log', noLegs);
  why('share', needTwo);
  why('fly', needTwo);
  why('mosaic-btn', wps ? '' : (S.mosaicEmpty || 'Add route waypoints first.'));
  // Every spoken alert follows the route: with none, nothing would ever be said.
  why('voice-toggle', voiceDimWhy());
  // Route check: the gist withdrawing it keeps its own disabled state (refreshRouteCheckBtn).
  const rc = document.getElementById('route-check-btn');
  if (rc && !(typeof tune === 'function' && tune('featureRouteCheck') === false)) {
    set(rc, wps < 2 ? (S.routeCheckNeedRoute || 'Draw a route first.') : '');
  }
}
window.refreshRouteButtons = refreshRouteButtons;
// Clear map is available while any extra layer is shown, even on an otherwise empty chart.
// Layer handlers persist their own toggles; refreshing here also keeps the Clear button's
// dim cue in step with direct checkbox changes and the quick layer controls.
document.addEventListener('change', e => {
  const target = e.target;
  if (target && target.matches && target.matches('.tb-section[data-sec="weather"] input[type="checkbox"]')) {
    refreshEditColumn();
  }
});
// Desktop placement: top left in both languages -- the same place as on the phone and in
// English, so a pilot switching language finds them where they were (the Hebrew inspector
// and the English search card stand beside them, style.css). Just below the menu bar, which wraps
// taller on a narrow window. The phone keeps it under the strip.
function placeEditColumn() {
  const wrap = document.querySelector('.edit-col-ctrl');
  if (!wrap) return;
  // The Legend button is the column's last and scrolls with it, in every layout (asked: "why is legend
  // special ? it should scroll with all", then for the desktop too).
  const key = document.getElementById('legend-toggle');
  if (key && key.parentElement !== wrap) wrap.append(key);
  const count = [...wrap.querySelectorAll(':scope > button:not(#sim-ctl-map)')]
    .filter(b => getComputedStyle(b).display !== 'none').length;
  const tall = count * 52 - 8;                                   // 44 px buttons, 8 px apart
  if (document.body.classList.contains('deck-on')) {
    // Under the strip (style.css); a phone too short for it, or held sideways, scrolls it above the tab
    // bar, which hid half of the buttons.
    const at = wrap.scrollTop;
    wrap.style.marginTop = ''; wrap.style.maxHeight = '';
    wrap.classList.remove('edit-col-scroll');
    const tabs = document.getElementById('deck-bar'), tr = tabs && tabs.getClientRects().length ? tabs.getBoundingClientRect() : null;
    const room = (tr ? tr.top : window.innerHeight) - wrap.getBoundingClientRect().top - 10;
    if (room < tall) {
      wrap.style.maxHeight = Math.max(100, room + 8) + 'px';
      wrap.classList.add('edit-col-scroll');
      wrap.scrollTop = at;
    }
    wireEditColumnScroll(wrap);
    return;
  }
  const search = document.getElementById('search-overlay');
  const mapBox = map.getContainer().getBoundingClientRect();
  const s = search && !search.classList.contains('hidden') && search.getClientRects().length
    ? search.getBoundingClientRect() : null;
  // The card stands beside the column (style.css); only one dragged over the column's 56 px is in its way.
  const inWay = s && s.left < mapBox.left + 60;
  const bar = document.getElementById('toolbar');
  const br = bar && bar.getClientRects().length ? bar.getBoundingClientRect() : null;
  // Right under the menu bar, level with the card (asked: the card "pushes the legend down"), in both
  // languages; it started under the card, 150 px down.
  const barFoot = br && br.top < mapBox.top + 60 && br.bottom < mapBox.top + 120 ? Math.round(br.bottom - mapBox.top + 6) : 12;
  const lowest = Math.max(barFoot, inWay ? Math.ceil(s.bottom - mapBox.top + 12) : 0);
  // A short window (reported: the last buttons lay off the screen): first up into the room above, as
  // far as the menu bar; still too tall, it scrolls. It ends above the route totals, once there are any.
  const totals = document.getElementById('route-summary');
  const lr = totals && totals.getClientRects().length ? totals.getBoundingClientRect() : null;
  const floor = (lr && lr.left < mapBox.left + 70 ? lr.top : mapBox.bottom) - mapBox.top - 10;
  const under = br && br.left < mapBox.left + 70 ? barFoot : 12;
  const top = Math.max(inWay ? lowest : Math.ceil(under), Math.min(lowest, Math.floor(floor - tall)));
  const scroll = floor - top < tall;
  wrap.style.marginTop = top - (scroll ? 4 : 0) + 'px';
  wrap.style.maxHeight = scroll ? Math.max(100, floor - top + 8) + 'px' : '';
  wrap.classList.toggle('edit-col-scroll', scroll);
  wireEditColumnScroll(wrap);
}
function wireEditColumnScroll(wrap) {
  if (!wrap._moreWired) {
    wrap._moreWired = true;
    wrap.addEventListener('scroll', () => editColumnMore(wrap), { passive: true });
    if (window.L && L.DomEvent) L.DomEvent.disableScrollPropagation(wrap);     // the wheel over it is its own
  }
  editColumnMore(wrap);
}
// The fade at the foot, while there is more below.
function editColumnMore(wrap) {
  wrap.style.setProperty('--more', wrap.scrollHeight - wrap.clientHeight - wrap.scrollTop > 6 ? '28px' : '0px');
}
window.placeEditColumn = placeEditColumn;
placeEditColumn();
window.addEventListener('resize', placeEditColumn);
(function watchSearchCard() {
  const search = document.getElementById('search-overlay'), bar = document.getElementById('toolbar');
  if (bar && typeof ResizeObserver === 'function') new ResizeObserver(placeEditColumn).observe(bar);
  if (!search) return;
  if (typeof ResizeObserver === 'function') new ResizeObserver(placeEditColumn).observe(search);
  new MutationObserver(placeEditColumn).observe(search, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
})();
// The phone layout (body.deck-on) can switch on after this file runs, or on a rotation.
new MutationObserver(placeEditColumn).observe(document.body, { attributes: true, attributeFilter: ['class'] });

editLockBtn.onclick = () => {
  const wasLocked = routeEditLocked();
  if (editLockAutoNow()) {
    // Airborne: the stored preference is not what is holding the route, so flipping it would
    // change nothing the pilot can see. The session-only override is.
    window.editUnlockOverride = wasLocked;
    refreshEditLockControl();
    if (typeof showToast === 'function') {
      showToast(wasLocked ? (S.editLockOffToast || 'Route unlocked')
                          : (S.editLockOnToast || 'Route locked'));
    }
    return;
  }
  window.editLocked = !wasLocked;
  window.editUnlockOverride = false;
  try { localStorage.setItem(EDIT_LOCK_KEY, window.editLocked ? '1' : '0'); } catch (err) { /* */ }
  refreshEditLockControl();
  // Nothing on the chart changes appearance when the lock flips, so without this the only way
  // to find out which way it went is to try dragging something.
  if (typeof showToast === 'function') {
    showToast(window.editLocked ? (S.editLockOnToast || 'Route locked')
                                : (S.editLockOffToast || 'Route unlocked'));
  }
};

// --- rotate dial — a map control next to the zoom buttons -----------
const rotateCtrl = L.control({ position: 'bottomright' });
rotateCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control rotate-ctrl');
  // Two separate controls, so two separate names: a screen reader that reads "Map heading,
  // Map heading" cannot tell the typed field from the dial beside it.
  const esc = (v) => (typeof escapeXml === 'function' ? escapeXml(v) : String(v));
  const fieldLabel = esc(S.rotateHeadingLabel || 'Map heading (degrees)');
  const dialLabel = esc(S.rotateDialLabel || 'Map rotation dial (degrees)');
  wrap.innerHTML = '<input id="rotate-hdg" type="number" min="0" max="360" step="1" value="0" aria-label="' + fieldLabel + '">' +
                   '<span id="rotate-dial" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="359" aria-label="' + dialLabel + '">' +
                   '<span id="rotate-needle"></span>' +
                   '</span>';
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
rotateCtrl.addTo(map);
const rotDial = document.getElementById('rotate-dial');
const rotNeedle = document.getElementById('rotate-needle');
const rotHdg = document.getElementById('rotate-hdg');
function mapBearing() { return map.getBearing ? map.getBearing() : 0; }
// While heading-up turns the chart with a live position, the dial's number is the heading up
// the screen and reads magnetic like the strip. Any other time it is the chart's rotation,
// true: north up is 0, and a tap squares the chart to true north, not to magnetic.
function dialReadsMagnetic() {
  return headingUpOn && typeof gpsPositionLive === 'function' && gpsPositionLive();
}
function refreshDial() {
  const b = (((360 - Math.round(mapBearing())) % 360) + 360) % 360;
  // The red needle is a north arrow: it points where north is on the turned chart, the way
  // the orientation button's needle does. It used to be drawn at the heading shown in the
  // field, which mirrors it -- a chart turned to fly 354 has north 6 degrees RIGHT of up, and
  // the needle leaned 6 degrees left.
  rotNeedle.style.transform = 'rotate(' + ((Math.round(mapBearing()) % 360) + 360) % 360 + 'deg)';
  rotDial.title = S.dialTitle(b) + (tune('featureCompass') !== false ? ' \u00b7 ' + (S.compassHoldHint || 'hold for the compass') : '');
  rotDial.setAttribute('aria-valuenow', String(b));
  // In flight the number beside the dial is the heading up the screen, magnetic like every
  // heading a pilot reads -- it said 209 beside a strip saying 204. While planning it is the
  // map's rotation, true: north up is 0, not 355. The needle stays true either way.
  if (document.activeElement !== rotHdg) rotHdg.value = dialReadsMagnetic() ? toMagnetic(b) : b;
}
window.refreshDialReady = refreshDial;
rotHdg.addEventListener('change', () => {
  // Empty / non-numeric input would flow through as NaN and could persist
  // 'NaN' to localStorage, breaking rotation until reload.
  // Snap the field back to the current dial value and bail out instead.
  const raw = parseInt(rotHdg.value, 10);
  if (!Number.isFinite(raw)) { refreshDial(); return; }
  const v = ((raw % 360) + 360) % 360;
  rotHdg.value = v;
  // Read the way the number it replaces was shown (taking control below ends heading-up).
  const mag = dialReadsMagnetic();
  orientNoteManualRotation();
  map.setBearing((360 - (mag ? fromMagnetic(v) : v)) % 360);
});
rotHdg.addEventListener('keydown', e => {
  if (e.key === 'Enter') rotHdg.blur();
});
rotHdg.addEventListener('click', e => e.stopPropagation());
rotHdg.addEventListener('pointerdown', e => e.stopPropagation());
function dialAngle(ev) {                 // 0 = north (up), clockwise positive
  const r = rotDial.getBoundingClientRect();
  const dx = ev.clientX - (r.left + r.width / 2);
  const dy = ev.clientY - (r.top + r.height / 2);
  return Math.atan2(dx, -dy) * 180 / Math.PI;
}
let rotDragging = false;
let rotMoved = false;
let rotStartX = 0, rotStartY = 0, rotDownAt = 0, rotSlop = 0;
rotDial.addEventListener('pointerdown', e => {
  rotDragging = true;
  // A finger drifts a few pixels while it is held still; with the mouse's few-pixel slop that
  // started a drag, which turns the chart to the finger's angle -- the hold for the compass
  // rotated the map (reported on Android). A finger gets the touch slop.
  rotSlop = e.pointerType === 'touch' ? Math.max(tune('rotDragPx'), tune('touchDragPx'), tune('compassHoldSlopPx')) : tune('rotDragPx');
  rotDownAt = Date.now();
  rotMoved = false;
  rotStartX = e.clientX;
  rotStartY = e.clientY;
  rotDial.classList.add('dragging');
  rotDial.setPointerCapture(e.pointerId);
});
rotDial.addEventListener('pointermove', e => {
  if (!rotDragging) return;
  if (!rotMoved) {
    if (Math.hypot(e.clientX - rotStartX, e.clientY - rotStartY) < rotSlop) return;
    rotMoved = true;
  }
  orientNoteManualRotation();
  // Drag the north arrow: the needle follows the finger, and north goes where it is dropped.
  map.setBearing(((dialAngle(e)) % 360 + 360) % 360);
});
// The compass (compass.js) takes over a hold on the dial: the release that ends it must not
// also step the chart.
window.rotDialCancelGesture = () => { rotDragging = false; rotDial.classList.remove('dragging'); };
function rotEnd(cycle) {
  // A tap is short: a press held as long as the compass's hold is never a 90° step, whether or
  // not the compass opened (reported: the long press turned the chart by 90°).
  // ...and never one that opened the compass, however soon (rotDialCancelGesture ends it).
  const tap = !rotDownAt || Date.now() - rotDownAt < tune('compassHoldMs');
  if (cycle && rotDragging && !rotMoved && tap) {
    // Tap steps the chart through TRUE 0° / 90° / 180° / 270°: 0 is the chart square with
    // real north up, in flight too (magnetic steps left it a few degrees askew). The tap ends
    // heading-up, so the number then reads the same true rotation. Off-axis, the first tap goes to 0.
    const shown = (((360 - Math.round(mapBearing())) % 360) + 360) % 360;
    const next = shown % 90 === 0 ? (shown + 90) % 360 : 0;
    orientNoteManualRotation();
    map.setBearing((360 - next) % 360);
  }
  rotDragging = false;
  rotDownAt = 0;
  rotDial.classList.remove('dragging');
}
rotDial.addEventListener('pointerup', () => rotEnd(true));
rotDial.addEventListener('pointercancel', () => rotEnd(false));   // aborted — don't rotate
// The dial takes focus and calls itself a slider, so it has to answer the keys a slider
// answers -- otherwise it is a control a keyboard pilot can reach and cannot use, which is
// worse than one they cannot reach at all. Steps match the number field beside it: arrows
// 1°, Page 10°, Home north up, Space/Enter the same 90° step a tap gives.
function rotSetShown(v) {
  const shown = ((Math.round(v) % 360) + 360) % 360;
  orientNoteManualRotation();
  map.setBearing((360 - shown) % 360);
}
rotDial.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;      // leave browser/OS shortcuts alone
  const shown = (((360 - Math.round(mapBearing())) % 360) + 360) % 360;
  let next = null;
  switch (e.key) {
    case 'ArrowUp': case 'ArrowRight': next = shown + 1; break;
    case 'ArrowDown': case 'ArrowLeft': next = shown - 1; break;
    case 'PageUp': next = shown + 10; break;
    case 'PageDown': next = shown - 10; break;
    case 'Home': next = 0; break;                      // north up, like clicking the dial
    case ' ': case 'Spacebar': case 'Enter':
      next = shown % 90 === 0 ? shown + 90 : 0;        // the tap step
      break;
    default: return;
  }
  // Only now, once the key is one we act on: arrows would otherwise pan the map and Page
  // would scroll the page out from under the pilot.
  e.preventDefault();
  e.stopPropagation();
  rotSetShown(next);
});
// --- Zulu clock ------------------------------------------------------
// A compact UTC clock for flight planning. It is intentionally not localized:
// Zulu time is always left-to-right HH:MM:SSZ.
function formatZuluClockTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = n => String(n).padStart(2, '0');
  return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + 'Z';
}
window.formatZuluClockTime = formatZuluClockTime;
// HH:MMZ — used for the "wind updated" stamp (Zulu, never localized).
function formatZuluHM(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = n => String(n).padStart(2, '0');
  return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + 'Z';
}
window.formatZuluHM = formatZuluHM;
function cssRgba(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return 'rgba(0, 0, 0, ' + alpha + ')';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
}
function applyTuningCssVars() {
  const root = document.documentElement.style;
  const px = (cssVar, key) => root.setProperty(cssVar, tune(key) + 'px');
  px('--navaid-inspector-default-top', 'inspectorDefaultTopPx');
  // Speed / altitude / heading: cockpit data, read at arm's length.
  px('--navaid-gps-readout-font', 'gpsReadoutFontPx');
  root.setProperty('--navaid-traffic-ground-alpha', String(tune('trafficGroundAlpha')));
  // The route totals in the legend dock (style.css .legend-docked #route-summary).
  px('--navaid-route-summary-font', 'routeSummaryFontPx');
  // The map's button columns: their gap to the screen edges (style.css, the map controls).
  px('--navaid-map-ctrl-left-edge', 'mapCtrlLeftEdgePx');
  px('--navaid-map-ctrl-right-edge', 'mapCtrlRightEdgePx');
  if (typeof window.fitRouteSummary === 'function') window.fitRouteSummary(true);
  // Centre crosshair (touch): size, line thickness and both colours, so it can be dialled
  // in against whichever chart it has to stay visible over.
  px('--navaid-crosshair-size', 'crosshairSizePx');
  px('--navaid-crosshair-line', 'crosshairWidthPx');
  root.setProperty('--navaid-crosshair-color', tune('crosshairColor'));
  root.setProperty('--navaid-crosshair-halo',
    cssRgba(tune('crosshairHaloColor'), tune('crosshairAlpha')));
  root.setProperty('--navaid-crosshair-offset', (-tune('crosshairSizePx') / 2) + 'px');
  root.setProperty('--navaid-crosshair-nudge', (-tune('crosshairWidthPx') / 2) + 'px');
  root.setProperty('--navaid-inspector-max-height-offset',
    (tune('inspectorDefaultTopPx') + tune('inspectorBottomGapPx')) + 'px');

  // The legend's VOR swatch is a canvas painted by the map's own symbol function, so a
  // tune/gist recolour has to repaint it (see paintLegendVor).
  root.setProperty('--navaid-vor-marker-color', tune('vorMarkerColor'));
  if (typeof paintLegendVor === 'function') paintLegendVor();
  if (typeof paintLegendPoints === 'function') paintLegendPoints();
  px('--navaid-zulu-clock-min-width', 'zuluClockMinWidthPx');
  px('--navaid-zulu-clock-pad-y', 'zuluClockPadYPx');
  px('--navaid-zulu-clock-pad-x', 'zuluClockPadXPx');
  px('--navaid-zulu-clock-margin-top', 'zuluClockMarginTopPx');
  px('--navaid-zulu-clock-margin-right', 'zuluClockMarginRightPx');
  px('--navaid-zulu-clock-font-size', 'zuluClockFontPx');
  root.setProperty('--navaid-zulu-clock-font-weight', tune('zuluClockFontWeight'));
  root.setProperty('--navaid-zulu-clock-line-height', tune('zuluClockLineHeight'));
  // The clock is styled entirely from tune values whose defaults are dark (white
  // text on a near-black pill) — correct on the dark map but wrong in light mode.
  // When a colour is still at its dark default, swap in a light palette for light
  // mode; any tune/gist override (a non-default value) always wins in both themes.
  // (Read the theme from the body class so applyDisplayTheme can re-run this.)
  const lightTheme = document.body.classList.contains('theme-light');
  const themed = (v, dark, light) =>
    (lightTheme && String(v).toLowerCase() === dark) ? light : v;
  root.setProperty('--navaid-zulu-clock-text-color',
    themed(tune('zuluClockTextColor'), '#ffffff', '#231f20'));
  root.setProperty('--navaid-zulu-clock-bg',
    cssRgba(themed(tune('zuluClockBgColor'), '#141212', '#ffffff'), tune('zuluClockBgAlpha')));
  root.setProperty('--navaid-zulu-clock-border',
    tune('zuluClockBorderWidthPx') + 'px solid ' +
    themed(tune('zuluClockBorderColor'), '#3a3636', '#9a9a9a'));
  px('--navaid-zulu-clock-border-radius', 'zuluClockBorderRadiusPx');
  root.setProperty('--navaid-zulu-clock-shadow',
    '0 ' + tune('zuluClockShadowYPx') + 'px ' + tune('zuluClockShadowBlurPx') +
    'px rgba(0, 0, 0, ' + tune('zuluClockShadowAlpha') + ')');

  // The hotspot pair, so the inspector's "marked" button can wear what the waypoint wears.
  root.setProperty('--navaid-hotspot-fill', tune('waypointHotspotFillColor'));
  root.setProperty('--navaid-hotspot-ring', tune('waypointHotspotRingColor'));

  // Other aeroplanes. Not red: red on an aviation display means resolve it now.
  root.setProperty('--navaid-traffic-arrow', tune('trafficArrowColor'));
  root.setProperty('--navaid-traffic-label', tune('trafficLabelColor'));
  root.setProperty('--navaid-follow-me-plane', tune('followMePlaneColor'));

  // Dark-mode backdrop behind the IMS PWX overlay: the chart's white background
  // is made transparent in the pipeline, so its dark footer (valid time / model
  // run) vanishes against the dark map. Plate ONLY the bottom band (the footer)
  // with white — not the whole oversized image — so the surrounding map isn't
  // greyed. Off in light mode (see style.css). Tunable alpha + band height.
  const bdA = tune('imsPwxDarkBackdropAlpha');
  const bdBand = tune('imsPwxBackdropBandPct');
  root.setProperty('--navaid-ims-pwx-backdrop', bdA > 0
    ? `linear-gradient(to top, rgba(255,255,255,${bdA}) 0, rgba(255,255,255,${bdA}) ${bdBand}%, rgba(255,255,255,0) ${bdBand}%)`
    : 'none');
}
window.applyTuningCssVars = applyTuningCssVars;
applyTuningCssVars();
const zuluClockMovable = () => typeof tune === 'function' && tune('zuluClockMovable') === true;
const zuluClockCtrl = L.control({ position: zuluClockMovable() ? 'topright' : 'bottomright' });
// One element for the life of the page: the gist can move the control between corners
// (setPosition re-runs onAdd), and the tick and the drag handlers hold on to this element.
const zuluClockEl = L.DomUtil.create('div', 'leaflet-control zulu-clock');
zuluClockEl.id = 'zulu-clock';
zuluClockEl.dir = 'ltr';
zuluClockEl.title = S.zuluClockTitle || 'Zulu time (UTC)';
zuluClockEl.setAttribute('aria-label', S.zuluClockTitle || 'Zulu time (UTC)');
zuluClockEl.setAttribute('aria-live', 'off');
zuluClockCtrl.onAdd = function () {
  zuluClockEl.classList.toggle('zulu-fixed', !zuluClockMovable());
  return zuluClockEl;
};
zuluClockCtrl.addTo(map);
const zuluClockBox = document.getElementById('zulu-clock');
function refreshZuluClock() {
  if (zuluClockBox) zuluClockBox.textContent = formatZuluClockTime(new Date());
}
refreshZuluClock();
setInterval(refreshZuluClock, 1000);

// Draggable Zulu clock — drag it anywhere; the spot persists across reloads
// under navaid.clockPos. Mirrors the inspector/toolbar drag pattern. Dragging
// pins it with position:fixed (and clears the desktop translateY offset) so it
// leaves the Leaflet top-right control flow.
(function makeClockDraggable() {
  const box = document.getElementById('zulu-clock');
  if (!box) return;
  const KEY = 'navaid.clockPos';
  // One-time reset (asked): every device drops the spot its clock was dragged to, once. The clock
  // is fixed by default now; if the gist makes it draggable again it starts from its corner, and a
  // spot dragged after that is kept as before.
  try {
    if (localStorage.getItem('navaid.clockPosReset') !== '1') {
      for (const k of [KEY, KEY + '.en', KEY + '.he']) localStorage.removeItem(k);
      localStorage.setItem('navaid.clockPosReset', '1');
    }
  } catch (e) { /* storage unavailable */ }
  if (window.L && L.DomEvent) {
    L.DomEvent.disableClickPropagation(box);
    L.DomEvent.disableScrollPropagation(box);
  }
  function applyPos(x, y) {
    if (!zuluClockMovable()) return;
    const maxX = Math.max(0, window.innerWidth - box.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - box.offsetHeight);
    const floor = Math.min(maxY, typeof menuFloorY === 'function' ? menuFloorY() : 0);   // below the menus
    box.style.position = 'fixed';
    box.style.left = Math.max(0, Math.min(maxX, x)) + 'px';
    box.style.top = Math.max(floor, Math.min(maxY, y)) + 'px';
    box.style.right = 'auto';
    box.style.margin = '0';
    box.style.transform = 'none';   // cancel the desktop below-the-bar offset
  }
  try {
    const p = JSON.parse(navLangPosRead(KEY) || 'null');
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) applyPos(p.x, p.y);
  } catch (e) { /* storage unavailable */ }

  function start(cx, cy) {
    if (!zuluClockMovable()) return;
    const r = box.getBoundingClientRect();
    const off = { x: cx - r.left, y: cy - r.top };
    box.classList.add('dragging');
    const move = (mx, my) => applyPos(mx - off.x, my - off.y);
    const mm = ev => move(ev.clientX, ev.clientY);
    const tm = ev => { if (ev.touches.length === 1) { ev.preventDefault(); move(ev.touches[0].clientX, ev.touches[0].clientY); } };
    const end = () => {
      box.classList.remove('dragging');
      const r2 = box.getBoundingClientRect();
      try { localStorage.setItem(navLangPosKey(KEY), JSON.stringify({ x: r2.left, y: r2.top })); }
      catch (e) { /* storage unavailable */ }
      document.removeEventListener('mousemove', mm);
      document.removeEventListener('mouseup', end);
      window.removeEventListener('touchmove', tm);
      window.removeEventListener('touchend', end);
    };
    document.addEventListener('mousemove', mm);
    document.addEventListener('mouseup', end);
    window.addEventListener('touchmove', tm, { passive: false });
    window.addEventListener('touchend', end);
  }
  box.addEventListener('mousedown', e => { if (!zuluClockMovable()) return; e.preventDefault(); start(e.clientX, e.clientY); });
  box.addEventListener('touchstart', e => {
    if (!zuluClockMovable()) return;
    if (e.touches.length === 1) { e.preventDefault(); start(e.touches[0].clientX, e.touches[0].clientY); }
  }, { passive: false });
  // The gist can switch it: fixed goes to the bottom-right slot (a dragged spot stays in storage
  // for when it is draggable again); draggable goes back to the top corner, or that spot.
  window.refreshZuluClockPlacement = function () {
    const movable = zuluClockMovable();
    const want = movable ? 'topright' : 'bottomright';
    if (zuluClockCtrl.getPosition() !== want) zuluClockCtrl.setPosition(want);
    box.classList.toggle('zulu-fixed', !movable);
    for (const k of ['position', 'left', 'top', 'right', 'margin', 'transform']) box.style[k] = '';
    if (movable) {
      try {
        const p = JSON.parse(navLangPosRead(KEY) || 'null');
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) applyPos(p.x, p.y);
      } catch (e) { /* storage unavailable */ }
    }
  };
})();
// --- chart attribution, folded away on a phone -----------------------
// The notice is required and must stay one tap away, but on a 390px screen it was a
// permanent full-width row of 11px links along the bottom of the chart -- the smallest text
// in the app, on the thing a pilot reads least, in the corner the zoom column already uses.
// Its content moves into a span so ONE rule can fold it: the control mixes elements with
// bare text nodes (the " | " separators), and a selector cannot hide a text node.
(function foldAttribution() {
  const el = document.querySelector('.leaflet-control-attribution');
  if (!el) return;
  const body = document.createElement('span');
  body.className = 'attrib-body';
  body.dir = 'ltr';   // proper names and URLs: in Hebrew they flowed RTL and wrapped in a scrambled order
  while (el.firstChild) body.appendChild(el.firstChild);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'attrib-toggle';
  btn.textContent = '\u24d8';                  // ⓘ
  btn.setAttribute('aria-expanded', 'false');
  const label = (typeof S === 'object' && S && S.attribToggle) || 'Chart and map credits';
  btn.title = label;
  btn.setAttribute('aria-label', label);
  const setOpen = (open) => {
    el.classList.toggle('attrib-open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  btn.addEventListener('click', () => setOpen(!el.classList.contains('attrib-open')));
  // Opened over the coordinate readout, so it has to be easy to put away again: Escape, or a
  // tap anywhere outside the notice (the toggle's own tap is handled above).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.classList.contains('attrib-open')) setOpen(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (el.classList.contains('attrib-open') && !el.contains(e.target)) setOpen(false);
  }, true);
  // Leaflet re-writes the notice as layers come and go (each tile layer contributes its
  // own credit), which would drop it straight back into the control beside our span. The
  // attribution control appends to the element it was given, so hand it the span.
  el.appendChild(btn);
  el.appendChild(body);
  el.classList.add('attrib-compact');
  if (map && map.attributionControl && map.attributionControl._container === el) {
    map.attributionControl._container = body;
  }
})();
// --- map legend (bottom-left) ---------------------------------------
// The legend markup lives in index.html so applyI18n() fills its text at
// boot; here we lift that element into a Leaflet control so it floats over
// the map (a chart legend) instead of sitting inside the View menu.
// Bottom-left (above the coord readout) keeps it clear of the inspector
// (top-right), the toolbar (top-left) and the rotate dial (bottom-right).
//
// The button itself is the edit column's last (placeEditColumn); the totals and the key stay here.
// A dock instead of a card -- reported as looking unrelated to the map
// controls, taking room, and closing in the wrong place (the title it closed from sat under the
// route totals, and the closed chip landed 170px lower). A round Legend button in the map-button
// family, the route totals as their own pill beside it -- shown whether the key is open or not --
// and the key opening ABOVE the button, so the button never moves and closes it where it opened.
// The phone has it too, one row up, clear of the coordinate readout (style.css).
const legendCtrl = L.control({ position: 'bottomleft' });
const legendDock = { wrap: null, row: null, btn: null };
legendCtrl.onAdd = function () {
  const wrap = L.DomUtil.create('div', 'leaflet-control legend-ctrl');
  const el = document.getElementById('map-legend');
  if (el) { el.style.display = ''; wrap.appendChild(el); }
  const row = document.createElement('div');
  row.className = 'legend-dock';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'legend-toggle';
  btn.className = 'legend-toggle';
  btn.setAttribute('aria-controls', 'map-legend');
  btn.setAttribute('aria-label', S.legendTitle || 'Legend');
  btn.title = S.legendTitle || 'Legend';
  btn.dataset.icon = 'list';
  if (typeof navIconSvg === 'function') btn.innerHTML = navIconSvg('list', 20);
  row.appendChild(btn);
  wrap.appendChild(row);
  Object.assign(legendDock, { wrap, row, btn });
  L.DomEvent.disableClickPropagation(wrap);
  L.DomEvent.disableScrollPropagation(wrap);
  return wrap;
};
legendCtrl.addTo(map);
// Every layout (asked: the phone was "still using the old button and location"): the route
// totals live in the dock beside the button; the key, opened by the button, sits above it.
(function setUpLegendDock() {
  const el = document.getElementById('map-legend');
  const sum = document.getElementById('route-summary');
  if (!el || !legendDock.row) return;
  legendDock.wrap.classList.add('legend-docked');
  if (sum) legendDock.row.appendChild(sum);
  // A spot saved by the old draggable card no longer applies; the key's place is above its button.
  for (const k of ['position', 'left', 'top', 'right', 'bottom', 'margin', 'maxWidth']) el.style[k] = '';
  placeEditColumn();
})();
// The map clock runs along the same bottom row: it starts right of the dock (style.css .map-time),
// whose width changes with the route totals.
// On a phone the clock is a card at the left edge, on the dock's own row; there it sits ABOVE the
// dock instead (style.css body.deck-on .map-time), at the height published here. It was at a fixed
// 124 px: the dock -- the Legend button with the route totals over it -- reached up into it, drew
// on top of the card's left end, and its empty area caught the touches meant for the slider
// (reported: "can't move time slider").
function publishLegendDockWidth() {
  const root = document.documentElement;
  const row = legendDock.row;
  if (!row || !row.getClientRects().length) {
    root.style.removeProperty('--navaid-legend-dock-clear');
    root.style.removeProperty('--navaid-legend-dock-above');
    return;
  }
  const r = row.getBoundingClientRect();
  root.style.setProperty('--navaid-legend-dock-clear', Math.ceil(r.right + 12) + 'px');
  const clock = document.getElementById('map-time');
  const host = (clock && clock.offsetParent) || document.body;
  root.style.setProperty('--navaid-legend-dock-above', Math.ceil(host.getBoundingClientRect().bottom - r.top + 8) + 'px');
}
if (legendDock.row && typeof ResizeObserver === 'function') {
  new ResizeObserver(() => { publishLegendDockWidth(); placeEditColumn(); }).observe(legendDock.row);
}
window.addEventListener('resize', publishLegendDockWidth);

// The route totals on one line (asked: "default should not wrap"). The gist's routeSummaryFontPx
// is the size they start at; where the room beside the zoom column is too small for that -- the
// Hebrew totals on an iPhone wrapped at 13 px -- the text steps down until it fits, to 10 px at
// the least. Refitted when the totals change and when the window or the setting does.
// var, not const/let: applyTuningCssVars (earlier in this file) calls fitRouteSummary at load.
var ROUTE_SUMMARY_MIN_PX = 10;
var routeSummaryFitKey = '';
function fitRouteSummary(force) {
  const el = document.getElementById('route-summary');
  if (!el) return;
  // Its own font-size change is a style mutation too: refit only when what it depends on changed.
  const key = el.textContent + '|' + el.style.display + '|' + innerWidth + '|' +
    getComputedStyle(document.documentElement).getPropertyValue('--navaid-route-summary-font');
  if (!force && key === routeSummaryFitKey) return;
  routeSummaryFitKey = key;
  el.style.fontSize = '';
  if (!el.getClientRects().length || el.scrollWidth <= el.clientWidth + 1) return;
  let size = parseFloat(getComputedStyle(el).fontSize) || 13;
  while (size > ROUTE_SUMMARY_MIN_PX && el.scrollWidth > el.clientWidth + 1) {
    size = Math.max(ROUTE_SUMMARY_MIN_PX, size - 0.5);
    el.style.fontSize = size + 'px';
  }
}
window.fitRouteSummary = fitRouteSummary;
(function watchRouteSummary() {
  const el = document.getElementById('route-summary');
  if (!el) return;
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; fitRouteSummary(); }); } };
  new MutationObserver(later).observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  addEventListener('resize', later);
})();
addEventListener('resize', publishLegendDockWidth);

// The route totals pill (bottom left) and the readouts stacked above the coordinates (bottom
// right) are placed independently; on a phone they meet. Reported with a screenshot: "VOR hides
// totals of route" -- the two-line VOR readout sat on the pill's right half. Whenever a readout
// box overlaps the pill sideways, the pill lifts just clear of it (and of any readout above that
// one it then meets); with no overlap it stays where the dock puts it. A transform, so nothing
// else in the dock moves -- the key's button keeps its corner.
const ROUTE_SUMMARY_READOUT_GAP = 6;
function liftRouteSummaryClearOfReadouts() {
  const pill = document.getElementById('route-summary');
  if (!pill) return;
  const was = parseFloat(pill.dataset.lift || '0') || 0;
  const r = pill.getClientRects().length ? pill.getBoundingClientRect() : null;
  let lift = 0;
  if (r && r.width) {
    const boxes = [...document.querySelectorAll('.leaflet-control-container .leaflet-bottom.leaflet-right > *, .pos-card > *')]
      .filter(el => el.getClientRects().length)
      .map(el => el.getBoundingClientRect())
      .filter(b => b.width && b.height && b.left < r.right && b.right > r.left)
      .sort((a, b) => b.bottom - a.bottom);
    // Unlifted position, then step up past each readout it would overlap, lowest first.
    const top0 = r.top + was, bottom0 = r.bottom + was;
    for (const b of boxes) {
      const top = top0 - lift, bottom = bottom0 - lift;
      if (bottom > b.top - ROUTE_SUMMARY_READOUT_GAP && top < b.bottom + ROUTE_SUMMARY_READOUT_GAP) {
        lift = bottom0 - (b.top - ROUTE_SUMMARY_READOUT_GAP);
      }
    }
  }
  lift = Math.max(0, Math.round(lift));
  if (lift === was) return;
  pill.dataset.lift = String(lift);
  pill.style.transform = lift ? 'translateY(' + (-lift) + 'px)' : '';
}
window.liftRouteSummaryClearOfReadouts = liftRouteSummaryClearOfReadouts;
(function watchReadoutsForRouteSummary() {
  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; liftRouteSummaryClearOfReadouts(); });
  };
  const watch = () => {
    const corner = document.querySelector('.leaflet-control-container .leaflet-bottom.leaflet-right');
    const pill = document.getElementById('route-summary');
    if (!corner || !pill) return false;
    const mo = new MutationObserver(later);
    // Beside a scrolling column the readouts stand in a corner of their own (placeRightColumn).
    window.watchReadouts = (el) => mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    for (const el of [corner, ...document.querySelectorAll('.map-readouts')]) if (el) window.watchReadouts(el);
    mo.observe(pill, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    if (typeof ResizeObserver === 'function') new ResizeObserver(later).observe(pill);
    addEventListener('resize', later);
    later();
    return true;
  };
  if (!watch()) addEventListener('load', watch, { once: true });
})();

// The key opens and closes from the button (or Escape, or Android Back -- backButtonStep). Closed
// until asked for: it is the same six symbols every flight, and the totals stay out beside the
// button either way. The choice is kept on this device.
(function wireLegendKey() {
  const box = document.getElementById('map-legend');
  if (!box) return;
  const COLLAPSE_KEY = 'navaid.legendCollapsed';
  const title = box.querySelector('.map-legend-title');
  if (title) { title.setAttribute('role', 'heading'); title.setAttribute('aria-level', '2'); }
  function setLegendCollapsed(on, persist) {
    box.classList.toggle('map-legend-collapsed', !!on);
    if (legendDock.btn) legendDock.btn.setAttribute('aria-expanded', on ? 'false' : 'true');
    if (persist) {
      try { localStorage.setItem(COLLAPSE_KEY, on ? '1' : '0'); } catch (e) { /* storage unavailable */ }
    }
  }
  let stored = null;
  try { stored = localStorage.getItem(COLLAPSE_KEY); } catch (e) { /* storage unavailable */ }
  setLegendCollapsed(stored === null ? true : stored === '1', false);
  window.setLegendCollapsed = setLegendCollapsed;
  if (!legendDock.btn) return;
  legendDock.btn.addEventListener('click', () => {
    const opening = box.classList.contains('map-legend-collapsed');
    setLegendCollapsed(!opening, true);
    // Opening the key over the chart dismisses the inspector rather than stacking on it.
    if (opening && typeof window.closeInspectorIfOpen === 'function') window.closeInspectorIfOpen();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || box.classList.contains('map-legend-collapsed')) return;
    if (e.target && e.target.closest && e.target.closest('input, select, textarea, .modal-back')) return;
    setLegendCollapsed(true, true);
    if (box.contains(document.activeElement)) legendDock.btn.focus();
  });
})();

// --- live mouse coordinate readout ---------------------------------
// Bottom-right, sat to the LEFT of the zoom +/- + rotate-dial column (CSS
// offsets it clear of those buttons) so it no longer collides with the
// bottom-left legend. Updates on every map mousemove with the same
// DM format the inspector uses for waypoints (fmtLatLng).
const coordCtrl = L.control({ position: 'bottomright' });
coordCtrl.onAdd = function () {
  const box = L.DomUtil.create('div', 'leaflet-control coord-readout');
  box.id = 'coord-readout';
  box.setAttribute('aria-hidden', 'true');
  return box;
};
coordCtrl.addTo(map);
const coordBox = document.getElementById('coord-readout');

// --- zoom level readout ---------------------------------------------
// Sits above the zoom +/- buttons in the bottom-right corner.
const zoomCtrl = L.control({ position: 'bottomright' });
zoomCtrl.onAdd = function () {
  const box = L.DomUtil.create('div', 'leaflet-control zoom-readout');
  box.id = 'zoom-readout';
  return box;
};
zoomCtrl.addTo(map);
const zoomBox = document.getElementById('zoom-readout');

const vorReadoutCtrl = L.control({ position: 'bottomright' });
vorReadoutCtrl.onAdd = function () {
  const box = L.DomUtil.create('div', 'leaflet-control coord-readout vor-readout');
  box.id = 'vor-readout';
  box.setAttribute('aria-hidden', 'true');
  return box;
};
vorReadoutCtrl.addTo(map);
const vorReadoutBox = document.getElementById('vor-readout');
// The position card: the VOR lines and the coordinates under them. One small box on the phone, where
// two stacked boxes of different widths looked bad (reported); no box of its own on the desktop.
const posCard = L.DomUtil.create('div', 'leaflet-control pos-card');
coordBox.before(posCard);
posCard.append(vorReadoutBox, coordBox);

// Route-wide wind readout — bottom-right corner, above the coord/VOR
// readouts. Shown only when the wind is non-calm.
const windReadoutCtrl = L.control({ position: 'bottomright' });
windReadoutCtrl.onAdd = function () {
  const box = L.DomUtil.create('div', 'leaflet-control coord-readout wind-readout');
  box.id = 'wind-readout';
  box.setAttribute('aria-hidden', 'true');
  return box;
};
windReadoutCtrl.addTo(map);
const windReadoutBox = document.getElementById('wind-readout');


function refreshWindReadout() {
  if (!windReadoutBox) return;
  const w = state.wind;
  const on = window.showWind &&
    w && Number.isFinite(w.speed) && w.speed > 0 && Number.isFinite(w.dir);
  windReadoutBox.textContent = on ? S.windReadout(pad3(w.dir), w.speed) : '';
  windReadoutBox.classList.toggle('show', !!on);
  windReadoutBox.setAttribute('aria-hidden', on ? 'false' : 'true');
}
// The readout doubles as a "go to coordinates" input: it stays
// visible showing the map centre, follows the mouse on hover, and turns into
// an editable field on click. Make it interactive and keep clicks/scroll from
// leaking through to the map underneath.
coordBox.removeAttribute('aria-hidden');
coordBox.title = S.gotoTitle;
// Clickable, so reachable: a bare div was a mouse-only control. Enter/Space open the editor like a click.
coordBox.setAttribute('role', 'button');
coordBox.tabIndex = 0;
coordBox.setAttribute('aria-label', S.gotoTitle);
coordBox.classList.add('show', 'interactive');
L.DomEvent.disableClickPropagation(coordBox);
L.DomEvent.disableScrollPropagation(coordBox);

let gotoEditing = false;
function coordReadoutText(lat, lng) {
  return fmtLatLng(lat, 'N', 'S') + '  ' + fmtLatLng(lng, 'E', 'W');
}
function centerCoordText() {
  const c = map.getCenter();
  return coordReadoutText(c.lat, c.lng);
}
// When a reference VOR is selected, show its magnetic radial + DME for the
// point in a separate readout box below the live coordinates.
// The CURRENT VOR: the chosen reference while it is within a usable range of the point, else the
// nearest VOR that is, else nothing -- a radial from Ben Gurion over Milan ("BGN R-309° /
// 1283.4 NM") is a number no one can fly. The ident in the readout says which one it is.
// The readout box's lines as data ({ text, warn, dme, cov }) -- what setVorReadout draws. The
// *Text functions below keep their plain-string contract (no padding, no mark) for every other
// caller: tests, the bidi check, anything that reads the line as words.
function vorReadoutLine(lat, lng) {
  if (typeof activeVor !== 'function') return '';
  const chosen = activeVor();
  if (!chosen) return '';
  const maxNm = Number(tune('vorReadoutMaxNm')) || 200;
  let v = chosen, rd = vorRadialDme(chosen, lat, lng);
  if (!rd || rd.dme > maxNm) {
    v = null; rd = null;
    for (const c of (Array.isArray(vors) ? vors : [])) {
      const r = vorRadialDme(c, lat, lng);
      if (r && r.dme <= maxNm && (!rd || r.dme < rd.dme)) { v = c; rd = r; }
    }
  }
  if (!v || !rd) return '';
  return vorReadoutData(v, rd);
}
function vorReadoutText(lat, lng) {
  const l = vorReadoutLine(lat, lng);
  return l ? l.plain : '';
}
// One readout line's data. A point past the station's PUBLISHED coverage (its ring) still gets a
// radial/DME here -- it is geometry, always computable -- but the reading is not one a receiver
// could actually hold, so the line is marked (dimmed + a caution glyph) rather than shown as if
// it were in service. maxNm above only caps the absurd (a radial from 1000 NM out); coverageNm
// is the real in-service limit.
function vorReadoutData(v, rd) {
  const cov = Number(v.coverageNm);
  const warn = Number.isFinite(cov) && cov > 0 && Number(rd.dme) > cov;
  // The line is padded to the widest the distance can read here (vorReadoutMaxNm, "200.0") with
  // figure spaces -- a digit's width -- AFTER the unit, so the box keeps one width as the distance
  // gains a digit (reported: the glyph walked a digit). At the end, not before the number: in front
  // it opened a gap after the slash on every sub-100 NM reading (reported: too much space).
  const pad = '\u2007'.repeat(Math.max(0, 5 - String(rd.dme).length));
  const plain = v.ident + ' ' + S.vorRadialDme(rd.radial, rd.dme);
  return { ident: v.ident, text: plain + pad, plain: plain, warn: warn, dme: rd.dme, cov: cov };
}
// VOR2 is explicit-only: the one the pilot tuned, never a nearest-usable stand-in. Blank when
// nothing is tuned or the point is past the readout range, so its line simply does not appear.
function vorReadoutLine2(lat, lng) {
  if (typeof activeVor2 !== 'function') return '';
  const v = activeVor2();
  if (!v) return '';
  const maxNm = Number(tune('vorReadoutMaxNm')) || 200;
  const rd = vorRadialDme(v, lat, lng);
  if (!rd || rd.dme > maxNm) return '';
  return vorReadoutData(v, rd);
}
function vorReadoutText2(lat, lng) {
  const l = vorReadoutLine2(lat, lng);
  return l ? l.plain : '';
}
function setVorReadout(line1, line2) {
  if (!vorReadoutBox) return;
  const lines = [line1, line2].filter(Boolean);
  vorReadoutBox.textContent = '';
  lines.forEach((ln, i) => {
    const o = (typeof ln === 'string') ? { text: ln } : ln;
    const d = document.createElement('div');
    d.appendChild(document.createTextNode(o.text));
    if (i === 1) d.classList.add('vor-readout-2');   // VOR2 tinted to match its map highlight
    // A fixed-width status slot on every line: a tick when the point is within the station's
    // published coverage, a caution triangle when it is beyond it -- same glyph size either way,
    // so the box keeps ONE width as a point crosses a ring. Both are drawn (NAV_ICONS, no emoji)
    // and carry the reason on hover/focus; the slot stays empty (but sized) when coverage is not
    // published, since then neither in nor out can be claimed.
    const known = Number.isFinite(o.cov) && o.cov > 0;
    const mark = document.createElement('span');
    mark.className = 'vor-readout-mark';
    if (o.warn) {
      d.classList.add('vor-readout-warn');           // dim the out-of-coverage reading
      mark.classList.add('is-warn');
      mark.innerHTML = (typeof navIconSvg === 'function') ? navIconSvg('warn', 13) : '!';
      const why = (S.vorInfoOutOfRange ||
        'This point is {dme} NM out — beyond the published {cov} NM coverage.')
        .replace('{dme}', o.dme).replace('{cov}', o.cov);
      d.title = why;
      d.setAttribute('aria-label', o.text + ' — ' + why);
    } else if (known) {
      mark.classList.add('is-ok');
      mark.innerHTML = (typeof navIconSvg === 'function') ? navIconSvg('check', 13) : '';
      const ok = (S.vorInCoverage || '{dme} NM — within the published {cov} NM coverage.')
        .replace('{dme}', o.dme).replace('{cov}', o.cov);
      d.title = ok;
      d.setAttribute('aria-label', o.text + ' — ' + ok);
    } else {
      mark.classList.add('is-blank');                // reserve the width, draw nothing
    }
    d.appendChild(document.createTextNode(' '));
    d.appendChild(mark);
    vorReadoutBox.appendChild(d);
  });
  vorReadoutBox.classList.toggle('show', lines.length > 0);
  vorReadoutBox.setAttribute('aria-hidden', lines.length ? 'false' : 'true');
}
function showVorReadout(lat, lng) {
  setVorReadout(vorReadoutLine(lat, lng), vorReadoutLine2(lat, lng));
}
function showZoom() {
  // Two lines -- the zoom, then the scale -- in a box no wider than the round buttons it
  // stands among, so the column keeps one edge and one centre line.
  const [zPart, scalePart] = zoomReadoutText(map.getZoom()).split(' \u00b7 ');
  const a = document.createElement('span'), b = document.createElement('span');
  a.textContent = zPart || ''; b.textContent = scalePart || '';
  zoomBox.replaceChildren(a, b);
  // Read as one phrase ("Zoom 12 · 1:250 000"), not two stray spans.
  zoomBox.setAttribute('role', 'img');
  zoomBox.setAttribute('aria-label', zoomReadoutText(map.getZoom()));
  zoomBox.title = zoomReadoutText(map.getZoom());
}
function showCoord(latlng) {
  if (gotoEditing) return;
  coordBox.textContent = coordReadoutText(latlng.lat, latlng.lng);
  showVorReadout(latlng.lat, latlng.lng);
}
function showCenterCoord() {
  if (gotoEditing) return;
  const c = map.getCenter();
  coordBox.textContent = coordReadoutText(c.lat, c.lng);
  showVorReadout(c.lat, c.lng);
}
// --- centre crosshair (touch) ----------------------------------------
// The readout follows the mouse, and a phone has no mouse: it shows the map CENTRE there,
// with nothing on screen saying so. A thin crosshair marks the spot the numbers belong to,
// so panning the map under it reads coordinates the way a chart ruler would. Touch only --
// with a pointer, the pointer already is the marker.
// Focus a text field only where that does not cost the screen. On a touch-only device focusing an
// input raises the on-screen keyboard, which covers the panel just opened -- reported on Saved
// routes, where the list being opened to was hidden under a keyboard nobody asked for. There the
// field waits for a tap. A dialog that exists to be typed into (rename, a code, search) passes
// { typingIsThePoint: true } and focuses everywhere. Same touch test as the toolbar: a coarse
// pointer that cannot hover, never a user-agent sniff.
function touchOnlyDevice() {
  return typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
}
function focusForTyping(el, opts) {
  const o = opts || {};
  if (!el || (!o.typingIsThePoint && touchOnlyDevice())) return false;
  try { el.focus(); if (o.select && typeof el.select === 'function') el.select(); } catch (e) { return false; }
  return true;
}
window.focusForTyping = focusForTyping;
function coarsePointerOnly() {
  return typeof matchMedia === 'function' &&
    (matchMedia('(pointer: coarse)').matches || matchMedia('(max-width: 680px)').matches);
}
const mapCrosshair = document.createElement('div');
mapCrosshair.id = 'map-crosshair';
mapCrosshair.setAttribute('aria-hidden', 'true');     // decoration: the readout carries the value
map.getContainer().appendChild(mapCrosshair);
// Live while the map moves, not just at moveend: the crosshair is over a different place
// the whole time a pan is in flight, and numbers that lag it are worse than none.
if (coarsePointerOnly()) map.on('move', showCenterCoord);

showCenterCoord();
showZoom();
map.on('mousemove', e => showCoord(e.latlng));
map.on('mouseout', showCenterCoord);
map.on('moveend zoomend', () => { showCenterCoord(); showZoom(); });
map.on('zoom', showZoom);

// --- temporary "look here" marker (not part of the route) ---------------
let gotoMarker = null;
function clearGotoMarker() {
  if (gotoMarker) { map.removeLayer(gotoMarker); gotoMarker = null; }
}
function dropGotoMarker(lat, lng) {
  clearGotoMarker();
  gotoMarker = L.circleMarker([lat, lng], {
    radius: tune('gotoMarkerRadiusPx'), color: tune('gotoMarkerColor'), weight: tune('gotoMarkerWeightPx'),
    fillColor: tune('gotoMarkerFillColor'), fillOpacity: tune('gotoMarkerFillAlpha'),
    interactive: false, className: 'goto-marker',
  }).addTo(map);
  // A 7 px dot on a busy chart was easy to miss (reported): it blinks a few times (CSS) and the
  // same pulsing ring a name search gets marks it while it does. The dot stays afterwards.
  if (typeof flashMapPoint === 'function') flashMapPoint(lat, lng);
}
// A genuine map click (drop waypoint, pan, etc.) dismisses the temp marker.
map.on('click', clearGotoMarker);
window.clearGotoMarker = clearGotoMarker;
window.dropGotoMarker = dropGotoMarker;
window.hasGotoMarker = () => !!gotoMarker;

// --- click-to-edit go-to input -----------------------------------------
function exitGotoEdit() {
  gotoEditing = false;
  coordBox.classList.remove('editing', 'error');
  coordBox.title = S.gotoTitle;
  coordBox.setAttribute('role', 'button');
  coordBox.setAttribute('aria-label', S.gotoTitle);
  showCenterCoord();
  try { coordBox.focus({ preventScroll: true }); } catch (e) { /* */ }
}
// Break a signed decimal degree into integer degrees/minutes/seconds, with
// the same 60->0 rollover carry as fmtLatLngDMS so the slots never read 60.
function dmsParts(v) {
  const deg = Math.abs(v);
  let d = Math.floor(deg);
  let m = Math.floor((deg - d) * 60);
  let s = Math.round((deg - d - m / 60) * 3600);
  if (s >= 60) { s -= 60; m += 1; }
  if (m >= 60) { m -= 60; d += 1; }
  return { d, m, s };
}
function commitGoto() {
  const num = id => parseFloat(document.getElementById(id).value);
  const latD = num('goto-lat-d');
  const lngD = num('goto-lng-d');
  if (!Number.isFinite(latD) || !Number.isFinite(lngD)) {
    coordBox.classList.add('error');
    return false;
  }
  const latM = num('goto-lat-m') || 0;
  const latS = num('goto-lat-s') || 0;
  const lngM = num('goto-lng-m') || 0;
  const lngS = num('goto-lng-s') || 0;
  const lat = latD + latM / 60 + latS / 3600;
  const lng = lngD + lngM / 60 + lngS / 3600;
  const ll = finishLatLng(lat, lng);
  if (!ll) { coordBox.classList.add('error'); return false; }
  // Jump, don't slide: when the current zoom already is the go-to zoom this is a
  // same-zoom setView, which Leaflet animates as a pan — a long glide across the
  // country for a coordinate you typed, and the canvas overlay lags behind it.
  map.setView([ll.lat, ll.lng], Math.max(map.getZoom(), 11), { animate: false });
  dropGotoMarker(ll.lat, ll.lng);
  exitGotoEdit();
  return true;
}
// One editable numeric slot; `len` also caps the digits typed in.
function gotoSlot(id, value, len, label) {
  const i = document.createElement('input');
  i.type = 'text';
  i.inputMode = 'numeric';
  i.className = 'goto-num';
  i.id = id;
  i.maxLength = len;
  i.size = len;
  i.setAttribute('aria-label', label);
  i.value = String(value).padStart(len, '0');   // zero-pad to the slot width (lng deg = 3)
  return i;
}
// Fill the six slots from a decimal lat/lng (used by paste).
function fillGotoSlots(lat, lng) {
  const la = dmsParts(lat), lo = dmsParts(lng);
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = String(v).padStart(el.maxLength || 2, '0');
  };
  set('goto-lat-d', la.d); set('goto-lat-m', la.m); set('goto-lat-s', la.s);
  set('goto-lng-d', lo.d); set('goto-lng-m', lo.m); set('goto-lng-s', lo.s);
}
function gotoSep(text) {
  const sep = document.createElement('span');
  sep.className = 'goto-sep';
  sep.textContent = text;
  return sep;
}
function enterGotoEdit() {
  if (gotoEditing) return;
  gotoEditing = true;
  coordBox.classList.add('editing');
  coordBox.classList.remove('error');
  const c = map.getCenter();
  const lat = dmsParts(c.lat);
  const lng = dmsParts(c.lng);
  coordBox.textContent = '';
  // The inputs carry their own names; a button role around them would hide them.
  coordBox.removeAttribute('role');
  coordBox.removeAttribute('aria-label');
  coordBox.title = S.gotoError;
  const slots = [
    gotoSlot('goto-lat-d', lat.d, 2, S.latitude + ' deg'), gotoSep('°'),
    gotoSlot('goto-lat-m', lat.m, 2, S.latitude + ' min'), gotoSep('′'),
    gotoSlot('goto-lat-s', lat.s, 2, S.latitude + ' sec'), gotoSep('″'),
    gotoSep('N'), gotoSep(' '),
    gotoSlot('goto-lng-d', lng.d, 3, S.longitude + ' deg'), gotoSep('°'),
    gotoSlot('goto-lng-m', lng.m, 2, S.longitude + ' min'), gotoSep('′'),
    gotoSlot('goto-lng-s', lng.s, 2, S.longitude + ' sec'), gotoSep('″'),
    gotoSep('E'),
  ];
  const inputs = slots.filter(el => el.tagName === 'INPUT');
  for (const el of slots) coordBox.appendChild(el);
  for (let k = 0; k < inputs.length; k++) {
    const i = inputs[k];
    i.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); commitGoto(); }
      else if (e.key === 'Escape') { e.preventDefault(); exitGotoEdit(); }
      else { coordBox.classList.remove('error'); }
    });
    // Auto-advance once a slot is full, so typing flows left to right.
    i.addEventListener('input', () => {
      if (i.value.length >= i.maxLength && k < inputs.length - 1) {
        inputs[k + 1].focus();
        inputs[k + 1].select();
      }
    });
    // Pasting a full coordinate string fills every slot at once.
    i.addEventListener('paste', e => {
      const cb = e.clipboardData || window.clipboardData;
      const ll = cb && parseLatLng(cb.getData('text'));
      if (ll) {
        e.preventDefault();
        fillGotoSlots(ll.lat, ll.lng);
        coordBox.classList.remove('error');
      }
    });
  }
  inputs[0].focus();
  inputs[0].select();
}
coordBox.addEventListener('click', () => { if (!gotoEditing) enterGotoEdit(); });
coordBox.addEventListener('keydown', (e) => {
  if (gotoEditing || e.target !== coordBox || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  enterGotoEdit();
  const first = coordBox.querySelector('input');
  if (first) first.focus();
});
// Leave edit mode only when focus exits the readout entirely. Registered once
// (not per edit) so repeated open/close never stacks duplicate listeners.
coordBox.addEventListener('focusout', e => {
  if (gotoEditing && !coordBox.contains(e.relatedTarget)) exitGotoEdit();
});

const BEARING_KEY = 'navaid.bearing';
// `navaid.view` persists center+zoom (and bearing) across
// reloads so a refresh / language switch / PWA wake-up doesn't snap back
// to the auto-fit view. Bearing is also written here so a single payload
// captures the entire viewport state atomically; the legacy
// `navaid.bearing` key keeps being written below for backward compat with
// any tooling that reads it.
const VIEW_KEY = 'navaid.view';
// Sanity bbox for restored coords — anything outside is "wildly outside
// Israel" and is treated as stale.
const VIEW_LAT_MIN = 28, VIEW_LAT_MAX = 34;
const VIEW_LNG_MIN = 33, VIEW_LNG_MAX = 36;
function readSavedView() {
  let raw = null;
  try { raw = lsGet(VIEW_KEY); } catch (e) { return null; }
  if (!raw) return null;
  let d;
  try { d = JSON.parse(raw); } catch (e) { return null; }
  if (!d || typeof d !== 'object') return null;
  const lat = +d.lat, lng = +d.lng, zoom = +d.zoom;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) return null;
  if (lat < VIEW_LAT_MIN || lat > VIEW_LAT_MAX) return null;
  if (lng < VIEW_LNG_MIN || lng > VIEW_LNG_MAX) return null;
  const minZ = map.options.minZoom, maxZ = map.options.maxZoom;
  if (Number.isFinite(minZ) && zoom < minZ) return null;
  if (Number.isFinite(maxZ) && zoom > maxZ) return null;
  const b = +d.bearing;
  return { lat, lng, zoom, bearing: Number.isFinite(b) ? b : null };
}
try {
  // Defensive: an older build (or a manual edit) may have stored "NaN".
  // Number.isFinite rejects NaN / Infinity so we fall back to bearing 0.
  // Read the saved view first so bearing from `navaid.view` (when present)
  // wins over the legacy `navaid.bearing` key.
  const sv = readSavedView();
  if (sv && sv.bearing !== null && map.setBearing) {
    map.setBearing(sv.bearing);
  } else {
    const sb = parseFloat(lsGet(BEARING_KEY));
    if (Number.isFinite(sb)) map.setBearing(sb);
  }
} catch (e) { /* storage unavailable */ }
let bearingSaveTimer = null;
map.on('rotate', () => {
  refreshDial(); scheduleDraw();
  if (NavAid.exporting || bearingSaveTimer) return;
  // Debounce: a dial drag fires 'rotate' continuously — only the last
  // value needs persisting.
  bearingSaveTimer = setTimeout(() => {
    bearingSaveTimer = null;
    const b = mapBearing();
    if (!Number.isFinite(b)) return;     // never persist 'NaN'
    try { localStorage.setItem(BEARING_KEY, String(b)); }
    catch (err) { /* storage unavailable */ }
  }, 400);
});
// Persist the full viewport (center + zoom + bearing) on any change.
// Debounced ~300 ms because pan/zoom/rotate fire continuously during a
// drag — only the resting state needs saving.
let viewSaveTimer = null;
function scheduleSaveView() {
  if (NavAid.exporting || viewSaveTimer) return;
  viewSaveTimer = setTimeout(() => {
    viewSaveTimer = null;
    try {
      const c = map.getCenter();
      const z = map.getZoom();
      const b = map.getBearing ? map.getBearing() : 0;
      if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng) ||
          !Number.isFinite(z)) return;
      const payload = { lat: c.lat, lng: c.lng, zoom: z };
      if (Number.isFinite(b)) payload.bearing = b;
      localStorage.setItem(VIEW_KEY, JSON.stringify(payload));
    } catch (e) { /* storage unavailable */ }
  }, 300);
}
map.on('moveend zoomend rotate', scheduleSaveView);
refreshDial();

// Flash the point a search just flew to. Landing at a new place with nothing marked leaves
// the pilot hunting for which of several nearby symbols was the hit -- so ring it, briefly,
// then let it go. Deliberately NOT a permanent marker: it is an answer to "where is it",
// not a change to the route.
//
// Its own pane so it sits above the chart without joining the rotate pane (the ring is a
// screen-space annotation; rotating it would skew the circle).
let _searchFlashEl = null;
let _searchFlashTimer = null;
function flashMapPoint(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const ms = (typeof tune === 'function') ? Number(tune('searchFlashMs')) : 3500;
  if (!(ms > 0)) return;                       // 0 turns it off
  const px = (typeof tune === 'function') ? Number(tune('searchFlashRadiusPx')) || 26 : 26;
  clearSearchFlash();
  if (!map.getPane('searchflash')) {
    map.createPane('searchflash');
    const pane = map.getPane('searchflash');
    pane.style.zIndex = 640;                   // above the route overlay, below controls
    pane.style.pointerEvents = 'none';         // never steals a click from the map
  }
  const icon = L.divIcon({
    className: 'search-flash',
    html: '<span class="search-flash-ring"></span>',
    iconSize: [px * 2, px * 2],
    iconAnchor: [px, px],
  });
  _searchFlashEl = L.marker([lat, lng], { icon, pane: 'searchflash',
    interactive: false, keyboard: false }).addTo(map);
  // Every knob the CSS reads comes from the tune registry, so the gist (or ?tune=1) can
  // change how loud this is without a release. Colour is a hex string; the fill is derived
  // from it so the two can never disagree.
  const T = (k, fb) => { const v = (typeof tune === 'function') ? tune(k) : undefined;
    return (v === undefined || v === null || v === '') ? fb : v; };
  const hex = String(T('searchFlashColor', '#ff2a2a')).trim();
  // The fill is derived from the ring colour so the two cannot disagree. A malformed value
  // from the gist falls back rather than producing an invalid rgba() that would drop the
  // fill silently.
  const rgb = /^#?[0-9a-f]{6}$/i.test(hex)
    ? hex.replace('#', '').match(/../g).map(h => parseInt(h, 16)).join(', ')
    : '255, 42, 42';
  const el = _searchFlashEl.getElement();
  el.style.setProperty('--flash-size', px * 2 + 'px');
  el.style.setProperty('--flash-ms', ms + 'ms');
  el.style.setProperty('--flash-color', hex);
  el.style.setProperty('--flash-rgb', rgb);
  el.style.setProperty('--flash-width', (Number(T('searchFlashWidthPx', 2)) || 2) + 'px');
  el.style.setProperty('--flash-fill', String(T('searchFlashFillAlpha', 0.10)));
  const pulses = Math.max(0, Math.round(Number(T('searchFlashPulses', 2))));
  el.style.setProperty('--flash-pulses', String(pulses));
  if (!pulses) el.classList.add('search-flash-nopulse');
  _searchFlashTimer = setTimeout(clearSearchFlash, ms);
}
function clearSearchFlash() {
  if (_searchFlashTimer) { clearTimeout(_searchFlashTimer); _searchFlashTimer = null; }
  if (_searchFlashEl) { map.removeLayer(_searchFlashEl); _searchFlashEl = null; }
}
window.flashMapPoint = flashMapPoint;
window.clearSearchFlash = clearSearchFlash;

// --- nav-waypoint search --------------------------------------------
const wpSearch = document.getElementById('wp-search');
const wpResults = document.getElementById('wp-search-results');
// The panel only outranks the toolbar while the dropdown is open (see style.css).
function syncSearchResultsStacking() {
  const ov = document.getElementById('search-overlay');
  const res = document.getElementById('wp-search-results');
  if (ov && res) ov.classList.toggle('has-results', !res.classList.contains('hidden'));
}
// Nothing found in the set in use, but another chart has the code: one row says which, and
// tapping it switches "Nav waypoints from" to that chart (through the selector's own handler,
// so every dataset follows) and searches again.
async function showOtherChartHint(token) {
  if (!token || token.length < 2 || typeof navWaypointOtherCharts !== 'function') return;
  const others = await navWaypointOtherCharts(token);
  // Typed on meanwhile, or found after all: this answer is stale.
  if (!others.length || wpSearch.value.trim() !== token) return;
  const target = others[0];
  const where = others.map(layerLabelForPrefix).join(' / ');
  wpResults.innerHTML = '';
  const item = document.createElement('div');
  item.className = 'wp-search-item wp-search-other-chart';
  item.setAttribute('role', 'option');
  item.textContent = S.searchOtherChartRow(token.toUpperCase(), where, layerLabelForPrefix(target));
  item.onclick = async (e) => {
    // The switch rebuilds the list under this click; left to bubble, the document's
    // click-outside handler no longer found the row inside the search and closed it.
    e.stopPropagation();
    const sel = document.getElementById('navwp-source');
    if (sel && Array.from(sel.options).some(o => o.value === target)) {
      sel.value = target;
      if (typeof sel.onchange === 'function') sel.onchange();
    } else {
      window.navDataPrefix = target;
      if (typeof reloadLayerDatasets === 'function') reloadLayerDatasets();
    }
    if (typeof loadNavWaypoints === 'function') await loadNavWaypoints();
    runSearch();
  };
  wpResults.appendChild(item);
  wpResults.classList.remove('hidden');
  syncSearchResultsStacking();
}

function closeSearch() {
  wpResults.classList.add('hidden');
  syncSearchResultsStacking();
  wpResults.innerHTML = '';
}
// The two-line "type space-separated codes" tip teaches the search once and then
// costs two permanent lines above the map — on the docked desktop panel it never
// went away. Retire it after the pilot has actually searched.
const SEARCH_TIP_KEY = 'navaid.searchTipDone';
function searchTipDone() {
  try { return lsGet(SEARCH_TIP_KEY) === '1'; } catch (e) { return false; }
}
function retireSearchTip() {
  const tip = document.getElementById('wp-search-hint');
  if (tip) tip.classList.add('hidden');
  try { localStorage.setItem(SEARCH_TIP_KEY, '1'); } catch (e) { /* storage unavailable */ }
}
function applySearchTipState() {
  const tip = document.getElementById('wp-search-hint');
  if (tip) tip.classList.toggle('hidden', searchTipDone());
}
// Exact-match lookup of one token against airfields + navWP — case-
// insensitive on the English ICAO code, exact on the Hebrew label.
// Airfields tried first (smaller, strongly-known set; same priority as
// applyNavSnap()). Returns the entry or null.
function findNavWpToken(token) {
  if (!token) return null;
  const up = token.toUpperCase();
  if (airfields && airfields.length) {
    for (const a of airfields) {
      if ((a.name && a.name.toUpperCase() === up) ||
          (a.he && a.he === token) ||
          (a.en && a.en.toUpperCase() === up)) {
        return a;
      }
    }
  }
  if (navWP && navWP.length) {
    for (const w of navWP) {
      const en = String(w.en || '');
      const enKey = en.toUpperCase().replace(/[\s_-]+/g, '');
      const tokenKey = up.replace(/[\s_-]+/g, '');
      if ((w.name && w.name.toUpperCase() === up) ||
          (en && (en.toUpperCase() === up || enKey === tokenKey)) ||
          (w.he && w.he === token)) {
        return w;
      }
    }
  }
  return null;
}
// Multi-token Enter: parse space-separated codes, resolve every one against
// airfields + navWP, replace the route with those waypoints. Inspired by
// arielbider/cvfr-map.
async function buildRouteFromQuery(raw) {
  if (navWP === null) await loadNavWaypoints();
  if (airfields === null) await loadAirfields();
  if (legAltitudeMap === null) await loadLegAltitudes();
  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return false;
  const resolved = [];
  for (const t of tokens) {
    const w = findNavWpToken(t);
    if (!w) {
      // Another chart's waypoint? Say so, and where to switch -- not just "unknown".
      const others = await navWaypointOtherCharts(t);
      refuse(others.length
        ? S.errSearchOtherChart(t, others.map(layerLabelForPrefix).join(' / '), layerLabelForPrefix(layerDataPrefix()))
        : S.errSearchUnknown(t));
      return false;
    }
    resolved.push(w);
  }
  // A typed route is vetted before it replaces what is on the map: "LLHZ BAZRA LLHZ BAZRA"
  // asks for a track to be flown three times, and the map can draw it twice at most.
  const over = (typeof routeOverflownTrack === 'function') && routeOverflownTrack(resolved);
  if (over) {
    refuse(S.trackFlownTwiceToast || 'A track can be flown twice, once each way');
    return false;
  }
  if ((state.waypoints.length || state.notes.length) &&
      !(await appConfirm(S.searchReplaceConfirm))) return false;
  // Always store the canonical airfield / nav-waypoint code so all tokens render
  // consistently. navName() in interact.js converts it to the locale at
  // display time. Without this, HE-locale autofill would store the
  // Hebrew label for clicked tokens and the English ICAO for typed
  // tokens — producing the mixed-locale route the user reported.
  routeAltPrefix = null;    // replacing the route unpins its altitude layer
  currentRouteLibraryId = null;   // search-built route is not a saved entry
  state.waypoints = resolved.map(w => ({
    lat: w.lat, lng: w.lng, name: w.name,
  }));
  state.legs = [];
  state.notes = [];                       // fresh route: drop the previous route's freehand notes (seedCommChangeNotes re-adds comm notes)
  state.commChangeSuppressions = [];
  state.vorCourses = [];
  state.wind = { dir: 270, speed: 0 };     // search-built route carries no wind — don't inherit the previous route's
  state.selected = null;
  syncLegs();
  if (typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
  wpSearch.value = '';
  if (searchDocked()) closeSearch();
  else hideSearchOverlay();
  finishDeckSearch();
  showInspector();
  fitView();
  // Auto-route applies to a search-built route too: typing "LLHZ RIDNG" is the same
  // request as tapping the two points, and it would be strange for one to fill in the
  // reporting points between them and the other not to. Each gap is filled in turn, and
  // the fill is skipped if the route changed under the await.
  if (typeof autoRouteChain === 'function' && window.autoRouteCorridors) {
    (async () => {
      const built = state.waypoints;
      let closed = false;
      for (let i = built.length - 1; i > 0; i--) {
        if (state.waypoints !== built) return;              // route replaced meanwhile
        const prev = built[i - 1], next = built[i];
        const mid = await autoRouteChain(prev, next);
        if (state.waypoints !== built) return;   // route replaced mid-await: not ours any more
        if (!mid || !mid.length) continue;
        const at = state.waypoints.indexOf(next);
        if (at < 1 || state.waypoints[at - 1] !== prev) continue;
        state.waypoints.splice(at, 0, ...mid);
        if (mid.closedCorridor) closed = true;
      }
      if (closed && typeof warnAutoRouteClosedCorridor === 'function') warnAutoRouteClosedCorridor();
      syncLegs();
      for (let i = state.legs.length - 1; i >= 0; i--) insertLegBend(i);
      if (typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
      draw();
      fitView();
    })().catch(() => {});
  }
  draw();
  return true;
}

let routeTemplates = null;

function routeTemplateLabel(template) {
  const lang = (window.__navLang || document.documentElement.lang || '').toLowerCase();
  if (lang.slice(0, 2) === 'he' && template.he) return template.he;
  return template.name || template.id || '';
}

function routeTemplateDescription(template) {
  const lang = (window.__navLang || document.documentElement.lang || '').toLowerCase();
  if (lang.slice(0, 2) === 'he' && template.heDescription) return template.heDescription;
  return template.description || '';
}

function routeTemplateAltitudeOk(value) {
  return value === null || value === 'NaN' ||
    (typeof value === 'number' && Number.isFinite(value));
}

function normalizeRouteTemplateData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.templates)) return [];
  const out = [];
  for (const template of data.templates) {
    if (!template || typeof template !== 'object') continue;
    if (typeof template.id !== 'string' || !template.id.trim()) continue;
    if (typeof template.name !== 'string' || !template.name.trim()) continue;
    if (!Array.isArray(template.waypoints) || template.waypoints.length < 2) continue;
    const templateLegs = Array.isArray(template.legs) ? template.legs : null;
    if (templateLegs && templateLegs.length !== template.waypoints.length - 1) continue;
    const waypoints = template.waypoints.map(code => String(code || '').trim().toUpperCase());
    let ok = waypoints.every(Boolean);
    if (templateLegs) {
      for (const leg of templateLegs) {
        if (!leg || typeof leg !== 'object' ||
            !routeTemplateAltitudeOk(leg.inboundAltitude) ||
            !routeTemplateAltitudeOk(leg.outboundAltitude)) {
          ok = false;
          break;
        }
      }
    }
    if (!ok) continue;
    // A template note is either a full positioned note, or a lean comm-change
    // note keyed only by `cc` (waypoint code) — its position is derived from
    // that waypoint at build time, so templates don't store lat/lng.
    const notes = Array.isArray(template.notes) ? template.notes.filter(note =>
      note && typeof note === 'object' && (
        (Number.isFinite(note.lat) && Number.isFinite(note.lng) &&
          typeof note.text === 'string' && typeof note.color === 'string' &&
          (note.shape === 'rect' || note.shape === 'oval')) ||
        (typeof note.cc === 'string' && note.cc.trim())
      )) : [];
    // A template carries no speed: the pilot's own Default speed (Settings) starts the chooser.
    // An older file's `defaultSpeed` is dropped (asked: "why template keeps speed? its in input
    // in the template chooser").
    const { legs: _templateLegs, defaultSpeed: _templateSpeed, ...templateRest } = template;
    out.push({
      ...templateRest,
      waypoints,
      ...(templateLegs ? { legs: templateLegs } : {}),
      notes,
    });
  }
  // Present templates alphabetically by name (locale-aware).
  out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return out;
}

async function loadRouteTemplates() {
  if (routeTemplates !== null) return routeTemplates;
  try {
    const res = await fetch(S.routeTemplatesUrl || 'data/route-templates.json?v=1');
    if (!res.ok) throw new Error(String(res.status));
    routeTemplates = normalizeRouteTemplateData(await res.json());
  } catch (e) {
    routeTemplates = [];
    console.warn('Failed to load route templates:', e);
  }
  return routeTemplates;
}

// The airfields a template departs from -- the only sensible home-base choices, since a home base
// is used as the template chooser's default From. Loads the templates if needed. (pilot.js.)
window.routeTemplateOrigins = async function routeTemplateOrigins() {
  const list = await loadRouteTemplates();
  return [...new Set((list || []).map(t => t && t.waypoints && t.waypoints[0]).filter(Boolean))];
};

function routeTemplateLeg(templateLeg, speed) {
  const hasExplicitAltitudes = templateLeg && typeof templateLeg === 'object' &&
    Object.prototype.hasOwnProperty.call(templateLeg, 'inboundAltitude') &&
    Object.prototype.hasOwnProperty.call(templateLeg, 'outboundAltitude');
  if (!hasExplicitAltitudes && typeof newLeg === 'function') {
    const leg = newLeg();
    leg.flightSpeed = speed;
    leg.outboundSpeed = speed;
    // The template names its own cruise speed, so the leg is not tracking the default.
    if (typeof markLegSpeedManual === 'function') markLegSpeedManual(leg);
    return leg;
  }
  const labels = typeof _defaultLegLabels === 'function'
    ? _defaultLegLabels()
    : {
      inLabel: { a: 0, _default: 1, _m: 1 },
      outLabel: { a: 0, _default: 1, _m: 1 },
      cumLabel: { a: 0, _default: 1, _m: 1 },
      cumLabelRet: { a: 0, _default: 1, _m: 1 },
    };
  return {
    inboundAltitude: typeof decodeRouteAltitude === 'function'
      ? decodeRouteAltitude(templateLeg && templateLeg.inboundAltitude)
      : (templateLeg && templateLeg.inboundAltitude),
    outboundAltitude: typeof decodeRouteAltitude === 'function'
      ? decodeRouteAltitude(templateLeg && templateLeg.outboundAltitude)
      : (templateLeg && templateLeg.outboundAltitude),
    flightSpeed: speed,
    outboundSpeed: speed,
    inLabel: labels.inLabel,
    outLabel: labels.outLabel,
    cumLabel: labels.cumLabel,
    cumLabelRet: labels.cumLabelRet,
  };
}

function routeTemplateNoteFreq(note) {
  if (!note || typeof note !== 'object') return '';
  if (typeof note.freq === 'string' && note.freq.trim()) return note.freq;
  if (!note.cc || !note.freqName ||
      typeof commCallSignOptions !== 'function' ||
      typeof commCallSignOptionMatches !== 'function') return '';
  const opt = commCallSignOptions(note.cc)
    .find(o => commCallSignOptionMatches(o, note.freqName));
  return opt && opt.freq ? opt.freq : '';
}

async function routeFromTemplate(template, speed) {
  if (navWP === null) await loadNavWaypoints();
  if (airfields === null) await loadAirfields();
  if (legAltitudeMap === null) await loadLegAltitudes();
  if (typeof loadCommChange === 'function' && typeof commChangeMap !== 'undefined' &&
      commChangeMap === null) await loadCommChange();
  const waypoints = [];
  for (const code of template.waypoints) {
    const point = findNavWpToken(code);
    if (!point) throw new Error(code);
    waypoints.push({ lat: point.lat, lng: point.lng, name: point.name });
  }
  const templateLegs = Array.isArray(template.legs) ? template.legs : [];
  const legs = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    legs.push(routeTemplateLeg(templateLegs[i], speed));
  }
  return {
    waypoints,
    legs,
    notes: (template.notes || []).map(note => {
      // Lean comm-change notes carry only `cc` — derive the callout position
      // from that waypoint (same default offset seedCommChangeNotes uses).
      let lat = note.lat, lng = note.lng;
      const freq = routeTemplateNoteFreq(note);
      if (!(Number.isFinite(lat) && Number.isFinite(lng)) && note.cc) {
        const key = typeof canonicalNavWaypointName === 'function'
          ? canonicalNavWaypointName(note.cc) : String(note.cc).trim().toUpperCase();
        const wp = waypoints.find(w => (typeof canonicalNavWaypointName === 'function'
          ? canonicalNavWaypointName(w.name) : String(w.name).trim().toUpperCase()) === key);
        if (wp) {
          // Use the shared default so a template callout lands LEFT of travel like
          // every other one. Hand-rolling the static compass offset here put every
          // template's callouts due east — on a northbound leg that is the nav-kite
          // side, the overlap the shared helper exists to avoid — and the migration
          // in seedCommChangeNotes does not recognise that position, so nothing
          // ever corrected it. `waypoints` is this route's own list; it is not in
          // state yet.
          const tail = (typeof commCalloutDefaultTail === 'function')
            ? commCalloutDefaultTail(wp, waypoints.indexOf(wp), waypoints)
            : { lat: wp.lat, lng: wp.lng };
          lat = tail.lat;
          lng = tail.lng;
        }
      }
      return {
        lat: r5(lat),
        lng: r5(lng),
        text: note.text || 'Freq change',
        color: note.color || '#fff6aa',
        shape: note.shape || 'rect',
        ...(note.cc ? { cc: note.cc } : {}),
        ...(note.freqName ? { freqName: note.freqName } : {}),
        ...(freq ? { freq } : {}),
        ...(note.freqAuto === true ? { freqAuto: true } : {}),
      };
    }).filter(n => Number.isFinite(n.lat) && Number.isFinite(n.lng)),
    commChangeSuppressions: Array.isArray(template.commChangeSuppressions)
      ? template.commChangeSuppressions.filter(s => typeof s === 'string') : [],
  };
}

async function applyRouteTemplate(template, speed, closeModal, opts) {
  const o = opts || {};
  // A template's waypoints live in its own layer's dataset; loading it on a
  // different base layer would miss those points. Warn instead of failing.
  const pfx = (typeof layerDataPrefix === 'function') ? layerDataPrefix() : 'cvfr';
  if (template.layer && template.layer !== 'any' && template.layer !== pfx) {
    const label = typeof layerLabelForPrefix === 'function' ? layerLabelForPrefix : (p => p);
    const msg = typeof S.routeTemplateWrongLayer === 'function'
      ? S.routeTemplateWrongLayer(routeTemplateLabel(template), label(pfx), label(template.layer))
      : 'Can\'t load this route on this layer.';
    refuse(msg);
    return false;
  }
  const route = await routeFromTemplate(template, speed);
  const verr = typeof validateRoute === 'function' ? validateRoute(route) : null;
  if (verr) throw new Error(verr);
  if (!o.noConfirm && (state.waypoints.length || state.notes.length) &&
      !(await appConfirm(S.routeTemplateReplaceConfirm ||
        S.searchReplaceConfirm ||
        'Replace the current route?'))) return false;
  routeAltPrefix = null;    // template replaces the route — repin to its layer
  currentRouteLibraryId = null;   // template is not a saved entry
  state.waypoints = route.waypoints;
  state.legs = route.legs;
  state.notes = route.notes;
  state.commChangeSuppressions = Array.isArray(route.commChangeSuppressions)
    ? route.commChangeSuppressions.slice() : [];
  state.wind = { dir: 270, speed: 0 };     // template carries no route-wide wind — don't inherit the previous route's
  state.selected = null;
  syncLegs();
  if (showCommChange && typeof loadCommChange === 'function') {
    await loadCommChange();
    if (typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
  }
  showInspector();
  fitView();
  draw();
  if (typeof closeModal === 'function') closeModal();
  if (typeof showToast === 'function') {
    const name = routeTemplateLabel(template);
    const msg = o.toast || (typeof S.routeTemplateReady === 'function'
      ? S.routeTemplateReady(name, speed)
      : name + ' template loaded');
    showToast(msg);
  }
  return true;
}

// Where the ready-made routes from this airfield go: [{ label, template }] by name, for its panel and its
// right-click menu (asked: "a dest select to each airfield we have a source of"). Null until they are read.
function routeTemplatesFrom(code) {
  if (!Array.isArray(routeTemplates)) return null;
  const he = (window.__navLang || document.documentElement.lang || '').toLowerCase().slice(0, 2) === 'he';
  const pfx = typeof layerDataPrefix === 'function' ? layerDataPrefix() : 'cvfr';
  // "Herzliya to Masada (via Beer Sheva)" -> "Masada (via Beer Sheva)"; the way round where two go there.
  const name = (t) => routeTemplateLabel(t).split(he ? / ל(?=\S)/ : / to /).slice(1).join(he ? ' ל' : ' to ') || routeTemplateLabel(t);
  const list = routeTemplates.filter(t => t.waypoints[0] === code && (!t.layer || t.layer === 'any' || t.layer === pfx))
    .map(t => ({ template: t, label: name(t), to: t.waypoints[t.waypoints.length - 1] }));
  for (const x of list) {
    const via = he ? x.template.heVia : x.template.via;
    if (via && !/\(/.test(x.label) && list.filter(y => y.to === x.to).length > 1) x.label += ' (' + via + ')';
  }
  return list.sort((x, y) => x.label.localeCompare(y.label, he ? 'he' : 'en'));
}
// A dropdown of them; null when no route starts here. Before the templates are read it is dimmed, and
// fills itself when they come -- or takes its row away, where no route starts.
function routeDestSelect(code) {
  const list = routeTemplatesFrom(code);
  if (list && !list.length) return null;
  const sel = document.createElement('select');
  sel.className = 'route-dest-select';
  sel.setAttribute('aria-label', S.routeDest);
  sel.add(new Option(S.routeDestPick, '', true, true));
  const fill = (l) => { for (const x of l) sel.add(new Option(x.label, x.template.id)); };
  if (list) fill(list);
  else {
    sel.disabled = true;
    loadRouteTemplates().then(() => {
      const l = routeTemplatesFrom(code) || [];
      if (l.length) { fill(l); sel.disabled = false; } else (sel.closest('.ctx-choice, .row') || sel).remove();
    });
  }
  browseThenChoose(sel);
  return sel;
}
// For a dropdown that acts on the choice: on Windows and Linux an arrow or a letter on the closed list chooses
// at once, so the first press acted. The key opens the list instead, as on a Mac, and Enter chooses.
function browseThenChoose(sel) {
  if (typeof sel.showPicker !== 'function') return;
  sel.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !(/^(Arrow|Page|Home$|End$)/.test(e.key) || (e.key.length === 1 && e.key !== ' '))) return;
    e.preventDefault();
    try { sel.showPicker(); } catch (err) { /* open already, or no gesture */ }
  });
}
async function buildRouteTo(id) {
  const t = (routeTemplates || []).find(x => x.id === id);
  if (!t) return false;
  if (typeof routeEditLocked === 'function' && routeEditLocked()) { showToast(S.editLockBlockedToast); return false; }
  try {
    return await applyRouteTemplate(t, typeof _defaultLegSpeedKt === 'function' ? _defaultLegSpeedKt() : 90);
  } catch (e) { refuse((S.routeTemplateLoadError || 'Could not load route templates.') + ' ' + (e && e.message || '')); return false; }
}

// The published return template for the route currently on the map, if that route is itself a
// known template and a route the other way exists. Reversing a known route this way enters each
// CTR by the return direction's own gate -- not all CTR entrances are the same both ways, so a
// plain flip of the outbound points would route in through the wrong one.
function reverseTemplateForRoute() {
  // Synchronous on purpose: the reverse button's flip path must stay sync so a click reverses
  // immediately. Reads the already-loaded template cache; if it is cold, warms it (for next
  // time) and returns null, so this click just flips.
  if (!state.waypoints || state.waypoints.length < 2) return null;
  const tpls = routeTemplates;
  if (!Array.isArray(tpls)) {
    if (typeof loadRouteTemplates === 'function') loadRouteTemplates();
    return null;
  }
  const pfx = (typeof layerDataPrefix === 'function') ? layerDataPrefix() : 'cvfr';
  const onLayer = (t) => !t.layer || t.layer === 'any' || t.layer === pfx;
  const names = state.waypoints.map(w => w.name).join('>');
  const ends = (t) => ({ from: t.waypoints[0], to: t.waypoints[t.waypoints.length - 1] });
  const cur = tpls.find(t => onLayer(t) && t.waypoints.join('>') === names);
  if (!cur) return null;
  const e = ends(cur);
  const back = tpls.filter(t => onLayer(t) && ends(t).from === e.to && ends(t).to === e.from);
  const same = back.find(t => t.waypoints.join('>') === cur.waypoints.slice().reverse().join('>'));
  // The return that goes the same way: matched by its Via label (the Negev outbound returns by
  // the Negev route, not the Dead Sea one that shares the same airfield pair).
  const byVia = cur.via ? back.find(t => t.via === cur.via) : null;
  return same || byVia || back[0] || null;
}

function showRouteTemplatesModal() {
  if (typeof prepareChartModal === 'function') {
    if (!prepareChartModal('route-templates')) return;
  } else {
    if (fpOpen) closeFlightPlan();
    if (typeof rememberOpenChartModal === 'function') rememberOpenChartModal('route-templates');
  }
  const modal = createDraggableModal(S.routeTemplatesTitle || 'Route templates',
    'modal route-template-modal',
    typeof clearOpenChartModal === 'function'
      ? () => clearOpenChartModal('route-templates') : null,
    { nonBlocking: true, chartKind: 'route-templates' });
  const body = document.createElement('div');
  body.className = 'route-template-body';
  const loading = document.createElement('p');
  loading.className = 'route-template-empty';
  loading.textContent = '…';
  body.appendChild(loading);
  modal.box.appendChild(body);
  modal.show();

  // The fields' names, in the language on screen, come from the airfields list.
  Promise.all([loadRouteTemplates(),
    typeof loadAirfields === 'function' ? loadAirfields().catch(() => null) : null,
  ]).then(([templates]) => {
    body.innerHTML = '';
    if (!templates.length) {
      const empty = document.createElement('p');
      empty.className = 'route-template-empty';
      empty.textContent = S.routeTemplateEmpty || 'No route templates available';
      body.appendChild(empty);
      return;
    }

    // From, then To -- only the destinations that have a route from there -- and Via where a
    // pair has more than one (Rosh Pina - Haifa: by the Galilee or by Hadera). One long
    // list of "X to Y" was too crowded to find a route in (asked: "maybe From and To in
    // different inputs, with all existing couples"). Each list in the language's own order.
    const lang = (window.__navLang || document.documentElement.lang || '').toLowerCase().slice(0, 2);
    const ends = (t) => ({ from: t.waypoints[0], to: t.waypoints[t.waypoints.length - 1] });
    // A place by the name the templates call it ("Herzliya to Haifa", "הרצליה לחיפה") -- the
    // familiar one, "Masada" rather than the airfield's "Bar Yehuda (Masada)" -- and failing
    // that the airfield's own name, or its code.
    const placeNames = {};
    for (const t of templates) {
      const e = ends(t);
      const label = routeTemplateLabel(t).replace(/\s*\([^)]*\)\s*$/, '');
      const parts = lang === 'he' ? label.split(/ ל(?=\S)/) : label.split(/ to /);
      if (parts.length === 2) {
        if (!placeNames[e.from]) placeNames[e.from] = parts[0].trim();
        if (!placeNames[e.to]) placeNames[e.to] = parts[1].trim();
      }
    }
    const fieldName = (code) => {
      if (placeNames[code]) return placeNames[code];
      const af = Array.isArray(window.airfields) ? airfields.find(a => a && a.name === code) : null;
      return (af && (lang === 'he' ? af.he : af.en)) || code;
    };
    const viaName = (t) => (lang === 'he' ? t.heVia : t.via) ||
      ((routeTemplateLabel(t).match(/\(([^)]+)\)\s*$/) || [])[1]) || routeTemplateLabel(t);
    const byName = (a, b) => a.label.localeCompare(b.label, lang || undefined);
    const row = (labelText, cls) => {
      const r = document.createElement('label');
      r.className = 'route-template-row';
      const l = document.createElement('span');
      l.textContent = labelText;
      const sel = document.createElement('select');
      sel.className = 'route-template-select ' + cls;
      r.append(l, sel);
      return { row: r, sel };
    };
    const fill = (sel, items, keep) => {
      sel.innerHTML = '';
      for (const it of items) {
        const o = document.createElement('option');
        o.value = it.value; o.textContent = it.label;
        sel.appendChild(o);
      }
      if (keep && items.some(it => it.value === keep)) sel.value = keep;
    };
    const from = row(S.routeTemplateFrom || 'From', 'route-template-from');
    const to = row(S.routeTemplateTo || 'To', 'route-template-to');
    const via = row(S.routeTemplateVia || 'Via', 'route-template-via');
    // The pilot's home base, marked with a star in the From list and used as its default below.
    // Read through pilot.js's own accessor (not a raw key), so the key stays declared in one place.
    const home = (typeof pilotRead === 'function' ? (pilotRead().homeBase || '') : '').toUpperCase();
    const origins = [...new Set(templates.map(t => ends(t).from))]
      .map(c => ({ value: c, label: fieldName(c) + (c === home ? ' ★' : '') })).sort(byName);
    const pairTemplates = () => templates.filter(t => ends(t).from === from.sel.value && ends(t).to === to.sel.value);
    const refreshTo = () => {
      const dests = [...new Set(templates.filter(t => ends(t).from === from.sel.value).map(t => ends(t).to))]
        .map(c => ({ value: c, label: fieldName(c) })).sort(byName);
      fill(to.sel, dests, to.sel.value);
      refreshVia();
    };
    const refreshVia = () => {
      const pair = pairTemplates().map(t => ({ value: t.id, label: viaName(t) })).sort(byName);
      // Always there, dimmed where the pair has one route: then there is nothing to choose, and
      // no name to give it -- "along the coast" for the only route was a judgement, not a fact.
      if (pair.length < 2) pair.forEach(p => { p.label = '—'; });
      fill(via.sel, pair, via.sel.value);
      via.sel.disabled = pair.length < 2;
    };
    fill(from.sel, origins);
    // The last template chosen, restored (asked: "remember last choice"): From, To and Via as the
    // pilot left them. One that no longer exists falls back to the first, as before.
    const LAST_KEY = 'navaid.routeTemplateLast';
    const setTo = (t) => {
      const e = ends(t);
      from.sel.value = e.from; refreshTo();
      to.sel.value = e.to; refreshVia();
      if (!via.sel.disabled) via.sel.value = t.id;
    };
    // Home base (read above) is the default From when set and a template starts there (asked:
    // "home base ... used as default source in template") -- it wins over the remembered last
    // choice. Otherwise the last From/To/Via is restored, falling back to the first origin.
    let lastId = '';
    try { lastId = localStorage.getItem(LAST_KEY) || ''; } catch (e) { /* storage off */ }
    const last = templates.find(t => t.id === lastId);
    if (home && origins.some(o => o.value === home)) { from.sel.value = home; refreshTo(); }
    else if (last) setTo(last); else refreshTo();
    // The whole set, as the template id: what Build route and the details below read.
    const select = { get value() { return via.sel.value || (pairTemplates()[0] || {}).id; },
      focus() { from.sel.focus(); }, addEventListener(ev, fn) {
        from.sel.addEventListener(ev, fn); to.sel.addEventListener(ev, fn); via.sel.addEventListener(ev, fn);
      } };
    from.sel.addEventListener('change', refreshTo);
    to.sel.addEventListener('change', refreshVia);
    // Two to a row: From beside To, Via beside Speed -- four rows stacked took too much room.
    const pairRow = (...rows) => {
      const r = document.createElement('div');
      r.className = 'route-template-pair';
      r.append(...rows);
      return r;
    };
    // Swap From and To (asked: "add a <> button to swap to and from"): the way back, by the same
    // way where the pair has a route that is this one reversed, else the pair's first. Dimmed,
    // with the reason on a tap, where the destination has no route back to the departure.
    const swap = document.createElement('button');
    swap.type = 'button';
    swap.className = 'route-template-swap';
    swap.setAttribute('aria-label', S.routeTemplateSwap || 'Swap From and To');
    swap.title = S.routeTemplateSwap || 'Swap From and To';
    if (typeof navIconSvg === 'function') swap.innerHTML = navIconSvg('reverse');
    else swap.textContent = '\u21c4';
    const reverseOf = () => {
      const cur = templates.find(t => t.id === select.value);
      if (!cur) return null;
      const e = ends(cur);
      const back = templates.filter(t => ends(t).from === e.to && ends(t).to === e.from);
      const same = back.find(t => t.waypoints.join('>') === cur.waypoints.slice().reverse().join('>'));
      const byVia = cur.via ? back.find(t => t.via === cur.via) : null;
      return same || byVia || back[0] || null;
    };
    const syncSwap = () => {
      const why = reverseOf() ? '' : (S.routeTemplateSwapNone || 'No route template goes back the other way');
      if (typeof setButtonWhy === 'function') setButtonWhy(swap, why);
      else swap.disabled = !!why;
    };
    swap.addEventListener('click', () => {
      if (swap.getAttribute('aria-disabled') === 'true') return;
      const back = reverseOf();
      if (!back) return;
      setTo(back);
      from.sel.dispatchEvent(new Event('change'));
      updateDetails();
    });
    const routeRow = pairRow(from.row, swap, to.row);
    routeRow.classList.add('route-template-pair-swap');

    const speedRow = document.createElement('label');
    speedRow.className = 'route-template-row';
    const speedLabel = document.createElement('span');
    speedLabel.textContent = S.routeTemplateSpeed || 'Speed (kt)';
    const speed = document.createElement('input');
    speed.type = 'number';
    speed.className = 'route-template-speed';
    speed.min = '1';
    speed.max = '300';
    speed.step = '1';
    speed.inputMode = 'numeric';
    speedRow.append(speedLabel, speed);

    const path = document.createElement('p');
    path.className = 'route-template-path';
    const desc = document.createElement('p');
    desc.className = 'route-template-description';

    const btns = document.createElement('div');
    btns.className = 'modal-btns';
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.textContent = S.routeTemplateApply || 'Build route';
    btns.appendChild(apply);

    const selectedTemplate = () =>
      templates.find(template => template.id === select.value) || templates[0];
    const updateDetails = () => {
      const template = selectedTemplate();
      speed.value = String(Math.round(tune('defaultLegSpeedKt')));
      path.textContent = template.waypoints.join(' → ');
      desc.textContent = routeTemplateDescription(template);
      desc.hidden = !desc.textContent;
    };
    select.addEventListener('change', updateDetails);
    // Remember the choice on every change, and keep the swap button's state in step.
    const remember = () => {
      try { if (select.value) localStorage.setItem(LAST_KEY, select.value); } catch (e) { /* storage off */ }
      syncSwap();
    };
    select.addEventListener('change', remember);
    updateDetails();
    syncSwap();

    apply.onclick = async () => {
      const template = selectedTemplate();
      const nextSpeed = Number(speed.value);
      if (!Number.isFinite(nextSpeed) || nextSpeed <= 0) {
        speed.setAttribute('aria-invalid', 'true');
        refuse(S.routeTemplateBadSpeed || 'Enter a valid speed in knots.');
        return;
      }
      speed.setAttribute('aria-invalid', 'false');
      apply.disabled = true;
      try {
        const ok = await applyRouteTemplate(template, Math.round(nextSpeed), modal.close);
        if (!ok) apply.disabled = false;
      } catch (e) {
        apply.disabled = false;
        refuse((S.routeTemplateLoadError || 'Could not load route templates.') +
          (e && e.message ? '\n' + e.message : ''));
      }
    };

    body.append(routeRow, pairRow(via.row, speedRow), path, desc, btns);
    select.focus();
  }).catch(e => {
    body.innerHTML = '';
    const err = document.createElement('p');
    err.className = 'route-template-empty';
    err.textContent = (S.routeTemplateLoadError || 'Could not load route templates.') +
      (e && e.message ? ' ' + e.message : '');
    body.appendChild(err);
  });
}

// The saved-route profile: altitude and planned speed against distance, for an entry in the
// library, drawn without loading it over the route the pilot is working on. Everything comes
// from the saved data itself -- no fetch, so it works with the aeroplane on the ground and
// the phone in flight mode.
// The profile as a picture to keep: the same strip, drawn again at export size with the
// route's name and figures above it, so the file explains itself to whoever it is sent to.
// Handed to saveFile(), which is the anchor in a browser and the system share sheet on a
// phone -- the one place that knows how a file leaves this app.
// The figures, and beside them the one thing you can do with the picture.
function profileHeadRow(totals, name, subtitle, paint, onExpand) {
  const head = document.createElement('div');
  head.className = 'route-profile-head';
  head.appendChild(totals);
  // A 150px strip is enough to see the shape of a flight and not enough to read it -- and
  // the comparison against a plan is exactly the thing worth reading. Full width, several
  // times the height, over the map.
  if (onExpand) {
    const grow = document.createElement('button');
    grow.type = 'button';
    grow.className = 'route-profile-expand';
    grow.textContent = S.routeProfileExpand || '⤢';
    grow.title = S.routeProfileExpandTitle || '';
    grow.setAttribute('aria-label', S.routeProfileExpandTitle || 'Expand the profile');
    grow.onclick = onExpand;
    head.appendChild(grow);
  }
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'route-profile-export';
  save.textContent = S.routeProfileExport || 'PNG';
  save.title = S.routeProfileExportTitle || '';
  save.onclick = () => exportProfilePng(name || (S.routeLibraryTitle || 'Route'), subtitle, paint);
  head.appendChild(save);
  return head;
}

// The same strip, given room. It takes the SAME paint function the panel uses, so the big
// picture cannot drift from the small one -- including whatever the pilot has switched on in
// the panel, because the function closes over that.
function showProfileModal(title, subtitle, paint) {
  if (typeof createDraggableModal !== 'function') return;
  const modal = createDraggableModal(title || (S.routeLibraryTitle || 'Route'),
    'modal route-profile-modal', null, { nonBlocking: true });
  const body = document.createElement('div');
  body.className = 'route-profile-modal-body';
  if (subtitle) {
    const sub = document.createElement('div');
    sub.className = 'route-profile-totals';
    sub.dir = 'ltr';
    sub.textContent = subtitle;
    body.appendChild(sub);
  }
  const canvas = document.createElement('canvas');
  canvas.className = 'route-profile-canvas';
  body.appendChild(canvas);
  modal.box.appendChild(body);
  if (typeof modal.show === 'function') modal.show();
  let paintedW = 0;
  const draw = () => {
    const cssW = Math.max(320, Math.round(body.clientWidth || 640));
    paintedW = cssW;
    const cssH = Math.max(180, Math.round(Math.min(window.innerHeight * 0.55, cssW * 0.42)));
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.height = cssH + 'px';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    paint(ctx, 0, 0, cssW, cssH);
  };
  draw();
  // Width only, for the same reason the panel watches width only: painting sets the
  // canvas's own height, and reacting to that is a loop.
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      if (!body.isConnected) return;
      const w = Math.max(320, Math.round(body.clientWidth || 640));
      if (w !== paintedW) draw();
    });
    ro.observe(body);
  }
  return modal;
}
if (typeof window !== 'undefined') window.showProfileModal = showProfileModal;

function exportProfilePng(title, subtitle, paint) {
  const w = Math.round((typeof tune === 'function' && tune('profileExportWidthPx')) || 1200);
  const h = Math.round((typeof tune === 'function' && tune('profileExportHeightPx')) || 420);
  const head = Math.round(tune('profileExportHeaderPx'));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.fillStyle = (typeof tune === 'function' && tune('profileBgColor')) || '#141212';
  ctx.fillRect(0, 0, w, h);
  // A name typed in Hebrew beside a Latin code cannot be laid out by fillText, which has no
  // bidi of its own. direction on the context is what canvas offers, and it is enough for a
  // caption: the name reads in its own direction, the figures are forced LTR below it.
  const rtl = document.documentElement && document.documentElement.dir === 'rtl';
  ctx.textBaseline = 'top';
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  const tx = rtl ? w - tune('profileExportInsetPx') : tune('profileExportInsetPx');
  ctx.fillStyle = (typeof tune === 'function' && tune('profileTextColor')) || '#e8e8e8';
  ctx.font = 'bold ' + tune('profileExportTitleFontPx') + 'px sans-serif';
  ctx.fillText(String(title || ''), tx, tune('profileExportTitleTopPx'), w - 2 * tune('profileExportInsetPx'));
  if (subtitle) {
    ctx.direction = 'ltr';
    ctx.font = tune('profileExportSubtitleFontPx') + 'px sans-serif';
    ctx.fillStyle = (typeof tune === 'function' && tune('profileNmTextColor')) || '#bdb7b7';
    ctx.fillText(String(subtitle), tx, tune('profileExportSubtitleTopPx'), w - 2 * tune('profileExportInsetPx'));
  }
  ctx.direction = rtl ? 'rtl' : 'ltr';
  paint(ctx, 0, head, w, h - head);
  const slug = String(title || 'route').replace(/[^A-Za-z0-9\u0590-\u05FF]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40) || 'route';
  const stamp = (typeof fileStamp === 'function') ? fileStamp() : Date.now();
  canvas.toBlob((blob) => {
    if (!blob) {
      if (typeof showToast === 'function') showToast(S.errPngFail || 'Could not render the image.', { warn: true });
      return;
    }
    if (typeof saveFile === 'function') saveFile(blob, slug + '-profile-' + stamp + '.png');
  }, 'image/png');
  return true;
}
if (typeof window !== 'undefined') window.exportProfilePng = exportProfilePng;

function renderRouteProfilePanel(panel, entry) {
  panel.innerHTML = '';
  // A recording is not a plan: it has no legs and no planned altitude, but it has what was
  // actually flown -- the height the receiver reported and the speed between fixes. That is
  // the more useful picture of the two, and it was the one missing.
  if (entry && entry.kind === 'gps') return renderTrackProfilePanel(panel, entry);
  const data = entry && entry.data;
  const route = { waypoints: (data && data.waypoints) || [], legs: (data && data.legs) || [] };
  if (route.waypoints.length < 2 || !route.legs.length) {
    const none = document.createElement('p');
    none.className = 'route-profile-empty';
    none.textContent = S.routeProfileNothing || 'Not enough route to draw a profile.';
    panel.appendChild(none);
    return;
  }
  const prof = (typeof routeProfile === 'function')
    ? routeProfile(undefined, null, route) : null;
  if (prof) {
    const totals = document.createElement('div');
    totals.className = 'route-profile-totals';
    totals.dir = 'ltr';                       // distance, clock and fuel read left to right
    const fmtT = (hh) => {
      const m = Math.round((hh || 0) * 60);
      return m < 60 ? m + ' min' : Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
    };
    // Each figure isolated: three Latin quantities in a row that may be laid out RTL.
    for (const part of [prof.totalDist.toFixed(1) + ' NM', fmtT(prof.totalTimeH),
      prof.totalFuel > 0 ? prof.totalFuel.toFixed(1) + ' gal' : '']) {
      if (!part) continue;
      if (totals.childNodes.length) totals.appendChild(document.createTextNode(' \u00b7 '));
      const bdi = document.createElement('bdi');
      bdi.textContent = part;
      totals.appendChild(bdi);
    }
    const paintPlan = (ctx, x, y, w, h) => {
      if (typeof drawVerticalProfile === 'function') {
        drawVerticalProfile(ctx, x, y, w, h, { route: route, speed: true });
      }
    };
    panel.appendChild(profileHeadRow(totals, entry && entry.name, totals.textContent, paintPlan,
      () => showProfileModal(entry && entry.name, totals.textContent, paintPlan)));
  }
  const canvas = document.createElement('canvas');
  canvas.className = 'route-profile-canvas';
  panel.appendChild(canvas);
  let paintedW = 0;
  const paint = () => {
    const cssW = Math.max(200, Math.round(panel.clientWidth || 260));
    paintedW = cssW;
    const cssH = Math.round((typeof tune === 'function' && tune('routeProfileHeightPx')) || 150);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    // Height in px, width left to the stylesheet (100%). An inline pixel width beats the
    // percentage, so the canvas stopped following the panel and started DRIVING it: each
    // paint measured the panel, set that width, widened the modal, and measured wider next
    // time -- the whole window walking sideways across the screen.
    canvas.style.height = cssH + 'px';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    if (typeof drawVerticalProfile === 'function') {
      drawVerticalProfile(ctx, 0, 0, cssW, cssH, { route: route, speed: true });
    }
  };
  paint();
  // The library modal is draggable and resizable, and the strip is only readable at the
  // width it is actually given.
  // Only on a WIDTH change. Painting sets the canvas's own height, which resizes the panel,
  // which fires the observer again -- a loop that leaves the row visibly twitching and never
  // settles. The strip only cares how wide it is.
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      if (!panel.isConnected || panel.hidden) return;
      const w = Math.max(200, Math.round(panel.clientWidth || 260));
      if (w !== paintedW) paint();
    });
    ro.observe(panel);
  }
}
if (typeof window !== 'undefined') window.renderRouteProfilePanel = renderRouteProfilePanel;

// The same panel for a recording: distance flown, time taken, and the height and ground
// speed that were measured along the way.
function renderTrackProfilePanel(panel, entry) {
  const pts = (typeof trackPointsFromEntry === 'function') ? trackPointsFromEntry(entry) : [];
  if (pts.length < 2) {
    const none = document.createElement('p');
    none.className = 'route-profile-empty';
    none.textContent = S.routeProfileNothing || 'Not enough route to draw a profile.';
    panel.appendChild(none);
    return;
  }
  const totals = document.createElement('div');
  totals.className = 'route-profile-totals';
  totals.dir = 'ltr';
  const nm = (typeof trackDistanceNm === 'function') ? trackDistanceNm(pts) : 0;
  const t0 = Number(pts[0].t), t1 = Number(pts[pts.length - 1].t);
  const mins = (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) ? (t1 - t0) / 60000 : 0;
  const alts = pts.map(p => (typeof trackAltFt === 'function' ? trackAltFt(p.alt, p.msl) : null))
    .filter(v => Number.isFinite(v));
  const parts = [nm.toFixed(1) + ' NM'];
  if (mins > 0) {
    // Round the whole minutes once, then split: rounding the remainder on its own turned
    // 119.7 min into "1:60" (and 59.7 into "60 min").
    const whole = Math.round(mins);
    parts.push(whole < 60 ? whole + ' min'
      : Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0'));
  }
  if (alts.length) parts.push('max ' + Math.round(Math.max.apply(null, alts)) + ' ft');
  parts.push(S.trackProfileFlown || 'flown');
  for (const part of parts) {
    if (totals.childNodes.length) totals.appendChild(document.createTextNode(' \u00b7 '));
    const bdi = document.createElement('bdi');
    bdi.textContent = part;
    totals.appendChild(bdi);
  }
  // A recording answers "what did it do"; the plan answers "what was it meant to do". Put
  // them on one picture and you have the debrief: where the climb actually finished, where
  // the level-off was late, where the descent started early. Offered only when there IS a
  // route on the map to compare against -- the map's route, because that is the one the
  // pilot has in front of them.
  // Any plan, not only the one on the map. Comparing used to mean LOADING the route first,
  // which replaces whatever the pilot was working on -- the exact cost the profile panel
  // exists to avoid. A saved route is read the same way the panel reads one: without
  // loading it.
  const mapRoute = () => ((typeof state !== 'undefined' && state.waypoints
    && state.waypoints.length > 1 && state.legs && state.legs.length)
    ? { waypoints: state.waypoints.slice(), legs: state.legs.slice() } : null);
  const savedPlans = () => {
    const all = (typeof loadRouteLibrary === 'function') ? loadRouteLibrary() : [];
    return all.filter(e => e && !e.deleted && e.kind !== 'gps' && e.data
      && Array.isArray(e.data.waypoints) && e.data.waypoints.length > 1
      && Array.isArray(e.data.legs) && e.data.legs.length);
  };
  const planFor = (choice) => {
    if (choice === 'map') return mapRoute();
    const hit = savedPlans().find(e => e.id === choice);
    return hit ? { waypoints: hit.data.waypoints, legs: hit.data.legs } : null;
  };
  let comparing = '';
  const paintStrip = (ctx, x, y, w, h) => {
    if (typeof drawTrackProfile !== 'function') return;
    const plan = comparing ? planFor(comparing) : null;
    drawTrackProfile(ctx, x, y, w, h, pts, plan ? { plan: plan } : undefined);
  };

  const expand = () => showProfileModal(entry && entry.name, totals.textContent, paintStrip);
  panel.appendChild(profileHeadRow(totals, entry && entry.name, totals.textContent,
    paintStrip, expand));

  const canvas = document.createElement('canvas');
  canvas.className = 'route-profile-canvas';
  panel.appendChild(canvas);
  let paintedW = 0;
  const paint = () => {
    const cssW = Math.max(200, Math.round(panel.clientWidth || 260));
    paintedW = cssW;
    const cssH = Math.round((typeof tune === 'function' && tune('routeProfileHeightPx')) || 150);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.height = cssH + 'px';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    paintStrip(ctx, 0, 0, cssW, cssH);
  };
  paint();

  const plans = savedPlans();
  if (mapRoute() || plans.length) {
    // Above the strip, not under it: a control below the picture it changes is one the
    // pilot scrolls past, having already read the picture without it. The density-altitude
    // row follows the same rule.
    const row = document.createElement('label');
    row.className = 'route-profile-compare';
    const text = document.createElement('span');
    text.textContent = S.trackProfileCompareWith || 'Compare with';
    const sel = document.createElement('select');
    sel.className = 'route-profile-compare-sel';
    const add = (value, label) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      sel.appendChild(o);
    };
    add('', S.trackProfileCompareNone || '— nothing —');
    // The route on the map first when there is one: it is what the pilot is looking at.
    if (mapRoute()) add('map', S.trackProfileCompareMap || 'the route on the map');
    for (const e of plans) add(e.id, e.name);
    sel.onchange = () => { comparing = sel.value; paint(); };
    row.append(text, sel);
    panel.insertBefore(row, canvas);
  }
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      if (!panel.isConnected || panel.hidden) return;
      const w = Math.max(200, Math.round(panel.clientWidth || 260));
      if (w !== paintedW) paint();
    });
    ro.observe(panel);
  }
}
if (typeof window !== 'undefined') window.renderTrackProfilePanel = renderTrackProfilePanel;

function showRouteLibraryModal(focusSave) {
  if (typeof prepareChartModal === 'function') {
    if (!prepareChartModal('route-library')) return;
  } else {
    if (fpOpen) closeFlightPlan();
    if (typeof rememberOpenChartModal === 'function') rememberOpenChartModal('route-library');
  }
  const modal = createDraggableModal(S.routeLibraryTitle || 'Saved routes',
    'modal route-library-modal',
    () => {
      window.refreshRouteLibrary = null;   // stop auto-sync from poking a closed modal
      if (typeof clearOpenChartModal === 'function') clearOpenChartModal('route-library');
    },
    { nonBlocking: true, chartKind: 'route-library' });
  const body = document.createElement('div');
  body.className = 'route-library-body';
  modal.box.appendChild(body);
  modal.show();

  // Save-current row: name field + save button.
  const saveRow = document.createElement('div');
  saveRow.className = 'route-library-saverow';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'route-library-name';
  nameInput.dir = 'auto';
  nameInput.placeholder = S.routeLibraryNamePlaceholder || 'Route name';
  nameInput.maxLength = 80;
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.textContent = S.routeLibrarySaveCurrent || 'Save current route';
  saveBtn.onclick = () => {
    const entry = routeLibrarySaveCurrent(nameInput.value);
    if (!entry) return;
    nameInput.value = '';
    render();
    if (typeof showToast === 'function') {
      showToast(typeof S.routeLibrarySaved === 'function'
        ? S.routeLibrarySaved(entry.name) : entry.name + ' saved');
    }
  };
  saveRow.append(nameInput, saveBtn);
  // Opened via the Edit-header Save button on an unsaved route: suggest a name
  // ("first → last" waypoints) and focus+select it so the user can accept or
  // type over it immediately.
  if (focusSave) {
    if (typeof defaultSavedRouteName === 'function') nameInput.value = defaultSavedRouteName();
    // The suggested name is already filled in: on a phone one tap on Save is enough, and the
    // keyboard comes up only if the pilot taps the name to change it.
    setTimeout(() => focusForTyping(nameInput, { select: true }), 0);
    // An unnamed end point is named by the nearest chart point -- which needs the chart points.
    // With their overlays off they may never have loaded: load them, and suggest again if the
    // pilot has not typed over the first suggestion meanwhile.
    const first = nameInput.value;
    const jobs = [];
    if (typeof navWP !== 'undefined' && navWP == null && typeof loadNavWaypoints === 'function') jobs.push(loadNavWaypoints());
    if (typeof airfields !== 'undefined' && airfields == null && typeof loadAirfields === 'function') jobs.push(loadAirfields());
    if (jobs.length) {
      Promise.all(jobs.map(j => Promise.resolve(j).catch(() => null))).then(() => {
        if (nameInput.value !== first || typeof defaultSavedRouteName !== 'function') return;
        nameInput.value = defaultSavedRouteName();
        if (document.activeElement === nameInput) { try { nameInput.select(); } catch (e) { /* */ } }
      });
    }
  }

  // Which of the two kinds to show. A pilot with a season of recordings opens this menu to
  // find a ROUTE, and should not have to scroll past forty flights to reach it. Remembered
  // per device: it is a view preference, not something to carry to another phone.
  const FILTER_KEY = 'navaid.routeLibraryFilter';
  const readFilter = () => {
    try {
      const v = localStorage.getItem(FILTER_KEY);
      return (v === 'route' || v === 'gps') ? v : 'all';
    } catch (e) { return 'all'; }
  };
  const filterRow = document.createElement('div');
  filterRow.className = 'route-library-filter';
  const filterLbl = document.createElement('label');
  filterLbl.textContent = S.routeLibraryShowLabel || 'Show';
  const filterSel = document.createElement('select');
  filterSel.className = 'route-library-filter-select';
  for (const [value, text] of [
    ['all', S.routeLibraryShowAll || 'Everything'],
    ['route', S.routeLibraryGroupRoutes || 'Saved routes'],
    ['gps', S.routeLibraryGroupTracks || 'Recordings'],
  ]) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    filterSel.appendChild(o);
  }
  filterSel.value = readFilter();
  filterLbl.appendChild(filterSel);
  filterRow.appendChild(filterLbl);
  filterSel.onchange = () => {
    try { localStorage.setItem(FILTER_KEY, filterSel.value); } catch (e) { /* storage off */ }
    render();
  };

  const list = document.createElement('div');
  list.className = 'route-library-list';

  // Export / import the whole library as one JSON file.
  const tools = document.createElement('div');
  tools.className = 'route-library-tools';
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.textContent = S.routeLibraryExport || 'Export library';
  exportBtn.onclick = () => {
    // When the stored library is corrupt, export the raw blob verbatim so the
    // user can attempt recovery — not the empty parsed fallback.
    const corrupt = NavAid.routeLibraryCorrupt && typeof NavAid.routeLibraryCorruptRaw === 'string';
    const lib = corrupt ? null : loadRouteLibrary().filter(e => e && !e.deleted);
    // An empty library exported as "[]" — a file that imports as nothing.
    if (!corrupt && !lib.length) { refuse(S.routeLibraryExportEmpty || 'No saved routes to export yet.'); return; }
    const payload = corrupt ? NavAid.routeLibraryCorruptRaw : JSON.stringify(lib, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    saveFile(blob, 'navaid-routes-' + fileStamp() + '.json');
  };
  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.textContent = S.routeLibraryImport || 'Import library';
  const importFile = document.createElement('input');
  importFile.type = 'file';
  importFile.accept = 'application/json,.json';
  importFile.hidden = true;
  importBtn.onclick = () => importFile.click();
  importFile.onchange = e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      let arr;
      try { arr = JSON.parse(reader.result); } catch (err) { refuse(S.errLoadFile + err.message); return; }
      if (!Array.isArray(arr)) { refuse(S.errNotRouteLibrary || 'That file is not a saved-routes library.'); return; }
      // Merging (fresh ids, tracks included) is shared with the toolbar Import,
      // which auto-detects a library file — one code path, one behaviour.
      const res = importRouteLibraryArray(arr);
      if (!res || !res.added) {   // file had no valid routes → nothing to write
        if (typeof showToast === 'function') showToast(S.routeLibraryImportNone || 'No valid routes in that file');
        return;
      }
      // Only claim success (render + toast) if the write actually happened — a
      // corrupt library refuses the write, so don't show a false "imported".
      if (!persistRouteLibrary(res.merged)) {
        refuse(S.errRouteLibraryWriteFailed);   // never claim success on a refused write
        return;
      }
      render();
      if (typeof showToast === 'function') showToast(routeLibraryImportMessage(res));
    };
    reader.readAsText(f);
  };
  tools.append(exportBtn, importBtn, importFile);

  function render() {
    list.innerHTML = '';
    // Route entries carry `data`; GPS track entries carry `track` (no route
    // data). Include both; exclude tombstones.
    const all = loadRouteLibrary().filter(e => e && !e.deleted &&
      (e.data || (e.kind === 'gps' && Array.isArray(e.track) && e.track.length)));
    const want = filterSel.value;
    const entries = want === 'all' ? all
      : all.filter(e => (e.kind === 'gps') === (want === 'gps'));
    // The filter stays on screen either way: a library that looks empty because of a choice
    // the pilot forgot making is worse than one that is actually empty.
    filterRow.hidden = !all.length;
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'route-library-empty';
      empty.textContent = all.length
        ? (want === 'gps' ? (S.routeLibraryNoTracks || 'No recordings yet.')
          : (S.routeLibraryNoRoutes || 'No saved routes yet.'))
        : (S.routeLibraryEmpty || 'No saved routes yet');
      list.appendChild(empty);
      return;
    }
    // Two frames, because they are two kinds of thing. A saved route is a plan you load and
    // fly; a recording is what happened, and it is never loaded over the route on the map.
    // Mixed in one list they were told apart only by the buttons on the row, so the shape of
    // the list changed as you scrolled it.
    const frames = {};
    const frameFor = (isGps) => {
      const key = isGps ? 'gps' : 'route';
      if (frames[key]) return frames[key].body;
      const sec = document.createElement('div');
      sec.className = 'route-library-group route-library-group-' + key;
      const head = document.createElement('div');
      head.className = 'route-library-group-head';
      head.textContent = isGps
        ? (S.routeLibraryGroupTracks || 'Recordings')
        : (S.routeLibraryGroupRoutes || 'Saved routes');
      const count = document.createElement('span');
      count.className = 'route-library-group-count';
      count.dir = 'ltr';
      head.appendChild(count);
      const bodyEl = document.createElement('div');
      bodyEl.className = 'route-library-group-body';
      sec.append(head, bodyEl);
      frames[key] = { section: sec, body: bodyEl, count: count, n: 0 };
      return bodyEl;
    };

    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'route-library-row';
      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'route-library-open';
      const isGps = entry.kind === 'gps';
      const wpN = (entry.data && entry.data.waypoints && entry.data.waypoints.length) || 0;
      const when = entry.savedAt ? fmtDate(entry.savedAt) : '';
      main.innerHTML = '';
      const nm = document.createElement('span');
      nm.className = 'route-library-row-name';
      nm.dir = 'auto';
      nm.textContent = entry.name;
      const meta = document.createElement('span');
      meta.className = 'route-library-row-meta';
      meta.dir = 'ltr';
      if (isGps && typeof trackPointsFromEntry === 'function') {
        const pts = trackPointsFromEntry(entry);
        const nm2 = typeof trackDistanceNm === 'function' ? trackDistanceNm(pts) : 0;
        meta.textContent = pts.length + ' pts · ' + nm2.toFixed(1) + ' NM' + (when ? ' · ' + when : '');
      } else {
        // Endpoints in the LTR meta line, derived from the route itself rather than from
        // its name. A name typed (or generated) with an arrow between a Hebrew name and a
        // Latin code reorders under bidi, so an out-and-back pair reads almost identically
        // -- "LLHZ ← צומת אשדוד" against "צומת אשדוד ← LLHZ". This line always reads
        // first-to-last, whatever the name says, and it fixes routes saved before that.
        const rw = (entry.data && entry.data.waypoints) || [];
        const endName = (w) => {
          const raw = (w && w.name) || '';
          return ((raw && typeof navName === 'function') ? navName(raw) : raw).toString().trim();
        };
        const from = endName(rw[0]), to = endName(rw[rw.length - 1]);
        // ...but only when the NAME does not already carry them, or the row says the same
        // thing twice. Auto-named routes state the direction in words; a renamed one
        // ("morning nav ex") still needs the endpoints spelled out.
        // "Already named" counts the RAW codes as well as the localised names: a route
        // called "בדיקה BAZRA DEROR" identifies its endpoints perfectly well, and
        // appending "בצרה → בני דרור" to it says the same thing a second time.
        const rawName = (w) => ((w && w.name) || '').toString().trim();
        const has = (w, disp) => {
          const r = rawName(w);
          return !!((r && entry.name.includes(r)) || (disp && entry.name.includes(disp)));
        };
        const named = from && to && entry.name &&
          has(rw[0], from) && has(rw[rw.length - 1], to);
        const ends = (from && to && !named) ? from + ' → ' + to + ' · ' : '';
        meta.textContent = ends + wpN + ' WP' + (when ? ' · ' + when : '');
      }
      main.append(nm, meta);
      // GPS tracks toggle a map overlay; routes replace the working route.
      main.onclick = isGps
        ? () => { if (typeof toggleTrackOverlay === 'function') { toggleTrackOverlay(entry); render(); } }
        : async () => { if (await routeLibraryApply(entry)) modal.close(); };

      const actions = document.createElement('div');
      actions.className = 'route-library-actions';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'route-library-load';
      if (isGps) {
        const shown = typeof isTrackShown === 'function' && isTrackShown(entry.id);
        loadBtn.textContent = shown ? (S.routeLibraryHide || 'Hide') : (S.routeLibraryShow || 'Show');
        loadBtn.onclick = () => { if (typeof toggleTrackOverlay === 'function') { toggleTrackOverlay(entry); render(); } };
      } else {
        loadBtn.textContent = S.routeLibraryLoad || 'Load';
        loadBtn.onclick = async () => { if (await routeLibraryApply(entry)) modal.close(); };
      }
      // Per-row Save overwrites this saved route with the current one — routes
      // only (a GPS track is a recording, not an editable route). Appended
      // conditionally below.
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'route-library-save';
      save.textContent = S.routeLibrarySave || 'Save';
      save.onclick = async () => {
        if (!(await appConfirm((S.routeLibrarySaveConfirm && S.routeLibrarySaveConfirm(entry.name)) ||
            ('Overwrite "' + entry.name + '" with the current route?')))) return;
        if (routeLibraryUpdate(entry.id)) render();
      };
      const rename = document.createElement('button');
      rename.type = 'button';
      rename.textContent = S.routeLibraryRename || 'Rename';
      rename.onclick = async () => {
        const next = await askText(S.routeLibraryRename || 'Rename',
          S.routeLibraryNamePlaceholder || 'Route name', entry.name, S.routeLibraryRename || 'Rename');
        if (next == null) return;
        const all = loadRouteLibrary();
        const t = all.find(x => x.id === entry.id);
        if (t) { t.name = next.trim().slice(0, 80) || t.name; if (persistRouteLibrary(all)) render(); }
      };
      const dup = document.createElement('button');
      dup.type = 'button';
      dup.textContent = S.routeLibraryDuplicate || 'Duplicate';
      dup.onclick = () => {
        const all = loadRouteLibrary();
        const src = all.find(x => x.id === entry.id);
        if (!src) return;
        all.unshift({ id: routeLibraryId(), name: src.name + ' (copy)',
          savedAt: new Date().toISOString(), data: src.data });
        if (persistRouteLibrary(all)) render();
      };
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'route-library-del';
      del.textContent = S.routeLibraryDelete || 'Delete';
      del.onclick = async () => {
        if (!(await appConfirm(S.routeLibraryDeleteConfirm || 'Delete this saved route?',
          S.routeLibraryDelete || 'Delete'))) return;
        // Replace with a tombstone (deleted + fresh timestamp) so the delete
        // wins the Drive merge instead of being resurrected from the remote.
        const all = loadRouteLibrary().map(x => x.id === entry.id
          ? { id: x.id, name: x.name, savedAt: new Date().toISOString(), deleted: true }
          : x);
        if (typeof hideTrackOverlay === 'function') hideTrackOverlay(entry.id);
        // Deleting the currently-loaded route unbinds the header Save from the
        // now-tombstoned id.
        if (currentRouteLibraryId === entry.id) currentRouteLibraryId = null;
        if (persistRouteLibrary(all)) render();
      };
      // The profile of a route you have not loaded. Reading a saved route used to mean
      // replacing the one on the map with it -- so checking "was that the one at 3500?"
      // cost the pilot their working route, or a save first.
      const profile = document.createElement('button');
      profile.type = 'button';
      profile.className = 'route-library-profile';
      profile.textContent = S.routeLibraryProfile || 'Profile';
      profile.title = (isGps ? S.trackProfileTitle : S.routeLibraryProfileTitle) || '';
      profile.setAttribute('aria-expanded', 'false');
      const panel = document.createElement('div');
      panel.className = 'route-profile-panel';
      panel.hidden = true;
      profile.onclick = () => {
        const open = panel.hidden;
        panel.hidden = !open;
        profile.setAttribute('aria-expanded', String(open));
        profile.classList.toggle('is-open', open);
        if (open) renderRouteProfilePanel(panel, entry);
        else panel.innerHTML = '';
      };

      if (isGps) {
        const gpx = document.createElement('button');
        gpx.type = 'button';
        gpx.textContent = S.routeLibraryExportGpx || 'GPX';
        gpx.onclick = () => { if (typeof downloadGpsTrackGpx === 'function') downloadGpsTrackGpx(entry); };
        const json = document.createElement('button');
        json.type = 'button';
        json.textContent = S.routeLibraryExportJson || 'JSON';
        json.onclick = () => { if (typeof downloadGpsTrackJson === 'function') downloadGpsTrackJson(entry); };
        const debrief = document.createElement('button');
        debrief.type = 'button';
        debrief.className = 'route-library-debrief';
        debrief.textContent = S.debriefBtn;
        debrief.title = S.debriefBtnTitle;
        debrief.onclick = () => { if (NavAid.debrief && NavAid.debrief.open(entry)) modal.close(); };
        actions.append(debrief, loadBtn, profile, rename, gpx, json, del);  // Show/Hide + Profile + GPX + JSON
      } else {
        actions.append(loadBtn, profile, save, rename, dup, del);
        // "Notify me": new NOTAMs on this route with the app closed (notam-alerts.js). Can
        // be marked in a browser too: the mark goes to the phones with the route, through Drive.
        const A = window.NavAid && NavAid.notamAlerts;
        if (A && A.featureOn()) {
          const bell = document.createElement('button');
          bell.type = 'button';
          bell.className = 'route-library-alert';
          bell.textContent = S.savedAlertBtn;
          const st = A.savedState(entry);
          bell.setAttribute('aria-pressed', String(st.on));
          bell.classList.toggle('is-dim', st.dim);
          bell.title = st.title;
          bell.onclick = async () => { await A.toggleSaved(entry.id); render(); };
          actions.insertBefore(bell, del);
        }
      }
      row.append(main, actions);
      const into = frameFor(isGps);
      into.appendChild(row);
      into.appendChild(panel);
      frames[isGps ? 'gps' : 'route'].n++;
    }
    // Plans first: that is what the menu is opened for. A frame with nothing in it is not
    // drawn at all -- an empty "Recordings" heading is a question, not an answer.
    for (const key of ['route', 'gps']) {
      const f = frames[key];
      if (!f || !f.n) continue;
      f.count.textContent = String(f.n);
      list.appendChild(f.section);
    }
  }

  body.append(saveRow, filterRow, list, tools);

  // loadRouteLibrary() sets this flag when the saved library is corrupt.
  // Surface it with recovery actions and note that saving is blocked
  // (persistRouteLibrary refuses to overwrite the raw blob).
  loadRouteLibrary();
  if (NavAid.routeLibraryCorrupt) {
    const warn = document.createElement('div');
    warn.className = 'route-library-corrupt';
    const msg = document.createElement('p');
    msg.textContent = S.routeLibraryCorruptBanner ||
      'Saved routes could not be read (the stored data is corrupted).';
    const acts = document.createElement('div');
    acts.className = 'route-library-tools';
    const exp = document.createElement('button');
    exp.type = 'button';
    exp.textContent = S.routeLibraryExportCorrupt || 'Export corrupted data';
    exp.onclick = () => exportBtn.click();     // exports the raw blob when corrupt
    const disc = document.createElement('button');
    disc.type = 'button';
    disc.className = 'route-library-del';
    disc.textContent = S.routeLibraryDiscardCorrupt || 'Discard corrupted library';
    disc.onclick = async () => {
      if (!(await appConfirm(S.routeLibraryDiscardCorruptConfirm ||
        'Discard the corrupted saved-route library and start empty? This cannot be undone.'))) return;
      persistRouteLibrary([], { force: true });
      render();
      warn.remove();
    };
    acts.append(exp, disc);
    warn.append(msg, acts);
    body.prepend(warn);
  }

  // Optional Google Drive sync. Only shown when an OAuth
  // client ID is configured (gdrive.js); otherwise the feature stays dormant.
  if (typeof gdriveConfigured === 'function' && gdriveConfigured()) {
    const gd = document.createElement('div');
    gd.className = 'route-library-tools route-library-gdrive';
    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.textContent = S.routeLibraryGdriveSync || 'Sync with Google Drive';
    const status = document.createElement('span');
    status.className = 'route-library-gdrive-status';
    const setStatus = t => { status.textContent = t || ''; };
    // Opt-in: also mirror portable settings (layers, toggles, opacities…).
    const setLabel = document.createElement('label');
    setLabel.className = 'route-library-gdrive-settings';
    const setChk = document.createElement('input');
    setChk.type = 'checkbox';
    setChk.checked = (typeof settingsSyncEnabled === 'function' && settingsSyncEnabled());
    setChk.onchange = () => {
      if (typeof setSettingsSyncEnabled === 'function') setSettingsSyncEnabled(setChk.checked);
      syncSetHint();
    };
    setLabel.title = S.routeLibraryGdriveSyncSettingsTitle || '';
    setLabel.append(setChk, document.createTextNode(' ' + (S.routeLibraryGdriveSyncSettings || 'Use settings from Drive on this device')));
    // Always shown: every Sync backs up the settings, the pilot's details among them, ticked
    // or not -- the box only decides whether this device takes the display settings back.
    const setHint = document.createElement('div');
    setHint.className = 'route-library-gdrive-pii';
    // AI keys are named only while the gist offers the assistant: with it withdrawn there are
    // no keys to speak of (asked: "AI keys sync is not relevant when AI assistance is disabled").
    const aiOn = typeof tune !== 'function' || tune('featureAssistant') !== false;
    setHint.textContent = (S.routeLibraryGdriveSyncPii || '') + (aiOn && S.routeLibraryGdriveSyncPiiAi ? ' ' + S.routeLibraryGdriveSyncPiiAi : '');
    const syncSetHint = () => {};
    // Restore: the backup's settings on this device, once, ticked or not.
    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'route-library-gdrive-restore';
    restoreBtn.textContent = S.routeLibraryGdriveRestore || 'Restore settings from Drive';
    restoreBtn.onclick = async () => {
      if (typeof gdriveRestoreSettings !== 'function') return;
      const ok = await appConfirm(S.routeLibraryGdriveRestoreConfirm ||
        'Replace this device\u2019s settings with the backup on Google Drive? The app reloads.',
        S.routeLibraryGdriveRestore || 'Restore');
      if (!ok) return;
      restoreBtn.disabled = true;
      setStatus(S.routeLibraryGdriveSyncing || 'Syncing…');
      gdriveRestoreSettings().then(res => {
        if (res && res.none) { setStatus(S.routeLibraryGdriveRestoreNone || 'No settings backup on Drive yet'); return; }
        setStatus(S.routeLibraryGdriveSettingsApplied || 'Settings updated — reloading…');
        setTimeout(() => location.reload(), 700);
      }).catch(err => {
        setStatus((S.routeLibraryGdriveError || 'Sync failed') + (err && err.message ? ': ' + err.message : ''));
      }).then(() => { restoreBtn.disabled = false; });
    };
    syncBtn.onclick = () => {
      syncBtn.disabled = true;
      setStatus(S.routeLibraryGdriveSyncing || 'Syncing…');
      gdriveSync()
        .then(() => {
          render();
          if (typeof gdriveSyncSettings !== 'function') return null;
          return gdriveSyncSettings({
            // First sync only, and only for keys set differently on BOTH sides:
            // there is no correct automatic answer, and picking one silently
            // discards real settings, so ask once.
            resolveFirstConflict: async keys => {
              const names = keys.map(k => k.replace(/^navaid\./, '')).join(', ');
              const msg = (S.routeLibraryGdriveFirstSyncConflict ||
                'This device and Google Drive both have settings for: {keys}.\n\n' +
                'OK = REPLACE this device\'s values with the ones from Drive.\n' +
                'Cancel = do nothing (sync again to choose).').replace('{keys}', names);
              // Both sides are destructive to SOMEBODY: keeping local overwrites the
              // other device's values in the shared file, taking remote overwrites
              // this one's. So only an explicit OK acts, and anything else — Cancel,
              // Escape -- aborts the settings sync entirely rather than silently picking a side.
              if (await appConfirm(msg)) return 'remote';
              const keep = S.routeLibraryGdriveKeepThisDevice ||
                'Keep THIS device\'s settings and update Google Drive?';
              return (await appConfirm(keep)) ? 'local' : 'abort';
            },
          });
        })
        // Then the backup: every setting, ticked or not. A device that never backed up meets an
        // existing backup with a question, so a new phone does not replace the real one.
        .then(res => (typeof gdriveBackupSettings !== 'function' || (res && res.needsChoice)) ? res
          : gdriveBackupSettings({
            resolveFirstBackup: async at => {
              const when = at ? fmtDate(at) + ' ' + new Date(at).toTimeString().slice(0, 5) : '';
              const ask = typeof S.routeLibraryGdriveFirstBackup === 'function' ? S.routeLibraryGdriveFirstBackup(when)
                : 'Google Drive has a settings backup from ' + when + '. Restore it on this device?';
              if (await appConfirm(ask, S.routeLibraryGdriveRestore || 'Restore')) return 'restore';
              return (await appConfirm(S.routeLibraryGdriveReplaceBackup ||
                'Replace the backup on Google Drive with this device\u2019s settings?')) ? 'replace' : 'abort';
            },
          }).then(b => (b && b.restored) ? Object.assign({}, res, { applied: true }) : res))
        .then(res => {
          if (res && res.needsChoice) {
            setStatus(S.routeLibraryGdriveSettingsSkipped ||
              'Settings not synced — sync again to choose which device wins.');
            return;
          }
          if (res && res.applied) {
            // Settings from another device landed — reload so every boot-time
            // read (globals, toggles, layer) picks them up cleanly.
            setStatus(S.routeLibraryGdriveSettingsApplied || 'Settings updated — reloading…');
            setTimeout(() => location.reload(), 700);
            return;
          }
          setStatus(S.routeLibraryGdriveSynced || 'Synced');
        })
        .catch(err => {
          setStatus((S.routeLibraryGdriveError || 'Sync failed') +
            (err && err.message ? ': ' + err.message : ''));
        })
        .then(() => { syncBtn.disabled = false; });
    };
    gd.append(syncBtn, restoreBtn, setLabel, setHint, status);
    body.append(gd);
  }

  render();
  // Let a background auto-sync refresh this list while it's open.
  window.refreshRouteLibrary = render;
  focusForTyping(nameInput);
}

function restoreOpenChartModal() {
  if (typeof readOpenChartModal !== 'function') return;
  const kind = readOpenChartModal();
  if (!kind) return;
  if (kind === 'airport-charts' && typeof showChartsModal === 'function') {
    showChartsModal();
    return;
  }
  if (kind === 'freq-table' && typeof showFreqTableModal === 'function') {
    showFreqTableModal();
    return;
  }
  if (kind === 'alt-pairs' && typeof showAltitudePairsModal === 'function') {
    showAltitudePairsModal();
    return;
  }
  if (kind === 'route-templates' && typeof showRouteTemplatesModal === 'function') {
    showRouteTemplatesModal();
    return;
  }
  if (kind === 'route-library' && typeof showRouteLibraryModal === 'function') {
    showRouteLibraryModal();
    return;
  }
  if (kind === 'nav-table') {
    // navlog.js loads after this file, so on a reload this can run before the module exists.
    // Return either way -- the key must survive for the module to restore itself, and the
    // fallthrough below would clear it.
    if (window.NavAid && NavAid.navLog) NavAid.navLog.show();
    return;
  }
  if (typeof clearOpenChartModal === 'function') clearOpenChartModal();
}

// A coordinate typed into the search box.
//
// The go-to widget's six numeric slots are for reading a coordinate OFF the map and nudging it,
// not for entering one: a pilot with "N32 30 / E035 00" in front of them types it, and the box
// they are already typing in should take it. Accepts what an exercise, a chart margin or a
// clipboard actually carries:
//
//   32.5, 35.0        32.5 35.0        N32.5 E35.0
//   N32 30 E035 00    3230N 03500E     N32°30' E035°00'
//   N32 30 15 E035 00 30            (degrees, minutes, seconds)
//
// Hemispheres are optional -- Israel is north and east -- but honoured when present, including
// S and W, because a typed minus sign is not the only way to be south of the equator.
function parseSearchLatLng(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  // Degrees/minutes/seconds marks, commas and slashes are separators; letters are not, so that
  // "N32" stays one token whose hemisphere is known.
  const cleaned = raw.replace(/[°'"\u2032\u2033,/]+/g, ' ').replace(/\s+/g, ' ').trim();
  // The packed form first, because it has no separators to split on: 3230N03500E, or with the
  // halves spaced apart, and with seconds. This is field 15 of a flight plan and the way a
  // clearance is written down, so it is the one shape that must not need reformatting to search.
  const packed = /^(\d{2})(\d{2})(\d{2})?([NS])\s*(\d{3})(\d{2})(\d{2})?([EW])$/i.exec(cleaned.replace(/\s+/g, ''))
    || /^(\d{3})(\d{2})(\d{2})?([EW])\s*(\d{2})(\d{2})(\d{2})?([NS])$/i.exec(cleaned.replace(/\s+/g, ''));
  if (packed) {
    const dms = (d, m, sec, hemi) => {
      const v = Number(d) + Number(m) / 60 + (sec ? Number(sec) / 3600 : 0);
      return /[SW]/i.test(hemi) ? -v : v;
    };
    const first = dms(packed[1], packed[2], packed[3], packed[4]);
    const second = dms(packed[5], packed[6], packed[7], packed[8]);
    const latFirst = /[NS]/i.test(packed[4]);
    const lat = latFirst ? first : second;
    const lng = latFirst ? second : first;
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
    return null;
  }
  // Two halves, each: an optional leading hemisphere, 1-3 numbers, an optional trailing one.
  const half = '(?:([NSEWnsew])\\s*)?(-?\\d+(?:\\.\\d+)?)(?:\\s+(\\d+(?:\\.\\d+)?))?(?:\\s+(\\d+(?:\\.\\d+)?))?\\s*([NSEWnsew])?';
  const m = new RegExp('^' + half + '\\s+' + half + '$').exec(cleaned);
  if (!m) return null;
  const part = (hemiBefore, d, mi, se, hemiAfter) => {
    const hemi = (hemiBefore || hemiAfter || '').toUpperCase();
    const deg = Number(d);
    if (!Number.isFinite(deg)) return null;
    const value = Math.abs(deg) + (Number(mi) || 0) / 60 + (Number(se) || 0) / 3600;
    const negative = deg < 0 || hemi === 'S' || hemi === 'W';
    return { value: negative ? -value : value, hemi };
  };
  let a = part(m[1], m[2], m[3], m[4], m[5]);
  let b = part(m[6], m[7], m[8], m[9], m[10]);
  // With no letter between the halves the regex is greedy: the first half took up to three
  // numbers, so "32 30 35 00" read as 32°30'35" and longitude 0 -- and "32 30 034 50" as
  // longitude 50 -- and Enter flew there and dropped a marker. Unlettered, the only honest
  // reading is half the numbers each; an odd count is not a coordinate.
  if (!m[5] && !m[6]) {
    const nums = [m[2], m[3], m[4], m[7], m[8], m[9]].filter(v => v != null);
    if (nums.length % 2) return null;
    const h = nums.length / 2;
    a = part(m[1], nums[0], h > 1 ? nums[1] : undefined, h > 2 ? nums[2] : undefined, undefined);
    b = part(undefined, nums[h], h > 1 ? nums[h + 1] : undefined, h > 2 ? nums[h + 2] : undefined, m[10]);
  }
  if (!a || !b) return null;
  // Written the other way round -- "E035 00 N32 30" -- is still a coordinate, and the letters
  // say which is which. Without letters the first number is the latitude, as everyone writes it.
  const lngFirst = (a.hemi === 'E' || a.hemi === 'W' || b.hemi === 'N' || b.hemi === 'S');
  const lat = lngFirst ? b.value : a.value;
  const lng = lngFirst ? a.value : b.value;
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  if (!Number.isFinite(lng) || Math.abs(lng) > 180) return null;
  return { lat, lng };
}
window.parseSearchLatLng = parseSearchLatLng;

// Does a phrase with spaces in it name ONE point? Hebrew names often do -- צומת השרון -- and
// a phrase that is a name is a search for it, not a route of its words. Without this, Enter on
// "צומת השרון" refused with "unknown navigation waypoint: צומת" (reported).
function searchPhraseMatches(phrase) {
  const p = String(phrase || '').trim();
  if (!/\s/.test(p)) return false;
  return searchNameContains(p);
}
window.searchPhraseMatches = searchPhraseMatches;

// True when some point's name (Hebrew, English or code) contains this text.
function searchNameContains(text) {
  const up = String(text || '').trim().toUpperCase();
  if (!up) return false;
  const has = (s) => s != null && String(s).toUpperCase().indexOf(up) >= 0;
  const lists = [
    typeof navWP !== 'undefined' ? navWP : null,
    typeof airfields !== 'undefined' ? airfields : null,
    typeof vors !== 'undefined' ? vors : null,
  ];
  return lists.some(l => Array.isArray(l) && l.some(w => w && (has(w.he) || has(w.en) || has(w.name))));
}

// A leg is written with a dash between its points -- "LLOV–SIZFN" in our notes and PRs,
// "LLOV-SIZFN" when typed -- and that searched as one unknown word. A dash between points now
// reads as a space, so it finds what "LLOV SIZFN" finds. A name that has a dash in it
// ("Beer-Sheba", אילת-רמון) is kept whole. Coordinates are read from the raw text instead.
const SEARCH_DASH = /\s*[-\u2010-\u2015\u2212]+\s*/g;
function searchQueryText(raw) {
  const s = String(raw || '').trim();
  if (!/[-\u2010-\u2015\u2212]/.test(s) || searchNameContains(s)) return s;
  return s.replace(SEARCH_DASH, ' ').trim();
}
window.searchQueryText = searchQueryText;

function runSearch() {
  // Leading and trailing spaces mean nothing. A trailing one used to mean "token accepted"
  // and closed the dropdown -- but a phone keyboard's autocomplete and dictation add a space
  // after every word, so "SHARO " showed nothing and Enter had nothing to take (reported).
  const qRaw = searchQueryText(wpSearch.value);
  let multi = /\s/.test(qRaw);
  let lastToken = multi ? (qRaw.split(/\s+/).pop() || '') : qRaw;
  // A name with spaces in it is searched whole, as one query (see searchPhraseMatches).
  if (multi && searchPhraseMatches(qRaw)) { multi = false; lastToken = qRaw; }
  if (multi && !lastToken) { closeSearch(); return; }
  // A coordinate is read whole -- it has spaces in it, and the token logic below would see
  // "N32 30 E035 00" as a route of four waypoints.
  const coord = parseSearchLatLng(wpSearch.value);
  if (coord) { showCoordinateHit(coord); return; }
  const q = lastToken.toUpperCase();
  if (!q) { closeSearch(); return; }
  // They are searching — the tip has done its job.
  if (!searchTipDone()) retireSearchTip();
  // Searchable sources — every named thing drawn on the map. Adding a dataset is
  // one entry here rather than another branch below. `routable` marks sources whose
  // `name` is a canonical route point, so multi-token route building can accept
  // them; everything else just flies the map to the hit.
  const src = [];
  const has = a => Array.isArray(a) && a.length;
  const hit = (s2, up) => s2 && String(s2).toUpperCase().indexOf(up) >= 0;
  const hitHe = s2 => s2 && String(s2).indexOf(lastToken) >= 0;
  if (has(vors)) src.push({                                   // VOR/DME stations
    kind: 'vor', cap: tune('searchMaxVor'), items: vors, routable: false,
    match: v => hit(v.ident, q) || hit(v.name, q) || hitHe(v.he),
  });
  if (has(airfields)) src.push({
    kind: 'af', cap: tune('searchMaxAirfields'), items: airfields, routable: true,
    match: a => hit(a.name, q) || hit(a.en, q) || hitHe(a.he),
  });
  if (has(navWP)) src.push({
    kind: 'wp', cap: tune('searchMaxNavWp'), items: navWP, routable: true,
    match: w => hit(w.name, q) || hit(w.en, q) || hitHe(w.he),
  });
  if (typeof areas !== 'undefined' && has(areas) &&
      typeof showLsaBubbles !== 'undefined' && showLsaBubbles) src.push({  // LSA bubbles (searchable by code or name; gated on the toggle like the map click, or search selects an unpainted polygon)
    kind: 'bubble', cap: tune('searchMaxBubbles'),
    items: areas.map((a, i) => ({ ...a, _areaIndex: i })), routable: false,
    match: a => hit(a.icao, q) || hit(a.en, q) || hit(a.name, q) || hitHe(a.he) || hitHe(a.name)
      || (a.aliases || []).some(x => hit(x, q)),
  });
  if (has(state.waypoints)) src.push({                        // the user's own route
    kind: 'routewp', cap: tune('searchMaxRouteWp'), items: state.waypoints, routable: false,
    match: w => hit(w.name, q) || hitHe(w.he),
  });
  if (has(state.notes)) src.push({                            // notes placed on the map
    kind: 'note', cap: tune('searchMaxNotes'),
    items: state.notes.filter(n => n && (n.text || n.cc)), routable: false,
    match: n => hit(n.text, q) || hit(n.cc, q) || hitHe(n.text),
  });
  if (has(notams)) src.push({                                 // active NOTAMs (this chart)
    // Not gated on the overlay toggle: the list button isn't either, and picking a
    // mappable hit turns the overlay on, same as clicking it in the list.
    kind: 'notam', cap: tune('searchMaxNotams'),
    items: (typeof activeNotams === 'function') ? activeNotams() : [], routable: false,
    match: n => hit(n.id, q) || hit(n.icao, q) || hit(n.text, q),
  });
  // Split the 12 slots across sources so one broad match cannot fill them all.
  const hits = [];
  const perSource = [];
  for (const so of src) perSource.push(so.items.filter(so.match).map(e => ({ kind: so.kind, entry: e, src: so })));
  let budget = tune('searchMaxResults');
  for (let i = 0; i < perSource.length && budget > 0; i++) {
    const take = Math.min(perSource[i].length, src[i].cap, budget);
    hits.push(...perSource[i].slice(0, take));
    budget -= take;
  }
  if (!hits.length) {
    closeSearch();
    if (!multi) showOtherChartHint(lastToken);
    return;
  }
  wpResults.innerHTML = '';
  const wpField = S.navWpSearchField;
  const afField = S.airfieldLabelField;
  for (const h of hits) {
    const w = h.entry;
    const item = document.createElement('div');
    item.className = 'wp-search-item';
    let primary, alt;
    if (h.kind === 'routewp') {
      primary = w.name || (S.wpLabel || 'WP');
      alt = S.searchKindRouteWp || 'on your route';
    } else if (h.kind === 'note') {
      primary = (w.text || w.cc || '').slice(0, tune('searchNoteLabelChars'));
      alt = S.searchKindNote || 'note';
    } else if (h.kind === 'vor') {
      // "ZFR — Zofar · 115.60" so the ident, the name and the frequency to tune are
      // all visible without opening anything.
      primary = w.ident;
      const nm = (wpField === 'he' && w.he) ? w.he : w.name;
      const bits = [];
      if (nm) bits.push(nm);
      if (w.freq && !w.dmeOnly) bits.push(w.freq);
      if (w.ch) bits.push('CH ' + w.ch);
      if (w.type) bits.push(w.type);
      if (w.coverageNm) bits.push(w.coverageNm + ' NM');
      alt = bits.join(' \u00b7 ');
    } else if (h.kind === 'bubble') {
      primary = w.icao || areaLabel(w);
      const bits = [];
      const nm = areaLabel(w);
      if (nm && nm !== primary) bits.push(nm);
      if (Number.isFinite(w.lowFt) && Number.isFinite(w.highFt)) bits.push(w.lowFt + '-' + w.highFt + ' ' + (S.unitFeet || 'ft'));
      if (w.active === 'weekend') bits.push(S.bubbleWeekendTag || 'weekend');
      alt = bits.join(' \u00b7 ');
    } else if (h.kind === 'notam') {
      // "C1584/26 / LLBG · RWY 12/30 CLSD" -- the id, the field when it names one,
      // and the head of the text, truncated like the note labels are.
      primary = w.id;
      const bits = [];
      const ic = String(w.icao || '').toUpperCase();
      if (ic && ic !== 'LLLL') bits.push(ic);
      if (w.text) bits.push(String(w.text).slice(0, tune('searchNoteLabelChars')));
      alt = bits.join(' · ');
    } else if (h.kind === 'af') {
      primary = w.name;                  // ICAO is always shown first
      alt = (w[afField] || w.en || '');
      if (alt === primary) alt = '';
    } else {
      primary = w[wpField] || w.en || w.name;
      if (wpField === 'he') {
        alt = w.name + (w.en ? ' / ' + w.en : '');
      } else {
        alt = w.name + (w.he ? ' / ' + w.he : '');
      }
    }
    item.textContent = alt && alt !== primary ? primary + ' / ' + alt : primary;
    item.onclick = () => {
      // Going somewhere else: the red dot a coordinate left behind is no longer the answer, and
      // left on the map it read as the place just searched (reported).
      if (!multi || !h.src.routable) clearGotoMarker();
      if (h.kind === 'notam') {
        closeSearch();
        const freqAf = typeof notamFreqAirfield === 'function' ? notamFreqAirfield(w) : null;
        if (freqAf) {
          openAirfieldInspector(freqAf, w.id);   // as pressing it in the list
        } else if (typeof notamMappable === 'function' && notamMappable(w)) {
          // Same contract as clicking it in the list: overlay on if needed, then blink.
          if (!window.showNotam) {
            window.showNotam = true;
            if (typeof notamPrefWrite === 'function') notamPrefWrite(true);
            if (notamCb) notamCb.checked = true;
          }
          if (typeof flashNotam === 'function') flashNotam(w.id);
          draw();
        } else if (typeof showNotamModal === 'function') {
          showNotamModal([w]);           // no map presence -- show the text instead
        }
        return;
      }
      if (h.kind === 'bubble') {
        // Fly to the bubble, select it and open its inspector -- a polygon has no single
        // point, so the centroid is where the ring lands.
        const c = areaCentroid(w.coords);
        map.setView([c.lat, c.lng], Math.max(map.getZoom(), 10));
        flashMapPoint(c.lat, c.lng);
        state.selected = { type: 'lsaArea', index: w._areaIndex };
        if (typeof showInspector === 'function') showInspector();
        draw();
        closeSearch();
        return;
      }
      if (multi && !h.src.routable) {
        // Route building works on named route points; a station is a place to look
        // at, so just fly the map there and leave the typed route untouched.
        map.setView([w.lat, w.lng], Math.max(map.getZoom(), 12));
        flashMapPoint(w.lat, w.lng);
        closeSearch();
        return;
      }
      if (multi) {
        // Replace just the last token with the canonical code — keeps the
        // typed route in a single stable identifier set. Trailing
        // space primes the next autocomplete.
        const parts = searchQueryText(wpSearch.value).split(/\s+/);
        parts[parts.length - 1] = w.name;
        wpSearch.value = parts.join(' ') + ' ';
        wpSearch.focus();
        closeSearch();
        return;
      }
      map.setView([w.lat, w.lng], Math.max(map.getZoom(), 12));
      flashMapPoint(w.lat, w.lng);
      // A point found by name opens its inspector, the way a bubble and a typed coordinate
      // already do: an airfield's frequencies, plates and wind; a VOR's frequency and ident; a
      // reporting point's altitude and code; your own route point or note, ready to edit.
      // Flying the map to it and stopping there left them to find it again with a tap they had
      // just made with the keyboard (reported for VORs and airfields).
      const inspectAs = {
        af: ['airfield', typeof airfields !== 'undefined' ? airfields : null],
        vor: ['vor', typeof vors !== 'undefined' ? vors : null],
        wp: ['navwp', typeof navWP !== 'undefined' ? navWP : null],
        routewp: ['wp', state.waypoints],
        note: ['note', state.notes],
      }[h.kind];
      if (inspectAs && Array.isArray(inspectAs[1])) {
        const index = inspectAs[1].indexOf(w);
        if (index >= 0) {
          state.selected = { type: inspectAs[0], index };
          if (typeof showInspector === 'function') showInspector();
          if (typeof draw === 'function') draw();
        }
      }
      wpSearch.value = primary;
      closeSearch();
    };
    wpResults.appendChild(item);
  }
  wpResults.classList.remove('hidden');
  syncSearchResultsStacking();
}
// The one row a typed coordinate produces: where it is, and what happens if you take it.
function showCoordinateHit(ll) {
  wpResults.innerHTML = '';
  const item = document.createElement('div');
  item.className = 'wp-search-item wp-search-coord';
  // One text node, like every other row in this list: "32°30.0'N 035°00.0'E / Go to".
  const where = (typeof fmtLatLng === 'function')
    ? fmtLatLng(ll.lat, 'N', 'S') + ' ' + fmtLatLng(ll.lng, 'E', 'W')
    : ll.lat.toFixed(5) + ', ' + ll.lng.toFixed(5);
  item.textContent = where + ' / ' + (S.searchCoordHint || 'Go to this coordinate');
  item.onclick = () => {
    // The same landing the go-to widget makes: a jump rather than a glide, and a marker left
    // behind so the point you typed is still on the map after the box is closed.
    map.setView([ll.lat, ll.lng], Math.max(map.getZoom(), 11), { animate: false });
    if (typeof dropGotoMarker === 'function') dropGotoMarker(ll.lat, ll.lng);
    else if (typeof flashMapPoint === 'function') flashMapPoint(ll.lat, ll.lng);
    // ...and the inspector on it, which is what makes the coordinate something you can look at
    // and then DO something with -- it carries the same Add to route every chart point has.
    // Flying there and leaving no handle on the point is how this was reported.
    state.selected = { type: 'coord', lat: ll.lat, lng: ll.lng };
    if (typeof showInspector === 'function') showInspector();
    if (typeof draw === 'function') draw();
    closeSearch();
  };
  wpResults.appendChild(item);
  wpResults.classList.remove('hidden');
  syncSearchResultsStacking();
}

// A search typed in the deck's Menu sheet (deck.js hostSearch) is done once it has done its
// job -- a route built, a result picked -- and the sheet goes with it, keyboard and all.
// Reported from the iPad: Return built the route and left the menu open over it.
function finishDeckSearch() {
  if (!searchOverlay.classList.contains('deck-hosted-search')) return;
  wpSearch.blur();
  if (window.NavAid && typeof NavAid.closeDeckSheet === 'function') NavAid.closeDeckSheet();
}
wpResults.addEventListener('click', e => {
  // After the item's own handler (this listens on the list, the item's is on the item).
  if (e.target.closest && e.target.closest('.wp-search-item')) finishDeckSearch();
});
wpSearch.addEventListener('input', runSearch);
wpSearch.addEventListener('focus', () => { if (wpSearch.value.trim()) runSearch(); });
wpSearch.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    const raw = wpSearch.value.trim();
    // A coordinate has spaces in it too, and was read here as a route: Enter on "32.18 34.83"
    // tried to build one from waypoints named 32.18 and 34.83 (reported). runSearch reads a
    // coordinate whole before anything else; Enter does the same and goes to it.
    if (parseSearchLatLng(raw)) {
      e.preventDefault();
      if (!wpResults.querySelector('.wp-search-coord')) runSearch();
      const hit = wpResults.querySelector('.wp-search-coord');
      if (hit) hit.click();
      return;
    }
    // Only treat as a route-build when there are ≥ 2 actual tokens -- and they are not one
    // name with spaces in it (searchPhraseMatches), which takes its first hit like any name.
    // A single token with trailing whitespace must still let Enter pick
    // the highlighted dropdown suggestion.
    const route = searchQueryText(raw);
    if (route.split(/\s+/).filter(Boolean).length >= 2 && !searchPhraseMatches(route)) {
      e.preventDefault();
      buildRouteFromQuery(route);
      return;
    }
    const first = wpResults.querySelector('.wp-search-item');
    if (first) first.click();
  } else if (e.key === 'Escape') {
    // Keyboard-opened inspectors still own Escape while focus remains in search.
    if (!state.selected) e.stopPropagation();
    escapeSearch();
  }
});
// Floating search overlay — Ctrl/Cmd-F opens it, ✕ closes it, Escape clears it. The
// search input moved out of the toolbar Build section so it no longer
// requires the section to be expanded.
const searchOverlay = document.getElementById('search-overlay');
function showSearchOverlay() {
  if (typeof closeToolbarDesktopMenus === 'function') closeToolbarDesktopMenus();
  searchOverlay.classList.remove('hidden');
  wpSearch.focus();
  wpSearch.select();
  // The VOR dataset is lazy-loaded with its map layer, so a search opened before
  // that layer was ever shown would silently have no stations to match. Pull it in
  // and re-run once, so typing ZOFAR works on a cold start.
  if (typeof vors === 'undefined' || !vors) {
    if (typeof loadVors === 'function') {
      Promise.resolve(loadVors())
        .then(() => { if (!searchOverlay.classList.contains('hidden') && wpSearch.value.trim()) runSearch(); })
        .catch(() => {});
    }
  }
}
function hideSearchOverlay() {
  searchOverlay.classList.add('hidden');
  setSearchExamples(false);
  closeSearch();
  wpSearch.value = '';
  // Docked, dismissal is a preference rather than a one-off: the panel is part
  // of the desktop furniture, so whether it is up must survive a reload.
  if (searchDocked()) setSearchDockShown(false);
}
// Escape clears the query/results but never dismisses the search bar or writes
// its visibility preference. Explicit dismissal belongs to the close button.
function escapeSearch() {
  closeSearch();
  wpSearch.value = '';
  setSearchExamples(false);
}
document.getElementById('search-trigger').onclick = revealSearchOverlay;
document.getElementById('search-close').onclick = hideSearchOverlay;
// "?" beside the box: what the search understands, as examples to tap. It reads like a name
// search, but it also builds a route from codes and reads coordinates in three notations, and
// the only thing that said so was a tip that retires after the first search (reported).
// Every example is real data, so tapping one shows what a hit looks like.
const SEARCH_EXAMPLES = [
  ['searchExWaypoint', 'SHARO'],
  ['searchExAirfield', 'LLHZ'],
  ['searchExHebrew', 'הרצליה'],
  ['searchExVor', 'NAT'],
  ['searchExRoute', 'LLHZ BAZRA DEROR'],
  ['searchExDecimal', '32.18 34.83'],
  ['searchExDms', 'N32 10 48 E034 50 04'],
  ['searchExPacked', '3211N03450E'],
];
// Looked up on each call, not held in consts: hideSearchOverlay can run before this part of
// the file has, and a const read that early throws.
function setSearchExamples(open) {
  const searchHelpBtn = document.getElementById('search-help');
  const searchExamples = document.getElementById('search-examples');
  if (!searchHelpBtn || !searchExamples) return;
  searchExamples.hidden = !open;
  searchHelpBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  // The one-line route tip says what the route example already shows: two lines of repeat
  // above the list on a phone. Out of the way while the list is open; back as it was after.
  const tip = document.getElementById('wp-search-hint');
  if (tip) tip.classList.toggle('hidden', open || searchTipDone());
  if (!open) return;
  searchExamples.innerHTML = '';
  const intro = document.createElement('div');
  intro.className = 'search-ex-intro';
  intro.textContent = S.searchExIntro || 'Tap an example to try it:';
  searchExamples.appendChild(intro);
  for (const [key, example] of SEARCH_EXAMPLES) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'search-ex';
    const what = document.createElement('span');
    what.className = 'search-ex-what';
    what.textContent = S[key] || key;
    const code = document.createElement('code');
    code.dir = 'auto';                       // a Hebrew name in an English list, and the reverse
    code.textContent = example;
    row.append(what, code);
    row.onclick = () => {
      setSearchExamples(false);
      wpSearch.value = example;
      runSearch();
      // An example is submitted, not just typed in (reported): exactly what Enter does with it --
      // a name goes to its first hit, a coordinate to the point, a route is built (after asking,
      // when it would replace one on the map).
      wpSearch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };
    searchExamples.appendChild(row);
  }
  const more = document.createElement('div');
  more.className = 'search-ex-more';
  more.textContent = S.searchExMore || '';
  searchExamples.appendChild(more);
}
(function wireSearchHelp() {
  const btn = document.getElementById('search-help');
  const box = document.getElementById('search-examples');
  if (!btn || !box) return;
  btn.onclick = () => setSearchExamples(box.hidden);
  // Typing is the answer to the question: the examples make way for real results.
  wpSearch.addEventListener('input', () => { if (!box.hidden) setSearchExamples(false); });
}());
// Clearing the box is not closing the search: on a phone the overlay lives at the top of the
// menu sheet, where the only ✕ in reach puts the whole menu away -- so emptying a mistyped
// waypoint meant thirteen backspaces or losing the sheet. Shown only when there is something to
// clear, which is also how the pilot can tell the two ✕s apart.
(function () {
  const clear = document.getElementById('search-clear');
  if (!clear) return;
  const sync = () => { clear.hidden = !wpSearch.value; };
  clear.addEventListener('click', () => {
    wpSearch.value = '';
    sync();
    closeSearch();
    wpSearch.focus();
  });
  wpSearch.addEventListener('input', sync);
  wpSearch.addEventListener('focus', sync);
  sync();
}());

// Ctrl/Cmd-F and the toolbar button always bring the panel up and put the caret
// in it — never dismiss it, since Ctrl-F pressed while already in the search box
// means "search", not "put the search away". Dismissal is the ✕. Docked,
// whether it is up is remembered under
// navaid.searchShown; mobile keeps its summoned overlay.
const SEARCH_SHOWN_KEY = 'navaid.searchShown';
// The gist's `featureSearchClose` (off by default) decides whether the docked panel has an X at
// all; without one it cannot be put away, so a dismissal stored earlier no longer holds.
const searchCloseOffered = () => typeof tune === 'function' && tune('featureSearchClose') === true;
function searchDockShown() {
  if (!searchCloseOffered()) return true;
  try { return lsGet(SEARCH_SHOWN_KEY) !== '0'; } catch (e) { return true; }
}
function refreshSearchClose() {
  document.documentElement.classList.toggle('search-no-close', !searchCloseOffered());
  if (searchDocked()) searchOverlay.classList.toggle('hidden', !searchDockShown());
}
window.refreshSearchClose = refreshSearchClose;
function setSearchDockShown(on) {
  try {
    if (on) localStorage.removeItem(SEARCH_SHOWN_KEY);
    else localStorage.setItem(SEARCH_SHOWN_KEY, '0');
  } catch (e) { /* storage unavailable */ }
}
function revealSearchOverlay() {
  if (searchDocked()) setSearchDockShown(true);
  showSearchOverlay();
}

// Desktop keeps the search on screen permanently, parked under the menu bar on
// the side the language reads from and draggable anywhere from there. Mobile has
// no room for a standing panel, so it stays the summoned overlay.
const SEARCH_DOCK_MQ = window.matchMedia('(min-width: 681px) and (hover: hover) and (pointer: fine)');
const SEARCH_POS_KEY = 'navaid.searchPos';
function searchDocked() { return searchOverlay.classList.contains('docked'); }
(function dockSearchOnDesktop() {
  const box = searchOverlay;
  // Read once and keep it: the only thing that changes this is the pilot dragging
  // the panel (see the drag-end below). It used to be re-read, with a JSON.parse,
  // on every toolbar resize via the ResizeObserver.
  const readSavedPos = () => {
    try {
      const p = JSON.parse(navLangPosRead(SEARCH_POS_KEY) || 'null');
      return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
    } catch (e) { return null; }
  };
  let savedPosCache = readSavedPos();
  // Pinned unless the gist's `featureSearchDrag` is exactly true -- off, empty or missing all pin
  // the card where the stylesheet docks it (under the menu bar, on the side the language reads
  // from), as `featureMenubarDrag` pins the menu: no drag, and a position saved from before is
  // not applied (it stays stored for if it returns).
  const searchPinned = () => typeof tune !== 'function' || tune('featureSearchDrag') !== true;
  const savedPos = () => (searchPinned() ? null : savedPosCache);
  // Same rule as the legend: never come to rest ON the menu bar, but above and
  // below are both fine, so a panel dragged down can be dragged back up.
  function clearOfToolbar(x, y) {
    const tb = document.getElementById('toolbar');
    if (!tb) return y;
    const t = tb.getBoundingClientRect();
    if (!t.height) return y;
    const w = box.offsetWidth, h = box.offsetHeight;
    if (x + w < t.left || x > t.right) return y;
    if (y + h < t.top || y > t.bottom) return y;
    return t.bottom + 6;
  }
  function applyPos(x, y) {
    const maxX = Math.max(0, window.innerWidth - box.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - box.offsetHeight);
    const cx = Math.max(0, Math.min(maxX, x));
    box.style.left = cx + 'px';
    box.style.top = Math.max(0, Math.min(maxY, clearOfToolbar(cx, y))) + 'px';
    box.style.right = 'auto';
    box.style.transform = 'none';
  }
  function clearInlinePos() {
    box.style.left = '';
    box.style.top = '';
    box.style.right = '';
    box.style.transform = '';
  }
  // The CSS parks it at top:46px, which is right only while the menu bar is one
  // row tall. It wraps to two on narrower desktops, so the default sits under
  // whatever height the bar actually has.
  function parkBelowToolbar() {
    const tb = document.getElementById('toolbar');
    const t = tb && tb.getBoundingClientRect();
    if (!t || !t.height) return;
    box.style.top = Math.round(t.bottom + 6) + 'px';
  }
  function sync() {
    if (SEARCH_DOCK_MQ.matches) {
      box.classList.add('docked');
      // Shown by default; only a deliberate dismissal keeps it down.
      box.classList.toggle('hidden', !searchDockShown());
      const p = savedPos();
      if (p) applyPos(p.x, p.y); else { clearInlinePos(); parkBelowToolbar(); }
    } else {
      // Back to a phone-width viewport: drop the docked geometry so the overlay
      // returns to its centred, summoned form rather than a stranded panel.
      box.classList.remove('docked');
      box.classList.add('hidden');
      clearInlinePos();
    }
  }
  // A dragged-to position is only meaningful at the width it was chosen at, and
  // the side default flips with the language, so re-clamp on resize.
  const onResize = () => {
    // Don't trust the mediaquery `change` event alone to flip the dock: some
    // viewport resizes (devtools/CDP among them) arrive without it, which left
    // a docked panel stranded at phone width. Reconcile on every resize.
    if (SEARCH_DOCK_MQ.matches !== searchDocked()) { sync(); return; }
    if (!searchDocked()) return;
    const p = savedPos();
    if (p) applyPos(p.x, p.y); else { clearInlinePos(); parkBelowToolbar(); }
  };
  if (SEARCH_DOCK_MQ.addEventListener) SEARCH_DOCK_MQ.addEventListener('change', sync);
  else if (SEARCH_DOCK_MQ.addListener) SEARCH_DOCK_MQ.addListener(sync);
  window.addEventListener('resize', onResize);
  // The bar's height is not settled at boot and changes later anyway — it wraps
  // to a second row on narrower desktops and when a section is expanded. Sampling
  // it once parked the panel under a one-row bar that then grew over it, so track
  // it for as long as the panel is using the default position.
  if (window.ResizeObserver) {
    const tb = document.getElementById('toolbar');
    if (tb) new ResizeObserver(() => { if (searchDocked() && !savedPos()) parkBelowToolbar(); }).observe(tb);
  }

  // Drag from the panel's own chrome only — the input, the results list and the
  // buttons keep their normal behaviour, or the search would be untypeable.
  const isDragSurface = t => t === box || (t && t.classList && t.classList.contains('search-hint'));
  function start(cx, cy) {
    const r = box.getBoundingClientRect();
    const off = { x: cx - r.left, y: cy - r.top };
    box.classList.add('dragging');
    const move = (mx, my) => applyPos(mx - off.x, my - off.y);
    const mm = ev => move(ev.clientX, ev.clientY);
    const tm = ev => { if (ev.touches.length === 1) { ev.preventDefault(); move(ev.touches[0].clientX, ev.touches[0].clientY); } };
    const end = () => {
      box.classList.remove('dragging');
      const r2 = box.getBoundingClientRect();
      savedPosCache = { x: r2.left, y: r2.top };
      try { localStorage.setItem(navLangPosKey(SEARCH_POS_KEY), JSON.stringify(savedPosCache)); }
      catch (e) { /* storage unavailable */ }
      document.removeEventListener('mousemove', mm);
      document.removeEventListener('mouseup', end);
      window.removeEventListener('touchmove', tm);
      window.removeEventListener('touchend', end);
    };
    document.addEventListener('mousemove', mm);
    document.addEventListener('mouseup', end);
    window.addEventListener('touchmove', tm, { passive: false });
    window.addEventListener('touchend', end);
  }
  box.addEventListener('mousedown', e => {
    if (!searchDocked() || searchPinned() || !isDragSurface(e.target)) return;
    e.preventDefault();
    start(e.clientX, e.clientY);
  });
  box.addEventListener('touchstart', e => {
    if (!searchDocked() || searchPinned() || e.touches.length !== 1 || !isDragSurface(e.target)) return;
    e.preventDefault();
    start(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: false });
  // Pinned or not shows in the cursor (no grab hand on a card that does not move), and a gist
  // that changes the switch after boot moves the card straight back under the menu (or to the
  // pilot's spot).
  function refreshSearchPin() {
    box.classList.toggle('search-pinned', searchPinned());
    if (!searchDocked()) return;
    const p = savedPos();
    if (p) applyPos(p.x, p.y); else { clearInlinePos(); parkBelowToolbar(); }
  }
  window.refreshSearchPin = refreshSearchPin;
  sync();
  refreshSearchPin();
  applySearchTipState();
})();
refreshSearchClose();

// Reference-link overflow (⋯). The six links behind it are read once; keeping them
// inline cost the menu bar more width than the flight plan itself and forced the
// desktop bar onto a second row.
(function wireFooterMore() {
  const btn = document.getElementById('footer-more-btn');
  const menu = document.getElementById('footer-more-menu');
  if (!btn || !menu) return;
  const setOpen = open => {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  btn.onclick = e => {
    e.stopPropagation();
    setOpen(menu.hidden);
  };
  // Any click elsewhere, or Escape, closes it — same dismissal rules as the
  // toolbar dropdowns, so nothing is left hanging over the map.
  document.addEventListener('click', e => {
    if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) setOpen(false);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) setOpen(false); });
  menu.addEventListener('click', () => setOpen(false));
})();

// Keyboard-shortcuts cheat-sheet trigger. The '?' key shortcut
// is wired in interact.js; this button gives non-keyboard users (touch /
// mouse) a discoverable entry point.
{
  const helpBtn = document.getElementById('help-trigger');
  if (helpBtn) {
    helpBtn.onclick = () => {
      if (typeof closeToolbarDesktopMenus === 'function') closeToolbarDesktopMenus();
      if (typeof showShortcutsHelp === 'function') showShortcutsHelp();
    };
  }
}
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && shortcutKey(e, 'KeyF', 'f')) {
    const t = e.target;
    // Allow native find-in-page when the user is already typing somewhere.
    if (shortcutTypingTarget(t)) {
      if (t !== wpSearch) return;
    }
    e.preventDefault();
    revealSearchOverlay();
  } else if (e.key === 'Escape' && !searchOverlay.classList.contains('hidden') &&
             // Docked, the panel is always on screen, so Escape must only mean
             // "clear the search" when the search is what the user is in — else
             // it would swallow the key from every other Escape-driven action.
             (!searchDocked() || document.activeElement === wpSearch || wpSearch.value)) {
    escapeSearch();
  } else if (shortcutPlain(e, 'KeyR', 'r')) {
    const t = e.target;
    if (shortcutTypingTarget(t)) return;
    document.getElementById('reverse').click();
  } else if (shortcutPlain(e, 'KeyB', 'b')) {
    const t = e.target;
    if (shortcutTypingTarget(t)) return;
    // Nothing to toggle when the feature is off, and a shortcut that silently turns on a
    // hidden control is worse than one that does nothing.
    if (typeof showReturnFeatureOn === 'function' && !showReturnFeatureOn()) return;
    // Toggling the checkbox fires its onchange (persist + redraw).
    document.getElementById('ret-cb').click();
  }
});
document.addEventListener('click', e => {
  if (!searchOverlay.contains(e.target) && e.target.id !== 'search-trigger') {
    closeSearch();
  }
});
document.getElementById('reverse').onclick = () => {
  // A known template route reverses by its PUBLISHED return template, not a waypoint flip: the
  // way back enters each CTR by that direction's own gate. Only when the route on the map is
  // exactly a template (templates already loaded) and a route the other way exists; otherwise
  // fall through to the plain flip, which stays synchronous.
  const backTpl = reverseTemplateForRoute();
  if (backTpl) {
    const speed = (state.legs[0] && state.legs[0].flightSpeed) || Math.round(tune('defaultLegSpeedKt'));
    const name = routeTemplateLabel(backTpl);
    const toast = typeof S.routeTemplateReturnLoaded === 'function'
      ? S.routeTemplateReturnLoaded(name) : null;
    applyRouteTemplate(backTpl, speed, null, { noConfirm: true, toast });
    return;
  }
  // Nothing to reverse: an empty map, or a single point with no leg. Say so plainly rather
  // than either staying silent (leaving the pilot wondering whether the button worked) or
  // raising the corridor warning, which would be warning about a route that does not exist
  // -- and a warning that cries wolf is the one that gets dismissed unread on the day it
  // matters. Ordinary toast: no blink, no long dwell, because nothing is wrong.
  if (!state.waypoints || state.waypoints.length < 2) {
    if (typeof showToast === 'function') {
      showToast(S.reverseNoRoute || 'No route to reverse', { warn: true });
    }
    return;
  }
  // Reversing flight direction means each leg's inbound/outbound roles swap.
  // The leg's local axes (along + perpendicular) also flip, so negating the
  // label offsets keeps the markers visually pinned to the same map pixels.
  // Freq-change callouts default to the side opposite the nav kites, which
  // depends on travel direction — so before reversing, note which callouts are
  // still on their (pre-reverse) default tail; those get re-defaulted after the
  // reversal so they flip with the route. User-dragged callouts are left put.
  // With the return path shown, the way out and the way back simply trade places: each
  // callout keeps its spot and its station, and only its direction tag flips (below). Hidden,
  // the way-back callouts were for the old direction's way home -- dropped, they are seeded
  // afresh for the new one when the return path is next shown.
  const flipCommDir = typeof returnCommOn === 'function' && returnCommOn();
  if (!flipCommDir && state.notes.some(n => n && n.ret)) {
    const sel0 = state.selected;
    const selNote0 = sel0 && sel0.type === 'note' ? state.notes[sel0.index] : null;
    const selFreq0 = sel0 && sel0.type === 'wp' && Number.isInteger(sel0.freqNoteIndex)
      ? state.notes[sel0.freqNoteIndex] : null;
    state.notes = state.notes.filter(n => !(n && n.ret));
    state.commChangeSuppressions = (state.commChangeSuppressions || [])
      .filter(v => !(typeof v === 'string' && v.startsWith(RET_COMM_SUP)));
    if (selNote0) {
      const i = state.notes.indexOf(selNote0);
      state.selected = i >= 0 ? { type: 'note', index: i } : null;
    } else if (sel0 && sel0.type === 'wp' && Number.isInteger(sel0.freqNoteIndex)) {
      const i = state.notes.indexOf(selFreq0);
      if (i >= 0) sel0.freqNoteIndex = i; else delete sel0.freqNoteIndex;
    }
  }
  const commOnDefault = new Set();
  if (!flipCommDir && typeof commCalloutTarget === 'function' && typeof commCalloutDefaultTail === 'function') {
    for (const n of state.notes) {
      if (!n || !n.cc) continue;
      const wp = commCalloutTarget(n);
      const idx = wp ? state.waypoints.indexOf(wp) : -1;
      if (idx < 0) continue;
      const def = commCalloutDefaultTail(wp, idx);
      if (Math.abs(n.lat - def.lat) < 1e-4 && Math.abs(n.lng - def.lng) < 1e-4) commOnDefault.add(n);
    }
  }
  state.waypoints.reverse();
  // A leg imported from a corrupted file / share URL may be missing a
  // label; fall back to the default so negating its offsets can't throw.
  const d = _defaultLegLabels();
  const flipLabel = (label, fallback) => {
    const src = label || fallback;
    const next = { a: -(Number.isFinite(src.a) ? src.a : 0) };
    if (Number.isFinite(src.p)) next.p = -src.p;
    if (src._m !== undefined) next._m = src._m;
    if (src._g !== undefined) next._g = src._g;
    if (src._default !== undefined) next._default = src._default;
    return next;
  };
  state.legs = state.legs.reverse().map(l => {
    const inOld = l.outLabel || d.outLabel;
    const outOld = l.inLabel || d.inLabel;
    const cumOld = l.cumLabelRet || d.cumLabelRet;
    const cumRetOld = l.cumLabel || d.cumLabel;
    return {
      inboundAltitude: l.outboundAltitude,
      outboundAltitude: l.inboundAltitude,
      flightSpeed: showReturn ? l.outboundSpeed : l.flightSpeed,
      // With return legs off, reset the (hidden) return speed to the forward
      // speed rather than preserving a stale value — intentional, see
      // flight-plan.spec.js "reverse route preserves flightSpeed when showReturn is off".
      outboundSpeed: showReturn ? l.flightSpeed : l.flightSpeed,
      inLabel:  flipLabel(inOld, d.inLabel),
      outLabel: flipLabel(outOld, d.outLabel),
      cumLabel: flipLabel(cumOld, d.cumLabel),
      cumLabelRet: flipLabel(cumRetOld, d.cumLabelRet),
      // Per-leg winds-aloft is an absolute FROM-direction — identical whether the
      // leg is flown A->B or B->A — so carry it over unchanged; dropping it made
      // Reverse silently discard a pulled forecast and corrupt heading/GS/ETE.
      ...(l.wind ? { wind: l.wind } : {}),
      // Same argument for the two per-leg choices added since: the reference VOR the
      // leg's Radial/DME is measured from, and whether its nav kite is hidden. Both
      // belong to the physical segment, not to the direction of travel. Dropping
      // vorRef silently moved that leg's published Radial/DME back to the GLOBAL VOR;
      // dropping hideKite made a deliberately decluttered leg redraw its kite.
      ...(l.vorRef ? { vorRef: l.vorRef } : {}),
      ...(l.vorRef2 ? { vorRef2: l.vorRef2 } : {}),
      ...(l.hideKite ? { hideKite: 1 } : {}),
      ...(l.showKite ? { showKite: 1 } : {}),
      ...(l.hideDrift ? { hideDrift: 1 } : {}),
      ...(l.showDrift ? { showDrift: 1 } : {}),
      // Reversing is not a speed edit, so the pins travel -- but they travel WITH the
      // speeds, which swap above when the return path is shown. With it hidden both
      // directions take the forward speed, so both take the forward pin.
      ...((showReturn ? l._legSpeedAutoRet : l._legSpeedAuto) ? { _legSpeedAuto: 1 } : {}),
      ...(l._legSpeedAuto ? { _legSpeedAutoRet: 1 } : {}),
      ...(l._legAltitudeAuto ? { _legAltitudeAuto: 1 } : {}),
      ...(l._legAltitudeKey ? { _legAltitudeKey: l._legAltitudeKey } : {}),
      ...(l._legAltitudeOutboundBlocked || l._legAltitudeOneWay
        ? { _legAltitudeInboundBlocked: 1 } : {}),
      ...(l._legAltitudeInboundBlocked ? {
        _legAltitudeOutboundBlocked: 1,
        _legAltitudeOneWay: 1,
      } : {}),
    };
  });
  applyLegAltitudesToRoute();
  if (flipCommDir) {
    for (const n of state.notes) {
      if (!n || !n.cc) continue;
      if (n.ret) delete n.ret; else n.ret = 1;
    }
    state.commChangeSuppressions = (state.commChangeSuppressions || []).map(v =>
      typeof v !== 'string' ? v
        : (v.startsWith(RET_COMM_SUP) ? v.slice(RET_COMM_SUP.length) : RET_COMM_SUP + v));
  }
  // Identification-point ovals are anchored to (leg, t); reversing flips both
  // so the oval stays on the same geographic spot instead of jumping to the
  // mirrored end. new leg = (M-1) - leg; new t = 1 - t.
  const legCount = state.legs.length;
  for (const n of state.notes) {
    if (n && n.rp && Number.isInteger(n.rp.leg)) {
      n.rp.leg = (legCount - 1) - n.rp.leg;
      n.rp.t = 1 - (Number.isFinite(n.rp.t) ? n.rp.t : 0.5);
    }
  }
  // Re-default the freq-change callouts that were on their default tail so they
  // flip to the far side of the now-reversed legs (see snapshot above).
  if (commOnDefault.size && typeof commCalloutTarget === 'function') {
    for (const n of commOnDefault) {
      const wp = commCalloutTarget(n);
      const idx = wp ? state.waypoints.indexOf(wp) : -1;
      if (idx < 0) continue;
      const def = commCalloutDefaultTail(wp, idx);
      n.lat = def.lat; n.lng = def.lng;
    }
  }
  // Keep the inspector open on the same leg/waypoint after the reversal — the
  // item moves to the mirrored index (count is unchanged).
  const sel = state.selected;
  if (sel && sel.type === 'leg' && Number.isFinite(sel.index)) {
    state.selected = Object.assign({}, sel, { index: state.legs.length - 1 - sel.index });
  } else if (sel && sel.type === 'wp' && Number.isFinite(sel.index)) {
    state.selected = Object.assign({}, sel, { index: state.waypoints.length - 1 - sel.index });
  }
  // Which station a comm-change point calls depends on the direction flown, so callouts that
  // were defaults for the old direction are worked out again for the new one. Reported:
  // reversing LLIB -> LLHZ kept ZMGID on Pluto West, already in use since DEROR, where flying
  // ZMGID -> AFULA it is Pluto East. A template's notes carry no freqAuto flag and were left
  // alone as if hand-picked; a station the pilot picks by hand is freqAuto === false, and
  // stays exactly as chosen.
  for (const n of state.notes) if (n && n.cc && n.freqAuto !== false) n.freqAuto = true;
  if (showCommChange && typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
  // Turn the chart round with the route. What was ahead of the aircraft is now behind it,
  // and a map left facing the old way shows the flight that is no longer planned -- the
  // pilot has to rotate it by hand every single time. Skipped while heading-up is driving
  // the bearing from the fix: there the map's direction belongs to the aircraft, not to the
  // plan, and a manual turn would be undone by the next position anyway.
  if (typeof tune === 'function' && tune('reverseRotatesMap') === true &&
      !headingUpOn && typeof map.setBearing === 'function') {
    const now = (typeof mapBearing === 'function') ? mapBearing() : 0;
    map.setBearing((((now + 180) % 360) + 360) % 360);
    if (typeof refreshOrientControl === 'function') refreshOrientControl();
  }
  showInspector(); draw();
  // The published network is DIRECTED: plenty of corridors are one-way, and a reversed
  // route can quietly contain segments that are not flyable the other way. The app cannot
  // decide that for the pilot -- it is a question for the chart and the NOTAMs -- so it
  // says so rather than implying the reversal is automatically valid.
  if (typeof showToast === 'function') {
    showToast(S.reverseRouteWarn || 'Reversed — might not match allowed routes', {
      ms: (typeof tune === 'function') ? tune('reverseWarnMs') : 10000,
      blink: (typeof tune !== 'function') || tune('reverseWarnBlink') !== false,
    });
  }
};
document.getElementById('undo').onclick = () => { if (typeof undo === 'function') undo(); };
document.getElementById('clear').onclick = async () => {
  if ((state.waypoints.length || state.notes.length) &&
      !(await appConfirm(S.clearConfirm))) return;
  state.waypoints = [];
  state.legs = [];
  state.notes = [];
  state.commChangeSuppressions = [];
  state.vorCourses = [];
  state.wind = { dir: 270, speed: 0 };     // cleared route: reset wind so a new hand-built route doesn't inherit it
  state.selected = null;
  // The measurement goes with everything else: Clear map is "start again", and a dashed line
  // and its label left on an empty chart is not that.
  if (window.measure && window.measure.on) measureToggle(false);
  routeAltPrefix = null;    // empty route unpins its altitude layer
  // The reference VORs were picked for THAT route's radials and DME. Per-leg picks went with
  // state.legs; the global VOR 1 / VOR 2 did not, so the next route started out reading
  // radials off stations chosen for a different flight. Cleared through their setters, which
  // also persist the removal and reset every picker.
  if (typeof setReferenceVor === 'function') setReferenceVor(null);
  if (typeof setReferenceVor2 === 'function') setReferenceVor2(null);
  // The direction filter belonged to the route that had a direction to filter. With the
  // route gone it hides nothing, and leaving it set meant the next route was drawn with half
  // its legs missing and a picker the pilot had to remember to put back.
  window.legDirFilter = 'both';
  try { localStorage.setItem('navaid.legDirFilter', 'both'); } catch (e) { /* storage unavailable */ }
  const legDirSel = document.getElementById('leg-dir-select');
  if (legDirSel) legDirSel.value = 'both';
  currentRouteLibraryId = null;   // cleared route is no longer a saved entry
  // The page frame was chosen to hold THAT route. With the route gone it frames nothing,
  // and the next one starts inside a sheet somebody picked for a different flight.
  if (typeof pageSize !== 'undefined' && pageSize) {
    pageSize = null;
    // Where the sheet had been dragged to belonged to that route as much as its size did.
    // Only an unlocked frame reads the offset (pageFrameLocked, on by default, centres the
    // paper), so leaving it behind was invisible until someone turned that tunable off.
    if (typeof pageOffset !== 'undefined' && pageOffset) pageOffset = { x: 0, y: 0 };
    try { localStorage.removeItem('navaid.pageSize'); } catch (e) { /* storage unavailable */ }
    if (typeof applyPage === 'function') applyPage();
    if (typeof refreshPageButtons === 'function') refreshPageButtons();
  }
  // Everything that follows a route edit runs through syncLegs -- including the
  // turn-dependent controls. Emptying the arrays by hand skipped it, so after Clear map
  // the Route direction picker stayed lit and kept whatever direction the deleted route
  // had been filtered to. There is no route to have a direction.
  syncLegs();
  // A rotated map belongs to the route that was drawn on it -- most often turned by Reverse,
  // which now flips the chart with the plan. With the route gone the angle describes
  // nothing, and the next route starts drawn on a chart that is quietly 180 degrees out.
  // Heading-up is left alone: there the bearing comes from the aircraft, not from the plan.
  if (!headingUpOn && typeof map.setBearing === 'function' &&
      (typeof mapBearing !== 'function' || mapBearing() !== 0)) {
    map.setBearing(0);
    if (typeof refreshOrientControl === 'function') refreshOrientControl();
  }
  // Extra layers were switched on for THIS flight: the plates for the fields it visits, the
  // NOTAMs along it, the wind at the hour it was planned for. Clear map is "start again", and
  // starting again on a chart still carrying the last flight's overlays is the state this
  // button exists to escape. Each toggle is turned off through its own handler, so the layer
  // tears itself down (and persists the choice) exactly as if it had been clicked.
  const extra = document.querySelector('.tb-section[data-sec="weather"]');
  if (extra) {
    for (const cb of extra.querySelectorAll('input[type="checkbox"]')) {
      if (!cb.checked) continue;
      cb.checked = false;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  // A recorded track shown from Saved routes is drawn on this map like everything else, and
  // Clear map is "start again" -- but the flown line stayed, over a chart with nothing else
  // on it, and the only way to get rid of it was to remember which library row had put it
  // there. Reported: "clearing map (C) doesnt remove showed recorded track". Hidden through
  // the overlay's own handler, so the persisted set is rewritten too and the track does not
  // come back on the next reload.
  if (typeof shownTracks !== 'undefined' && Array.isArray(shownTracks) && shownTracks.length
      && typeof hideTrackOverlay === 'function') {
    for (const t of shownTracks.slice()) hideTrackOverlay(t.id);
  }
  showInspector(); draw();
};
document.getElementById('tool-reset-all-wp-names').onclick = async () => {
  if (!state.waypoints.length) return;
  if (!(await appConfirm(S.resetAllWpNamesConfirm ||
      'Reset all waypoint names to their nearest reference codes, or clear when off-grid?'))) return;
  if (typeof resetAllWpNames === 'function') resetAllWpNames();
};
// Export format picker: one dropdown for JSON / GPX / PLN. Resets to its
// placeholder after firing so the same format can be re-picked.
document.getElementById('export-select').onchange = async e => {
  const v = e.target.value;
  e.target.value = '';
  if (v === 'json') save();
  else if (v === 'json-track') {
    const shown = (typeof shownTracks !== 'undefined') ? shownTracks : [];
    if (!shown.length) { refuse(S.tbTrackExportNoTrack || 'No GPS track shown — open Saved routes and click Show on a track first.'); return; }
    const pick = shown[shown.length - 1];
    const entry = (typeof loadRouteLibrary === 'function' ? loadRouteLibrary() : []).find(e => e.id === pick.id);
    // A missing entry means the library could not be read (corrupt blob) or the
    // track is gone. Falling through silently looked identical to a successful
    // export: the picker reset and no file appeared.
    if (!entry || typeof downloadGpsTrackJson !== 'function') {
      refuse(S.errTrackExportFailed || 'That track could not be read from your saved routes.');
      return;
    }
    // With several tracks shown, "the last one shown" is not something the user can
    // see — name it before writing the file.
    if (shown.length > 1) {
      const name = entry.name || pick.name || '';
      const ask = S.trackExportConfirm ? S.trackExportConfirm(name) : ('Export the track "' + name + '"?');
      if (!(await appConfirm(ask))) return;
    }
    downloadGpsTrackJson(entry);
  }
  else if (v === 'gpx') exportGpx();
  else if (v === 'pln') exportPln();
  else if (v === 'fms') exportFms();
  else if (v === 'fdr') exportFdr();
};
document.getElementById('load').onclick = () => document.getElementById('file').click();
document.getElementById('share').onclick = shareRoute;

document.getElementById('route-templates').onclick = showRouteTemplatesModal;
// Wrap so the click Event isn't forwarded as showRouteLibraryModal's focusSave
// argument (which would prefill + focus the name field just for browsing).
document.getElementById('route-library').onclick = () => showRouteLibraryModal();

// Save/Load route shortcuts, shared by the in-header pair (accordion) and the
// standalone .tb-quick pair (desktop menubar) via .js-save-route/.js-load-route.
// The accordion pair sits inside the clickable section header, so the handlers
// stopPropagation to avoid also toggling the section open/closed.
function saveRouteFromHeader(e) {
  if (e) e.stopPropagation();
  // Nothing to save on an empty/too-short route — pop an error instead of
  // opening the menu or attempting an overwrite (a route needs >=2 waypoints).
  if (state.waypoints.length < 2) {
    refuse(S.errNothingToSave || S.errNeedWps || 'Nothing to save.');
    return;
  }
  // If the current route came from a saved entry, overwrite that same entry
  // (with a confirm warning). Otherwise it's an unsaved route — open the Saved
  // routes menu so the user can name and save it.
  const id = currentRouteLibraryId;
  const existing = id
    ? loadRouteLibrary().find(x => x && x.id === id && !x.deleted && x.data)
    : null;
  if (!existing) { showRouteLibraryModal(true); return; }
  // Nothing changed since it was saved: say so rather than ask about overwriting it.
  if (!routeFileDirty(existing)) {
    if (typeof showToast === 'function') {
      showToast(typeof S.routeLibrarySaved === 'function' ? S.routeLibrarySaved(existing.name) : existing.name + ' saved');
    }
    return;
  }
  // Asked in the app, not with window.confirm(): the browser's dialog is English-only in the APK (Capacitor's native OK / Cancel), ignores the theme and RTL, and a browser may suppress it.
  askRouteOverwrite(existing).then((choice) => {
    if (choice === 'new') { showRouteLibraryModal(true); return; }
    if (choice !== 'over') return;
    const entry = routeLibraryUpdate(id);
    if (!entry) return;
    if (typeof refreshRouteLibrary === 'function') refreshRouteLibrary();
    refreshRouteFileRows();
    if (typeof showToast === 'function') {
      showToast(typeof S.routeLibrarySaved === 'function'
        ? S.routeLibrarySaved(entry.name) : entry.name + ' saved');
    }
  });
}

// Save over the entry, save as a new one, or neither. Resolves 'over' | 'new' | null.
function askRouteOverwrite(entry) {
  return new Promise((resolve) => {
    // The name isolated: a Latin route name in a Hebrew sentence otherwise drags the quote and
    // the question mark to the wrong end ('?"LLHZ–BAZRA"').
    const shown = '\u2068' + entry.name + '\u2069';
    const title = typeof S.routeFileOverwriteTitle === 'function'
      ? S.routeFileOverwriteTitle(shown) : 'Save "' + shown + '"?';
    if (typeof createDraggableModal !== 'function') { resolve('over'); return; }
    let answered = false;
    const done = (v) => { if (!answered) { answered = true; resolve(v); } };
    const modal = createDraggableModal(title, 'modal follow-me-ask-modal route-overwrite-modal', () => done(null));
    const body = document.createElement('p');
    body.className = 'follow-me-ask-text';
    body.textContent = S.routeFileOverwriteText || 'This route was opened from My routes and has changed since.';
    const row = document.createElement('div');
    row.className = 'follow-me-ask-actions route-overwrite-actions';
    const mk = (cls, text, value, icon) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      if (icon) navIconText(b, icon, text); else b.textContent = text;
      b.addEventListener('click', () => { done(value); modal.close(); });
      return b;
    };
    const over = mk('follow-me-ask-ok route-overwrite-over', S.routeFileOverwrite || 'Save over it', 'over', 'save');
    row.append(
      mk('follow-me-ask-cancel', S.cancel || 'Cancel', null),
      mk('route-overwrite-new', S.routeFileSaveAsNew || 'Save as a new route…', 'new', 'plus'),
      over);
    modal.box.append(body, row);
    modal.show();
    try { over.focus(); } catch (e) { /* not focusable yet */ }
  });
}

// The saved-route library as last read, parsed again only when the stored text changes. The
// Save / My routes row repaints after every route change -- every frame of a waypoint drag -- and
// parsing a season's library each time was the cost of it.
const routeFileCache = { raw: undefined, list: [], count: 0, entryJson: new Map() };
function cachedRouteLibrary() {
  let raw = null;
  try { raw = localStorage.getItem('navaid.routes'); } catch (e) { raw = null; }
  if (raw !== routeFileCache.raw && typeof loadRouteLibrary === 'function') {
    routeFileCache.raw = raw;
    routeFileCache.list = loadRouteLibrary();
    routeFileCache.count = routeFileCache.list.filter(x => x && !x.deleted && x.data).length;
    routeFileCache.entryJson.clear();
  }
  return routeFileCache;
}
// The saved entry the route on the map came from, if it still exists.
function currentSavedRouteEntry() {
  const id = currentRouteLibraryId;
  if (!id || typeof loadRouteLibrary !== 'function') return null;
  return cachedRouteLibrary().list.find(x => x && x.id === id && !x.deleted && x.data) || null;
}
// Has the route changed since `entry` was saved? A route that is not a saved entry at all has
// nothing saved to differ from: it is unsaved as soon as it is a route.
function routeFileDirty(entry) {
  if (state.waypoints.length < 2) return false;
  if (!entry) return true;
  try {
    const c = routeFileCache.entryJson;
    const key = entry.id + '|' + entry.savedAt;
    if (!c.has(key)) c.set(key, JSON.stringify(entry.data));
    if (JSON.stringify(serializeRoute()) !== c.get(key)) return true;
    // The planning form is saved with the route, so an edit there is an unsaved change too --
    // otherwise Save answered "saved" to a new met table and it never reached Drive.
    const nl = (typeof routeLibraryNavLog === 'function') ? routeLibraryNavLog() : null;
    return JSON.stringify(entry.navlog || null) !== JSON.stringify(nl);
  } catch (e) { return true; }
}

// Every Save / My routes row on the page -- the menu's, and the flight plan's while it is open.
// Called after every route change (persist), every library change, and on language change;
// batched to one repaint.
let routeFileRefreshQueued = false;
function refreshRouteFileRows() {
  if (routeFileRefreshQueued) return;
  routeFileRefreshQueued = true;
  const run = () => { routeFileRefreshQueued = false; paintRouteFileRows(); };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run, 0);
}
function paintRouteFileRows() {
  const rows = document.querySelectorAll('.route-file-row');
  if (!rows.length) return;
  const entry = currentSavedRouteEntry();
  const tooShort = state.waypoints.length < 2;
  const dirty = routeFileDirty(entry);
  let count = 0;
  try { count = cachedRouteLibrary().count; } catch (e) { count = 0; }
  // The button says Save; which saved route it goes to is a second line of its own. On one
  // line a Latin route name inside a Hebrew label reordered and was cut from the wrong end.
  const saveText = entry
    ? (typeof S.routeFileSaveTo === 'function' ? S.routeFileSaveTo(entry.name) : 'Save to "' + entry.name + '"')
    : (S.routeFileSave || 'Save route');
  const saveMain = entry ? (S.routeFileSaveShort || 'Save') : (S.routeFileSave || 'Save route');
  const loadText = S.routeFileMyRoutes || 'My routes';
  for (const row of rows) {
    const save = row.querySelector('.route-file-save');
    const load = row.querySelector('.route-file-load');
    if (save) {
      save.querySelector('.rf-label').textContent = saveMain;
      const sub = save.querySelector('.rf-sub');
      if (sub) { sub.textContent = entry ? entry.name : ''; sub.hidden = !entry; }
      // Dimmed, never hidden or disabled: pressing it still says why there is nothing to save.
      // The reason is also the tooltip and accessible description, so hover and screen readers
      // get it without a tap. Not setButtonWhy: that sets aria-disabled, which this row avoids.
      // The reason on hover and for a screen reader -- but not aria-disabled: that tells a screen
      // reader it cannot be pressed, and pressing it is how the pilot hears why.
      const noSaveWhy = tooShort ? (S.errNothingToSave || S.errNeedWps || 'Nothing to save.') : '';
      if (noSaveWhy) save.setAttribute('aria-description', noSaveWhy); else save.removeAttribute('aria-description');
      save.classList.toggle('is-dim', tooShort);
      const dot = save.querySelector('.rf-dot');
      if (dot) {
        dot.hidden = !dirty;
        dot.title = dirty ? (S.routeFileUnsaved || 'Unsaved changes') : '';
      }
      save.setAttribute('aria-label', saveText + (dirty ? ' — ' + (S.routeFileUnsaved || 'Unsaved changes') : ''));
      save.title = noSaveWhy || (saveText + (dirty ? ' — ' + (S.routeFileUnsaved || 'Unsaved changes') : ''));
    }
    if (load) {
      load.querySelector('.rf-label').textContent = loadText;
      load.querySelector('.rf-count').textContent = count ? String(count) : '';
      load.setAttribute('aria-label', loadText + (count ? ' (' + count + ')' : ''));
    }
  }
}
// The same row, built for a panel that is not the menu (the flight plan).
function buildRouteFileRow(extraClass) {
  const row = document.createElement('div');
  row.className = 'route-file-row' + (extraClass ? ' ' + extraClass : '');
  const mk = (cls, icon, tail) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'route-file-btn ' + cls;
    b.innerHTML = '<span class="rf-icon" aria-hidden="true">' + navIconSvg(icon, 18) + '</span><span class="rf-label"></span>' + tail;
    return b;
  };
  const save = mk('route-file-save', 'save', '<span class="rf-dot" hidden></span>');
  save.querySelector('.rf-label').insertAdjacentHTML('afterend', '<bdi class="rf-sub" hidden></bdi>');
  { const t = document.createElement('span'); t.className = 'rf-text';
    const l = save.querySelector('.rf-label'), sub = save.querySelector('.rf-sub');
    l.before(t); t.append(l, sub); }
  const load = mk('route-file-load', 'folder', '<span class="rf-count"></span>');
  save.onclick = saveRouteFromHeader;
  load.onclick = loadRouteFromHeader;
  row.append(save, load);
  refreshRouteFileRows();
  return row;
}
window.refreshRouteFileRows = refreshRouteFileRows;
window.buildRouteFileRow = buildRouteFileRow;
function loadRouteFromHeader(e) {
  if (e) e.stopPropagation();
  showRouteLibraryModal();
}
for (const el of document.querySelectorAll('.js-save-route')) el.onclick = saveRouteFromHeader;
for (const el of document.querySelectorAll('.js-load-route')) el.onclick = loadRouteFromHeader;
refreshRouteFileRows();

// Draggable inspector — grab the header bar (but not the editable title or the
// close button) to reposition the panel; the spot persists across selections
// and reloads under navaid.inspPos. Mirrors the modal/toolbar drag pattern.
(function () {
  const insp = document.getElementById('inspector');
  const header = document.getElementById('insp-header');
  if (!insp || !header) return;
  const INSP_POS_KEY = 'navaid.inspPos';
  // Never above the menu bar's foot (menuFloorY): the header -- title, zoom, close -- stays
  // clear of the menus (reported: the traffic panel's header under the menu bar).
  const floorY = () => (typeof menuFloorY === 'function' ? menuFloorY() : 0);
  function applyInspPos(x, y) {
    const maxX = Math.max(0, window.innerWidth - 60);
    const maxY = Math.max(0, window.innerHeight - 40);
    insp.style.left = Math.max(0, Math.min(maxX, x)) + 'px';
    insp.style.top = Math.max(Math.min(maxY, floorY()), Math.min(maxY, y)) + 'px';
    insp.style.right = 'auto';
  }
  // A panel already placed (a saved spot from a smaller window, a position set by code) is
  // brought below the menu bar whenever it opens and when the window changes size.
  function keepClearOfMenus() {
    if (isNarrow() || insp.classList.contains('hidden')) return;
    // Only a panel with a position of its own: an undragged one is placed by the stylesheet,
    // already below the bar (--navaid-toolbar-bottom), and an inline top would pin it there.
    if (!insp.style.top) return;
    const floor = floorY();
    if (!floor) return;
    const r = insp.getBoundingClientRect();
    if (r.height > 0 && r.top < floor) insp.style.top = (parseFloat(getComputedStyle(insp).top) + (floor - r.top)) + 'px';
  }
  window.NavAid = window.NavAid || {};
  NavAid.keepInspectorClearOfMenus = keepClearOfMenus;
  window.addEventListener('resize', keepClearOfMenus);
  const isNarrow = () => !!(window.matchMedia && window.matchMedia('(max-width: 680px)').matches);
  try {
    // On phones the inspector is a fixed bottom sheet (see the mobile block in
    // style.css); a saved drag position would override that, so ignore it there.
    const p = JSON.parse(navLangPosRead(INSP_POS_KEY) || 'null');
    if (!isNarrow() && p && Number.isFinite(p.x) && Number.isFinite(p.y)) applyInspPos(p.x, p.y);
  } catch (e) { /* */ }
  header.addEventListener('mousedown', function (e) {
    if (e.target.closest('#insp-close')) return;               // close button stays clickable
    // Not on a phone: there the inspector is a bottom sheet pinned to both edges, not a
    // floating panel, and dragging it has no meaning. A tap on the header is just a tap.
    if (isNarrow()) return;
    // The title line (#insp-title) is read-only for every inspector type — the
    // waypoint name is edited via a separate row in the body — so the whole
    // header, title included, is a drag handle.
    const r = insp.getBoundingClientRect();
    const off = { x: e.clientX - r.left, y: e.clientY - r.top };
    // Nothing is repositioned until the pointer actually MOVES. Releasing `right` on
    // mousedown re-laid the panel out on every press, drag or not -- and a tap is a
    // mousedown, so simply touching the header collapsed the sheet from edge-to-edge to
    // shrink-to-fit and left it that way for every later open.
    let dragging = false;
    const start = { x: e.clientX, y: e.clientY };
    const onMove = function (ev) {
      if (!dragging) {
        if (Math.abs(ev.clientX - start.x) < 3 && Math.abs(ev.clientY - start.y) < 3) return;
        dragging = true;
        insp.style.right = 'auto';
      }
      const x = Math.max(0, Math.min(window.innerWidth - insp.offsetWidth, ev.clientX - off.x));
      const y = Math.max(floorY(), Math.min(window.innerHeight - insp.offsetHeight, ev.clientY - off.y));
      const printBox = document.querySelector('.modal-back.export-options .modal.export-floating');
      const p = (typeof floatingPanelPosition === 'function')
        ? floatingPanelPosition(insp, printBox, x, y) : { x, y };
      insp.style.left = p.x + 'px';
      insp.style.top = p.y + 'px';
    };
    const onUp = function () {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (!dragging) return;            // a press that never moved is not a new position
      const r2 = insp.getBoundingClientRect();
      try { localStorage.setItem(navLangPosKey(INSP_POS_KEY), JSON.stringify({ x: r2.left, y: r2.top })); }
      catch (e2) { /* */ }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    e.preventDefault();
  });
})();
document.getElementById('file').onchange = e => {
  const f = e.target.files[0];
  if (!f) return;
  if (/\.(gpx|kml|kmz)$/i.test(f.name)) importGeoFile(f);
  else if (/\.pln$/i.test(f.name)) loadPln(f);
  else load(f);
  e.target.value = '';
};
document.getElementById('fit').onclick = fitToScreen;
const _printFitScreenBtn = document.getElementById('print-fit-screen');
if (_printFitScreenBtn) _printFitScreenBtn.onclick = fitToScreen;
document.getElementById('fly').onclick = flyRoute;
const openFlightPlan = () => {
  if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
  showFlightPlan();
};
document.getElementById('plan').onclick = openFlightPlan;
document.getElementById('freq-table').onclick = showFreqTableModal;
document.getElementById('alt-pairs').onclick = showAltitudePairsModal;
(function () {
  const btn = document.getElementById('storage-manage');
  if (btn && typeof showStorageModal === 'function') btn.onclick = showStorageModal;
}());
(function () {
  const btn = document.getElementById('memory-status');
  if (btn && typeof showMemoryModal === 'function') btn.onclick = showMemoryModal;
}());
(function () {
  // The nav log sits with the other tables, not beside Plan: it is a different document, and a
  // pilot reaching for the plan in the air must not land on a sheet of exercise arithmetic.
  const btn = document.getElementById('nav-log');
  if (!btn) return;
  const on = typeof tune !== 'function' || tune('featureNavLog') !== false;
  // Dim, never hide: a control that vanishes is one the pilot hunts for. Only the gist removes it.
  if (!on) { btn.hidden = true; return; }
  btn.onclick = () => {
    if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
    // Like the flight plan: the form is the route's, and with no route there is nothing to plan.
    if (!state.legs || state.legs.length === 0) { refuse(S.errNoLegs); return; }
    if (window.NavAid && NavAid.navLog) NavAid.navLog.show();
  };
}());
document.getElementById('charts').onclick = showChartsModal;
(function () {
  const mb = document.getElementById('mosaic-btn');
  if (mb) mb.onclick = () => { if (typeof showRouteMosaicModal === 'function') showRouteMosaicModal(); };
}());
// Footer GPS buttons render as compact icons (label hidden at desktop), so set
// the icon glyph + the (hidden) text label rather than replacing the button's
// content.
function setFooterBtn(btn, label, icon) {
  if (!btn) return;
  const t = btn.querySelector('.footer-link-text');
  if (t) t.textContent = label; else btn.textContent = label;
  const ic = btn.querySelector('.footer-link-icon');
  if (ic && icon) setNavIcon(ic, icon);
}
const gpsBtn = document.getElementById('gps-record');
if (gpsBtn) {
  // Recording works via the native background-geolocation plugin too, so only
  // disable when neither the web API nor the native watch is available (else
  // the APK, where navigator.geolocation can be absent, would disable it).
  if (!navigator.geolocation && !(typeof _bgGeo === 'function' && _bgGeo())) { gpsBtn.disabled = true; }
  gpsBtn.addEventListener('click', () => {
    // The label/icon/aria are kept in lockstep with gpsRecording by
    // updateGpsRecIndicator() (called from start/stop), so they stay correct
    // even if a start step throws — no manual flip here.
    if (gpsRecording) {
      stopGpsRecordingAndSave();
      if (typeof window.refreshRouteLibrary === 'function') window.refreshRouteLibrary();
    } else {
      startGpsRecording();
    }
  });
}
const liveBtn = document.getElementById('gps-live');
// The Location button follows gpsLiveOn whoever switched it: its own press, Record (which turns
// Location on for its recording), a resume on boot, or an error that stopped it. It was set only
// by its own press, so a recording that turned Location on left the button unlit.
function refreshGpsLiveButton() {
  if (!liveBtn) return;
  const on = typeof gpsLiveOn !== 'undefined' && !!gpsLiveOn;
  setFooterBtn(liveBtn, on ? S.tbGpsLiveStop : S.tbGpsLive, '📍');
  liveBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
}
window.refreshGpsLiveButton = refreshGpsLiveButton;
if (liveBtn) {
  if (!navigator.geolocation) { liveBtn.disabled = true; }
  liveBtn.addEventListener('click', () => {
    if (gpsLiveOn) {
      stopLiveLocation();
      // Turning Location off stops Follow me too (asked: "stopping share location should
      // disable sharing"): with no position going out, a share left on shows whoever has the
      // link a frozen aircraft as if it were current. Not while the simulator still flies one
      // -- Follow me carries on from it. A GPS error or a recording ending does not come here,
      // only the pilot's own press.
      const F = window.NavAid && NavAid.followMe;
      const simFlying = typeof simOn !== 'undefined' && simOn;
      if (F && typeof F.sharing === 'function' && F.sharing() && !simFlying) {
        F.stop();
        if (typeof showToast === 'function') showToast(S.followMeStoppedWithLocation || 'Location off: Follow me sharing stopped too.');
        if (typeof window.refreshFollowMeControl === 'function') window.refreshFollowMeControl();
      }
    } else startLiveLocation();
    refreshGpsLiveButton();
  });
  // Nothing else here survives a full page reload -- language switching (lang-select's
  // click handler above uses location.href, a real navigation) and any other reload
  // silently stopped live tracking, with it the watch alerts that depend on it, and no
  // sign anything had changed. Same auto-reconnect pattern the simulator already uses
  // (navaid.simOn, below): persist on/off (see startLiveLocation/stopLiveLocation in
  // gps.js) and resume here on boot.
  // A recording a reload cut short carries on (or is saved, if it was left too long) before
  // Location resumes -- otherwise Location's own automatic recording would start a second one.
  if (typeof window.gpsResumeOrSaveRecording === 'function') {
    const was = window.gpsResumeOrSaveRecording();
    if (was === 'saved' && typeof window.refreshRouteLibrary === 'function') window.refreshRouteLibrary();
  }
  let _liveWasOn = false;
  try { _liveWasOn = lsGet('navaid.gpsLiveOn') === '1'; } catch (e) { /* */ }
  if (_liveWasOn && navigator.geolocation && typeof startLiveLocation === 'function') startLiveLocation();
  refreshGpsLiveButton();
}
const RETURN_KEY = 'navaid.showReturn';
const MIDLEG_KEY = 'navaid.showMidLeg';
const CUMTIME_KEY  = 'navaid.showCumTime';
const LEG_DIR_KEY  = 'navaid.legDirFilter';
const VOICE_ALERTS_KEY = 'navaid.voiceAlerts';
const EDIT_LOCK_KEY = 'navaid.editLocked';
const LIMIT_KITES_KEY = 'navaid.limitLegKites';
const SIM_URL_KEY  = 'navaid.simUrl';
const SIM_ON_KEY   = 'navaid.simOn';
try {
  const sr = lsGet(RETURN_KEY);
  if (sr !== null) window.showReturn =sr === '1';
  const sm = lsGet(MIDLEG_KEY);
  if (sm !== null) window.showMidLeg =sm === '1';
  const sc = lsGet(CUMTIME_KEY);
  if (sc !== null) window.showCumTime = sc === '1';
  const sva = lsGet(VOICE_ALERTS_KEY);
  if (sva !== null) window.voiceAlerts = sva === '1';
  const sel = lsGet(EDIT_LOCK_KEY);
  if (sel !== null) window.editLocked = sel === '1';
  const slk = lsGet(LIMIT_KITES_KEY);
  if (slk !== null) window.limitLegKites = slk === '1';
  const su = lsGet(SIM_URL_KEY);
  if (su) window.simUrl = su;
  const son = lsGet(SIM_ON_KEY);
  if (son !== null) window.simOn = son === '1';
} catch (e) { /* storage unavailable */ }
// The return path can be switched off wholesale from the tuning gist (featureShowReturn).
// Hidden AND forced off, not merely hidden: a stored 'on' from before it was disabled would
// otherwise keep drawing the mirrored path with no control left to turn it off.
// --- Follow me ------------------------------------------------------------
// The button is offered only when the gist says so, and only does anything while a position
// source is live: a link that shows nothing is worse than no link, because the person
// watching cannot tell the difference from a pilot who has landed.
// Getting the link to a person: the share sheet where there is one -- on a phone that is how
// it reaches WhatsApp -- and the clipboard everywhere else. Used when sharing starts and
// again when a new link replaces the old one, because a link nobody has been given is not
// much use to the pilot who just asked for it.
async function handOverFollowMeLink(link, live) {
  let shared = false;
  let cancelled = false;
  if (navigator.share) {
    try { await navigator.share({ title: S.tbFollowMe || 'Follow me', url: link }); shared = true; }
    catch (e) { cancelled = !!(e && e.name === 'AbortError'); }
  }
  let copied = false;
  if (!shared && !cancelled) {
    try { await navCopyText(link); copied = true; } catch (e) { /* denied */ }
  }
  if (copied && typeof showToast === 'function') {
    // Ground vs air: on the ground the link is real but the map will not move until a fix is
    // flowing, and a pilot who does not know that thinks the link is broken.
    showToast(live
      ? (S.followMeCopied || 'Follow-me link copied.')
      : (S.followMeCopiedNoFix || 'Follow-me link copied — positions start once Location or Record is on.'));
  } else if (!shared && !cancelled && typeof showToast === 'function') {
    showToast(S.followMeShareFailed || 'Follow me started, but the link could not be shared or copied.',
      { warn: true });
  }
  return shared || copied;
}
if (typeof window !== 'undefined') window.handOverFollowMeLink = handOverFollowMeLink;

function followMeOffered() {
  return typeof tune === 'function' && tune('featureFollowMe') === true;
}
// The escape hatch is gist-gated on its own. It is the only way to take a link back now, so
// it ships ON -- but a fleet that shares one standing link per aeroplane, and does not want a
// pilot breaking it mid-season, can withdraw the control without losing Follow me itself.
function followMeNewLinkOffered() {
  return typeof tune !== 'function' || tune('featureFollowMeNewLink') !== false;
}
window.followMeNewLinkOffered = followMeNewLinkOffered;
(function wireFollowMe() {
  const btn = document.getElementById('follow-me');
  if (!btn) return;
  const btnLabel = btn.querySelector('.follow-me-button-label');
  const F = () => (window.NavAid && window.NavAid.followMe) || null;
  const newBtn = document.getElementById('follow-me-new');
  const pubRow = document.getElementById('follow-me-public-row');
  const pubCb = document.getElementById('follow-me-public-cb');
  if (pubCb) pubCb.addEventListener('change', () => {
    const f = F();
    if (f && typeof f.setPublic === 'function') f.setPublic(pubCb.checked);
    if (typeof showToast === 'function') {
      const sharing = f && typeof f.sharing === 'function' && f.sharing();
      showToast(pubCb.checked
        ? (sharing ? (S.followMePublicOnToast || 'Public: every NavAid user can see you now') : (S.followMePublicNextToast || 'Public: from your next share'))
        : (S.followMePublicOffToast || 'Not public: your link only'));
    }
  });
  function refresh() {
    btn.hidden = !followMeOffered();
    if (pubRow) {
      const f0 = F();
      pubRow.hidden = !followMeOffered() || tune('featureFollowMePublic') === false || !(f0 && typeof f0.publicOn === 'function');
      if (pubCb && f0 && typeof f0.publicOn === 'function') pubCb.checked = f0.publicOn();
    }
    const f = F();
    const status = f && typeof f.status === 'function' ? f.status() : 'idle';
    // Offered whenever this device HAS a link to throw away -- sharing or not. The link
    // outlives the stop now, so "burn it" is a thing you want while idle: you stopped
    // sharing yesterday and have since thought better of who has it.
    if (newBtn) {
      const held = !!(f && typeof f._stored === 'function' && f._stored());
      // Only the gist removes it. With no link on this device there is nothing to retire: dimmed,
      // and a tap says so (never hide a button).
      newBtn.hidden = !followMeOffered() || !followMeNewLinkOffered();
      if (!held) setButtonWhy(newBtn, S.whyFollowMeNoLink || 'No follow-me link on this device yet: the next share makes one');
      else if (newBtn.dataset.why) setButtonWhy(newBtn, null);
      newBtn.disabled = status === 'stopping';
    }
    const active = status !== 'idle';
    const text = status === 'stopping'
      ? (S.followMeStoppingShort || 'Stopping sharing…')
      : active ? (S.tbFollowMeStop || 'Stop sharing') : (S.tbFollowMe || 'Follow me');
    if (btnLabel) btnLabel.textContent = text;
    btn.classList.toggle('on', status === 'connected');
    // Not disabled while stopping: pressing it again is how the pilot stops waiting for a
    // relay that is not going to answer.
    btn.disabled = false;
    const label = status === 'connected'
      ? (S.followMeSharingNow || 'Sharing your position — tap to stop')
      : status === 'reconnecting'
        ? (S.followMeReconnecting || 'Follow me: reconnecting — tap to stop')
        : status === 'connecting'
          ? (S.followMeConnecting || 'Follow me: connecting — tap to stop')
          : status === 'stopping'
            ? (S.followMeStopping || 'Follow me: stopping — clearing the last position')
            : (S.tbFollowMeTitle || 'Share a best-effort live position link');
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
  if (newBtn) newBtn.addEventListener('click', async () => {
    const f = F();
    if (!f || typeof f.newLink !== 'function') return;
    // Confirmed, and the confirmation says what is actually lost: not "are you sure" but
    // who stops being able to watch.
    // Asked in the app, not with confirm(): the browser's dialog is English-only in the APK and
    // ignores the theme.
    const ask = S.followMeNewLinkConfirm || 'Start a new follow-me link?';
    const yes = typeof window.askYesNo === 'function'
      ? await window.askYesNo(S.tbFollowMeNewLink || 'New link', ask, window.navPlainLabel(S.tbFollowMeNewLink || 'New link'))
      : true;
    if (!yes) return;
    const link = await f.newLink();
    // Sharing right now: a fresh link comes back and is handed straight over. Idle: there is
    // nothing to connect, so the stored capability is simply thrown away and the next share
    // mints a new one. Both are the button doing its job -- what fails is the record still
    // being there afterwards.
    const held = !!(typeof f._stored === 'function' && f._stored());
    const done = !!link || !held;
    refresh();
    if (typeof showToast === 'function') {
      showToast(done
        ? (link
          ? (S.followMeNewLinkDone || 'New follow-me link — the old one is dead.')
          : (S.followMeNewLinkBurned || 'That link is dead. The next time you share, it will be a new one.'))
        : (S.followMeNewLinkFailed || 'Could not start a new link on this device.'),
      { warn: !done });
    }
    // Straight onto the clipboard when one was minted while sharing: a new link nobody has
    // is not much use, and the pilot asked for it precisely to hand it to someone.
    if (link) {
      const live = (typeof gpsPositionLive === 'function' && gpsPositionLive())
        || (typeof gpsRecording !== 'undefined' && gpsRecording);
      await handOverFollowMeLink(link, live);
    }
  });

  // The press, awaitable: Extra layers' NavAid pilots "Share & see" starts a share through the
  // same steps (identifier, then the link) and waits to see whether one started.
  async function press() {
    const f = F();
    if (!f) return;
    // Watching someone else: sharing means leaving their flight, so it is asked as that and
    // not as "Follow me". The reload is what actually leaves -- the watch is wired into the
    // page from the URL it opened with, so the honest way out of it is the page without that
    // URL, which is also the state a pilot expects after saying yes.
    const watchIsExclusive = !(typeof f.shareWhileViewing === 'function' && f.shareWhileViewing());
    if (watchIsExclusive && typeof f.viewing === 'function' && f.viewing()) {
      const ask = S.followMeLeaveWatchConfirm
        || 'Sharing your own position stops following this aircraft. Continue?';
      // Asked in the app, like the route offer this viewer may already have answered: the
      // same dialog, in the page's own language and styling, and one that cannot be silenced
      // by a browser that has decided this page asks too much. The old path was confirm()
      // with `catch -> yes`, so a runtime that refused the dialog dropped the watch with
      // nobody asked; the fallback is kept only for having no dialog at all, where the press
      // itself is the answer.
      let leave;
      try {
        leave = typeof askYesNo === 'function'
          ? await askYesNo(S.followMeAskTitle || 'Follow me', ask,
            S.followMeLeaveWatchOk || S.ok || 'Stop following')
          : true;
      } catch (e) { leave = true; }
      if (!leave) return;
      if (typeof f.viewerStop === 'function') f.viewerStop();
      const url = typeof f.urlWithoutWatch === 'function' ? f.urlWithoutWatch() : location.href;
      if (typeof window.navaidReloadTo === 'function') window.navaidReloadTo(url);
      else location.replace(url);
      return;
    }
    const status = typeof f.status === 'function' ? f.status() : (f.sharing() ? 'connected' : 'idle');
    if (status !== 'idle') {
      // Already stopping: the press is the pilot asking not to wait for the relay any
      // longer. It used to be ignored, which is what "stop sharing is stuck" looked like
      // from the cockpit -- a button that does nothing, on the control you press when you
      // want the sharing to be over.
      if (status === 'stopping') {
        const forced = typeof f.forceStop === 'function'
          ? await f.forceStop() : { pending: true };
        refresh();
        if (typeof showToast === 'function') {
          showToast(forced && forced.pending === false
            ? (S.followMeStoppedLocal || 'Sharing stopped on this phone — the relay never answered.')
            : (S.followMeStopping || 'Follow me: stopping — clearing the last position'),
          { warn: true });
        }
        return;
      }
      const result = await f.stop();
      refresh();
      if (typeof showToast === 'function') {
        // Three different things, and only one of them is "the link is dead".
        const said = (result && result.pending)
          ? (S.followMeStopping || 'Follow me: stopping — clearing the last position')
          : (result && result.forced)
            ? (S.followMeStoppedLocal || 'Sharing stopped on this phone — the relay never answered.')
            : (S.followMeStopped || 'Follow me: stopped.');
        showToast(said, { warn: !!(result && result.forced) });
      }
      return;
    }
    // A link can be shared BEFORE the aeroplane is moving -- copied on the ground and sent
    // ahead of the flight -- because the viewer already says "waiting for a position" until
    // one arrives. So this no longer refuses without a fix; it just notes, after copying,
    // that nothing moves until Location or Record is on.
    const live = (typeof gpsPositionLive === 'function' && gpsPositionLive())
      || (typeof gpsRecording !== 'undefined' && gpsRecording);
    // Ask for an identifier. Nothing verifies it -- a pilot can type anything, and an
    // aircraft code is only the obvious choice -- but a shared link with no name on it is a
    // puzzle for whoever opens it, so something is required.
    const asked = await askFollowMeCode(f.code() || followMeDefaultCode());
    if (asked === null) return;                     // cancelled: share nothing
    const link = await f.start(asked);
    if (!link) {
      if (typeof showToast === 'function') {
        const stopping = typeof f.status === 'function' && f.status() === 'stopping';
        const failure = typeof f.startFailure === 'function' ? f.startFailure() : null;
        // Stopping is progress; the other two are refusals, and only they need the floor.
        showToast(stopping
          ? (S.followMeStopping || 'Follow me: stopping — clearing the last position')
          : failure === 'storage'
            ? (S.followMeStartFailed || 'Follow me could not start on this device.')
            : (S.followMeNeedCode || 'Follow me needs an identifier.'), { warn: !stopping });
      }
      return;
    }
    refresh();
    await handOverFollowMeLink(link, live);
  }
  btn.addEventListener('click', press);
  window.followMePress = press;
  refresh();
  window.refreshFollowMeControl = refresh;
}());

// What to put in the field when this device has never shared. The phone cannot help here:
// no browser exposes the device NAME, and the model an Android UA does give ("SM-G991B") says
// nothing about a flight to whoever opens the link. The route does. Departure and destination
// are what a follower is actually watching, and a pilot who has a registration types it over
// this in one go, because the field opens selected.
// Nothing to guess from, and an empty field is a share nobody makes: the pilot has to think
// of a name before they can press the button. The link is not identified by this -- the
// capability key in it is what nobody else can guess -- so two aeroplanes both called NavAid
// collide with nothing. It is a label on a link, and a default label beats a blank one.
const FOLLOW_ME_FALLBACK_CODE = 'NavAid';
function followMeDefaultCode() {
  const wps = (typeof state === 'object' && state && Array.isArray(state.waypoints))
    ? state.waypoints : [];
  if (wps.length < 2) return FOLLOW_ME_FALLBACK_CODE;
  // The same charset followMeSetCode keeps: upper case, no spaces.
  const clean = (w) => String((w && w.name) || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 5);
  const from = clean(wps[0]);
  const to = clean(wps[wps.length - 1]);
  if (!from || !to) return FOLLOW_ME_FALLBACK_CODE;
  return (from + '-' + to).slice(0, 12);
}
window.followMeDefaultCode = followMeDefaultCode;

// Ask for the identifier in the app, not through window.prompt.
//
// prompt() is the one dialog a page does not own: a browser may suppress it after the pilot
// dismisses one ("stop this page creating dialogs"), and an Android WebView shows it only if
// the host app implements onJsPrompt -- which is exactly where Follow me is used. Reported
// from the phone: the follow-me icon does not do anything. It did: it opened a dialog nobody
// saw, and a cancelled dialog shares nothing.
//
// It is also a better question. The stored code is in the field, ready to send again; the
// Hebrew reads right to left while the code itself stays left to right; Enter shares and
// Escape does not.
function askFollowMeCode(current) {
  return new Promise((resolve) => {
    if (typeof createDraggableModal !== 'function') {
      // No modal factory (a stripped build): the old question is better than no question.
      try { resolve(window.prompt(S.followMeAskCode || 'Identifier, for example an aircraft code (4X-CDE)', current || '')); }
      catch (e) { resolve(null); }
      return;
    }
    let answered = false;
    const done = (value) => {
      if (answered) return;
      answered = true;
      resolve(value);
    };
    const modal = createDraggableModal(S.followMeAskTitle || 'Follow me',
      'modal follow-me-ask-modal', () => done(null));
    const text = document.createElement('p');
    text.className = 'follow-me-ask-text';
    text.textContent = S.followMeAskCode || 'Identifier, for example an aircraft code (4X-CDE)';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'follow-me-ask-input';
    input.dir = 'ltr';                         // a registration is Latin in both languages
    input.value = current || '';
    input.setAttribute('aria-label', S.followMeAskLabel || 'Identifier');
    input.autocapitalize = 'characters';
    input.spellcheck = false;
    const row = document.createElement('div');
    row.className = 'follow-me-ask-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'follow-me-ask-cancel';
    cancel.textContent = S.cancel || 'Cancel';
    cancel.addEventListener('click', () => { done(null); modal.close(); });
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'follow-me-ask-ok';
    ok.textContent = S.followMeAskShare || 'Share';
    // An empty identifier is refused here, where it was typed (asked): Share dims and the reason
    // sits under the field. It used to close the window and say so in a toast -- or, on a device
    // that had shared before, quietly use the PREVIOUS name the pilot had just deleted.
    const err = document.createElement('div');
    err.className = 'follow-me-ask-err';
    err.id = 'follow-me-ask-err';
    err.textContent = S.followMeNeedCode || 'Follow me needs an identifier.';
    input.setAttribute('aria-describedby', err.id);
    const filled = () => input.value.replace(/\s+/g, '') !== '';
    const check = () => {
      const has = filled();
      ok.disabled = !has;
      err.hidden = has;
      input.setAttribute('aria-invalid', has ? 'false' : 'true');
    };
    input.addEventListener('input', check);
    const submit = () => {
      if (!filled()) { check(); input.focus(); return; }
      done(input.value); modal.close();
    };
    ok.addEventListener('click', submit);
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
    });
    row.append(cancel, ok);
    // Public: every NavAid user sees this aircraft too (Extra layers -> Show public NavAid
    // pilots). Beside the private link, never instead of it; off unless ticked, remembered.
    const F = window.NavAid && NavAid.followMe;
    let pub = null;
    if (F && typeof F.setPublic === 'function' && tune('featureFollowMePublic') !== false) {
      pub = document.createElement('label');
      pub.className = 'follow-me-public';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'follow-me-public-cb';
      cb.checked = F.publicOn();
      const words = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = S.followMePublic || 'Public: every NavAid user can see this aircraft';
      const hint = document.createElement('small');
      hint.textContent = S.followMePublicHint || 'Identifier, position, altitude and speed, not encrypted. Your link stays private.';
      words.append(strong, hint);
      pub.append(cb, words);
      const keep = () => { try { F.setPublic(cb.checked); } catch (e) { /* storage */ } };
      ok.addEventListener('click', keep, { capture: true });
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') keep(); }, { capture: true });
    }
    modal.box.append(text, input, err);
    check();
    if (pub) modal.box.append(pub);
    modal.box.append(row);
    modal.show();
    try { input.focus(); input.select(); } catch (e) { /* not focusable yet */ }
  });
}
window.askFollowMeCode = askFollowMeCode;

// A yes/no question the page owns. confirm() is a dialog the page does NOT own: a browser may
// suppress it, and in the APK it is Capacitor's native AlertDialog -- shown, but with English
// "OK / Cancel" in the Hebrew UI and none of the app's theme or RTL. This one is bilingual and
// themed. Same reason refuse() exists for the one-way messages.
function askYesNo(title, text, okLabel, noLabel) {
  return new Promise((resolve) => {
    if (typeof createDraggableModal !== 'function') {
      try { resolve(!!window.confirm(text)); } catch (e) { resolve(false); }
      return;
    }
    let answered = false;
    const done = (value) => { if (!answered) { answered = true; resolve(value); } };
    const modal = createDraggableModal(title, 'modal follow-me-ask-modal', () => done(false));
    const body = document.createElement('p');
    body.className = 'follow-me-ask-text';
    body.textContent = text;
    const row = document.createElement('div');
    row.className = 'follow-me-ask-actions';
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'follow-me-ask-cancel';
    no.textContent = noLabel || S.cancel || 'Cancel';
    no.addEventListener('click', () => { done(false); modal.close(); });
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'follow-me-ask-ok';
    yes.textContent = okLabel || S.ok || 'OK';
    yes.addEventListener('click', () => { done(true); modal.close(); });
    row.append(no, yes);
    modal.box.append(body, row);
    modal.show();
    try { yes.focus(); } catch (e) { /* not focusable yet */ }
  });
}
window.askYesNo = askYesNo;

// The app's confirm(): the same question, asked in the app. A promise -- await it.
function appConfirm(text, okLabel, title) {
  return askYesNo(title || 'NavAid', text, okLabel);
}
window.appConfirm = appConfirm;

// The app's prompt(): one line of text, or null when cancelled. Same reasons as askYesNo:
// bilingual buttons, the app's theme and RTL, and a field that writes as typed.
function askText(title, label, value, okLabel, prepare) {
  return new Promise((resolve) => {
    if (typeof createDraggableModal !== 'function') {
      try { resolve(window.prompt(label, value || '')); } catch (e) { resolve(null); }
      return;
    }
    let answered = false;
    const done = (v) => { if (!answered) { answered = true; resolve(v); } };
    const modal = createDraggableModal(title || 'NavAid', 'modal follow-me-ask-modal', () => done(null));
    const text = document.createElement('p');
    text.className = 'follow-me-ask-text';
    text.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'follow-me-ask-input app-ask-input';
    input.dir = 'auto';
    input.value = value || '';
    input.setAttribute('aria-label', label);
    if (typeof prepare === 'function') prepare(input);       // e.g. a call sign: Latin capitals only
    const row = document.createElement('div');
    row.className = 'follow-me-ask-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'follow-me-ask-cancel';
    cancel.textContent = S.cancel || 'Cancel';
    cancel.addEventListener('click', () => { done(null); modal.close(); });
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'follow-me-ask-ok';
    ok.textContent = okLabel || S.ok || 'OK';
    const submit = () => { done(input.value); modal.close(); };
    ok.addEventListener('click', submit);
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
    });
    row.append(cancel, ok);
    modal.box.append(text, input, row);
    modal.show();
    try { input.focus(); input.select(); } catch (e) { /* not focusable yet */ }
  });
}
window.askText = askText;

// When the clipboard refuses, show the text selected, to copy by hand. The old fallback,
// window.prompt(label, text), put a long link in a one-line native field.
function showCopyText(title, text) {
  if (typeof createDraggableModal !== 'function') {
    try { window.prompt(title, text); } catch (e) { /* nowhere to show it */ }
    return;
  }
  const modal = createDraggableModal(title || 'NavAid', 'modal follow-me-ask-modal copy-text-modal', () => {});
  const area = document.createElement('textarea');
  area.className = 'copy-text-area';
  area.readOnly = true;
  area.setAttribute('aria-label', title || 'NavAid');
  area.dir = 'ltr';
  area.rows = Math.min(10, Math.max(2, String(text).split('\n').length));
  area.value = text;
  const row = document.createElement('div');
  row.className = 'follow-me-ask-actions';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'follow-me-ask-ok';
  close.textContent = S.copyTextClose || 'Close';
  close.addEventListener('click', () => modal.close());
  row.append(close);
  modal.box.append(area, row);
  modal.show();
  try { area.focus(); area.select(); } catch (e) { /* not focusable yet */ }
}
window.showCopyText = showCopyText;

function showReturnFeatureOn() {
  return typeof tune !== 'function' || tune('featureShowReturn') !== false;
}
window.showReturnFeatureOn = showReturnFeatureOn;
// Re-runnable, not a one-shot at boot: the tuning gist loads AFTER this file, so a gist
// that switches the feature back ON has to be able to bring the row back without a reload.
// The B shortcut and the shortcuts-help list already read the flag when they run, so this
// was the only one of the three that could get stuck.
function refreshShowReturnFeature() {
  const on = showReturnFeatureOn();
  const cb = document.getElementById('ret-cb');
  const row = document.getElementById('ret-btn');
  if (!on) window.showReturn = false;
  if (row) row.hidden = !on;
  if (cb) cb.checked = !!window.showReturn;
  if (typeof window.refreshToggleButtons === 'function') window.refreshToggleButtons();
}
window.refreshShowReturnFeature = refreshShowReturnFeature;
refreshShowReturnFeature();
document.getElementById('ret-cb').checked = showReturn;
document.getElementById('mid-cb').checked = showMidLeg;
document.getElementById('cumtime-cb').checked = showCumTime;
// Route-direction display filter. Options are built here rather than in the HTML so their
// labels come from the string table like every other localised control.
(function () {
  const sel = document.getElementById('leg-dir-select');
  if (!sel) return;
  try {
    const saved = lsGet(LEG_DIR_KEY);
    if (['both', 'out', 'back'].includes(saved)) window.legDirFilter = saved;
  } catch (e) { /* storage unavailable */ }
  for (const [v, key] of [['both', 'tbLegDirBoth'], ['out', 'tbLegDirOut'], ['back', 'tbLegDirBack']]) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = (S && S[key]) || v;
    sel.appendChild(o);
  }
  // What the dimmed control reads while there is no return point: "Not relevant", rather than
  // a direction that describes nothing. Shown only then; the filter underneath keeps its value.
  const naOpt = document.createElement('option');
  naOpt.value = 'na';
  naOpt.textContent = (S && S.tbLegDirNa) || 'Not relevant';
  naOpt.hidden = true;
  sel.appendChild(naOpt);
  const showNa = (on) => { naOpt.hidden = !on; if (on) sel.value = 'na'; };
  sel.value = window.legDirFilter || 'both';
  sel.onchange = () => {
    window.legDirFilter = sel.value;
    try { localStorage.setItem(LEG_DIR_KEY, sel.value); } catch (e) { /* */ }
    if (state.selected && typeof routeSelectionDirVisible === 'function' &&
        !routeSelectionDirVisible(state.selected)) {
      state.selected = null;
      showInspector();
    }
    draw();
  };
  // A route that never doubles back has no turn, so there is nothing to divide into out
  // and back. Disabled rather than hidden: the control keeps its place, and the tooltip
  // explains why it is unavailable instead of leaving the pilot to wonder.
  window.refreshLegDirEnabled = function () {
    const has = (typeof legRetraceTurnIndex === 'function') && legRetraceTurnIndex() >= 0;
    sel.disabled = !has;
    const row = sel.closest('label');
    if (row) row.classList.toggle('navtoggle-disabled', !has);
    sel.title = has ? '' : ((S && S.tbLegDirNoTurn) || 'This route does not double back');
    // No route at all -- after Clear map, or before the first point. An empty map is not
    // "outbound only": there is nothing to be outbound, and leaving the picker reading that
    // meant the next route began with half its legs hidden by a filter nobody had chosen.
    // The stored choice still shows through, so a pilot who picked one and reloaded finds
    // it waiting; Clear map is what puts that choice back to "both".
    if (!(state.legs && state.legs.length)) {
      let savedEmpty = null;
      try { savedEmpty = lsGet(LEG_DIR_KEY); } catch (e) { /* storage unavailable */ }
      const val = ['both', 'out', 'back'].includes(savedEmpty) ? savedEmpty : 'both';
      window.legDirFilter = val;
      showNa(true);
      return;
    }
    if (!has) {
      // With no turn the whole route IS outbound, so that is what the control should read.
      // Leaving a stale 'Return only' sitting there describes the route wrongly, and on a
      // route with no return half it reads as though every kite ought to be hidden.
      // localStorage is deliberately NOT written: this reflects the route in front of you,
      // and a real choice made on a route that HAS a turn must survive opening one that
      // does not.
      window.legDirFilter = 'out';
      showNa(true);
      return;
    }
    showNa(false);
    let saved = null;
    try { saved = lsGet(LEG_DIR_KEY); } catch (e) { /* storage unavailable */ }
    const restored = ['both', 'out', 'back'].includes(saved) ? saved : 'both';
    window.legDirFilter = restored;
    sel.value = restored;
  };
  // Two controls stop making sense once the route contains its own return.
  //
  // "Reverse route" flips the waypoint order to fly the other way -- but an out-and-back
  // already ends where it started, so reversing it produces the same sortie with the legs
  // renumbered. "Show return path" mirrors a one-way route to picture coming home; with a
  // real return already drawn it adds a second, imaginary one on top of the actual legs.
  //
  // Disabled with a reason rather than hidden: both are familiar controls, and a pilot who
  // reaches for one and finds it gone has no way to learn why.
  window.refreshTurnDependentControls = function () {
    const hasTurn = (typeof legRetraceTurnIndex === 'function') && legRetraceTurnIndex() >= 0;
    const why = hasTurn ? ((S && S.tbDisabledByTurn) || '') : '';
    // With no route there is nothing to reverse or reset: dimmed, and a tap says so
    // (setButtonWhy) -- rather than a confirm about resetting markers that do not exist.
    const noRoute = !state.waypoints.length;
    const rev = document.getElementById('reverse');
    if (rev) {
      setButtonWhy(rev, !hasTurn && state.waypoints.length < 2 ? ((S && S.reverseNoRoute) || 'No route to reverse') : '');
      rev.disabled = hasTurn;
      rev.title = hasTurn ? why : ((S && S.tbReverseTitle) || '');
    }
    for (const [id, title] of [['tool-reset-all-markers', 'tbResetAllMarkersTitle'], ['tool-reset-all-wp-names', 'tbResetAllWpNamesTitle']]) {
      const b = document.getElementById(id);
      if (!b) continue;
      setButtonWhy(b, noRoute ? ((S && S.resetNoRoute) || 'Draw a route first') : '');
      b.title = (S && S[title]) || '';
    }
    const retCb = document.getElementById('ret-cb');
    if (retCb) {
      // A turning point makes the mirrored return meaningless, so it also switches it OFF --
      // not just dims it. Left on, the button sat pressed (and stored as on) behind the dim,
      // with no way to turn it off. Through its own change handler, so the choice is stored
      // and the frequency callouts move back with it. Once off it stays off: removing the
      // turn later does not switch it back on behind the pilot's back.
      if (hasTurn && retCb.checked && !refreshTurnDependentControls._clearing) {
        refreshTurnDependentControls._clearing = true;
        try { retCb.checked = false; retCb.dispatchEvent(new Event('change')); }
        finally { refreshTurnDependentControls._clearing = false; }
      }
      retCb.disabled = hasTurn;
      // Dimmed, not disabled: a tap still says why (see button[data-toggle-for]).
      const row = document.getElementById('ret-btn');
      if (row) {
        if (hasTurn) row.setAttribute('aria-disabled', 'true'); else row.removeAttribute('aria-disabled');
        row.title = hasTurn ? why : ((S && S.tbShowReturnTitle) || '');
      }
    }
  };
  refreshTurnDependentControls();
  refreshLegDirEnabled();
})();
document.getElementById('limit-kites-cb').checked = limitLegKites;
// Voice alerts: default off (it talks out loud in a cockpit -- opt in, never a surprise
// on first upgrade). Visible on the website too, as a testing aid.
if (typeof window.voiceAlerts !== 'boolean') window.voiceAlerts = false;
// The View/Set checkbox is gone -- the map button is the control, where a pilot can reach it
// in flight. The stored key and the default are unchanged, so an existing choice carries over.
if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
document.getElementById('cumtime-cb').onchange = e => {
  window.showCumTime = e.target.checked;
  try { localStorage.setItem(CUMTIME_KEY, showCumTime ? '1' : '0'); } catch (err) { /* */ }
  draw();
};
document.getElementById('limit-kites-cb').onchange = e => {
  window.limitLegKites = e.target.checked;
  try { localStorage.setItem(LIMIT_KITES_KEY, limitLegKites ? '1' : '0'); } catch (err) { /* */ }
  draw();
};

// --- Simulator wiring ------------------------------------------------
(function () {
  const cb     = document.getElementById('sim-connect-cb');
  const urlInp = document.getElementById('sim-url');
  const statusEl = document.getElementById('sim-status');
  const helpEl = document.getElementById('sim-url-help');
  const discoverBtn = document.getElementById('sim-discover');
  if (!cb || !urlInp || !statusEl || !helpEl) return;

  function simPlatformKind() {
    if (typeof isNativeCapacitorShell === 'function' && isNativeCapacitorShell()) {
      const cap = window.Capacitor;
      const nativePlatform = cap && typeof cap.getPlatform === 'function'
        ? cap.getPlatform() : '';
      if (nativePlatform === 'ios') return 'native-ios';
      if (nativePlatform === 'android') return 'native-android';
      return 'native-other';
    }
    const ua = navigator.userAgent || '';
    const ipad = /iPad/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return ipad ? 'ipad' : 'desktop';
  }

  function simConnectionProblem(raw, environment) {
    const env = environment || { kind: simPlatformKind(), pageProtocol: location.protocol };
    let parsed;
    try { parsed = new URL(String(raw || '').trim()); } catch (e) {
      return S.tbSimUrlInvalid || '⚠ Enter a complete HTTP or HTTPS bridge URL.';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return S.tbSimUrlInvalid || '⚠ Enter a complete HTTP or HTTPS bridge URL.';
    }
    const host = parsed.hostname.toLowerCase();
    const loopback = host === 'localhost' || host === '::1' || host === '[::1]' ||
      host === '127.0.0.1' || host.startsWith('127.');
    if (env.kind === 'ipad' && loopback) {
      return S.tbSimLocalhostIpad ||
        '⚠ localhost means this iPad. Enter the simulator PC’s HTTPS bridge or tunnel URL.';
    }
    if ((env.kind === 'native-ios' || env.kind === 'native-android') && loopback) {
      return S.tbSimLocalhostNative ||
        '⚠ localhost means this device. Enter the simulator computer’s LAN bridge URL.';
    }
    if (env.pageProtocol === 'https:' && parsed.protocol === 'http:') {
      // Desktop loopback is a potentially trustworthy origin in current browsers and is
      // the one useful HTTP exception: NavAid and the bridge are on the same computer.
      if (env.kind === 'desktop' && loopback) return '';
      // Native HTTP polling uses CapacitorHttp rather than the HTTPS WebView. iOS grants
      // local-network transport in Info.plist; Android opts into cleartext transport in
      // its manifest. Browser mixed-content behavior remains unchanged.
      if (env.kind === 'native-ios' || env.kind === 'native-android') return '';
      if (env.kind === 'native-other') {
        return S.tbSimNativeHttp ||
          '⚠ This native build cannot use a local HTTP bridge. Enter an HTTPS bridge or tunnel URL.';
      }
      return S.tbSimMixedContent ||
        '⚠ Blocked: NavAid uses HTTPS but this bridge uses HTTP. Enter an HTTPS bridge or tunnel URL.';
    }
    return '';
  }
  window.simConnectionProblem = simConnectionProblem;

  const platform = simPlatformKind();
  if (discoverBtn && (platform === 'native-ios' || platform === 'native-android')) {
    discoverBtn.classList.remove('hidden');
    discoverBtn.onclick = async () => {
      const plugin = window.Capacitor && window.Capacitor.Plugins &&
        window.Capacitor.Plugins.XPlaneDiscovery;
      if (!plugin || typeof plugin.discover !== 'function') {
        showUrlProblem(S.tbSimDiscoverError || 'Could not search the local network.');
        return;
      }
      discoverBtn.disabled = true;
      statusEl.textContent = S.tbSimDiscovering || 'Searching the local network…';
      statusEl.style.color = '';
      try {
        const result = await plugin.discover();
        if (!result || !result.found || !result.bridgeUrl) {
          showUrlProblem(S.tbSimDiscoverNone || 'No X-Plane bridge found.');
          return;
        }
        urlInp.value = result.bridgeUrl;
        saveSimUrl();
        statusEl.textContent = (S.tbSimDiscovered || 'X-Plane found on {host}')
          .replace('{host}', result.name || result.host || result.bridgeUrl);
        statusEl.style.color = typeof tune === 'function'
          ? tune('simStatusOkColor') : '#2ecc71';
      } catch (e) {
        showUrlProblem(S.tbSimDiscoverError || 'Could not search the local network.');
      } finally {
        discoverBtn.disabled = false;
      }
    };
  }
  helpEl.textContent = platform === 'native-ios' || platform === 'native-android'
    ? (S.tbSimHelpNative || '')
    : (platform === 'native-other'
      ? (S.tbSimHelpNativeOther || '')
      : (platform === 'ipad'
      ? (location.protocol === 'https:'
        ? (S.tbSimHelpIpad || '') : (S.tbSimHelpIpadHttp || ''))
      : (S.tbSimHelpDesktop || '')));

  let urlProblemShown = false;
  function showUrlProblem(problem) {
    statusEl.textContent = window.navPlainLabel(problem);   // the status colour carries the warning
    statusEl.style.color = typeof tune === 'function'
      ? tune('simStatusErrColor') : '#e67e22';
    urlProblemShown = true;
  }

  // Connect + Follow are toggle BUTTONS (not checkboxes). Track their state
  // via aria-pressed; the connect label swaps Connect ⇄ Disconnect.
  let connected = false;
  function setConnectLabel() {
    cb.textContent = connected ? (S.tbSimDisconnect || 'Disconnect from simulator')
                               : (S.tbSimConnect || 'Connect to simulator');
    cb.setAttribute('aria-pressed', String(connected));
  }
  // Restore persisted state into UI controls.
  if (simUrl) urlInp.value = simUrl;
  setConnectLabel();

  // io.js's _simSetStatus reads window._simStatusEl at poll time.
  window._simStatusEl = statusEl;

  const saveSimUrl = () => {
    window.simUrl = urlInp.value.trim() || 'http://localhost:2020';
    try { localStorage.setItem(SIM_URL_KEY, window.simUrl); } catch (e) { /* */ }
    if (urlProblemShown) {
      statusEl.textContent = '';
      urlProblemShown = false;
    }
  };
  urlInp.oninput = saveSimUrl;
  urlInp.onchange = () => {
    saveSimUrl();
    const problem = simConnectionProblem(window.simUrl);
    if (!connected || !problem) return;
    connected = false;
    setConnectLabel();
    if (typeof window.simStop === 'function') simStop();
    showUrlProblem(problem);         // simStop clears status, so explain after stopping
  };

  cb.onclick = () => {
    if (!connected) {
      window.simUrl = urlInp.value.trim() || 'http://localhost:2020';
      const problem = simConnectionProblem(window.simUrl);
      if (problem) {
        showUrlProblem(problem);
        setConnectLabel();
        return;
      }
      connected = true;
      setConnectLabel();
      window._simStatusEl = statusEl;
      if (typeof window.simStart === 'function') simStart();  // saves navaid.simOn
      // Connected: the window has done its job -- it closes, and the lit plane button says the
      // simulator is on (asked: "connect to sim button in sim window should close when click to
      // connect"). A URL problem above keeps it open, with the problem shown.
      if (typeof window.closeSimPanel === 'function') window.closeSimPanel();
    } else {
      connected = false;
      setConnectLabel();
      if (typeof window.simStop === 'function') simStop();    // saves navaid.simOn
    }
  };
  // The footer's plane button disconnects a live simulator directly (below): the same stop as
  // the panel's own button, so the panel's label and state stay in step with it.
  window.simDisconnect = () => {
    if (!connected) return false;
    connected = false;
    setConnectLabel();
    if (typeof window.simStop === 'function') simStop();
    return true;
  };

  // Auto-reconnect if sim was active before the page refreshed.
  // Read localStorage directly — the global simOn may not yet reflect the
  // stored value when this IIFE runs (timing with other restore code).
  let _savedOn = false;
  try { _savedOn = lsGet('navaid.simOn') === '1'; } catch (e) { /* */ }
  if (_savedOn && typeof window.simStart === 'function') {
    const problem = simConnectionProblem(window.simUrl);
    if (problem) {
      window.simOn = false;
      try { localStorage.setItem(SIM_ON_KEY, '0'); } catch (e) { /* */ }
      showUrlProblem(problem);
    } else {
      connected = true;
      setConnectLabel();
      // The sim panel lives behind the footer icon (#sim-modal), but the icon itself now
      // carries the connected state (refreshSimTrigger, called from simStart/simStop), so
      // a resumed session is visible without opening anything.
      simStart();
    }
  }
  // ...and mark the icon on a boot that did NOT resume, so it starts in a known state
  // rather than inheriting whatever the markup said.
  if (typeof window.refreshSimTrigger === 'function') window.refreshSimTrigger();
})();

// Footer plane icon ⇄ simulator panel modal (#sim-modal).
(function () {
  const trigger = document.getElementById('sim-trigger');
  const modal = document.getElementById('sim-modal');
  const closeBtn = document.getElementById('sim-modal-close');
  if (!trigger || !modal) return;
  // This panel is hand-rolled rather than built by createDraggableModal, and its
  // markup declares role="dialog" aria-modal="true" -- a promise it was not keeping:
  // focus stayed on the plane icon behind it, Tab walked the page underneath, and
  // closing left focus nowhere. Same treatment the factory dialogs get.
  const box = modal.querySelector('.modal') || modal;
  const dragHandle = box.querySelector('.sim-modal-title');
  let prevFocus = null;
  let panelDrag = null;
  const focusables = () => [...box.querySelectorAll(
    'button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter(el => !el.disabled && el.offsetParent !== null);
  const onTrapTab = e => {
    if (e.key !== 'Tab') return;
    const f = focusables();
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  // The click that ends a drag is not a click on the backdrop: pressed on the title and released
  // off the panel (above it, now that it stops below the menu bar), the browser sends that click
  // to the backdrop -- their common parent -- and it closed the panel.
  let dragEndedAt = 0;
  const stopPanelDrag = () => {
    if (panelDrag && panelDrag.moved) dragEndedAt = Date.now();
    panelDrag = null;
    document.removeEventListener('pointermove', movePanel);
    document.removeEventListener('pointerup', stopPanelDrag);
    document.removeEventListener('pointercancel', stopPanelDrag);
  };
  const movePanel = e => {
    if (!panelDrag || (e.pointerId != null && e.pointerId !== panelDrag.pointerId)) return;
    panelDrag.moved = true;
    const maxX = Math.max(0, window.innerWidth - box.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - box.offsetHeight);
    const floor = Math.min(maxY, typeof menuFloorY === 'function' ? menuFloorY() : 0);   // below the menus
    box.style.left = Math.max(0, Math.min(maxX, e.clientX - panelDrag.ox)) + 'px';
    box.style.top = Math.max(floor, Math.min(maxY, e.clientY - panelDrag.oy)) + 'px';
  };
  if (dragHandle) dragHandle.addEventListener('pointerdown', e => {
    if (e.button != null && e.button !== 0) return;
    const r = box.getBoundingClientRect();
    panelDrag = { pointerId: e.pointerId, ox: e.clientX - r.left, oy: e.clientY - r.top };
    box.style.position = 'fixed';
    box.style.left = r.left + 'px';
    box.style.top = r.top + 'px';
    box.style.margin = '0';
    document.addEventListener('pointermove', movePanel);
    document.addEventListener('pointerup', stopPanelDrag);
    document.addEventListener('pointercancel', stopPanelDrag);
    e.preventDefault();
  });
  const open = () => {
    if (typeof closeToolbarDesktopMenus === 'function') closeToolbarDesktopMenus();
    modal.classList.remove('hidden');
    prevFocus = document.activeElement;
    box.addEventListener('keydown', onTrapTab);
    const firstStop = closeBtn || focusables()[0];
    if (firstStop) { try { firstStop.focus(); } catch (e) { /* */ } }
  };
  const close = () => {
    stopPanelDrag();
    modal.classList.add('hidden');
    box.removeEventListener('keydown', onTrapTab);
    const el = prevFocus;
    prevFocus = null;
    if (el && document.contains(el)) { try { el.focus(); } catch (e) { /* */ } }
  };
  // Connected, the button is a switch like Location and Record beside it: a press disconnects,
  // it does not open the connect panel (asked: "pressing on sim button when active, should
  // disable, not open the connect window"). Disconnected, it opens the panel to connect.
  window.closeSimPanel = () => { if (!modal.classList.contains('hidden')) close(); };
  trigger.addEventListener('click', () => {
    if (typeof simOn !== 'undefined' && simOn && typeof window.simDisconnect === 'function' && window.simDisconnect()) {
      if (typeof showToast === 'function') showToast((S && S.tbSimDisconnected) || 'Simulator disconnected');
      return;
    }
    open();
  });
  if (closeBtn) closeBtn.addEventListener('click', close);
  modal.addEventListener('click', e => {
    if (e.target !== modal) return;
    if (Date.now() - dragEndedAt < 400) return;      // the end of a drag, not a tap outside
    close();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) close();
  });
})();

document.getElementById('ret-cb').onchange = e => {
  // The callouts' default side depends on the return path (commCalloutDefaultTail): one still
  // on its default spot moves with the switch; a dragged one stays where it was put.
  const atDefault = (typeof commCalloutTarget === 'function' && typeof commNoteDefaultTail === 'function')
    ? state.notes.filter(n => {
      if (!n || !n.cc || n.ret) return false;
      const wp = commCalloutTarget(n);
      const d = wp ? commNoteDefaultTail(n, wp) : null;
      return !!d && Math.abs(n.lat - d.lat) < 1e-4 && Math.abs(n.lng - d.lng) < 1e-4;
    }) : [];
  window.showReturn =e.target.checked;
  for (const n of atDefault) {
    const d = commNoteDefaultTail(n, commCalloutTarget(n));
    n.lat = d.lat; n.lng = d.lng;
  }
  try { localStorage.setItem(RETURN_KEY, showReturn ? '1' : '0'); } catch (err) { /* */ }
  // The way back's frequency changes come with it (kept, but hidden, while it is off).
  const seeded = showCommChange && typeof seedCommChangeNotes === 'function' && seedCommChangeNotes();
  if (fpOpen) { closeFlightPlan(); setTimeout(showFlightPlan, 0); }
  draw();
  if (seeded && state.selected) showInspector();
};
document.getElementById('mid-cb').onchange = e => {
  window.showMidLeg =e.target.checked;
  try { localStorage.setItem(MIDLEG_KEY, showMidLeg ? '1' : '0'); } catch (err) { /* */ }
  draw();
};
const WPNAME_KEY = 'navaid.showWpNames';
try {
  const sn = lsGet(WPNAME_KEY);
  if (sn !== null) window.showWpNames =sn === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('wpname-cb').checked = showWpNames;
document.getElementById('wpname-cb').onchange = e => {
  window.showWpNames =e.target.checked;
  try { localStorage.setItem(WPNAME_KEY, showWpNames ? '1' : '0'); }
  catch (err) { /* storage unavailable */ }
  draw();
};
// Names turned with their leg's kite (draw.js wpNameAngle). On by default.
const WPNAME_ANGLE_KEY = 'navaid.autoWpNameAngle';
try {
  const sa = lsGet(WPNAME_ANGLE_KEY);
  if (sa !== null) window.autoWpNameAngle = sa === '1';
} catch (e) { /* storage unavailable */ }
{
  const cb = document.getElementById('wpname-angle-cb');
  if (cb) {
    cb.checked = autoWpNameAngle;
    cb.onchange = (e) => {
      window.autoWpNameAngle = e.target.checked;
      try { localStorage.setItem(WPNAME_ANGLE_KEY, autoWpNameAngle ? '1' : '0'); }
      catch (err) { /* storage unavailable */ }
      draw();
    };
  }
}
// The panel after adding a point. Off by default on every device (asked): the answer to "put a
// point here" is the point on the map, not a panel over it. inspectorOnAddOn (interact.js).
{
  const cb = document.getElementById('insp-on-add-cb');
  if (cb) {
    cb.checked = typeof inspectorOnAddOn === 'function' ? inspectorOnAddOn() : false;
    cb.onchange = (e) => {
      try { localStorage.setItem('navaid.inspectorOnAdd', e.target.checked ? '1' : '0'); }
      catch (err) { /* storage unavailable */ }
    };
  }
}
// The panel while a position is showing. Off by default: in flight the map is what is being
// read, and a tap meant to check where you are -- or a stray one on a kneeboard -- should not
// put a waypoint panel over the chart. But that rule had no control on screen and no voice,
// so a pilot who wanted the panel had a bug to report rather than a switch to press.
{
  const cb = document.getElementById('insp-tracking-cb');
  if (cb) {
    cb.checked = typeof inspectorWhileTrackingOn === 'function' ? inspectorWhileTrackingOn() : false;
    cb.onchange = (e) => {
      try { localStorage.setItem('navaid.inspectorWhileTracking', e.target.checked ? '1' : '0'); }
      catch (err) { /* storage unavailable */ }
      // Turning it on mid-flight should not need a second tap on the waypoint.
      if (e.target.checked && typeof showInspector === 'function' && state && state.selected) {
        showInspector();
      }
    };
  }
}
// Record automatically while showing location. On by default (the gist's defaultAutoRecord);
// the gist's featureAutoRecord removes the option. Turning it off leaves a recording already
// running alone -- Record stops it, as any other.
{
  const cb = document.getElementById('auto-record-cb');
  if (cb) {
    const label = cb.closest('label');
    const sync = () => {
      cb.checked = typeof window.autoRecordOn === 'function' && window.autoRecordOn();
      if (label) label.hidden = typeof tune === 'function' && tune('featureAutoRecord') === false;
    };
    sync();
    window.refreshAutoRecordControl = sync;
    cb.onchange = (e) => {
      try { localStorage.setItem('navaid.autoRecord', e.target.checked ? '1' : '0'); }
      catch (err) { /* storage unavailable */ }
      // Turned on with location already showing: start now, not at the next Location tap.
      if (e.target.checked && typeof gpsLiveOn !== 'undefined' && gpsLiveOn && !gpsRecording
          && typeof startGpsRecording === 'function') startGpsRecording({ auto: true });
    };
  }
}
// Bumped from navaid.showHotspots when the overlay was switched off for everyone. The gist
// default only reaches a device that never chose for itself, so anyone who had ever touched
// this switch -- or ran a build that wrote the value on their behalf -- would have kept it
// on for good. A new key makes every device look unset once, and take the gist's answer.
// The cost is deliberate and one-way: someone who turned it ON on purpose loses that, and
// there is no way to tell them apart from someone who never chose.
const HOTSPOT_KEY = 'navaid.showHotspots2';
try {
  const sh = lsGet(HOTSPOT_KEY);
  if (sh !== null) window.showHotspots = sh === '1';
  // The superseded key is dropped rather than read: leaving it would have it sync between
  // devices forever, and restore itself the day the name is reused.
  try { localStorage.removeItem('navaid.showHotspots'); } catch (err) { /* */ }
} catch (e) { /* storage unavailable */ }
document.getElementById('hotspot-cb').checked = showHotspots;
document.getElementById('hotspot-cb').onchange = e => {
  window.showHotspots = e.target.checked;
  try { localStorage.setItem(HOTSPOT_KEY, showHotspots ? '1' : '0'); }
  catch (err) { /* storage unavailable */ }
  draw();
  if (state.selected && state.selected.type === 'wp') refreshInspectorIfVisible();
};
const DIFF_KEY = 'navaid.highlightDiff';
try {
  const sd = lsGet(DIFF_KEY);
  if (sd !== null) window.highlightDiff =sd === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('diff-cb').checked = highlightDiff;
document.getElementById('diff-cb').onchange = e => {
  window.highlightDiff =e.target.checked;
  try { localStorage.setItem(DIFF_KEY, highlightDiff ? '1' : '0'); } catch (err) { /* */ }
  draw();
};
const DRIFT_KEY = 'navaid.showDrift';
try {
  const sd = lsGet(DRIFT_KEY);
  if (sd !== null) window.showDrift =sd === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('drift-cb').checked = showDrift;
document.getElementById('drift-cb').onchange = e => {
  window.showDrift =e.target.checked;
  try { localStorage.setItem(DRIFT_KEY, showDrift ? '1' : '0'); } catch (err) { /* */ }
  draw();
};
const AUTOROUTE_KEY = 'navaid.autoRoute';
try {
  const ar = lsGet(AUTOROUTE_KEY);
  if (ar !== null) window.autoRouteCorridors = ar === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('autoroute-cb').checked = autoRouteCorridors;
document.getElementById('autoroute-cb').onchange = e => {
  window.autoRouteCorridors = e.target.checked;
  try { localStorage.setItem(AUTOROUTE_KEY, autoRouteCorridors ? '1' : '0'); } catch (err) { /* */ }
};

// When the user toggles an overlay ON, snap existing waypoints whose name
// is empty, auto-snapped, or a sequence label (WP N / locale prefix) to the
// nearest airfield / nav-WP. Preserves user-typed names. Priority matches
// applyNavSnap: airfields first.
function snapExistingWaypoints() {
  for (let i = 0; i < state.waypoints.length; i++) {
    const wp = state.waypoints[i];
    if (wp.name && !isAutoSnapName(wp.name)) continue;
    const snap = nearestReference(wp, {
      pxThreshold: 18,
      includeAirfields: showAirfields,
      includeNavWaypoints: showNavWP,
      skipOccupiedRouteIndex: i,
    });
    if (snap && snap.ref) {
      wp.lat = r5(snap.ref.lat);
      wp.lng = r5(snap.ref.lng);
      wp.name = snap.ref.name;
    }
  }
}
const NAVWP_KEY = 'navaid.showNavWP';
try {
  const stored = lsGet(NAVWP_KEY);
  // New users (null) get the default-on; '0' / '1' override.
  if (stored !== null) window.showNavWP =stored === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('navwp-cb').checked = showNavWP;
document.getElementById('navwp-cb').onchange = async e => {
  window.showNavWP =e.target.checked;
  try { localStorage.setItem(NAVWP_KEY, showNavWP ? '1' : '0'); }
  catch (err) { /* storage unavailable */ }
  if (showNavWP) {
    await loadNavWaypoints();
    snapExistingWaypoints();
  }
  draw();
};
const REPORTING_KEY = 'navaid.showReporting';
try {
  const stored = lsGet(REPORTING_KEY);
  if (stored !== null) window.showReporting = stored === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('reporting-cb').checked = showReporting;
document.getElementById('reporting-cb').onchange = async e => {
  window.showReporting = e.target.checked;
  try { localStorage.setItem(REPORTING_KEY, showReporting ? '1' : '0'); }
  catch (err) { /* storage unavailable */ }
  if (showReporting && navWP === null) await loadNavWaypoints();
  draw();
};
// Minimum safe altitude row in the leg inspector. Off by default —
// it is a planning aid, not a terrain-warning system, so users opt in.
const MSA_KEY = 'navaid.showMsa';
try {
  const stored = lsGet(MSA_KEY);
  if (stored !== null) window.showMsa = stored === '1';
} catch (e) { /* storage unavailable */ }
const msaCb = document.getElementById('msa-cb');
if (msaCb) {
  msaCb.checked = !!window.showMsa;
  msaCb.onchange = e => {
    window.showMsa = e.target.checked;
    try { localStorage.setItem(MSA_KEY, window.showMsa ? '1' : '0'); }
    catch (err) { /* storage unavailable */ }
    refreshInspectorIfVisible();   // rebuild so the MSA row appears/clears
    // ...and repaint, because this toggle now draws the terrain tint as well. Without it the
    // map only caught up on the next pan or zoom, which reads exactly like a toggle that
    // does nothing at all.
    if (typeof draw === 'function') draw();
  };
}
// --- route-wide wind inputs -----------------------------------------
// The wind lives in state.wind (persisted with the route, not in its own
// localStorage key — it's a property of the flight, like speed/altitude).
// The two View inputs drive it; the corner readout + every leg redraw react.
// There is no manual wind UI: route-wide wind (state.wind) only comes from a
// loaded route, and per-leg wind (leg.wind) only from the realtime winds-aloft
// fetch. The inspector shows it read-only. refreshWindInputs is kept (and
// exported) purely as the post-load hook io.js calls — it refreshes the readout.
function windDefault() { return { dir: tune('windDir'), speed: tune('windSpeed') }; }
function refreshWindInputs() { refreshWindReadout(); }
window.refreshWindInputs = refreshWindInputs;
// "Show wind effect" toggles the wind inputs, the per-leg map
// arrows, the corner readout, and the inspector wind rows. Off by default —
// it's a planning aid, not part of the core route picture.
const WIND_KEY = 'navaid.showWind';
try {
  const stored = lsGet(WIND_KEY);
  if (stored !== null) window.showWind = stored === '1';
} catch (e) { /* storage unavailable */ }
const showWindCb = document.getElementById('show-wind-cb');
const windInputRows = Array.from(document.querySelectorAll('.wind-input-row'));
function refreshWindInputVisibility() {
  // Inline display (not the `hidden` attribute) because `.navtoggle` sets
  // `display:flex`, which overrides the UA `[hidden] { display:none }`.
  for (const row of windInputRows) row.style.display = window.showWind ? '' : 'none';
}
if (showWindCb) {
  showWindCb.checked = !!window.showWind;
  showWindCb.onchange = e => {
    window.showWind = e.target.checked;
    try { localStorage.setItem(WIND_KEY, window.showWind ? '1' : '0'); }
    catch (err) { /* storage unavailable */ }
    refreshWindInputVisibility();
    refreshWindReadout();
    if (state.selected && state.selected.type === 'leg') showInspector();
    draw();
    // Turning the wind display ON pulls the forecast by itself when a route
    // exists — no separate Pull Wind click needed. Toggle-only (not boot
    // restore): an auto-fetch on every load would silently overwrite wind
    // values the user set by hand.
    if (window.showWind && state.legs.length && typeof fetchRouteWind === 'function') {
      fetchRouteWind();
    }
  };
}
refreshWindInputVisibility();
refreshWindInputs();
// --- Open-Meteo winds-aloft fetch -----------------------------------
// Pull a real per-leg winds-aloft forecast (free, no key) and
// store each leg's own wind. Numeric source — the IMS aviation page only
// publishes chart images.
function legAltitudeFt(leg) {
  return Number.isFinite(leg && leg.inboundAltitude) ? leg.inboundAltitude : 3000;
}
function legMidpoint(i) {
  const a = state.waypoints[i], b = state.waypoints[i + 1];
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}
// Index of the hourly sample nearest `atMs` (default: now). Open-Meteo UTC
// times carry no Z suffix.
function nearestHourIndex(times, atMs) {
  const target = Number.isFinite(atMs) ? atMs : Date.now();
  let bi = 0, bd = Infinity;
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(Date.parse(times[i] + 'Z') - target);
    if (d < bd) { bd = d; bi = i; }
  }
  return bi;
}
// Forecast ETA (ms since epoch) of each leg's midpoint from `departMs`:
// legs are flown in sequence, so leg i's midpoint is reached after the sum
// of the prior legs' ETEs plus half its own. Legs without a usable speed
// contribute no time — their midpoint ETA falls back to the running total.
function legMidpointEtas(departMs) {
  const t0 = Number.isFinite(departMs) ? departMs : Date.now();
  const etas = [];
  let tH = 0;
  for (let i = 0; i < state.legs.length; i++) {
    const { dist } = geo(state.waypoints[i], state.waypoints[i + 1]);
    const legH = state.legs[i].flightSpeed > 0 ? dist / state.legs[i].flightSpeed : 0;
    etas.push(t0 + (tH + legH / 2) * 3600e3);
    tH += legH;
  }
  return etas;
}
const windFetchStatus = document.getElementById('wind-fetch-status');
// Departure-offset slider: forecast departure = now + N hours (0 = now).
// Session-only — a planned departure is flight-specific, not a setting.
const windDepartSlider = document.getElementById('wind-depart');
const windDepartVal = document.getElementById('wind-depart-val');
function windDepartOffsetH() {
  return windDepartSlider ? (parseInt(windDepartSlider.value, 10) || 0) : 0;
}
function refreshWindDepartLabel() {
  if (!windDepartVal) return;
  // Same readout as the NOTAM and wind-field look-ahead sliders:
  // 0 shows the clock of now, otherwise '+Nh · <clock>' (fmtViewTime).
  windDepartVal.textContent = notamTimeLabel(windDepartOffsetH());
}
// Fetch a per-leg winds-aloft forecast: each leg gets its own wind from
// Open-Meteo at the leg midpoint, the pressure level matching that leg's
// altitude, AND the forecast hour matching that leg's ETA (departure = now +
// the slider offset) — so a two-hour route's last legs get the wind expected
// when the aircraft actually reaches them, not the wind blowing there now.
// Stored as a per-leg override. Needs a route — with no legs it alerts (like
// the flight plan / export paths) and does nothing.
//
// The response carries ALL hourly samples (forecast_days=3), so moving the
// departure slider re-samples from this cache locally — no refetch unless
// the route itself changed since the fetch.
let windFetchCache = null;   // { locs, levels, sig }
let windFetchGen = 0;        // bumped per fetchRouteWind call; only the latest applies
function windRouteSig() {
  return JSON.stringify(state.waypoints.map(w => [r5(w.lat), r5(w.lng)])) + '|' +
         JSON.stringify(state.legs.map(l => [legAltitudeFt(l), l.flightSpeed]));
}
// Write each leg's wind from the fetched hourly data at the current slider
// departure. Returns the number of legs set; on success stamps windUpdated,
// refreshes the status/inspector, persists and redraws. `skipPersist` is for
// live slider drags: every tick re-samples and redraws, but only the release
// persists — otherwise each dragged hour would pile up an undo step.
function applyRouteWindSamples(locs, levels, skipPersist) {
  const etas = legMidpointEtas(Date.now() + windDepartOffsetH() * 3600e3);
  let set = 0;
  for (let i = 0; i < state.legs.length; i++) {
    const loc = locs[i];
    const lvl = levels[i];
    const h = loc && loc.hourly;
    const times = h && h.time;
    const spd = h && h['wind_speed_' + lvl + 'hPa'];
    const dir = h && h['wind_direction_' + lvl + 'hPa'];
    if (!Array.isArray(times) || !Array.isArray(spd) || !Array.isArray(dir)) continue;
    const bi = nearestHourIndex(times, etas[i]);   // this leg's forecast ETA
    const wd = Math.round(dir[bi]), ws = Math.round(spd[bi]);
    if (!Number.isFinite(wd) || !Number.isFinite(ws)) continue;
    state.legs[i].wind = { dir: ((wd % 360) + 360) % 360, speed: Math.max(0, ws) };
    set++;
  }
  if (set) {
    state.windUpdated = Date.now();          // Zulu stamp for the readout
    if (windFetchStatus) {
      windFetchStatus.textContent = S.windFetchOkLegs(set) + ' · ' + formatZuluHM(state.windUpdated);
    }
    if (state.selected && state.selected.type === 'leg') showInspector();
    if (!skipPersist && typeof persist === 'function') persist();
    draw();
  }
  return set;
}
async function fetchRouteWind() {
  if (!state.legs.length) {
    if (windFetchStatus) windFetchStatus.textContent = '';
    refuse(S.errNeedWps);
    return;
  }
  if (windFetchStatus) windFetchStatus.textContent = S.windFetching;
  // The route can change while the request is out (a drag, an inserted waypoint): the answer
  // is for the OLD midpoints, and applying it by index wrote the wrong wind onto the edited
  // legs, persisted it, and stamped the cache with the NEW signature so it was never fetched
  // again. Remember what was asked for; a later call supersedes this one.
  const mine = ++windFetchGen;
  const sigAsked = windRouteSig();
  try {
    // One batched request: comma-joined leg midpoints + the union of the
    // pressure-level params every leg needs; each leg reads its own level.
    const mids = state.legs.map((l, i) => legMidpoint(i));
    const levels = state.legs.map(l => nearestPressureLevelHpa(legAltitudeFt(l)));
    const uniq = Array.from(new Set(levels));
    const params = uniq.flatMap(l => ['wind_speed_' + l + 'hPa', 'wind_direction_' + l + 'hPa']);
    // forecast_days=3: the departure slider reaches +24 h, plus route time,
    // plus a late-UTC "now" can cross two UTC-day boundaries; fewer days
    // would clamp those legs to the last fetched hour.
    const url = 'https://api.open-meteo.com/v1/forecast' +
      '?latitude=' + mids.map(m => m.lat.toFixed(3)).join(',') +
      '&longitude=' + mids.map(m => m.lng.toFixed(3)).join(',') +
      '&hourly=' + params.join(',') +
      '&wind_speed_unit=kn&timezone=UTC&forecast_days=3';
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const j = await res.json();
    if (mine !== windFetchGen) return;             // a newer fetch owns the result
    if (windRouteSig() !== sigAsked) {              // edited mid-fetch: ask again for this route
      if (state.legs.length) fetchRouteWind();
      return;
    }
    const locs = Array.isArray(j) ? j : [j];        // multi-location → array
    if (!applyRouteWindSamples(locs, levels)) throw new Error('no data');
    windFetchCache = { locs, levels, sig: sigAsked };
  } catch (e) {
    if (mine !== windFetchGen) return;
    if (windFetchStatus) windFetchStatus.textContent = S.windFetchErr;
  }
}
// A new leg added while the wind display is on gets its wind too: the route
// signature changed, so this refetches (cache miss) and fills the new leg.
// Debounced — several quick waypoint adds coalesce into one request.
let windLegGrowTimer = null;
window.onRouteLegsGrown = function () {
  if (!window.showWind) return;
  clearTimeout(windLegGrowTimer);
  windLegGrowTimer = setTimeout(() => { if (state.legs.length) fetchRouteWind(); }, 400);
};
if (windDepartSlider) {
  // The wind updates immediately while dragging: every input tick re-samples
  // the cached hourly data locally (no network) and redraws; persistence
  // waits for the release so the drag collapses into one undo step.
  windDepartSlider.oninput = () => {
    refreshWindDepartLabel();
    if (!state.legs.length) return;
    if (windFetchCache && windFetchCache.sig === windRouteSig()) {
      applyRouteWindSamples(windFetchCache.locs, windFetchCache.levels, true);
    }
  };
  // Release: persist the final sampling; if the route changed since the
  // fetch (different waypoints/speeds/altitudes) refetch instead — but only
  // when wind was already pulled once (no surprise network calls before the
  // first pull).
  windDepartSlider.onchange = () => {
    refreshWindDepartLabel();
    if (!state.legs.length) return;
    if (windFetchCache && windFetchCache.sig === windRouteSig()) {
      applyRouteWindSamples(windFetchCache.locs, windFetchCache.levels);
    } else if (state.windUpdated) {
      fetchRouteWind();
    }
  };
  refreshWindDepartLabel();
}

// --- Animated wind-field overlay (live Open-Meteo grid) -------------
// Windy-style animated wind particles, free: fetch a coarse winds-aloft grid
// over Israel from Open-Meteo (same live source as the per-leg fetch) and feed
// it to the leaflet-velocity layer. Prototype: a single fixed level (~3000 ft /
// 900 hPa); level/opacity controls can follow.
(function windFieldOverlay() {
  const cb = document.getElementById('windfield-cb');
  const statusEl = document.getElementById('windfield-status');
  const controls = document.getElementById('windfield-controls');
  const opacity = document.getElementById('windfield-opacity');
  const opacityVal = document.getElementById('windfield-opacity-val');
  const opacityReset = document.getElementById('windfield-opacity-reset');
  const timeSlider = document.getElementById('windfield-time');
  const timeVal = document.getElementById('windfield-time-val');
  const altSlider = document.getElementById('windfield-alt');
  const altVal = document.getElementById('windfield-alt-val');
  if (!cb) return;
  const KEY = 'navaid.windField';
  const OPACITY_KEY = 'navaid.windFieldOpacity';
  const ALT_KEY = 'navaid.windFieldAlt';
  const tn = (k, d) => (typeof tune === 'function' ? tune(k) : d);
  function defaultAltFt() { return tn('windFieldDefaultAltFt', 1500); }
  // Pressure level (hPa) for the chosen altitude — drives the fetch + parse.
  function altFt() { return altSlider ? (parseInt(altSlider.value, 10) || defaultAltFt()) : defaultAltFt(); }
  function level() {
    return (typeof nearestPressureLevelHpa === 'function') ? nearestPressureLevelHpa(altFt()) : 900;
  }
  // The grid. leaflet-velocity scans la1(N)→S, lo1(W)→E. Open-Meteo answers anywhere on earth,
  // so the grid follows the map: the area in view plus a margin, its spacing chosen to keep
  // about windFieldMaxPoints points (0.25° close in, a degree or two over a region), snapped to
  // that spacing so a small pan asks for the same points. windFieldFollowMap off brings back
  // the fixed box over Israel (windFieldWest/East/North/South).
  const NICE_STEPS = [0.25, 0.5, 1, 1.5, 2, 2.5, 5, 10, 15, 20];
  function viewGridBounds() {
    const v = map.getBounds().pad(0.3);
    const minD = tn('windFieldGridDeg', 0.25), maxPts = tn('windFieldMaxPoints', 200);
    let west = Math.max(-180, v.getWest()), east = Math.min(180, v.getEast());
    let south = Math.max(-80, v.getSouth()), north = Math.min(80, v.getNorth());
    const want = Math.sqrt(Math.max(0.01, (east - west) * (north - south)) / maxPts);
    const d = NICE_STEPS.find(x => x >= Math.max(minD, want)) || NICE_STEPS[NICE_STEPS.length - 1];
    west = Math.max(-180, Math.floor(west / d) * d); east = Math.min(180, Math.ceil(east / d) * d);
    south = Math.max(-80, Math.floor(south / d) * d); north = Math.min(80, Math.ceil(north / d) * d);
    return { west, east, north, south, d };
  }
  function gridBounds() {
    if (typeof tune === 'function' && tune('windFieldFollowMap') === false) {
      return { west: tn('windFieldWest', 34.2), east: tn('windFieldEast', 35.95),
               north: tn('windFieldNorth', 33.45), south: tn('windFieldSouth', 29.45),
               d: tn('windFieldGridDeg', 0.25) };
    }
    return viewGridBounds();
  }
  let layer = null;
  let busy = false;
  let refetchPending = false;   // an altitude change arrived mid-fetch → refetch after
  let enableGen = 0;            // bumped on every toggle: a request belongs to one switch-on
  let store = null;     // { g, times, sp[k][], di[k][], baseIdx } — all 48 fetched hours

  function gridPoints(b) {
    const nx = Math.round((b.east - b.west) / b.d) + 1;
    const ny = Math.round((b.north - b.south) / b.d) + 1;
    const lats = [], lngs = [];
    for (let j = 0; j < ny; j++) {
      const lat = b.north - j * b.d;
      for (let i = 0; i < nx; i++) { lats.push(lat); lngs.push(b.west + i * b.d); }
    }
    return { nx, ny, lats, lngs, b };
  }

  // The header describes the grid the data was FETCHED on, not the one the view would ask for now.
  function velocityData(g, U, V) {
    const b = g.b;
    const base = {
      parameterUnit: 'm.s-1', parameterCategory: 2,
      lo1: b.west, la1: b.north, lo2: b.east, la2: b.south,
      nx: g.nx, ny: g.ny, dx: b.d, dy: b.d,
      refTime: new Date().toISOString(), forecastTime: 0,
    };
    return [
      { header: Object.assign({ parameterNumber: 2, parameterNumberName: 'Eastward wind' }, base), data: U },
      { header: Object.assign({ parameterNumber: 3, parameterNumberName: 'Northward wind' }, base), data: V },
    ];
  }

  // Absolute hour index for the current slider offset (0 = now, +24 forward).
  function absIndex() {
    if (!store) return 0;
    const off = timeSlider ? (parseInt(timeSlider.value, 10) || 0) : 0;
    return Math.min(store.times.length - 1, store.baseIdx + off);
  }
  // Build the velocity grid (U/V) for the selected hour from the stored frames.
  function frameData() {
    const idx = absIndex(), g = store.g, n = g.lats.length;
    const U = new Array(n).fill(0), V = new Array(n).fill(0);
    // Geographic U/V, never turned by the bearing: the library inverts screen pixels with
    // containerPointToLatLng and builds its u/v->screen Jacobian through
    // latLngToContainerPoint, both bearing-aware under map-rotate.js. Turning U/V as well
    // rotated a field built at a bearing twice (track-up, or a new grid fetched while turned).
    for (let k = 0; k < n; k++) {
      const spd = store.sp[k] && store.sp[k][idx], dir = store.di[k] && store.di[k][idx];
      if (!Number.isFinite(spd) || !Number.isFinite(dir)) continue;
      const r = dir * Math.PI / 180;                  // met direction = FROM
      const u = -spd * Math.sin(r);                   // eastward component
      const v = -spd * Math.cos(r);                   // northward component
      U[k] = u;
      V[k] = v;
    }
    return velocityData(g, U, V);
  }
  function applyTimeLabel() {
    if (!timeVal || !store) return;
    const off = timeSlider ? (parseInt(timeSlider.value, 10) || 0) : 0;
    const t = store.times[absIndex()];                // 'YYYY-MM-DDThh:00' UTC
    const clock = t ? fmtViewClock(new Date(t + 'Z')) : '';
    timeVal.textContent = fmtViewTime(off, clock);
  }

  async function addLayer() {
    if (typeof L === 'undefined' || typeof L.velocityLayer !== 'function') {
      // Library missing → wind field unavailable: show the error, hide the
      // sliders (nothing to control), and clear the toggle.
      if (statusEl) { statusEl.classList.remove('windfield-loading'); statusEl.style.display = ''; statusEl.textContent = S.windFieldErr || 'Wind field unavailable'; }
      cb.checked = false;
      showControls(false);
      return;
    }
    busy = true;
    // Loading banner while the (slow) grid request is in flight.
    if (statusEl) { statusEl.style.display = ''; statusEl.classList.add('windfield-loading'); statusEl.textContent = S.windFieldLoading || 'Loading wind field…'; }
    // Outside the try: this request's identity, which the catch below also has to check.
    // The LEVEL alone is not enough. Off then on at the SAME altitude leaves an obsolete
    // request whose level still matches, so its failure untoggled the control the pilot had
    // just re-enabled and `finally` then dropped the queued retry (`cb.checked` was false by
    // then) -- one request, box off, "unavailable", nothing retrying. The enable lifetime is
    // the missing half: a request belongs to the switch-on that started it.
    const lv = level();
    const gen = enableGen;
    const mine = () => gen === enableGen && lv === level();
    try {
      const g = gridPoints(gridBounds());
      // Fetch a few forecast days of hourly samples so the slider can scrub
      // forward from the current hour (tunable horizon).
      const url = 'https://api.open-meteo.com/v1/forecast' +
        '?latitude=' + g.lats.map(v => v.toFixed(2)).join(',') +
        '&longitude=' + g.lngs.map(v => v.toFixed(2)).join(',') +
        '&hourly=wind_speed_' + lv + 'hPa,wind_direction_' + lv + 'hPa' +
        '&wind_speed_unit=ms&timezone=UTC&forecast_days=' + tn('windFieldForecastDays', 2);
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const j = await res.json();
      const locs = Array.isArray(j) ? j : [j];
      const n = g.lats.length;
      const sp = new Array(n), di = new Array(n);
      let times = [];
      for (let k = 0; k < n; k++) {
        const h = locs[k] && locs[k].hourly;
        if (h && Array.isArray(h.time) && h.time.length > times.length) times = h.time;
        sp[k] = (h && h['wind_speed_' + lv + 'hPa']) || [];
        di[k] = (h && h['wind_direction_' + lv + 'hPa']) || [];
      }
      if (!times.length) throw new Error('no data');
      // The altitude may have moved while this was in flight, and the queue that normally
      // catches that has a hole: the altitude handler returns early when the box is off, and
      // the enable handler starts nothing while busy. So off -> change altitude -> back on
      // (all before this settles) used to COMMIT the old level's data and render it under
      // the new altitude label, with nothing left to correct it. The captured level is the
      // request's identity: if it is no longer the selected one, this response is not ours.
      if (!mine()) { if (cb.checked) refetchPending = true; return; }
      store = { g, times, sp, di, baseIdx: nearestHourIndex(times) };
      if (timeSlider) { timeSlider.value = '0'; }
      // The fetch is async — if the user turned the field off meanwhile, cache
      // the data but don't add an orphan layer.
      if (!cb.checked) { if (statusEl) { statusEl.classList.remove('windfield-loading'); statusEl.style.display = 'none'; } return; }
      if (statusEl) { statusEl.classList.remove('windfield-loading'); statusEl.style.display = 'none'; }
      applyTimeLabel();
      applyRotationState();   // builds the field north-up, or shows the rotated-map note
    } catch (e) {
      // A SUPERSEDED request's failure is not this field's failure: letting it report would
      // untoggle a field the pilot has just re-enabled at another altitude, and hide the
      // controls under it. Leave the live request to speak for itself.
      if (!mine()) { if (cb.checked) refetchPending = true; return; }
      // Fetch failed → unavailable: show the error, hide the sliders, untoggle.
      if (statusEl) { statusEl.classList.remove('windfield-loading'); statusEl.style.display = ''; statusEl.textContent = S.windFieldErr || 'Wind field fetch failed'; }
      cb.checked = false;
      showControls(false);
    } finally {
      busy = false;
      // A refetch requested during the fetch (e.g. altitude change) runs now.
      // Always clear the flag (even if the field was turned off / the fetch
      // failed) so it can't leak true into a later enable and double-fetch.
      const pending = refetchPending; refetchPending = false;
      if (pending && cb.checked) addLayer();
    }
  }

  // leaflet-velocity scales particle speed by mapArea^0.4, where mapArea comes from
  // map.getBounds() -- the SW/NE corners. On a rotated map that box is the axis-aligned
  // bounding box of a rotated viewport, so it grows with the bearing even though the visible
  // area has not changed: measured on this map, 0.1216 deg² at 0°, 0.2814 at 45°, back to
  // 0.1216 at 90°. That is a 1.40x speed factor at 45°, i.e. the particles animate ~40% too
  // fast at intermediate bearings and correctly at the right angles. Direction and position
  // are unaffected, and the colour ramp reads real m/s from the data, so nothing a pilot
  // reads is wrong -- but the animation lies about how hard the wind is blowing.
  //
  // Patched here rather than by vendoring the library: it is one method, and the CDN copy
  // stays pinned with its SRI hash. _startWindy is what hands the extent over, so an
  // override with a bearing-independent extent is the whole fix.
  let velocityPatched = false;
  function patchVelocityScale() {
    if (velocityPatched) return;
    const proto = (typeof L !== 'undefined' && L.VelocityLayer && L.VelocityLayer.prototype) || null;
    if (!proto || typeof proto._startWindy !== 'function') return;   // library shape changed
    proto._startWindy = function () {
      const map = this._map;
      const size = map.getSize();
      const zoom = map.getZoom();
      // The viewport as if UNROTATED: project/unproject are CRS-level and carry no bearing,
      // so a box built in projected pixels around the centre has the same geographic size at
      // every bearing. Taking spans along the screen axes instead does NOT work -- at 90° the
      // screen x-axis runs north-south, the lng span collapses to ~0, and the particles stop
      // (measured: screen magnitude 12.66 at 0° against 0.01 at 90°).
      const c = map.project(map.getCenter(), zoom);
      const sw = map.unproject(c.add(L.point(-size.x / 2, size.y / 2)), zoom);
      const ne = map.unproject(c.add(L.point(size.x / 2, -size.y / 2)), zoom);
      this._windy.start(
        [[0, 0], [size.x, size.y]], size.x, size.y,
        [[sw.lng, sw.lat], [ne.lng, ne.lat]]);
    };
    velocityPatched = true;
  }

  // leaflet-velocity's bundled CanvasLayer assumes its pane lives under mapPane and moves
  // the canvas by containerPointToLayerPoint([0, 0]) after every pan. Our wind pane is a
  // direct child of the map container because the field itself is already calculated in
  // container/screen coordinates. Keep that one canvas at the container origin; otherwise
  // it is shifted by a map/tile transform and can also provoke a blank composited tile strip.
  function patchVelocityCanvasPosition() {
    const proto = (typeof L !== 'undefined' && L.CanvasLayer && L.CanvasLayer.prototype) || null;
    if (!proto || proto._navaidScreenFixedMovePatched || typeof proto._onLayerDidMove !== 'function') return;
    const originalMove = proto._onLayerDidMove;
    proto._onLayerDidMove = function () {
      const windPane = this._map && this._map.getPane && this._map.getPane('windfield');
      if (windPane && this.options && this.options.pane === windPane) {
        if (this._canvas) L.DomUtil.setPosition(this._canvas, L.point(0, 0));
        this.drawLayer();
        return;
      }
      return originalMove.apply(this, arguments);
    };
    proto._navaidScreenFixedMovePatched = true;
  }

  // Create (or recreate) the velocity layer from the current store + bearing.
  function buildLayer() {
    if (!store) return;
    patchVelocityScale();
    patchVelocityCanvasPosition();
    if (layer) { map.removeLayer(layer); layer = null; }
    layer = L.velocityLayer({
      displayValues: false,
      // Non-rotating pane (see core.js): the field draws in screen
      // coordinates, so it must not sit in the rotate pane or it breaks when
      // the map is rotated.
      paneName: 'windfield',
      data: frameData(),
      // Colour particles by speed with a *saturated* ramp (no pale mids that
      // vanish on the light chart) so the motion reads over the busy base.
      minVelocity: tn('windFieldMinVelocity', 0), maxVelocity: tn('windFieldMaxVelocity', 24),
      colorScale: ['#00429d', '#1d6fd0', '#00b4d8', '#00d49b', '#7cd800',
                   '#ffd000', '#ff8800', '#ff2a00', '#c4000b'],
      velocityScale: tn('windFieldVelocityScale', 0.028),
      particleAge: tn('windFieldParticleAge', 80),
      particleMultiplier: tn('windFieldParticleMultiplier', 0.0032),
      lineWidth: tn('windFieldLineWidth', 1.8),
      frameRate: tn('windFieldFrameRate', 22),
    });
    layer.addTo(map);
    applyOpacity();
  }

  function removeLayer() {
    if (layer) { map.removeLayer(layer); layer = null; }
    refetchPending = false;
    if (statusEl) { statusEl.classList.remove('windfield-loading'); statusEl.style.display = 'none'; }
  }

  // The field follows map rotation, and the reason it used not to is worth recording,
  // because the previous fix here was to refuse to draw it at all above 0° bearing.
  //
  // leaflet-velocity's maths IS rotation-aware: it inverts each screen pixel with
  // map.containerPointToLatLng and builds its u/v -> screen Jacobian by calling
  // map.latLngToContainerPoint, both of which account for bearing under map-rotate.js.
  // What it lacks is a REBUILD trigger: its getEvents() covers resize and moveend, plus
  // dragend/zoomstart/zoomend, and nothing for rotate -- those events postdate the library.
  // So after a rotation the field kept the columns it computed at the old bearing: stale,
  // not misplaced. Measured at bearing 90 with a uniform 270° wind, the field still pushed
  // particles +x on screen; after a restart it pushed +y, i.e. it had rotated with the map.
  //
  // (The two-corner viewport box the library derives is genuinely wrong at a bearing, but it
  // only feeds mapArea -> velocityScale, i.e. particle SPEED. Coverage and direction are
  // unaffected, so it is not what broke this.)
  function restartField() {
    if (!layer) return;
    if (typeof layer._clearAndRestart === 'function') { layer._clearAndRestart(); return; }
    // Older/other builds of the library: rebuild the layer outright.
    removeLayer();
    buildLayer();
    applyTimeLabel();
  }
  function applyRotationState() {
    if (!cb.checked || !store) return;
    if (!layer) {
      buildLayer();
      applyTimeLabel();
      if (statusEl) { statusEl.textContent = ''; statusEl.style.display = 'none'; }
    } else if (layer._navaidGrid !== store.g) {
      // A new grid (the view moved on, or a new altitude) into the layer already on the map.
      // Building only when there was no layer left the FIRST grid drawn for good: zoomed out
      // after switching it on, the field stayed a band the size of the first view.
      if (typeof layer.setData === 'function') layer.setData(frameData());
      else { removeLayer(); buildLayer(); }
      applyTimeLabel();
    }
    if (layer) layer._navaidGrid = store.g;
    requestAnimationFrame(clipToWorld);
  }
  // The view moved: a field fetched for another area, or far too coarse or fine for this zoom,
  // is fetched again for what is in view now -- after the pan settles, not on every drag frame.
  let viewRefetch = null;
  function needsNewGrid() {
    if (!store || !store.g || !store.g.b || (typeof tune === 'function' && tune('windFieldFollowMap') === false)) return false;
    const have = store.g.b, v = map.getBounds(), want = viewGridBounds();
    const inside = v.getWest() >= have.west && v.getEast() <= have.east && v.getSouth() >= have.south && v.getNorth() <= have.north;
    return !inside || want.d < have.d / 1.9;
  }
  function maybeRefetchForView() {
    clearTimeout(viewRefetch);
    viewRefetch = setTimeout(() => {
      if (!cb.checked || !needsNewGrid()) return;
      if (busy) { refetchPending = true; return; }
      addLayer();
    }, 700);
  }
  window.windFieldNeedsNewGrid = () => needsNewGrid();   // tests
  let rotStatePending = false;
  function onWindViewChange() {
    maybeRefetchForView();
    if (busy || rotStatePending) return;   // mid-fetch: addLayer will settle state on completion
    rotStatePending = true;
    requestAnimationFrame(() => { rotStatePending = false; applyRotationState(); });
  }
  // Debounced, and bound to BOTH events: 'rotate' fires continuously through a dial drag
  // (rebuilding the particle field per frame would stall the map), while a programmatic
  // map.setBearing() fires 'rotate' and NO 'rotateend' at all -- so listening only for the
  // end event misses every rotation that does not come from the dial.
  let rotSettle = null;
  function onRotateSettle() {
    if (!cb.checked || !layer) return;
    clearTimeout(rotSettle);
    rotSettle = setTimeout(restartField, 150);
  }
  map.on('moveend zoomend rotate resize', () => clipToWorld());
  map.on('moveend', onWindViewChange);
  map.on('zoomend', onWindViewChange);
  map.on('rotate', onRotateSettle);
  map.on('rotateend', onRotateSettle);

  // leaflet-velocity draws into a canvas in the overlay pane; set its element
  // opacity so the field can be dialled down against the chart base.
  function velocityCanvas() {
    return (layer && layer._canvasLayer && layer._canvasLayer._canvas) || null;
  }
  // Only over the map. Zoomed out, the world ends at 180° E/W (it does not repeat) and the
  // field kept drawing across the grey beyond it. The canvas sits at the container origin, so
  // the world's four corners in container pixels -- rotation included -- are its clip.
  function clipToWorld() {
    const c = velocityCanvas();
    if (!c) return;
    const pts = [[85.05, -180], [85.05, 180], [-85.05, 180], [-85.05, -180]]
      .map(ll => map.latLngToContainerPoint(ll));
    c.style.clipPath = 'polygon(' + pts.map(p => Math.round(p.x) + 'px ' + Math.round(p.y) + 'px').join(', ') + ')';
  }
  window.windFieldClipToWorld = clipToWorld;   // tests
  function applyOpacity() {
    const c = velocityCanvas();
    if (c && opacity) c.style.opacity = String(opacity.value);
    if (opacity && opacityVal) opacityVal.textContent = Math.round(parseFloat(opacity.value) * 100) + '%';
  }
  function showControls(on) { if (controls) controls.hidden = !on; }

  if (opacity) {
    let saved = null;
    try { saved = lsGet(OPACITY_KEY); } catch (e) { /* */ }
    opacity.value = (saved !== null) ? saved : String(tn('windFieldDefaultOpacity', 0.7));
    opacity.oninput = () => {
      try { localStorage.setItem(OPACITY_KEY, opacity.value); } catch (e) { /* */ }
      applyOpacity();
    };
  }
  if (opacityReset) {
    opacityReset.onclick = () => {
      if (!opacity) return;
      opacity.value = String(tn('windFieldDefaultOpacity', 0.7));   // tunable default
      try { localStorage.setItem(OPACITY_KEY, opacity.value); } catch (e) { /* */ }
      applyOpacity();
    };
  }

  if (timeSlider) {
    timeSlider.max = String(tn('windFieldHoursAhead', 24));   // tunable scrub range
    timeSlider.oninput = () => {
      applyTimeLabel();
      if (layer && store && typeof layer.setData === 'function') layer.setData(frameData());
    };
  }

  function applyAltLabel() { if (altVal) altVal.textContent = altFt().toLocaleString() + ' ft'; }
  if (altSlider) {
    let saved = null;
    try { saved = lsGet(ALT_KEY); } catch (e) { /* */ }
    altSlider.value = (saved !== null) ? saved : String(defaultAltFt());   // tunable default
    applyAltLabel();
    altSlider.oninput = applyAltLabel;
    // Changing altitude means a different pressure level → refetch (on release,
    // not every tick) when the field is on.
    altSlider.onchange = () => {
      try { localStorage.setItem(ALT_KEY, altSlider.value); } catch (e) { /* */ }
      applyAltLabel();
      if (!cb.checked) return;
      if (busy) { refetchPending = true; return; }   // apply the new altitude after the in-flight fetch
      addLayer();
    };
  }

  try { if (lsGet(KEY) === '1') cb.checked = true; } catch (e) { /* */ }
  showControls(cb.checked);
  cb.onchange = () => {
    enableGen++;                // this switch-on (or off) supersedes any request in flight
    try { localStorage.setItem(KEY, cb.checked ? '1' : '0'); } catch (e) { /* */ }
    showControls(cb.checked);
    // Auto-fetch on enable; addLayer() shows a "Loading wind…" banner while the
    // (slow) grid request is in flight.
    // Re-enabling while an older request is still in flight has to QUEUE, not no-op: the
    // altitude may have changed while the box was off, and that handler deliberately does
    // nothing when it is off. Without this, whatever the old request returns is what gets
    // rendered, however stale the level.
    if (cb.checked) { if (busy) refetchPending = true; else addLayer(); } else removeLayer();
  };
  if (cb.checked && !busy) addLayer();
  NavAid.refreshWindField = () => { if (cb.checked && !busy) addLayer(); };
})();

// --- Airfield surface-wind barbs (Open-Meteo 10 m, shared look-ahead) --------
// The layer itself lives in app/airfield-wind.js; this is its switch. One batched fetch on
// enable, then the shared slider re-samples what was fetched -- dragging the look-ahead
// never touches the network.
(function airfieldWindControl() {
  const cb = document.getElementById('airfield-wind-cb');
  if (!cb) return;
  const statusEl = document.getElementById('airfield-wind-status');
  const timeSlider = document.getElementById('airfield-wind-time');
  const KEY = 'navaid.airfieldWind';
  const af = () => (window.NavAid && window.NavAid.afWind) || null;

  function featureOn() {
    return typeof tune !== 'function' || tune('featureAirfieldWind') !== false;
  }
  // A dashed barb means forecast and a solid one means reported, and nothing on the map can
  // say that for itself. The legend sits with the switch, and only while the layer is on.
  const legendEl = document.getElementById('airfield-wind-legend');
  function legend() {
    if (!legendEl) return;
    legendEl.hidden = !cb.checked;
    legendEl.textContent = cb.checked ? (S.afWindLegend || '') : '';
  }
  function say(msg, loading) {
    if (!statusEl) return;
    statusEl.classList.toggle('windfield-loading', !!loading);
    statusEl.style.display = msg ? '' : 'none';
    statusEl.textContent = msg || '';
  }
  // Re-runnable for the same reason the return-path flag is: the tuning gist loads after
  // this file, so switching the feature back on has to bring the row back without a reload.
  function refreshFeature() {
    const on = featureOn();
    const row = cb.closest('label');
    if (row) row.hidden = !on;
    if (!on) {
      window.showAirfieldWind = false;
      cb.checked = false;
      say('');
      if (af()) af().clear();
      if (typeof draw === 'function') draw();
    }
  }
  NavAid.refreshAirfieldWindFeature = refreshFeature;

  let busy = false;
  let gen = 0;                  // a request belongs to the switch-on that started it
  async function enable() {
    const a = af();
    if (!a) { say(S.afWindErr || 'Airfield wind unavailable'); cb.checked = false; return; }
    busy = true;
    const mine = ++gen;
    say(S.afWindLoading || 'Loading airfield wind…', true);
    let ok = false;
    try { ok = await a.enable(); } catch (e) { ok = false; }
    busy = false;
    // Off and on again while this was out: the switch-on skipped its own enable (busy), so
    // returning here left the box ticked on "Loading…" -- and with no barbs at all if this
    // fetch failed. Run once more for the current switch-on (a success is cached, so cheap).
    if (mine !== gen) { if (cb.checked) enable(); return; }
    if (!cb.checked) return;                        // switched off meanwhile
    say(ok ? '' : (S.afWindErr || 'Airfield wind unavailable'));
    if (!ok) { cb.checked = false; window.showAirfieldWind = false; }
  }

  cb.onchange = () => {
    gen++;
    window.showAirfieldWind = cb.checked;
    try { localStorage.setItem(KEY, cb.checked ? '1' : '0'); } catch (e) { /* storage blocked */ }
    if (cb.checked) { if (!busy) enable(); } else { say(''); }
    legend();
    if (typeof draw === 'function') draw();
  };
  // The slider is driven by the shared look-ahead above: re-sample the cached hours and
  // redraw. No fetch -- everything the slider can reach was fetched on enable.
  if (timeSlider) {
    timeSlider.addEventListener('input', () => {
      if (window.showAirfieldWind && typeof draw === 'function') draw();
    });
  }
  refreshFeature();
  // Remembered across sessions, like the wind field. A blocked storage read is not a
  // preference, so it falls through to the shipped default.
  try { if (lsGet(KEY) === '1' && featureOn()) cb.checked = true; } catch (e) { /* storage blocked */ }
  window.showAirfieldWind = !!cb.checked;
  legend();
  if (cb.checked) enable();
}());

// The airfield cloud-ceiling layer (app/airfield-ceiling.js): same shape as the wind switch.
// One batched fetch on switch-on; the shared slider re-samples what was fetched. Off by default.
(function airfieldCeilingControl() {
  const cb = document.getElementById('airfield-ceiling-cb');
  if (!cb) return;
  const statusEl = document.getElementById('airfield-ceiling-status');
  const timeSlider = document.getElementById('airfield-ceiling-time');
  const legendEl = document.getElementById('airfield-ceiling-legend');
  const KEY = 'navaid.airfieldCeiling';
  const af = () => (window.NavAid && window.NavAid.afCeiling) || null;

  function featureOn() {
    return typeof tune !== 'function' || tune('featureAirfieldCeiling') !== false;
  }
  function legend() {
    if (!legendEl) return;
    legendEl.hidden = !cb.checked;
    legendEl.textContent = cb.checked ? (S.afCeilingLegend || '') : '';
  }
  function say(msg, loading) {
    if (!statusEl) return;
    statusEl.classList.toggle('windfield-loading', !!loading);
    statusEl.style.display = msg ? '' : 'none';
    statusEl.textContent = msg || '';
  }
  function refreshFeature() {
    const on = featureOn();
    const row = cb.closest('label');
    if (row) row.hidden = !on;
    if (!on) {
      window.showAirfieldCeiling = false;
      cb.checked = false;
      say('');
      if (af()) af().clear();
      if (typeof draw === 'function') draw();
    }
  }
  NavAid.refreshAirfieldCeilingFeature = refreshFeature;

  let busy = false;
  let gen = 0;
  async function enable() {
    const a = af();
    if (!a) { say(S.afCeilingErr || 'Airfield ceiling unavailable'); cb.checked = false; return; }
    busy = true;
    const mine = ++gen;
    say(S.afCeilingLoading || 'Loading airfield ceiling…', true);
    let ok = false;
    try { ok = await a.enable(); } catch (e) { ok = false; }
    busy = false;
    if (mine !== gen) { if (cb.checked) enable(); return; }
    if (!cb.checked) return;
    say(ok ? '' : (S.afCeilingErr || 'Airfield ceiling unavailable'));
    if (!ok) { cb.checked = false; window.showAirfieldCeiling = false; }
  }

  cb.onchange = () => {
    gen++;
    window.showAirfieldCeiling = cb.checked;
    try { localStorage.setItem(KEY, cb.checked ? '1' : '0'); } catch (e) { /* storage blocked */ }
    if (cb.checked) { if (!busy) enable(); } else { say(''); }
    legend();
    if (typeof draw === 'function') draw();
  };
  if (timeSlider) {
    timeSlider.addEventListener('input', () => {
      if (window.showAirfieldCeiling && typeof draw === 'function') draw();
    });
  }
  refreshFeature();
  try { if (lsGet(KEY) === '1' && featureOn()) cb.checked = true; } catch (e) { /* storage blocked */ }
  window.showAirfieldCeiling = !!cb.checked;
  legend();
  if (cb.checked) enable();
}());

// The surface weather layer lives in app/surface-wx.js; this is its switch and its field
// picker. One batched fetch on switch-on; the shared slider re-samples what was fetched.
(function surfaceWxControl() {
  const cb = document.getElementById('surface-wx-cb');
  if (!cb) return;
  const statusEl = document.getElementById('surface-wx-status');
  const timeSlider = document.getElementById('surface-wx-time');
  const fieldsEl = document.getElementById('surface-wx-controls');
  const legendEl = document.getElementById('surface-wx-legend');
  const KEY = 'navaid.surfaceWx';
  const sw = () => (window.NavAid && window.NavAid.surfaceWx) || null;
  const featureOn = () => typeof tune !== 'function' || tune('featureSurfaceWx') !== false;
  // The open inspector rebuilt for its Surface rows, scrolled where it was. `onlyIfShown`: only
  // when it is showing them now (the hour moved, the layer went off, new data) -- not every panel.
  function refreshSurfaceWxRows(onlyIfShown) {
    if (typeof refreshInspectorIfVisible !== 'function') return;
    if (onlyIfShown && !document.querySelector('#inspector:not(.hidden) .swx-row')) return;
    const body = document.getElementById('insp-body');
    const top = body ? body.scrollTop : 0;
    refreshInspectorIfVisible();
    if (body) body.scrollTop = top;
  }
  window.refreshSurfaceWxRows = refreshSurfaceWxRows;
  // The point styles, and what the legend says for each (the isobars add their own line).
  const NAMES = {
    station: ['swxPtsStation', 'Station plot: temperature / dew point'],
    spread: ['swxFieldSpread', 'Dew point spread'],
    base: ['swxFieldBase', 'Cloud base (estimate)'],
    none: ['swxPtsNone', 'No points'],
  };
  const LEGEND = {
    station: ['swxLegendStation', 'Temperature above, dew point below (°C); the dot red when they are 2 °C apart or less, amber at 4 °C'],
    spread: ['swxLegendSpread', 'Red: spread 2 °C or less, fog and low cloud likely · amber: 4 °C or less'],
    base: ['swxLegendBase', 'Red: 1,000 ft or lower · amber: 2,000 ft or lower · (T − Td) × 400 ft, an estimate'],
    none: null,
  };
  function say(msg, loading) {
    if (!statusEl) return;
    statusEl.classList.toggle('windfield-loading', !!loading);
    statusEl.style.display = msg ? '' : 'none';
    statusEl.textContent = msg || '';
  }
  // On the map itself, what it shows and for when: the field, the hour, the unit.
  let chip = null;
  function updateChip() {
    const a = sw();
    const text = a && cb.checked ? a.caption() : '';
    if (!text) { if (chip) { chip.remove(); chip = null; } return; }
    if (!chip) {
      chip = document.createElement('div');
      chip.id = 'surface-wx-chip';
      chip.className = 'swx-chip';
      chip.setAttribute('role', 'status');
      const host = (typeof map !== 'undefined' && map.getContainer) ? map.getContainer() : document.body;
      host.appendChild(chip);
    }
    chip.textContent = text;
  }
  function legend() {
    const a = sw();
    const pts = a ? a.points() : 'station';
    if (legendEl) {
      legendEl.hidden = !cb.checked;
      const lines = [];
      if (LEGEND[pts]) lines.push(S[LEGEND[pts][0]] || LEGEND[pts][1]);
      // The spacing in use (finer on a flat day), in the pilot's pressure unit.
      if (a && a.isobars()) {
        const st = a.isobarStep() || (typeof pressureUnit === 'function' && pressureUnit() === 'inHg' ? '0.05\u2033' : '2 hPa');
        lines.push(typeof S.swxLegendIsobars === 'function' ? S.swxLegendIsobars(st) : 'Isobars every ' + st + ' · H high, L low');
      }
      legendEl.textContent = cb.checked ? lines.join(' · ') : '';
    }
    if (fieldsEl) fieldsEl.hidden = !cb.checked;
    updateChip();
  }
  // The picker: a point style (radio) and the isobars (their own switch), so a station plot can
  // sit on the pressure pattern the way a surface chart shows them.
  function buildFields() {
    if (!fieldsEl) return;
    const a = sw();
    const cur = a ? a.points() : 'station';
    fieldsEl.textContent = '';
    const changed = () => { legend(); if (typeof draw === 'function') draw(); };
    for (const f of Object.keys(NAMES)) {
      const l = document.createElement('label');
      l.className = 'navtoggle swx-field';
      const r = document.createElement('input');
      r.type = 'radio'; r.name = 'surface-wx-points'; r.value = f; r.checked = f === cur;
      r.addEventListener('change', () => {
        // Looked up now, not when the picker was built: ui.js runs before surface-wx.js loads.
        const m = sw();
        if (!r.checked || !m) return;
        m.setPoints(f);
        changed();
      });
      const s2 = document.createElement('span');
      s2.textContent = S[NAMES[f][0]] || NAMES[f][1];
      l.append(r, ' ', s2);
      fieldsEl.appendChild(l);
    }
    const il = document.createElement('label');
    il.className = 'navtoggle swx-field swx-isobars';
    const ic = document.createElement('input');
    ic.type = 'checkbox'; ic.id = 'surface-wx-isobars'; ic.checked = !!(a && a.isobars());
    ic.addEventListener('change', () => { const m = sw(); if (!m) return; m.setIsobars(ic.checked); changed(); });
    const is = document.createElement('span');
    is.textContent = S.swxIsobars || 'Isobars (sea-level pressure)';
    il.append(ic, ' ', is);
    fieldsEl.appendChild(il);
  }
  function refreshFeature() {
    const on = featureOn();
    const row = cb.closest('label');
    if (row) row.hidden = !on;
    if (!on) {
      window.showSurfaceWx = false; cb.checked = false; say('');
      if (sw()) sw().clear();
      legend();
      if (typeof draw === 'function') draw();
    }
  }
  NavAid.refreshSurfaceWxFeature = refreshFeature;
  let busy = false, gen = 0;
  async function enable() {
    const a = sw();
    if (!a) { say(S.swxErr || 'Surface weather unavailable'); cb.checked = false; window.showSurfaceWx = false; legend(); return; }
    busy = true;
    const mine = ++gen;
    say(S.swxLoading || 'Loading surface weather…', true);
    let ok = false;
    try { ok = await a.enable(); } catch (e) { ok = false; }
    busy = false;
    // Off and on again while this was out: the switch-on skipped its own enable (busy), so
    // returning here left the switch on with no draw, no legend refresh -- and nothing at all,
    // with no error, if this fetch failed. Run once more for the current switch-on.
    if (mine !== gen) { if (cb.checked) enable(); return; }
    if (!cb.checked) return;                        // switched off meanwhile
    say(ok ? '' : (S.swxErr || 'Surface weather unavailable'));
    if (!ok) { cb.checked = false; window.showSurfaceWx = false; }
    legend();
    // An inspector opened while the data was on its way gets its Surface rows now.
    refreshSurfaceWxRows(false);
  }
  cb.onchange = () => {
    gen++;
    window.showSurfaceWx = cb.checked;
    try { localStorage.setItem(KEY, cb.checked ? '1' : '0'); } catch (e) { /* storage blocked */ }
    if (cb.checked) { if (!busy) enable(); } else say('');
    legend();
    if (typeof draw === 'function') draw();
    if (!cb.checked) refreshSurfaceWxRows(true);
  };
  // Driven by the shared look-ahead: re-sample what was fetched, say the new hour, redraw.
  if (timeSlider) {
    timeSlider.addEventListener('input', () => {
      if (!window.showSurfaceWx) return;
      legend();
      if (typeof draw === 'function') draw();
      // The inspector's Surface / Cloud base rows name the same hour as the map.
      refreshSurfaceWxRows(true);
    });
  }
  // The layer's own file (app/surface-wx.js) loads after this one: the picker, the restored
  // switch and its first fetch wait for it. Restored before it was there, the switch found no
  // layer, turned itself off and left the map believing it was on (reported via screenshots).
  const start = () => {
    buildFields();
    refreshFeature();
    // The pressure unit is a setting of its own: the isobars, the chip and the legend follow it.
    const unitSel = document.getElementById('pressure-unit');
    // Next tick: the setting's own handler stores the new unit first.
    if (unitSel) unitSel.addEventListener('change', () => setTimeout(() => {
      if (!window.showSurfaceWx) return;
      legend();
      if (typeof draw === 'function') draw();
      refreshSurfaceWxRows(true);
    }, 0));
    try { if (lsGet(KEY) === '1' && featureOn()) cb.checked = true; } catch (e) { /* storage blocked */ }
    window.showSurfaceWx = !!cb.checked;
    legend();
    if (cb.checked) enable();
  };
  if (sw() || document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}());

// --- Unified look-ahead time slider (drives NOTAM + wind-depart + windfield + airfield wind) ---
(function () {
  const master = document.getElementById('lookahead-time');
  const masterVal = document.getElementById('lookahead-time-val');
  const fixed = ['notam-time', 'wind-depart', 'windfield-time', 'airfield-wind-time', 'surface-wx-time', 'airfield-ceiling-time'].map(id => document.getElementById(id));
  // The density-altitude slider is built fresh inside each airfield inspector and destroyed
  // with it, so it cannot be looked up once at boot like the others. Collected at each sync
  // instead: a mirror that exists right now is a mirror that gets the value, and one that
  // has been closed simply is not there.
  // Not a hidden panel's: the inspector can be closed by adding a class without its body
  // being rebuilt, and a slider nobody can see is not a face of this clock.
  const daMirrors = () => Array.from(document.querySelectorAll('#inspector:not(.hidden) input.da-time'));
  const targets = () => fixed.concat(daMirrors());
  // Cascade the master value to the mirror sliders + the readout. Does NOT touch the target
  // instant, so the tick below can call it to move the slider without re-anchoring "now".
  function sync() {
    const h = master ? (parseInt(master.value, 10) || 0) : 0;
    if (masterVal) masterVal.textContent = notamTimeLabel(h);
    for (const t of targets()) {
      if (!t) continue;
      t.value = String(Math.min(h, parseInt(t.max, 10) || 24));
      t.dispatchEvent(new Event('input'));
    }
    // The map clock is a second face on this same slider, and the tick below moves the
    // slider without anyone touching it. An 'input' event would be a lie -- nobody typed --
    // and firing one here would re-enter onUserInput and re-anchor the target instant, which
    // this mechanism must never do. Followers get their own event instead.
    if (master) master.dispatchEvent(new CustomEvent('navaid:lookahead'));
  }
  // A forward look-ahead points at a fixed absolute instant (top of the target hour). The
  // pilot picking "+3h" means "the situation at 15:00Z", not "always three hours out" -- so
  // as the clock advances we walk the slider back toward live (+3h -> +2h -> ... -> now) and
  // snap it to live once now catches up, the hazard layers dropping what has since expired.
  function onUserInput() {
    const h = master ? (parseInt(master.value, 10) || 0) : 0;
    window.lookaheadTarget = h ? (topOfHour(Date.now()) + h * 3600e3) : null;
    sync();
  }
  // Close the gap as time goes by. Anchored to top-of-hour on both sides, so the remaining
  // hours step down cleanly with no rounding drift. Only ever decreases; never re-anchors.
  // The hour these readouts NAME moves even when the slider does not. At live there is no
  // walk-back left to do, but "now" is a different hour than it was an hour ago -- so a chart
  // left open across the top of the hour went on naming, and filtering at, the hour it was
  // opened in until the page was reloaded. Reported as: the time sliders in Extra layers do
  // not progress over time, you have to refresh.
  let anchoredHour = topOfHour(Date.now());
  function lookaheadTick() {
    if (!master) return;
    const now = topOfHour(Date.now());
    const rolled = now !== anchoredHour;
    anchoredHour = now;
    if (window.lookaheadTarget == null) {
      if (rolled) sync();          // live, and the hour turned over: re-read the clock
      return;
    }
    const remainingH = Math.max(0, Math.round((window.lookaheadTarget - now) / 3600e3));
    if (remainingH === (parseInt(master.value, 10) || 0)) {
      if (rolled) sync();
      return;
    }
    master.value = String(remainingH);
    if (remainingH === 0) window.lookaheadTarget = null;   // reached live
    sync();
  }
  window.lookaheadTick = lookaheadTick;   // exposed so tests can advance it deterministically
  if (master) {
    master.oninput = onUserInput;
    onUserInput();
    setInterval(lookaheadTick, 60000);
  }
})();

// --- SIGMET chart button (modal list, no map overlay) ---------------
const sigmetBtn = document.getElementById('sigmet-btn');
function refreshSigmetBtn() {
  // Dim, never hide: the SIGMET button stays in Charts and greys out when none is in force at
  // any time in the look-ahead.
  if (sigmetBtn) {
    sigmetBtn.hidden = false;
    setButtonWhy(sigmetBtn, (typeof sigmetsInLookahead === 'function' && sigmetsInLookahead().length > 0)
      ? null : (S.whyNoSigmet || 'No SIGMET in force in the next 24 hours'));
  }
  setLayerCount('sigmet-count', (typeof activeSigmets === 'function') ? activeSigmets().length : 0);
  // The Extra layers count with it, from the same feed: the re-poll called only this, so the
  // layer kept its boot-time count while Charts moved on -- (5) beside (3) (reported).
  if (typeof refreshSigmetLayerCount === 'function') refreshSigmetLayerCount();
}
if (sigmetBtn) {
  sigmetBtn.onclick = async () => {
    if (typeof loadSigmets === 'function') await loadSigmets();
    refreshSigmetBtn();
    // None in force now but some later in the look-ahead: list those rather than nothing.
    const now = (typeof activeSigmets === 'function') ? activeSigmets() : [];
    if (typeof showSigmetDecoded === 'function') showSigmetDecoded(now.length ? undefined : sigmetsInLookahead());
  };
}
// Eager load on boot so the button appears if SIGMETs are active.
if (typeof loadSigmets === 'function') {
  loadSigmets().then(() => { refreshSigmetBtn(); if (window.showSigmet) draw(); });
}

// --- Live hazard re-poll (NOTAM + SIGMET + AIRMET) --------------------------
// These three feeds were each fetched once at boot and never again, so a NOTAM,
// SIGMET or AIRMET issued or cancelled mid-session only appeared after a manual
// reload — the map markers, the decoded lists and the dim-never-hide counts all
// froze at boot. Re-fetch them on a timer (same shape as the weather-manifest
// poll) and redraw. Only a feed already loaded is refreshed: one the pilot has
// never used stays null and is fetched fresh when they first turn it on. The
// redraw respects the look-ahead slider — draw() and the counts read the scrubbed
// view time — so a future scrub still filters what is shown.
async function refreshHazardFeeds() {
  if (document.hidden) return;   // don't burn requests polling a backgrounded tab
  const jobs = [];
  if (typeof loadNotam === 'function' && typeof notams !== 'undefined' && notams !== null) {
    jobs.push(loadNotam(true).then(() => {
      if (typeof buildNotamBorderAreas === 'function') buildNotamBorderAreas();
      if (typeof buildNotamRouteLines === 'function') buildNotamRouteLines();
      if (typeof refreshNotamListBtn === 'function') refreshNotamListBtn();
    }));
  }
  if (typeof loadSigmets === 'function' && typeof sigmets !== 'undefined' && sigmets !== null) {
    jobs.push(loadSigmets(true).then(() => {
      if (typeof refreshSigmetBtn === 'function') refreshSigmetBtn();
    }));
  }
  if (typeof loadAirmets === 'function' && typeof airmets !== 'undefined' && airmets !== null) {
    jobs.push(loadAirmets(true).then(() => {
      if (typeof refreshAirmetGroup === 'function') refreshAirmetGroup();
      if (typeof refreshAirmetBtn === 'function') refreshAirmetBtn();
    }));
  }
  if (!jobs.length) return;
  try { await Promise.all(jobs); } catch (e) { /* a feed error keeps its last-good data */ }
  if (typeof draw === 'function') draw();
}
window.refreshHazardFeeds = refreshHazardFeeds;   // exposed so tests can trigger a re-poll
setInterval(refreshHazardFeeds, 10 * 60 * 1000);
// The timer skips hidden tabs, so a backgrounded app could come back showing hazards up to
// ten minutes stale with nothing saying so. Re-poll as soon as it is looked at again --
// throttled, so flicking between apps does not spam the feeds.
let _hazardVisAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const now = Date.now();
  if (now - _hazardVisAt < 60000) return;
  _hazardVisAt = now;
  refreshHazardFeeds();
});

// Back online. What failed while the connection was down stays failed until something asks
// again: chart tiles stay blank squares, and NOTAM / SIGMET / AIRMET wait for the 10-minute
// poll. When the phone says the connection is back, the tiles that failed are reloaded and the
// feeds re-polled at once, and one line says so.
// Only a tile that failed while the phone was offline counts: a tile that is simply not there
// (open sea, the edge of a chart) fails online too, and reloading its whole layer on every
// reconnect would flash the chart for nothing.
function noteTileErrors(layer) {
  if (!(layer instanceof L.GridLayer) || layer._navaidErrWatch) return;
  layer._navaidErrWatch = true;
  layer.on('tileerror', () => { if (navigator.onLine === false) layer._navaidTileErr = true; });
}
map.eachLayer(noteTileErrors);
map.on('layeradd', e => noteTileErrors(e.layer));
// A phone's link flaps -- a second without signal in a turn, then back. The feeds are re-polled
// on every return (that is cheap), but the message is kept for a real outage or a chart that
// actually had to reload, so it does not pop up every few minutes in flight.
let offlineSince = 0;
window.addEventListener('offline', () => { if (!offlineSince) offlineSince = Date.now(); });
function refreshAfterReconnect() {
  let tiles = 0;
  map.eachLayer(l => {
    if (l._navaidTileErr && typeof l.redraw === 'function') { l._navaidTileErr = false; l.redraw(); tiles++; }
  });
  refreshHazardFeeds();
  const longGone = offlineSince && Date.now() - offlineSince >= 15000;
  offlineSince = 0;
  if ((tiles || longGone) && typeof showToast === 'function') showToast(S.backOnline || 'Back online: map, NOTAMs and weather updated');
  return tiles;
}
window.refreshAfterReconnect = refreshAfterReconnect;   // tests
window.addEventListener('online', refreshAfterReconnect);

// --- NOTAM overlay + list (FAA NOTAM API, Israel FIR LLLL) ----------
// Whether the overlay is on is remembered PER CHART: the NOTAM feed is FIR-wide
// (one LLLL source, no per-chart split available in it), but what you want on
// screen is not. CVFR cross-country wants the airspace NOTAMs up; an LSA or
// helicopter chart is usually flown with them off, and one shared flag meant
// switching charts carried the other chart's choice over. Keyed off
// layerDataPrefix() so it follows the same cvfr/lsa/heli split as the waypoint,
// comm-change and leg-altitude datasets — including the "Nav waypoints from"
// override, so a chart-less base map follows whatever data it is showing.
const NOTAM_KEY = 'navaid.showNotam';
function notamPrefKey() {
  const pfx = (typeof layerDataPrefix === 'function') ? layerDataPrefix() : 'cvfr';
  return NOTAM_KEY + '.' + pfx;
}
// A chart the pilot has never set INHERITS the choice they last made elsewhere,
// rather than defaulting to off. Defaulting to off made NOTAMs vanish on the first
// switch to another chart — including the ultralight-bubble NOTAMs, which matter
// most on the LSA chart they disappeared from. Charts only diverge once the pilot
// actually toggles one. A pre-split preference is adopted the same way, with the
// legacy key left for the other charts (as navLangPosRead does for positions).
const NOTAM_LAST_KEY = NOTAM_KEY + '.last';
function notamPrefRead() {
  try {
    const scoped = lsGet(notamPrefKey());
    if (scoped !== null) return scoped === '1';
    const inherited = lsGet(NOTAM_KEY) !== null
      ? lsGet(NOTAM_KEY)
      : lsGet(NOTAM_LAST_KEY);
    if (inherited === null) return null;
    localStorage.setItem(notamPrefKey(), inherited);
    return inherited === '1';
  } catch (e) { return null; }   // storage unavailable
}
function notamPrefWrite(on) {
  try {
    localStorage.setItem(notamPrefKey(), on ? '1' : '0');
    // What an untouched chart inherits next.
    localStorage.setItem(NOTAM_LAST_KEY, on ? '1' : '0');
  } catch (e) { /* storage unavailable */ }
}
{
  const pref = notamPrefRead();
  if (pref !== null) window.showNotam = pref;
}
const notamCb = document.getElementById('notam-cb');
// The five things that can say "not this plan, not at this time", asked together and against
// the clock. Each of them already knew its own half; none of them looked at the plan, and none
// of them looked at when. See routecheck.js.
// The aircraft panel (index.html #ac-panel), in the flight plan's Aircraft row. The aircraft is
// keyed by its call sign (the code the flight plan form files, after 4X-); its type is one of its
// properties, selected for it. Until a call sign is given it is the unnamed aircraft, with a type
// all the same. One aircraft (`aircraft`, navaid.aircraft): the plan's
// Gal/hour and Taxi boxes are its fuel figures, the Custom figures popover the rest. The filing
// form shows its call sign and type read-only (io.js).
const AC_PROFILE_OPT = 'profile:';
const AC_NEW_OPT = '__new';
const AC_OTHER_OPT = '__other';
// Found through the panel itself, not the document: the flight plan builds its box before it is on
// the page, and the panel is refreshed while it sits in that box.
const AC_PANEL = document.getElementById('ac-panel');
const acRoot = () => (AC_PANEL && AC_PANEL.parentNode ? AC_PANEL.getRootNode() : document);
const acEl = id => (AC_PANEL && AC_PANEL.querySelector('#' + id)) || acRoot().querySelector('#' + id);
const acLabel = p => '4X-' + p.name + (p.type ? ' (' + p.type + ')' : '');
// What the filing form files: kept with the form's own fields (io.js FPL_PROFILE_PREFIX).
function saveFilingAircraft() {
  try {
    if (aircraft && aircraft.type) localStorage.setItem(FPL_PROFILE_PREFIX + 'type', aircraft.type);
    const p = typeof activeAircraftProfile === 'function' ? activeAircraftProfile() : null;
    if (p) localStorage.setItem(FPL_PROFILE_PREFIX + 'reg', p.name);
  } catch (e) { /* storage off */ }
}
function refreshSettingsAircraft() {
  // Read only: an empty flight-plan box leaves `aircraft` null on purpose (fuel shows '--'),
  // and loading the stored profile here would quietly undo that.
  let a = aircraft;
  if (!a) { try { a = JSON.parse(localStorage.getItem('navaid.aircraft') || 'null'); } catch (e) { a = null; } }
  if (!a || !(Number(a.gph) > 0)) a = { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') };
  const prof = typeof activeAircraftProfile === 'function' ? activeAircraftProfile() : null;
  const types = Object.keys(window.AIRCRAFT_TYPES || {});
  const listed = !!(a.type && window.AIRCRAFT_TYPES[a.type]);
  const add = (parent, value, text) => {
    const o = document.createElement('option');
    o.value = value; o.textContent = text;
    parent.appendChild(o);
  };
  // The aircraft, by call sign: the unnamed one first while it is in use, then the pilot's own.
  const typeSel = acEl('ac-type');
  if (typeSel) {
    typeSel.replaceChildren();
    if (!prof) add(typeSel, '', (S.acNoCallSign || 'No call sign') + ' (' + (a.type || '\u2014') + ')');
    for (const p of aircraftProfiles) add(typeSel, AC_PROFILE_OPT + p.id, acLabel(p));
    add(typeSel, AC_NEW_OPT, S.acNewProfile || 'New aircraft\u2026');
    typeSel.value = prof ? AC_PROFILE_OPT + prof.id : '';
  }
  const cs = acEl('ac-callsign');
  if (cs && document.activeElement !== cs) cs.value = prof ? prof.name : '';
  if (NavAid.aircraftRegister) NavAid.aircraftRegister.showLine(prof ? prof.name : '');
  const model = acEl('ac-model');
  const icao = acEl('ac-icao');
  if (model) {
    model.replaceChildren();
    for (const code of types) add(model, code, code);
    add(model, AC_OTHER_OPT, S.fplTypeOther || 'Other…');
    const other = !!(a.type && !listed);
    model.value = listed ? a.type : (other ? AC_OTHER_OPT : (types[0] || ''));
    if (icao) {
      icao.hidden = !other;
      if (document.activeElement !== icao) icao.value = other ? a.type : '';
    }
  }
  for (const [id, f] of [['ac-usable', 'usableGal'], ['ac-climb-kt', 'climbKt'], ['ac-descent', 'descentFpm']]) {
    const el = acEl(id);
    if (el && document.activeElement !== el) el.value = Number(a[f]) > 0 ? a[f] : '';
  }
  // Reserve: a set value is shown; left unset, the global default shows as the placeholder so the
  // figure the fuel check actually uses is never a mystery (0 is a real choice and is kept).
  const reserveEl = acEl('ac-reserve');
  if (reserveEl && document.activeElement !== reserveEl) {
    reserveEl.value = Number.isFinite(Number(a.reserveMin)) && a.reserveMin !== '' && a.reserveMin != null ? a.reserveMin : '';
    const def = typeof tune === 'function' ? tune('defaultReserveMin') : 45;
    reserveEl.placeholder = String(def);
  }
  // The climb rate: the one the profile is drawn with (window.profileVS), the aircraft's otherwise.
  const climb = acEl('ac-climb-fpm');
  if (climb && document.activeElement !== climb) {
    const v = window.profileVS > 0 ? window.profileVS : Number(a.climbFpm);
    climb.value = v > 0 ? String(v) : '';
  }
  // A dot on each figure changed from the type's, saying what the type gives; Restore when any is.
  let any = false;
  for (const lab of acRoot().querySelectorAll('.ac-field[data-field]')) {
    const f = lab.dataset.field;
    const d = typeof aircraftTypeDefault === 'function' ? aircraftTypeDefault(f) : null;
    const cur = f === 'climbFpm' ? (window.profileVS > 0 ? window.profileVS : a.climbFpm) : a[f];
    const changed = d !== null && Number(cur) !== d;
    lab.classList.toggle('ac-overridden', changed);
    lab.dataset.typeValue = changed ? String(d) : '';
    if (lab.dataset.baseTitle === undefined) lab.dataset.baseTitle = lab.title || '';
    lab.title = changed && typeof S.aircraftChangedFrom === 'function'
      ? lab.dataset.baseTitle + ' — ' + S.aircraftChangedFrom(d) : lab.dataset.baseTitle;
    if (changed) any = true;
  }
  // The Settings window's fuel boxes (wireAircraftSettings), while it is open.
  for (const [id, f] of [['acs-gph', 'gph'], ['acs-taxi', 'taxiGal']]) {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = Number(a[f]) >= 0 ? a[f] : '';
  }
  const restore = acEl('ac-restore');
  if (restore) {
    // Dimmed, never hidden: a type typed under Other has no figures of its own to restore.
    restore.textContent = typeof S.tbAircraftRestore === 'function' ? S.tbAircraftRestore(listed ? a.type : (a.type || '\u2014')) : 'Restore figures';
    if (typeof setButtonWhy === 'function') setButtonWhy(restore, !listed ? (S.whyAircraftNoTypeFigures || 'This type has no listed figures to restore')
      : any ? null : (S.whyAircraftAsType || 'Every figure is the type’s already'));
  }
  const del = acEl('ac-profile-delete');
  if (del && typeof setButtonWhy === 'function') setButtonWhy(del, prof ? null : (S.whyAcNoProfile || 'Choose one of your own aircraft first'));
}
window.refreshSettingsAircraft = refreshSettingsAircraft;
(function wireAircraftPanel() {
  const typeSel = acEl('ac-type');
  if (!typeSel) return;
  // An aircraft set by hand before there were profiles (the type "Other...", with the form
  // filing some other ICAO type) becomes one of the pilot's own aircraft: its call sign from the
  // form (or the type, without one), that type selected for it. Only that old state: it stored
  // NO type (''). Today's Other box stores the code itself, and matching on "not a listed type"
  // named an unnamed aircraft typed C182 as 4X-C182 at the next reload (review).
  try {
    const filed = aircraftIcao(localStorage.getItem(FPL_PROFILE_PREFIX + 'type'));
    const reg = aircraftCallSign(localStorage.getItem(FPL_PROFILE_PREFIX + 'reg'));
    if (aircraft && !aircraft.profile && !aircraft.type && filed.length >= 2 && !window.AIRCRAFT_TYPES[filed]) {
      createAircraftProfile(reg || filed, filed);
    }
  } catch (e) { /* storage off */ }
  // The plan's own boxes and its profile strip follow whatever changed here.
  const pushToPlan = () => {
    const fpG = document.getElementById('aircraft-gph');
    const fpT = document.getElementById('aircraft-taxi');
    if (fpG && fpT && aircraft) { fpG.value = aircraft.gph; fpT.value = aircraft.taxiGal; fpG.dispatchEvent(new Event('input')); }
    // The strip is drawn at the aircraft's climb rate: redraw it with the new one.
    if (typeof refreshFlightPlan === 'function' && refreshFlightPlan) refreshFlightPlan();
    saveFilingAircraft();
    refreshSettingsAircraft();
    draw();
  };
  function applyAircraftType(code) {
    setAircraftType(code);
    pushToPlan();
  }
  window.applyAircraftType = applyAircraftType;
  // New aircraft: its call sign is asked; the type is then selected for it in Custom figures,
  // starting from the type in use.
  async function newAircraft() {
    const name = typeof askText === 'function'
      ? await askText(S.acNewProfileTitle || 'New aircraft', S.acNewProfileName || 'Call sign (after 4X-)', '', S.acCreate || 'Create',
        el => { latinCallSignInput(el); el.dir = 'ltr'; })
      : null;
    const cs = aircraftCallSign(name);
    if (!cs) { refreshSettingsAircraft(); return; }        // cancelled: the picker shows what is in use
    const before = aircraftProfiles.length;
    const made = createAircraftProfile(cs, aircraft && aircraft.type);
    // A new one takes the type the register gives, where that is certain; the pilot can change it.
    const known = NavAid.aircraftRegister && aircraftProfiles.length > before ? await NavAid.aircraftRegister.findSoon(cs) : null;
    if (known && known.icao && made && activeAircraftProfile() === made) setAircraftProfileType(known.icao);
    pushToPlan();
    const fig = acEl('ac-custom');
    if (fig) fig.open = true;                                 // where its type is selected
    if (typeof showToast === 'function') showToast(typeof S.acProfileSaved === 'function' ? S.acProfileSaved('4X-' + cs) : cs);
  }
  typeSel.addEventListener('change', () => {
    const v = typeSel.value;
    if (v === AC_NEW_OPT) { newAircraft(); return; }
    if (v.startsWith(AC_PROFILE_OPT)) {
      selectAircraftProfile(v.slice(AC_PROFILE_OPT.length));
      pushToPlan();
      return;
    }
  });
  // The call sign is the aircraft's key: given to the unnamed aircraft it makes it one of the
  // pilot's own (with its type and figures); changed on one of them it renames it.
  const cs = acEl('ac-callsign');
  latinCallSignInput(cs);
  if (cs) cs.addEventListener('change', () => {
    const p = activeAircraftProfile();
    const v = aircraftCallSign(cs.value);
    if (p) { if (renameAircraftProfile(p.id, v)) saveFilingAircraft(); }
    else if (v) {
      createAircraftProfile(v, aircraft && aircraft.type);
      pushToPlan();
      if (typeof showToast === 'function') showToast(typeof S.acProfileSaved === 'function' ? S.acProfileSaved('4X-' + v) : v);
      return;
    }
    refreshSettingsAircraft();
  });
  // The aircraft's type, selected for it: a listed one brings its figures; Other files any code.
  const model = acEl('ac-model');
  const icao = acEl('ac-icao');
  if (model) model.addEventListener('change', () => {
    if (model.value === AC_OTHER_OPT) {
      if (icao) { icao.hidden = false; icao.focus(); }
      return;
    }
    if (activeAircraftProfile()) { if (setAircraftProfileType(model.value)) pushToPlan(); }
    else applyAircraftType(model.value);
  });
  if (icao) icao.addEventListener('input', () => {
    const v = aircraftIcao(icao.value);
    if (icao.value !== v) icao.value = v;
    if (v.length < 2) return;
    if (activeAircraftProfile()) setAircraftProfileType(v);
    else { aircraft = Object.assign({}, aircraft, { type: v }); delete aircraft.profile; saveAircraft(); }
    saveFilingAircraft();
  });
  const del = acEl('ac-profile-delete');
  if (del) del.addEventListener('click', async () => {
    const p = activeAircraftProfile();
    if (!p) return;
    const label = '4X-' + p.name;
    const text = typeof S.acDeleteConfirm === 'function' ? S.acDeleteConfirm(label) : 'Delete ' + label + '?';
    const ok = typeof appConfirm === 'function' ? await appConfirm(text, S.acDelete || 'Delete') : false;
    if (!ok) return;
    deleteAircraftProfile(p.id);
    pushToPlan();
    if (typeof showToast === 'function') showToast(typeof S.acProfileDeleted === 'function' ? S.acProfileDeleted(label) : label);
  });
  const restore = acEl('ac-restore');
  if (restore) restore.addEventListener('click', () => { restoreAircraftDefaults(); pushToPlan(); });
  for (const [id, f] of [['ac-usable', 'usableGal'], ['ac-climb-kt', 'climbKt'], ['ac-descent', 'descentFpm']]) {
    const el = acEl(id);
    if (!el) continue;
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      if (!(v > 0)) return;
      aircraft = Object.assign({}, aircraft || { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') }, { [f]: v });
      if (typeof saveAircraft === 'function') saveAircraft();
      refreshSettingsAircraft();
      draw();
    });
  }
  // Reserve minutes: unlike the figures above, 0 is a valid choice and an empty box means
  // "use the default", so it is stored or cleared explicitly rather than ignored when not > 0.
  const reserveEl = acEl('ac-reserve');
  if (reserveEl) reserveEl.addEventListener('input', () => {
    const raw = reserveEl.value.trim();
    const base = aircraft || { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') };
    if (raw === '') { aircraft = Object.assign({}, base); delete aircraft.reserveMin; }
    else {
      const v = parseInt(raw, 10);
      if (!(v >= 0)) return;
      aircraft = Object.assign({}, base, { reserveMin: Math.min(120, v) });
    }
    if (typeof saveAircraft === 'function') saveAircraft();
    refreshSettingsAircraft();
    draw();
  });
  // Climb rate: the aircraft's figure and the rate the profile and the map's TOC are drawn with.
  const climb = acEl('ac-climb-fpm');
  if (climb) climb.addEventListener('input', () => {
    const v = parseInt(climb.value, 10);
    if (!(v > 0)) return;
    window.profileVS = v;
    try { localStorage.setItem('navaid.profileVS', String(v)); } catch (e) { /* storage off */ }
    aircraft = Object.assign({}, aircraft || { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') }, { climbFpm: v });
    if (typeof saveAircraft === 'function') saveAircraft();
    refreshSettingsAircraft();
    draw();                                                   // the map's TOC moves with the climb
    if (typeof refreshFlightPlan === 'function' && refreshFlightPlan) refreshFlightPlan();   // and the strip
  });
  // The popover closes as the plan's other popovers do: its X, Escape, a tap outside. On window,
  // capturing, so Escape closes the popover and not the plan behind it. Each acts only while open.
  const fig = acEl('ac-custom');
  const figClose = acEl('ac-custom-close');
  const closeFig = () => {
    if (!fig || !fig.open) return;
    fig.open = false;
    try { fig.querySelector('summary').focus(); } catch (e) { /* not focusable */ }
  };
  if (figClose) figClose.addEventListener('click', closeFig);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fig && fig.open && fig.isConnected && fig.closest('.fp-aircraft')) {
      e.stopImmediatePropagation(); e.preventDefault(); closeFig();
    }
  }, true);
  document.addEventListener('pointerdown', (e) => {
    // The app's own dialogs (New aircraft, Delete) are not "outside": the popover waits for them.
    if (fig && fig.open && !fig.contains(e.target) && !(e.target.closest && e.target.closest('.modal-back:not(.flight-plan)'))) fig.open = false;
  }, true);
  refreshSettingsAircraft();
})();

// Settings -> Route -> Aircraft: the aircraft panel in a window of its own, so the pilot's aircraft
// can be set up and seen without a route (asked: "the planes can only be defined or seen if there
// is a route"). The panel is the flight plan's own, moved in while the window is open and put back
// where it was; its figures popover is the window's body. The two fuel figures the plan shows as
// its Gal/hour and Taxi boxes are here too, so the whole aircraft is set in one place.
(function wireAircraftSettings() {
  const btn = document.getElementById('aircraft-settings');
  if (!btn || !AC_PANEL) return;
  const fuelRow = (id, label, title, min, max, step) => {
    const lab = document.createElement('label');
    lab.className = 'ac-field';
    lab.title = title || '';
    const sp = document.createElement('span');
    sp.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'number'; inp.id = id; inp.min = min; inp.max = max; inp.step = step;
    inp.inputMode = 'decimal';
    lab.append(sp, inp);
    return lab;
  };
  btn.addEventListener('click', () => {
    if (typeof createDraggableModal !== 'function' || document.querySelector('.ac-settings-modal')) return;
    // With no flight plan open nothing has loaded the aircraft in use yet: the stored one.
    const planOpen = typeof fpOpen !== 'undefined' && fpOpen;
    if (!aircraft && !planOpen && typeof loadAircraft === 'function') loadAircraft();
    const from = AC_PANEL.parentNode;
    const next = AC_PANEL.nextSibling;
    const fig = acEl('ac-custom');
    const wasOpen = !!(fig && fig.open);
    const m = createDraggableModal(S.tbAircraft || 'Aircraft', 'modal ac-settings-modal', () => {
      for (const id of ['acs-gph', 'acs-taxi']) { const el = document.getElementById(id); if (el) el.closest('label').remove(); }
      if (fig) fig.open = wasOpen;
      // Back where it was -- or home, if that was a flight plan that has closed meanwhile.
      const home = document.getElementById('ac-panel-home');
      if (from && from.isConnected) from.insertBefore(AC_PANEL, next && next.parentNode === from ? next : null);
      else if (home) home.appendChild(AC_PANEL);
      if (typeof refreshSettingsAircraft === 'function') refreshSettingsAircraft();
    });
    const body = document.createElement('div');
    body.className = 'ac-settings-body';
    body.appendChild(AC_PANEL);
    m.box.appendChild(body);
    // Fuel burn and the taxi allowance: the aircraft's, as the plan's boxes set them. In the
    // figures' own grid, after the fuel it carries, and taken out again when the window closes.
    const gphRow = fuelRow('acs-gph', S.tbGph, S.tbGphTitle, 1, 50, 0.5);
    const taxiRow = fuelRow('acs-taxi', S.tbTaxiGal, S.tbTaxiGalTitle, 0, 20, 0.1);
    gphRow.dataset.field = 'gph';
    taxiRow.dataset.field = 'taxiGal';
    const grid = AC_PANEL.querySelector('.ac-custom-grid');
    const usable = AC_PANEL.querySelector('.ac-field[data-field="usableGal"]');
    if (grid) grid.insertBefore(taxiRow, usable ? usable.nextSibling : null);
    if (grid) grid.insertBefore(gphRow, taxiRow);
    if (fig) fig.open = true;
    for (const [id, f] of [['acs-gph', 'gph'], ['acs-taxi', 'taxiGal']]) {
      const el = body.querySelector('#' + id);
      el.addEventListener('input', () => {
        const v = parseFloat(el.value);
        if (!(f === 'taxiGal' ? v >= 0 : v > 0)) return;
        aircraft = Object.assign({}, aircraft || { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') }, { [f]: v });
        if (typeof saveAircraft === 'function') saveAircraft();
        // The open plan's own box follows, and its fuel figures with it.
        const fpBox = document.getElementById(f === 'gph' ? 'aircraft-gph' : 'aircraft-taxi');
        if (fpBox) { fpBox.value = v; fpBox.dispatchEvent(new Event('input')); }
        refreshSettingsAircraft();
        draw();
      });
    }
    m.show();
    refreshSettingsAircraft();                                // on the page now: its boxes filled
  });
})();

const routeCheckBtn = document.getElementById('route-check-btn');
// Dim, never hide: with the feature withdrawn by the gist the button stayed fully enabled
// and show() returned silently, so the control looked live and did nothing at all when
// pressed. Greyed out says the same thing the SIGMET button says when there is none.
function refreshRouteCheckBtn() {
  if (!routeCheckBtn) return;
  const on = typeof tune !== 'function' || tune('featureRouteCheck') !== false;
  routeCheckBtn.hidden = false;
  routeCheckBtn.disabled = !on;
}
window.refreshRouteCheckBtn = refreshRouteCheckBtn;
if (routeCheckBtn) {
  routeCheckBtn.onclick = () => {
    if (window.NavAid && NavAid.routeCheck) NavAid.routeCheck.show();
  };
  refreshRouteCheckBtn();
}
const notamListBtn = document.getElementById('notam-list-btn');
const notamControls = document.getElementById('notam-controls');
const notamTimeEl = document.getElementById('notam-time');
const notamTimeVal = document.getElementById('notam-time-val');
// NOTAM feed age. The file carries generatedAt; past notamStaleHours since then the pilot is
// warned the list may be out of date -- the feed can wedge (the IAA site's bot wall), and a
// day-old list that looks current is the false-safe this app refuses elsewhere. 0 h = never warn.
function notamAgeHours() {
  if (!notamMeta || !notamMeta.generatedAt) return null;
  const t = new Date(notamMeta.generatedAt);
  if (isNaN(t)) return null;
  return (Date.now() - t.getTime()) / 3600000;
}
function notamStale() {
  const h = typeof tune === 'function' ? tune('notamStaleHours') : 6;
  if (!(h > 0)) return false;
  const age = notamAgeHours();
  return age != null && age > h;
}
window.notamStale = notamStale;
const notamUpdatedEl = document.getElementById('notam-updated');
function refreshNotamListBtn() {
  const have = Array.isArray(notams) && notams.length;
  // The list is chart-filtered, so the BUTTON follows what this chart can show —
  // gating it on the whole feed offered an empty list. `have` stays feed-presence:
  // it also drives the toggle's disabled state, and tying that to the filtered
  // count would let the timeline slider disable (and uncheck) the overlay.
  const shownHere = (typeof activeNotams === 'function') ? activeNotams() : [];
  // Dim, never hide -- the NOTAM list button stays put and greys when there is nothing to list.
  // ...and only when nothing is in force at any time in the look-ahead: a NOTAM starting in
  // three hours is worth the list (its All view shows it) even with the slider at now.
  const ahead = (typeof notamsInLookahead === 'function') ? notamsInLookahead() : shownHere;
  const coming = comingNotams().length;   // the list shows these too
  if (notamListBtn) {
    notamListBtn.hidden = false;
    setButtonWhy(notamListBtn, (have && (shownHere.length || ahead.length || coming)) ? null
      : (S.whyNoNotam || 'No NOTAM in force in the next 24 hours'));
  }
  if (notams !== null) setLayerIdle('notam-cb', !ahead.length && !coming, S.whyNoNotam);
  setLayerCount('notam-count', shownHere.length, coming);
  setLayerCount('notam-list-count', shownHere.length, coming);
  // Gray out the NOTAM toggle when the feed has no data (source currently
  // unavailable). Data-driven: every call re-evaluates, so when a non-empty
  // feed is present the toggle is enabled again. (The feed is loaded once per
  // session, so an empty-at-boot feed clears on the next reload — the saved
  // preference is preserved below either way.) Only act once a load has
  // completed (notams !== null); a pending load leaves the toggle as-is.
  if (notamCb && notams !== null) {
    const lbl = notamCb.closest('label');
    notamCb.disabled = !have;
    // Re-check from the saved preference when the feed is present again.
    if (have && !notamCb.checked) {
      if (notamPrefRead() === true) { notamCb.checked = true; window.showNotam = true; }
    }
    if (lbl) {
      lbl.classList.toggle('navtoggle-disabled', !have);
      lbl.title = have ? (S.tbShowNotamTitle || '') : (S.notamUnavailable || 'NOTAM data is currently unavailable.');
    }
    if (!have && notamCb.checked) {        // nothing to show → turn off in-memory
      notamCb.checked = false;
      window.showNotam = false;
      // Don't persist '0' here — a transient empty feed must not wipe the user's
      // saved 'on' preference; it re-enables when NOTAMs return.
    }
  }
  // The timeline slider only makes sense with the overlay on and data present.
  if (notamControls) notamControls.hidden = !(window.showNotam && have);
  // Feed freshness, shown in the panel (not just the list modal) with the layer on or off: the
  // age of the list is part of deciding whether to show it. It used to sit inside the controls
  // that show only with the layer on, so a pilot with it off never saw it.
  if (notamUpdatedEl) {
    let txt = '';
    const stale = notamStale();
    if (notamMeta && notamMeta.generatedAt) {
      const t = new Date(notamMeta.generatedAt);
      if (!isNaN(t) && S.notamUpdated) {
        txt = S.notamUpdated((typeof notamStampUtc === 'function' ? notamStampUtc(t) : t.toISOString().slice(0, 16).replace('T', ' ') + 'Z'));
        if (stale && S.notamStaleNote) txt += ' \u2014 ' + S.notamStaleNote;
      }
    }
    notamUpdatedEl.textContent = txt;
    notamUpdatedEl.hidden = !txt;
    notamUpdatedEl.classList.toggle('notam-stale', stale && !!txt);
  }
}
// Shared time-slider clock: "HH:MMZ", prefixed with the day and month when the instant
// falls on a different UTC date than today. Used by every look-ahead slider so
// they read identically.
function fmtViewClock(d) {
  if (!d || isNaN(d)) return '';
  // Always carry the UTC date, today included. It used to appear only once a scrub
  // crossed midnight, so the readout jumped a date's width mid-drag and shoved the slider and
  // the Now button sideways (reported). A date that is always there keeps the readout one width.
  return wxHhmmZ(d);
}
// Unified look-ahead readout: base (0) shows the clock; an offset shows
// "+Nh · <clock>".
function fmtViewTime(h, clock) {
  if (!h) return clock;
  return S.notamTimeAt ? S.notamTimeAt(h, clock) : ('+' + h + 'h · ' + clock);
}
// Slider readout: 0 = clock of the current hour, otherwise "+Nh · HH:00Z".
// Rounded to the top of the hour so every look-ahead slider reads round
// clock times like the wind-field slider (whose clock is the hourly forecast
// timestamp) — these sliders step in whole hours over hourly data.
function topOfHour(ms) {
  const d = new Date(ms);
  d.setUTCMinutes(0, 0, 0);
  return d.getTime();
}
function notamTimeLabel(h) {
  return fmtViewTime(h, fmtViewClock(new Date(topOfHour(Date.now()) + h * 3600e3)));
}
function syncNotamTime() {
  const h = notamTimeEl ? (parseInt(notamTimeEl.value, 10) || 0) : 0;
  // Filter at the instant the readout NAMES. The label (and lookaheadTarget) are anchored to
  // the top of the hour, so an un-anchored Date.now() + h here drifted by up to 59 minutes:
  // at 12:40Z with +3h the panel said "15:00Z" while the hazard layers filtered at 15:40Z,
  // hiding anything that expired in between. Prefer the slider's own target when it is set.
  window.notamViewTime = h
    ? (Number.isFinite(window.lookaheadTarget) ? window.lookaheadTarget
      : topOfHour(Date.now()) + h * 3600e3)
    : null;
  if (notamTimeVal) notamTimeVal.textContent = notamTimeLabel(h);
}
if (notamTimeEl) {
  notamTimeEl.oninput = () => {
    syncNotamTime(); refreshNotamListBtn();
    // A bubble or leg panel lists the NOTAMs in force at this time: rebuild it.
    if (state.selected && (state.selected.type === 'lsaArea' || state.selected.type === 'leg') &&
        typeof showInspector === 'function') showInspector();
    // An airfield's only when one of its NOTAMs starts or ends in between: a rebuild at every
    // step would fold what the pilot opened. Scrolled where it was.
    const af = state.selected && state.selected.type === 'airfield' && airfields && airfields[state.selected.index];
    const body = document.getElementById('insp-body');
    if (af && body && body.dataset.notams !== airfieldNotamKey(af.name)) {
      const top = body.scrollTop;
      refreshInspectorIfVisible();
      body.scrollTop = top;
    }
    // AIRMET and SIGMET ride the same look-ahead: refresh their counts/controls when the slider moves.
    if (typeof refreshAirmetGroup === 'function') refreshAirmetGroup();
    if (typeof refreshSigmetBtn === 'function') refreshSigmetBtn();
    if (typeof refreshAirmetBtn === 'function') refreshAirmetBtn();
    draw();
  };
  syncNotamTime();
}
async function ensureNotams() {
  if (typeof loadNotam === 'function' && notams === null) await loadNotam();
  // Airport NOTAM markers need the airfield coords even if that layer is off.
  if (typeof loadAirfields === 'function' && typeof airfields !== 'undefined' && airfields === null) {
    try { await loadAirfields(); } catch (e) { /* */ }
  }
  // Prose "border buffer" NOTAMs (no coords) → polygons traced from the
  // national border. Build before route lines so geom is set first.
  if (typeof loadNotamBorders === 'function' && typeof notamBorders !== 'undefined' && notamBorders === null) {
    try { await loadNotamBorders(); } catch (e) { /* */ }
  }
  if (typeof buildNotamBorderAreas === 'function') buildNotamBorderAreas();
  // Route-closure NOTAMs name fixes instead of coords; resolving them to lines
  // needs the nav-waypoint / VOR databases. Load, then build the route lines.
  if (typeof loadNavWaypoints === 'function' && typeof navWP !== 'undefined' && navWP === null) {
    try { await loadNavWaypoints(); } catch (e) { /* */ }
  }
  if (typeof loadVors === 'function' && typeof vors !== 'undefined' && vors === null) {
    try { await loadVors(); } catch (e) { /* */ }
  }
  if (typeof buildNotamRouteLines === 'function') buildNotamRouteLines();
  refreshNotamListBtn();
}

// Sort the NOTAM sheet for flight planning. Map geometry that touches the
// planned route matters first, followed by the departure/destination fields,
// FIR-wide notices, and the remaining aerodromes. This changes presentation
// only: the chart filter, active/all choice, and search still decide what is
// included.
const NOTAM_ROUTE_CORRIDOR_KM = 1.852; // 1 NM around line-only NOTAM geometry
function notamSortRoute() {
  const wps = (typeof state !== 'undefined' && Array.isArray(state.waypoints))
    ? state.waypoints : [];
  return wps.filter(w => w && Number.isFinite(w.lat) && Number.isFinite(w.lng))
    .map(w => [w.lat, w.lng]);
}
function notamSortSegmentsIntersect(a, b, c, d) {
  const cross = (p, q, r) =>
    (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]);
  const on = (p, q, r) => Math.abs(cross(p, q, r)) < 1e-10 &&
    r[0] >= Math.min(p[0], q[0]) - 1e-10 && r[0] <= Math.max(p[0], q[0]) + 1e-10 &&
    r[1] >= Math.min(p[1], q[1]) - 1e-10 && r[1] <= Math.max(p[1], q[1]) + 1e-10;
  const abC = cross(a, b, c), abD = cross(a, b, d);
  const cdA = cross(c, d, a), cdB = cross(c, d, b);
  return ((abC > 0 && abD < 0) || (abC < 0 && abD > 0)) &&
      ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0)) ||
    on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}
function notamSortPointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    const crosses = (a[0] > point[0]) !== (b[0] > point[0]) &&
      point[1] < (b[1] - a[1]) * (point[0] - a[0]) / (b[0] - a[0]) + a[1];
    if (crosses) inside = !inside;
  }
  return inside;
}
function notamSortPolygonHitsRoute(polygon, route) {
  if (!Array.isArray(polygon) || polygon.length < 3 || route.length < 2) return false;
  if (route.some(point => notamSortPointInPolygon(point, polygon))) return true;
  for (let r = 1; r < route.length; r++) {
    for (let p = 0; p < polygon.length; p++) {
      if (notamSortSegmentsIntersect(route[r - 1], route[r], polygon[p],
          polygon[(p + 1) % polygon.length])) return true;
    }
  }
  return false;
}
function notamSortLineHitsRoute(line, route) {
  if (!Array.isArray(line) || line.length < 2 || route.length < 2) return false;
  for (let r = 1; r < route.length; r++) {
    for (let p = 1; p < line.length; p++) {
      if (notamSortSegmentsIntersect(route[r - 1], route[r], line[p - 1], line[p]) ||
          notamPerpKm(line[p - 1], route[r - 1], route[r]) <= NOTAM_ROUTE_CORRIDOR_KM ||
          notamPerpKm(line[p], route[r - 1], route[r]) <= NOTAM_ROUTE_CORRIDOR_KM ||
          notamPerpKm(route[r - 1], line[p - 1], line[p]) <= NOTAM_ROUTE_CORRIDOR_KM ||
          notamPerpKm(route[r], line[p - 1], line[p]) <= NOTAM_ROUTE_CORRIDOR_KM) return true;
    }
  }
  return false;
}
function notamAffectsPlannedRoute(n, route) {
  if (!n || route.length < 2) return false;
  const g = n.geom;
  if (g && g.type === 'circle' && Number.isFinite(g.lat) && Number.isFinite(g.lng)) {
    const radiusKm = Math.max(0, Number(g.radiusNm) || 0) * 1.852;
    for (let i = 1; i < route.length; i++) {
      if (notamPerpKm([g.lat, g.lng], route[i - 1], route[i]) <= radiusKm) return true;
    }
  } else if (g && g.type === 'polygon' && notamSortPolygonHitsRoute(g.coords, route)) {
    return true;
  } else if (g && g.type === 'line' && notamSortLineHitsRoute(g.coords, route)) {
    return true;
  }
  if (Array.isArray(n._routeLines) &&
      n._routeLines.some(line => notamSortLineHitsRoute(line.coords, route))) return true;
  if (typeof notamBubbleAreas === 'function' &&
      notamBubbleAreas(n).some(area => notamSortPolygonHitsRoute(area.coords, route))) return true;
  return false;
}
function notamRelevantTime(n, now) {
  const start = Date.parse(n && n.start || '');
  const end = Date.parse(n && n.end || '');
  if (Number.isFinite(start) && start > now) return start;
  if (Number.isFinite(end)) return end;
  if (Number.isFinite(start)) return start;
  return Infinity;
}
function notamAirfieldLabel(code) {
  const icao = String(code || '').trim().toUpperCase();
  if (!icao) return '';
  if (icao === 'LLLL') return icao + ' — ' + (S.notamFilterGlobal || 'Global (FIR)');
  const airfield = typeof airfieldByIcao === 'function' ? airfieldByIcao(icao) : null;
  if (!airfield) return icao;
  const preferHebrew = S.airfieldLabelField === 'he';
  const name = preferHebrew
    ? (airfield.he || airfield.en)
    : (airfield.en || airfield.he);
  return name ? icao + ' — ' + name : icao;
}
function sortNotamsForFlight(items, mode) {
  const route = notamSortRoute();
  const endpointNames = new Set();
  if (route.length >= 2) {
    const wps = state.waypoints;
    for (const wp of [wps[0], wps[wps.length - 1]]) {
      for (const value of [wp && wp.name, wp && wp.icao]) {
        const name = String(value || '').trim().toUpperCase();
        if (name) endpointNames.add(name);
      }
    }
  }
  const now = Date.now();
  const rank = n => {
    if (notamAffectsPlannedRoute(n, route)) return 0;
    const icao = String(n && n.icao || '').toUpperCase();
    if (endpointNames.has(icao)) return 1;
    if (icao === 'LLLL') return 2;
    return 3;
  };
  const idOrder = (a, b) => String(a && a.id || '').localeCompare(
    String(b && b.id || ''), undefined, { numeric: true, sensitivity: 'base' });
  const timeOrder = field => (a, b) => {
    const aTime = Date.parse(a && a[field] || '');
    const bTime = Date.parse(b && b[field] || '');
    return (Number.isFinite(aTime) ? aTime : Infinity) -
      (Number.isFinite(bTime) ? bTime : Infinity) || idOrder(a, b);
  };
  const compare = mode === 'number' ? idOrder
    : mode === 'start' ? timeOrder('start')
      : mode === 'end' ? timeOrder('end')
        : (a, b) => rank(a) - rank(b) ||
          notamRelevantTime(a, now) - notamRelevantTime(b, now) || idOrder(a, b);
  return (Array.isArray(items) ? items.slice() : []).sort(compare);
}
const NOTAM_MODAL_SIZE_KEY = 'navaid.notamModalSize';
function storedNotamModalSize() {
  try {
    const size = JSON.parse(lsGet(NOTAM_MODAL_SIZE_KEY) || 'null');
    return size && Number.isFinite(size.w) && Number.isFinite(size.h) &&
      size.w > 0 && size.h > 0 ? size : null;
  } catch (e) { return null; }
}
// Which NOTAMs this device has already been shown. The pre-flight question is not "what is
// in force" -- the list answers that -- but "what has CHANGED since I last looked", and a
// pilot re-reading forty NOTAMs to find the one new one is a pilot who stops reading them.
//
// Ids only, with the time first seen, so the store stays small and says nothing about where
// anyone flew. Device-local by the same reasoning as the rest of the map state: it records
// what THIS pilot has read, not a setting worth carrying to another phone.
const NOTAM_SEEN_KEY = 'navaid.notamSeen';
function notamSeenRead() {
  try {
    const raw = JSON.parse(localStorage.getItem(NOTAM_SEEN_KEY) || '{}');
    return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  } catch (e) { return {}; }
}
// Marked as read only when the list is CLOSED, not when it is drawn: a modal opened and
// dismissed in a second has not been read, and marking on render would clear the badges the
// pilot opened it to see.
function notamSeenMark(ids) {
  if (!ids || !ids.length) return;
  const seen = notamSeenRead();
  const now = Date.now();
  for (const id of ids) if (id && !seen[id]) seen[id] = now;
  // A NOTAM that left the feed cannot come back new, but its id would sit here for ever.
  // Anything older than the cap goes; the feed's own entries are far shorter-lived.
  const keepMs = Math.max(1, (typeof tune === 'function' ? tune('notamSeenDays') : 90)) * 86400000;
  for (const id of Object.keys(seen)) if (now - seen[id] > keepMs) delete seen[id];
  try { localStorage.setItem(NOTAM_SEEN_KEY, JSON.stringify(seen)); } catch (e) { /* full */ }
}
// First run has nothing stored, and every NOTAM in the country is not "new" -- that is not a
// diff, it is noise on the one occasion the pilot has no way to tell the difference.
function notamIsNew(n, seen, firstRun) {
  return !firstRun && !!n && !!n.id && !Object.prototype.hasOwnProperty.call(seen, n.id);
}
if (typeof window !== 'undefined') {
  window.notamSeenRead = notamSeenRead;
  window.notamSeenMark = notamSeenMark;
  window.notamIsNew = notamIsNew;
}

// Fly to an airfield and open its inspector at the frequency line a NOTAM is about, which blinks
// (that NOTAM pressed in the list or in search).
function openAirfieldInspector(af, id) {
  map.setView([af.lat, af.lng], Math.max(map.getZoom(), 12));
  state.selected = { type: 'airfield', index: airfields.indexOf(af) };
  flashFreqNotamRows(id);
  setInspFolded(false);   // folded, the line would blink out of sight
  showInspector();
  draw();
  // On a phone the frequencies are below the fold: bring them up when they are not in sight
  // above the panel's action buttons, with room for the NOTAM's own line under it.
  const body = document.getElementById('insp-body');
  const at = body && (body.querySelector('.freq-notam-flash') || body.querySelector('.freq-notam-row') || body.querySelector('.clearance-row'));
  if (!at) return;
  const b = body.getBoundingClientRect(), r = at.getBoundingClientRect();
  const bar = body.querySelector('.insp-actions');
  const room = (bar && getComputedStyle(bar).position === 'sticky' ? Math.min(b.bottom, bar.getBoundingClientRect().top) : b.bottom) - b.top;
  if (r.bottom + r.height > b.top + room) body.scrollTop += r.top - b.top - room / 3;
}
function showNotamModal(only, opts) {
  // Read once, before an open list closes and marks its own: the badges must not move while the pilot
  // reads; marking happens on close.
  const seenBefore = notamSeenRead();
  const firstRun = Object.keys(seenBefore).length === 0;
  // Behave like every other chart modal: opening closes any other open chart
  // modal (and a prior NOTAM list, since it's tagged below) + the toolbar
  // dropdowns. One chart on screen at a time.
  //
  // ...unless this list was opened FROM one of those charts, to explain something on it.
  // The Freq table's Source column opens the NOTAM behind a frequency: closing that chart
  // to show the explanation, and leaving nothing behind when the explanation is dismissed,
  // reads as "closing the NOTAM closed my table". `keepCharts` keeps the caller on screen;
  // a prior NOTAM list is still replaced, since two of those are never wanted.
  const keepCharts = !!(opts && opts.keepCharts);
  const initialFilterIcao = /^[A-Z]{4}$/.test(String(opts && opts.filterIcao || '').toUpperCase())
    ? String(opts.filterIcao).toUpperCase() : '';
  if (keepCharts) {
    for (const back of Array.from(document.querySelectorAll('.modal-back[data-chart-modal="notam-list"]'))) {
      if (typeof back._navaidClose === 'function') back._navaidClose();
      else back.remove();
    }
  } else if (typeof closeOpenChartModals === 'function') {
    closeOpenChartModals();
  }
  if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.dataset.chartModal = 'notam-list';
  const box = document.createElement('div');
  box.className = 'modal wide notam-modal';
  const close = document.createElement('button');
  close.className = 'modal-close-x'; close.type = 'button'; close.textContent = '\u2715';
  close.setAttribute('aria-label', 'Close');
  box.appendChild(close);
  // `only` = subset clicked on the map. Empty/absent → full active list.
  // Two boxes: the NOTAMs in force, then those published but not started -- one that begins in
  // twenty minutes is exactly the one worth reading (reported: an aerodrome closure starting in
  // 11 minutes "doesn't exist"). The checkbox takes the second box away; it opens on (asked).
  // Those pressed one by one (the map, the inspector, search, the Freq table) are told apart the
  // same way: one not started, shown as active, read as already in force (reported).
  const clicked = (Array.isArray(only) && only.length) ? only : null;
  let timeFrame = opts && opts.timeFrame === 'active' ? 'active' : 'all';
  let sortMode = (opts && opts.sortMode) || 'relevance';
  // From the phone widget: every chart's, as it counts them, new ones first.
  const newFirst = !!(opts && opts.newFirst);
  const displayed = new Set();
  const scopeOpts = newFirst ? { allCharts: true, now: Date.now() } : undefined;
  const startsLater = n => Date.parse(n.start || '') > notamViewNow();
  const inForce = clicked ? clicked.filter(n => !startsLater(n)) : activeNotams(scopeOpts);
  const coming = clicked ? clicked.filter(startsLater) : comingNotams(scopeOpts);
  // " (2 +1)": in force, then to come. Isolated, or a Hebrew name beside it swaps the two.
  const countText = (fits) => {
    const n = inForce.filter(fits).length, c = coming.filter(fits).length;
    return c ? ' \u2066(' + n + ' +' + c + ')\u2069' : ' (' + n + ')';
  };
  const inOrder = (feed) => {
    const sorted = sortNotamsForFlight(feed, sortMode), old = n => (notamIsNew(n, seenBefore, firstRun) ? 0 : 1);
    return newFirst && sortMode === 'relevance' ? sorted.sort((a, b) => old(a) - old(b)) : sorted;
  };
  const shownNow = () => (timeFrame === 'all' ? inForce.concat(coming) : inForce);
  let shown = shownNow();
  const h = document.createElement('h3');
  // Title scope: when the shown set is one airfield, name it; otherwise LLLL
  // (FIR-wide / mixed). Updates when the filter narrows the list.
  const updateTitle = (subset, now, ahead) => {
    const ic = Array.from(new Set(subset.map(n => String(n.icao || '').toUpperCase()).filter(Boolean)));
    const scope = ic.length === 1 ? notamAirfieldLabel(ic[0]) : 'LLLL';
    const fresh = subset.filter(n => notamIsNew(n, seenBefore, firstRun)).length;
    // Bidi: in Hebrew the title is an RTL line, and the "<total> · <new> new" tail reorders --
    // the two numbers swap, or the whole count flips, however it is wrapped. First-strong-isolate
    // each piece -- the scope, the total, the new count -- so every number keeps LTR while the
    // dash, the middot and the Hebrew "new" flow with the line. (U+2068 FSI, U+2069 PDI.)
    const fsi = (x) => '\u2068' + x + '\u2069';
    const word = S.notamNewWord || 'new';
    const onlyAhead = clicked && !now && ahead;
    const count = fsi(onlyAhead ? ahead : now + (ahead ? ' (+' + ahead + ')' : '')) + (fresh ? ' \u00b7 ' + fsi(fresh) + ' ' + word : '');
    h.textContent = (onlyAhead ? S.notamModalTitleComing : S.notamModalTitle || 'Active NOTAMs')
      + ' (' + fsi(scope) + ') \u2014 ' + count;
  };
  box.appendChild(h);
  // Raw toggle: NOTAM texts show decoded (Q-code + expanded abbreviations) by
  // default; this flips every item to the original source text and back.
  let rawMode = false;
  const rawBtn = document.createElement('button');
  rawBtn.type = 'button'; rawBtn.className = 'notam-raw-toggle';
  rawBtn.textContent = S.notamRaw || 'Raw';
  box.appendChild(rawBtn);
  if (notamMeta && notamMeta.generatedAt) {
    const u = document.createElement('div');
    u.className = 'notam-updated';
    const t = new Date(notamMeta.generatedAt);
    if (!isNaN(t)) {
      let txt = (S.notamUpdated ? S.notamUpdated((typeof notamStampUtc === 'function' ? notamStampUtc(t) : t.toISOString().slice(0, 16).replace('T', ' ') + 'Z')) : '');
      if (notamStale() && S.notamStaleNote) { txt += ' \u2014 ' + S.notamStaleNote; u.classList.add('notam-stale'); }
      u.textContent = txt;
    }
    box.appendChild(u);
  }
  // Airfield/global filter. Every NOTAM carries an ICAO: LLLL = FIR-wide
  // (global); anything else is aerodrome-specific. Build a dropdown of the
  // codes present so the list can be narrowed to one airfield (or globals).
  let filterIcao = initialFilterIcao;
  let filterText = (opts && opts.filterText) || '';
  // A normal list can start filtered to an airfield that currently has only
  // future entries. Build its choices from the full feed so that ICAO remains
  // selectable while the active view is empty; fixed map-click subsets still
  // expose only codes that were actually clicked.
  const codeFeed = clicked ? shown : (Array.isArray(notams) ? notams : shown);
  const codes = Array.from(new Set((newFirst ? [initialFilterIcao] : []).concat(   // the feed may have none there yet
    codeFeed.map(n => String(n.icao || '').toUpperCase())).filter(Boolean)));
  const list = document.createElement('div');
  list.className = 'notam-list';
  // "Is there more?" has to be answerable without scrolling to find out. A card cut mid-way
  // reads as a rendering glitch as easily as it reads as an overflow, so the list carries a
  // fade only while something is actually below it -- and drops it at the bottom, so the
  // fade never lies about content that is not there.
  const syncMore = () => {
    const more = list.scrollHeight - list.clientHeight - list.scrollTop > 4;
    list.classList.toggle('notam-list-more', more);
  };
  list.addEventListener('scroll', syncMore, { passive: true });
  // Content arrives after this runs (filtering, decode, raw toggle), so re-check when the
  // box or its contents change rather than only once.
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(syncMore);
    ro.observe(list);
  }
  setTimeout(syncMore, 0);
  // Freetext match: id, ICAO, raw and decoded text -- whichever the pilot is
  // reading. Decoded once per NOTAM per modal open, cached in a modal-local Map
  // so stale expansions don't survive a SW update mid-session.
  //
  // Keyed by the NOTAM OBJECT, not by n.id: an update cycle can publish the old and
  // the revised entry under one id, and an id-keyed cache serves the first one's text
  // for both -- which silently makes the revised NOTAM unmatchable by any term unique
  // to it. The object identity is unique even when the id is not.
  const _hayCache = new Map();
  const notamHay = (n) => {
    if (!_hayCache.has(n)) {
      const dec = (typeof decodeNotam === 'function') ? decodeNotam(n) : '';
      _hayCache.set(n, ((n.id || '') + ' ' + notamAirfieldLabel(n.icao) + ' ' +
        (n.text || '') + ' ' + dec).toUpperCase());
    }
    return _hayCache.get(n);
  };
  const renderList = () => {
    list.textContent = '';
    const q = filterText.trim().toUpperCase();
    const fits = n => (!filterIcao || String(n.icao || '').toUpperCase() === filterIcao) &&
      (!q || notamHay(n).indexOf(q) !== -1);
    const subset = shown.filter(fits);
    const now = inOrder(inForce.filter(fits)), ahead = coming.filter(fits);
    // Both counts, whether or not the second box is shown.
    updateTitle(subset, now.length, ahead.length);
    // Nothing in this view at all: the box fits the sentence. A search that matches nothing keeps
    // its height, so the window does not jump while the pilot types.
    box.classList.toggle('notam-none', !shown.length);
    for (const n of subset) displayed.add(n.id);
    if (!subset.length) {
      const e = document.createElement('div');
      e.className = 'notam-empty';
      e.textContent = S.notamNone || 'No active NOTAMs.';
      list.appendChild(e);
      return;
    }
    if (clicked && !ahead.length) { addCards(list, now); return; }
    // No box saying "none in force" while searching: the search may just not match them.
    if (now.length || (!q && !clicked)) addGroup(S.notamGroupNow, now);
    if (timeFrame === 'all' && ahead.length) addGroup(S.notamGroupComing, inOrder(ahead), true);
  };
  const addGroup = (title, items, isAhead) => {
    const g = document.createElement('section');
    g.className = 'notam-group' + (isAhead ? ' notam-group-coming' : '');
    const gh = document.createElement('h4');
    gh.className = 'notam-group-title';
    gh.textContent = title + ' (' + items.length + ')';
    g.setAttribute('aria-label', gh.textContent);
    g.appendChild(gh);
    if (!items.length) {
      const e = document.createElement('div');
      e.className = 'notam-empty';
      e.textContent = S.notamNone;
      g.appendChild(e);
    }
    addCards(g, items);
    list.appendChild(g);
  };
  const addCards = (parent, items) => {
    for (const n of items) {
      const it = document.createElement('div');
      it.className = 'notam-item';
      const id = document.createElement('div');
      id.className = 'notam-id'; id.dir = 'ltr';
      // The ICAO, always. This list is opened per-airfield AND for the whole FIR, and in the
      // FIR view every card looked alike: a header reading (LLLL) over NOTAMs that are
      // actually about LLBG, LLHA and the rest, with nothing on the card saying which.
      // Redundant in the single-airfield view, which costs four characters.
      const where = String(n.icao || '').toUpperCase();
      id.textContent = n.id + (where ? '  ·  ' + where : '') + (n.end ? '  ·  ' + (notamStampUtc(n.end) || n.end) : '');
      // Not seen on this device before. The badge is what makes the list answerable at a
      // glance: everything else on the card is as true today as it was last week.
      if (notamIsNew(n, seenBefore, firstRun)) {
        it.classList.add('notam-item-new');
        const tag = document.createElement('span');
        tag.className = 'notam-new-tag';
        tag.textContent = S.notamNew || 'NEW';
        id.appendChild(tag);
      }
      const tx = document.createElement('pre');
      tx.className = 'notam-text'; tx.dir = 'ltr';
      tx._raw = n.text || '';
      tx._decoded = (typeof decodeNotam === 'function') ? decodeNotam(n) : tx._raw;
      tx.textContent = rawMode ? tx._raw : tx._decoded;
      it.appendChild(id); it.appendChild(tx);
      // Clicking a NOTAM that has a map presence closes the modal, turns the
      // overlay on if needed, and blinks it on the map.
      // One about an airfield's frequencies opens that airfield's inspector instead: the
      // frequencies are there, and the map has only its badge to blink.
      const freqAf = typeof notamFreqAirfield === 'function' ? notamFreqAirfield(n) : null;
      if (freqAf) {
        it.classList.add('notam-item-clickable');
        it.title = S.notamOpenAirfield || 'Open the airfield';
        it.tabIndex = 0;
        it.setAttribute('role', 'button');
        it.onclick = () => {
          dismiss();
          // A chart kept behind this list would cover the inspector.
          if (keepCharts) closeOpenChartModals();
          openAirfieldInspector(freqAf, n.id);
        };
        it.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); it.onclick(); } };
      } else if (typeof notamMappable === 'function' && notamMappable(n) && (!newFirst || activeNotams().includes(n))) {   // drawn on this chart
        it.classList.add('notam-item-clickable');
        it.title = S.notamShowOnMap || 'Show on map';
        it.onclick = () => {
          if (!window.showNotam) {
            window.showNotam = true;
            // Per-chart key, not the bare legacy one: writing NOTAM_KEY here left
            // the choice where this chart never reads it (so it reverted on
            // reload) while planting a legacy value every OTHER chart then
            // inherited. See notamPrefKey / notamPrefWrite.
            notamPrefWrite(true);
            if (notamCb) notamCb.checked = true;
          }
          dismiss();
          if (typeof flashNotam === 'function') flashNotam(n.id);
        };
      }
      // One not in force yet says when it starts.
      if (coming.includes(n)) {
        const when = document.createElement('span');
        when.className = 'notam-when';
        when.textContent = S.notamStartsAt(notamStamp(n.start));
        it.appendChild(when);
      }
      parent.appendChild(it);
    }
  };
  // The row renders for any list view, even when only one NOTAM is in force -- that is
  // exactly when the time-frame toggle matters, since the rest are waiting to start. A
  // single-NOTAM view (a map click) has nothing to narrow and gets no row.
  const fw = document.createElement('div');
  fw.className = 'notam-filter';
  const sortSel = document.createElement('select');
  sortSel.className = 'notam-sort-sel';
  sortSel.setAttribute('aria-label', S.notamSortLabel || 'Sort NOTAMs');
  for (const [value, label] of [
    ['relevance', S.notamSortRelevance || 'Relevance'],
    ['number', S.notamSortNumber || 'NOTAM number'],
    ['start', S.notamSortStart || 'Start time'],
    ['end', S.notamSortEnd || 'End time'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    sortSel.appendChild(option);
  }
  sortSel.value = sortMode;
  sortSel.onchange = () => {
    sortMode = sortSel.value;
    renderList();
  };
  fw.appendChild(sortSel);
  if (!clicked || shown.length > 1) {
    // Freetext search sits with the airfield dropdown; it renders even for a
    // single-airfield feed (the dropdown alone used to gate the whole row) --
    // but not for a single-NOTAM view (a map click), where there is nothing
    // to narrow.
    const find = document.createElement('input');
    find.type = 'search';
    find.className = 'notam-find'; find.dir = 'auto';
    find.placeholder = S.notamSearchPh || 'Search NOTAM text…';
    find.setAttribute('aria-label', find.placeholder);
    find.value = filterText;
    find.addEventListener('input', () => { filterText = find.value; renderList(); });
    fw.appendChild(find);
    if (!clicked) {
      const frame = document.createElement('label');
      frame.className = 'notam-timeframe';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'notam-timeframe-cb';
      cb.id = 'notam-show-all';
      cb.checked = timeFrame === 'all';
      const txt = document.createElement('span');
      txt.textContent = S.notamShowAll || 'Include not yet active';
      frame.title = S.notamShowAllTitle || '';
      frame.appendChild(cb);
      frame.appendChild(txt);
      cb.addEventListener('change', () => {
        timeFrame = cb.checked ? 'all' : 'active';
        shown = shownNow();
        renderList();
      });
      fw.appendChild(frame);
    }
    if (codes.length > 1) {
    const sel = document.createElement('select');
    sel.className = 'notam-filter-sel'; sel.dir = 'ltr';
    sel.setAttribute('aria-label', S.notamFilterLabel || 'Filter NOTAMs by airfield');
    const optAll = document.createElement('option');
    optAll.value = '';
    optAll.textContent = (S.notamFilterAll || 'All') + countText(() => true);
    sel.appendChild(optAll);
    // Global (LLLL) first, then aerodromes alphabetically.
    const ordered = codes.slice().sort((a, b) =>
      (a === 'LLLL' ? -1 : b === 'LLLL' ? 1 : a.localeCompare(b)));
    for (const c of ordered) {
      const cnt = countText(n => String(n.icao || '').toUpperCase() === c);
      const o = document.createElement('option');
      o.value = c;
      o.textContent = (c === 'LLLL' ? (S.notamFilterGlobal || 'Global (FIR)') : notamAirfieldLabel(c))
        + cnt;
      sel.appendChild(o);
    }
    sel.value = codes.includes(initialFilterIcao) ? initialFilterIcao : '';
    filterIcao = sel.value;
    sel.onchange = () => { filterIcao = sel.value; renderList(); };
    fw.appendChild(sel);
    }
  }
  box.appendChild(fw);
  rawBtn.onclick = () => {
    rawMode = !rawMode;
    rawBtn.textContent = rawMode ? (S.notamDecoded || 'Decoded') : (S.notamRaw || 'Raw');
    list.querySelectorAll('.notam-text').forEach(tx => {
      tx.textContent = rawMode ? tx._raw : tx._decoded;
    });
  };
  renderList();
  // The feed came after the list was opened (the phone widget's tap on a slow link).
  // Opened anew: the counts and the update time are the feed's too. Nothing is marked read by that.
  if (opts && opts.fresh) opts.fresh.then(() => {
    if (!list.isConnected) return;
    displayed.clear();
    const top = list.scrollTop;
    showNotamModal(null, { filterIcao, newFirst: true, timeFrame, sortMode, filterText });
    const now = document.querySelector('.notam-modal .notam-list');
    if (now) now.scrollTop = top;
  });
  box.appendChild(list);
  back.appendChild(box);
  document.body.appendChild(back);
  makeWindowAccessible(back, box, h);
  // Opened from the "(n)" beside an airfield's badge: straight to those.
  const aheadBox = opts && opts.toComing && list.querySelector('.notam-group-coming');
  if (aheadBox) requestAnimationFrame(() => { list.scrollTop += aheadBox.getBoundingClientRect().top - list.getBoundingClientRect().top; });
  // Give the sheet an explicit width AND height. Content changes (future
  // checkbox, search, ICAO filter) then affect only the scrollable list, not
  // the window around it. Native CSS resize lets the pilot choose a size; the
  // device-local dimensions are restored next time and clamped to this screen.
  const widthCap = Math.max(240, Math.round(window.innerWidth * 0.92));
  const heightCap = Math.max(180, Math.round(window.innerHeight * 0.84));
  const savedSize = storedNotamModalSize();
  box.style.width = Math.min(savedSize ? Math.max(240, savedSize.w) : box.offsetWidth, widthCap) + 'px';
  box.style.height = Math.min(savedSize ? Math.max(180, savedSize.h) : box.offsetHeight, heightCap) + 'px';
  const saveSize = () => {
    if (!box.isConnected) return;
    try {
      localStorage.setItem(NOTAM_MODAL_SIZE_KEY, JSON.stringify({
        w: Math.round(box.offsetWidth), h: Math.round(box.offsetHeight),
      }));
    } catch (e) { /* storage unavailable */ }
  };
  // Corner grip (attachResizeGrip, io.js): pins the top-left, then right and bottom follow.
  attachResizeGrip(box, { className: 'notam-grip', onEnd: saveSize });

  // Once the grip has pinned the box it is absolutely positioned, so a window made smaller
  // afterwards leaves it reaching past the screen with its close button out of reach --
  // exactly the way a resized inspector became unreachable. Clamp on window resize, not only
  // while dragging.
  const clampToViewport = () => {
    // Pinned by the grip (absolute) or by a title drag (fixed); an unpinned box is centred.
    if (!box.isConnected || (box.style.position !== 'absolute' && box.style.position !== 'fixed')) return;
    const maxW = Math.max(240, window.innerWidth - 16);
    const maxH = Math.max(180, window.innerHeight - 16);
    const w = Math.min(box.offsetWidth, maxW);
    const h = Math.min(box.offsetHeight, maxH);
    box.style.width = w + 'px';
    box.style.height = h + 'px';
    box.style.left = Math.round(Math.max(8, Math.min(parseFloat(box.style.left) || 0, window.innerWidth - w - 8))) + 'px';
    // Keep the header reachable even if the box is taller than the window.
    box.style.top = Math.round(Math.max(8, Math.min(parseFloat(box.style.top) || 0, window.innerHeight - 40))) + 'px';
  };
  window.addEventListener('resize', clampToViewport);
  // Movable by its title, like the flight plan; where it was left is remembered per language.
  const stopDrag = makeModalDraggable(box, h, 'navaid.notamListPos');

  let sizeSaveTimer = null;
  const sizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    clearTimeout(sizeSaveTimer);
    sizeSaveTimer = setTimeout(saveSize, 120);
  }) : null;
  if (sizeObserver) sizeObserver.observe(box);
  const dismiss = () => {
    // Read on the way out, not on the way in: a list opened and dismissed in a second has
    // not been read, and marking on render would clear the very badges it was opened for.
    // Everything the pilot could see is marked, not only what the filter left showing --
    // scrolling past a card is reading it, and a filter is not a promise to come back.
    // From the widget, one airfield's: the others' were never there to see, and stay new.
    try { notamSeenMark(newFirst ? [...displayed] : shown.map(n => n && n.id).filter(Boolean)); } catch (e) { /* storage */ }
    if (window.NavAid && NavAid.notamBadge) NavAid.notamBadge.refresh();   // the icon's count drops
    clearTimeout(sizeSaveTimer);
    saveSize();
    if (sizeObserver) sizeObserver.disconnect();
    // The clamp is bound to window, so it outlives the modal unless it comes off here --
    // every open would leave another listener holding a detached box.
    window.removeEventListener('resize', clampToViewport);
    stopDrag();
    back.remove();
    document.removeEventListener('keydown', onKey);
  };
  // Let closeOpenChartModals() (other charts opening) close this one too.
  back._navaidClose = dismiss;
  // Escape closes THIS modal and stops there. Without the stopPropagation the same keypress
  // carried on to the window-level handler in interact.js, which -- finding no modal left,
  // because this one had already removed itself -- went on to clear the selection and close
  // the inspector underneath. Reported: closing a NOTAM opened from an airfield's inspector
  // took the inspector with it.
  function onKey(ev) {
    if (ev.key !== 'Escape') return;
    const modals = document.querySelectorAll('.modal-back');
    if (modals.length && modals[modals.length - 1] !== back) return;   // something is on top
    ev.preventDefault();
    ev.stopPropagation();
    dismiss();
  }
  close.onclick = dismiss;
  back.addEventListener('click', e => { if (e.target === back) dismiss(); });
  document.addEventListener('keydown', onKey);
}
if (notamCb) {
  notamCb.checked = !!window.showNotam;
  notamCb.onchange = async e => {
    window.showNotam = e.target.checked;
    notamPrefWrite(window.showNotam);
    if (window.showNotam) await ensureNotams();
    refreshNotamListBtn();   // toggle the timeline slider's visibility too
    draw();
  };
  // Load on boot so the list button can reveal (and the overlay restore) even
  // if the toggle is off — the JSON is small. refreshNotamListBtn() then grays
  // the toggle if the feed came back empty (source unavailable).
  // A frequency arrow shows a NOTAM's frequency, and a closed field its cross, with the layer off too.
  ensureNotams().then(() => { refreshNotamListBtn(); draw(); });
}
if (notamListBtn) notamListBtn.onclick = () => {
  ensureNotams().then(() => showNotamModal());
};

// ── Overlay alignment: local bound overrides + rect/rotated rendering ─────────
// Extra-layer chart overlays are placed by lat/long in airfields.json. The
// align editor lets a user nudge/scale/rotate one by eye; the result is stored
// as a per-PNG override in localStorage (merged over the shipped bounds here)
// and can be exported to bake into airfields.json via PR.
const OVERLAY_OVERRIDES_KEY = 'navaid.overlayBoundsOverrides';

function overlayOverrides() {
  try { return JSON.parse(lsGet(OVERLAY_OVERRIDES_KEY)) || {}; }
  catch (e) { return {}; }
}
function saveOverlayOverride(png, geom) {
  const all = overlayOverrides();
  if (geom) all[png] = geom; else delete all[png];
  if (Object.keys(all).length) {
    localStorage.setItem(OVERLAY_OVERRIDES_KEY, JSON.stringify(all));
  } else {
    localStorage.removeItem(OVERLAY_OVERRIDES_KEY);
  }
}
// Effective geometry for an overlay: a stored override wins over airfields.json.
// Returns { rot:false, sw, ne } (axis-aligned) or { rot:true, tl, tr, bl }.
function overlayGeom(ov) {
  const o = overlayOverrides()[ov.png];
  if (o && o.tl && o.tr && o.bl) return { rot: true, tl: o.tl, tr: o.tr, bl: o.bl };
  if (o && o.sw && o.ne)         return { rot: false, sw: o.sw, ne: o.ne };
  // base airfields.json geometry — rotated (3-corner) or axis-aligned (sw/ne)
  if (ov.tl && ov.tr && ov.bl)   return { rot: true, tl: ov.tl, tr: ov.tr, bl: ov.bl };
  return { rot: false, sw: ov.sw, ne: ov.ne };
}
// Build the Leaflet layer for one overlay (axis-aligned or rotated), tagged so
// the align editor can find/select it.
// An overlay plate is a ~700 KB scan, and a whole layer is one per airfield. On a phone over
// cellular that is seconds of nothing happening after the toggle -- the plate viewer says
// "Loading…" while it waits, and these said nothing at all, so the switch looked broken.
// Counted rather than flagged: the layer is loading until the last of its plates is in.
let _overlayLoading = 0;
let _overlayLoadingEl = null;
// The boot marker in index.html comes down when the map has something on it -- the first
// chart tiles painted, not merely the DOM built, because a blank chart is what the wait
// actually looks like. Belt and braces: a timeout clears it whatever happens, since a marker
// that outlives its reason is worse than none (a tile server that never answers would
// otherwise leave the app looking dead when it is perfectly usable offline).
function clearBootLoading() {
  const el = document.getElementById('boot-loading');
  if (!el) return;
  el.style.opacity = '0';
  el.style.transition = 'opacity 0.2s ease';
  setTimeout(() => el.remove(), 250);
}
window.clearBootLoading = clearBootLoading;
// The mark is also held for a moment even when the map is ready at once: on a warm cache it
// painted and vanished inside a few hundred ms, which reads as a flicker rather than as the
// app opening. bootLogoMinMs is a floor on how long it shows, never an addition to a slow
// start -- a map that takes four seconds still clears the moment it arrives.
let _bootLoadingSince = Date.now();
window.bootLoadingHeldFor = () => Date.now() - _bootLoadingSince;
(function armBootLoading() {
  if (!document.getElementById('boot-loading')) return;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    const left = (typeof tune === 'function' ? tune('bootLogoMinMs') : 2000) -
      (Date.now() - _bootLoadingSince);
    if (left <= 0) { clearBootLoading(); return; }
    // From here the wait is for looks, not for the app: the map is up behind the screen.
    // Keep showing the mark, but stop swallowing taps -- a pilot who taps during it is
    // talking to an app that is ready to answer.
    const el = document.getElementById('boot-loading');
    if (el) el.style.pointerEvents = 'none';
    setTimeout(clearBootLoading, left);
  };
  map.whenReady(() => {
    map.eachLayer(l => { if (l && typeof l.once === 'function' && l._url) l.once('load', finish); });
  });
  setTimeout(finish, 6000);
})();

function overlayLoadingTick(delta) {
  _overlayLoading = Math.max(0, _overlayLoading + delta);
  if (!_overlayLoadingEl) {
    _overlayLoadingEl = document.createElement('div');
    _overlayLoadingEl.className = 'overlay-loading';
    _overlayLoadingEl.setAttribute('role', 'status');
    _overlayLoadingEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(_overlayLoadingEl);
  }
  const on = _overlayLoading > 0;
  _overlayLoadingEl.textContent = on ? (S.overlayLoading || 'Loading charts…') : '';
  _overlayLoadingEl.classList.toggle('show', on);
}
window.overlayLoadingCount = () => _overlayLoading;

function buildOverlayLayer(base, ov, ver, type) {
  const url = base + encodeURIComponent(ov.png) + '?v=' + ver;
  const g = overlayGeom(ov);
  const opts = { opacity: type === 'ifr_overlay' ? ifrOpacity : plateOpacity,
    interactive: false, pane: 'overlayPane' };
  const layer = g.rot
    ? L.imageOverlay.rotated(url, g.tl, g.tr, g.bl, opts)
    : L.imageOverlay(url, [g.sw, g.ne], opts);
  layer._ovPng = ov.png;
  layer._ovType = type;
  layer._ovUrl = url;
  layer._ovData = ov;
  // Leaflet fires these on the <img> it manages, for both overlay kinds. `error` counts as
  // done: a plate that will never arrive must not leave the marker up for the whole session.
  let settled = false;
  const done = () => { if (!settled) { settled = true; overlayLoadingTick(-1); } };
  overlayLoadingTick(1);
  layer.on('load', done);
  layer.on('error', done);
  layer.on('remove', done);       // removal cancels the request; no load/error follows
  // A sheet that draws the field's runway takes the place of our symbol (runwayShownBySheet).
  if (type === 'adc_overlay' || type === 'circuit_overlay') {
    layer.on('load', () => { layer._ovLoaded = true; scheduleDraw(); });
    layer.on('add remove', () => scheduleDraw());
  }
  addOverlayHideButton(layer, g, type);
  return layer;
}
// Which toggle owns a drawn sheet, for the ✕ on its corner.
const OVERLAY_TYPE_CB = {
  circuit_overlay: 'circuit-cb', training_overlay: 'training-cb', cvfr_overlay: 'cvfr-cb',
  heli_overlay: 'heli-cb', commfail_overlay: 'commfail-cb', ifr_overlay: 'ifr-cb',
  adc_overlay: 'adc-cb',
};
// A ✕ on the sheet's top-left corner, to put it away from the map itself. Switching a chart
// off meant finding the menu it came from -- three taps on a phone, with the toolbar over
// the map you were reading. The corner is the sheet's own north-west, so the mark sits on
// the picture it closes rather than somewhere on the screen.
function addOverlayHideButton(layer, g, type) {
  const cbId = OVERLAY_TYPE_CB[type];
  if (!cbId) return;
  const corner = g.rot ? g.tl : [g.ne[0], g.sw[1]];
  const btn = L.marker(corner, {
    icon: L.divIcon({ className: 'ov-hide-btn', html: '✕', iconSize: [22, 22], iconAnchor: [0, 0] }),
    keyboard: false,
    pane: 'markerPane',
    title: S.hideThisLayer || 'Hide this chart',
    alt: S.hideThisLayer || 'Hide this chart',
  });
  btn.on('click', (e) => {
    if (e && e.originalEvent) L.DomEvent.stop(e.originalEvent);
    const cb = document.getElementById(cbId);
    if (!cb || !cb.checked) return;
    cb.checked = false;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // It belongs to the sheet: on the map exactly as long as the sheet is, and never left
  // behind when the layer group is swapped out from under it.
  layer.on('add', () => {
    if (map && !map.hasLayer(btn)) btn.addTo(map);
    clearOvHideFromEditCol();
  });
  layer.on('remove', () => { if (map && map.hasLayer(btn)) map.removeLayer(btn); });
  layer._ovHideBtn = btn;
}
// A chart's north-west corner often lands at the top left of the view -- under the edit column,
// which then takes the press meant for the ✕. Step any ✕ that falls under the column out to its
// right, on the same row; it goes back to the corner as soon as the corner is clear again.
function clearOvHideFromEditCol() {
  const btns = document.querySelectorAll('.ov-hide-btn');
  if (!btns.length) return;
  const col = document.querySelector('.edit-col-ctrl');
  const c = col && col.getClientRects().length ? col.getBoundingClientRect() : null;
  // All reads, then all writes. Resetting each ✕ and measuring it straight after forced a layout
  // per button, on every frame of a pan -- the largest cost of panning in the profile. The home
  // position is the measured one less the margin already applied.
  const plan = [];
  for (const el of btns) {
    const cur = parseFloat(el.style.marginLeft) || 0;
    let want = 0;
    if (c) {
      const r = el.getBoundingClientRect();
      const left = r.left - cur, right = r.right - cur;
      if (left < c.right && right > c.left && r.top < c.bottom && r.bottom > c.top) want = Math.ceil(c.right + 6 - left);
    }
    if (want !== cur) plan.push([el, want]);
  }
  for (const [el, want] of plan) el.style.marginLeft = want + 'px';
}
// Once per frame at most while the map moves (a pan fires many 'move' events per frame).
let _ovHideRaf = 0;
function clearOvHideFromEditColSoon() {
  if (_ovHideRaf) return;
  _ovHideRaf = requestAnimationFrame(() => { _ovHideRaf = 0; clearOvHideFromEditCol(); });
}
window.clearOvHideFromEditCol = clearOvHideFromEditCol;
if (typeof map !== 'undefined' && map) map.on('move zoomend viewreset resize', clearOvHideFromEditColSoon);

// ── Circuit overlay ──────────────────────────────────────────────────────────
const CIRCUIT_SHOW_KEY    = 'navaid.showCircuit';
// Storage can THROW, not just return null: with site data blocked (Safari private mode,
// Chrome's "block third-party cookies and site data") every localStorage access raises
// SecurityError. The overlay-toggle reads below run at module scope, so one throw aborted the
// rest of this file -- ~3480 lines: every overlay toggle, the plate wiring, the toolbar
// persistence and the tuning panel -- while the map still rendered, so the app looked alive
// and simply had no controls. Every other read in this file was already wrapped; these were
// the ones that were not.
function lsGet(key) {
  try { return window.localStorage.getItem(key); } catch (e) { return null; }
}
function lsNum(key, fallback) {
  const v = parseFloat(lsGet(key));
  return isNaN(v) ? fallback : v;
}
const CIRCUIT_OPACITY_KEY = 'navaid.circuitOpacity';
// One slider drives every overlay -- the plates and the annex layers alike, since
// buildOverlayLayer creates them all with plateOpacity -- so there is one default behind it,
// set from the gist. Read at the point of use, like the other tunables, so a value pushed from
// the gist applies without a reload; a slider the pilot has moved still wins.
function overlayDefaultOpacity() {
  const v = (typeof tune === 'function') ? Number(tune('overlayOpacity')) : NaN;
  return Number.isFinite(v) && v > 0 ? v : 0.8;
}

window.showCircuit = lsGet(CIRCUIT_SHOW_KEY) === '1';
window.circuitLayerGroup = null;
let circuitOpacity = lsNum(CIRCUIT_OPACITY_KEY, overlayDefaultOpacity());

// Unlike byop plates (a single copy at the deployed root — see plateBase()),
// circuit-img PNGs are committed to the repo and ship WITH every preview
// (root, staging, /pr/N/, /branch/NAME/). So resolve them relative to the
// document base like the app's own scripts, WITHOUT stripping any preview
// suffix — stripping to root 404s on previews that carry their own images.
function circuitImgBase() {
  // Own copy, or the deployed root's when this preview shares it (navAssetBase).
  return navAssetBase('circuit-img');
}

function loadCircuitOverlays() {
  if (circuitLayerGroup) return;
  if (!airfields) return;
  circuitLayerGroup = L.layerGroup();
  for (const af of airfields) {
    const co = af.circuit_overlay;
    if (!co) continue;
    if (!plateAirfieldAllowed(af.name)) continue;
    buildOverlayLayer(circuitImgBase(), co, '7', 'circuit_overlay')
      .addTo(circuitLayerGroup);
  }
}

function applyCircuitOpacity(v) {
  circuitOpacity = v;
  const valEl = document.getElementById('circuit-opacity-val');
  if (valEl) valEl.textContent = Math.round(v * 100) + '%';
  if (circuitLayerGroup) circuitLayerGroup.eachLayer(l => l.setOpacity(v));
}

// ── Training-area overlay ─────────────────────────────────────────────────────
const TRAINING_SHOW_KEY    = 'navaid.showTraining';
const TRAINING_OPACITY_KEY = 'navaid.trainingOpacity';

window.showTraining = lsGet(TRAINING_SHOW_KEY) === '1';
window.trainingLayerGroup = null;
let trainingOpacity = lsNum(TRAINING_OPACITY_KEY, overlayDefaultOpacity());

// Same resolution rule as circuitImgBase(): training-img PNGs ship with every
// preview, so resolve them relative to the document base without stripping.
function trainingImgBase() {
  // Own copy, or the deployed root's when this preview shares it (navAssetBase).
  return navAssetBase('training-img');
}

function loadTrainingOverlays() {
  if (trainingLayerGroup) return;
  if (!airfields) return;
  trainingLayerGroup = L.layerGroup();
  for (const af of airfields) {
    const to = af.training_overlay;
    if (!to) continue;
    if (!plateAirfieldAllowed(af.name)) continue;
    buildOverlayLayer(trainingImgBase(), to, '6', 'training_overlay')
      .addTo(trainingLayerGroup);
  }
}

function applyTrainingOpacity(v) {
  trainingOpacity = v;
  const valEl = document.getElementById('training-opacity-val');
  if (valEl) valEl.textContent = Math.round(v * 100) + '%';
  if (trainingLayerGroup) trainingLayerGroup.eachLayer(l => l.setOpacity(v));
}

// ── CVFR routes / comm-failure overlay ────────────────────────────────────────
const CVFR_SHOW_KEY    = 'navaid.showCvfr';
const CVFR_OPACITY_KEY = 'navaid.cvfrOpacity';

window.showCvfr = lsGet(CVFR_SHOW_KEY) === '1';
window.cvfrLayerGroup = null;
let cvfrOpacity = lsNum(CVFR_OPACITY_KEY, overlayDefaultOpacity());

// Same resolution rule as trainingImgBase(): cvfr-img PNGs ship with every
// preview, so resolve them relative to the document base without stripping.
function cvfrImgBase() {
  // Own copy, or the deployed root's when this preview shares it (navAssetBase).
  return navAssetBase('cvfr-img');
}

function loadCvfrOverlays() {
  if (cvfrLayerGroup) return;
  if (!airfields) return;
  cvfrLayerGroup = L.layerGroup();
  for (const af of airfields) {
    const co = af.cvfr_overlay;
    if (!co) continue;
    if (!plateAirfieldAllowed(af.name)) continue;
    buildOverlayLayer(cvfrImgBase(), co, '6', 'cvfr_overlay')
      .addTo(cvfrLayerGroup);
  }
}

function applyCvfrOpacity(v) {
  cvfrOpacity = v;
  const valEl = document.getElementById('cvfr-opacity-val');
  if (valEl) valEl.textContent = Math.round(v * 100) + '%';
  if (cvfrLayerGroup) cvfrLayerGroup.eachLayer(l => l.setOpacity(v));
}

// ── IFR charts: SID / approach / STAR (per-airfield plates) ───────────────────
// Unlike the other plate families a field has MANY of these -- LLBG publishes nineteen that
// can be placed -- so a single toggle would stack nineteen sheets on one another. The toggle
// draws one, and a picker beside it says which. The choice is remembered per field, because
// "the ILS I am flying" is a property of the field, not of the app.
//
// Only sheets that could be georeferenced are here at all. Every LLER SID and IAC, four LLBG
// STARs and the LLHA STAR are schematics with no graticule: nothing to place them by, and a
// plausible-looking guess on an approach chart is worse than not drawing it. They stay in
// the charts viewer, which is where a schematic belongs.
const IFR_SHOW_KEY  = 'navaid.showIfr';
const IFR_SHEET_KEY = 'navaid.ifrSheet';       // "<ICAO>|<png>": the one sheet on the map
const IFR_OPACITY_KEY = 'navaid.ifrOpacity';

window.showIfr = lsGet(IFR_SHOW_KEY) === '1';
window.ifrLayerGroup = null;
let ifrOpacity = lsNum(IFR_OPACITY_KEY, overlayDefaultOpacity());

function applyIfrOpacity(v) {
  ifrOpacity = v;
  const valEl = document.getElementById('ifr-opacity-val');
  if (valEl) valEl.textContent = Math.round(v * 100) + '%';
  if (ifrLayerGroup) ifrLayerGroup.eachLayer(layer => layer.setOpacity(v));
}

function ifrImgBase() {
  // Own copy, or the deployed root's when this preview shares it (navAssetBase).
  return navAssetBase('ifr-img');
}
// Every placeable sheet on offer, as { icao, sheet }. NOT filtered by "Show plates for":
// that control narrows layers which draw a sheet per field, and this one draws the single
// sheet you named -- at the field you named it for. Filtering it would only ever remove the
// chart you had just asked for.
function ifrSheets() {
  if (!airfields) return [];
  const out = [];
  for (const af of airfields) {
    if (!Array.isArray(af.ifr_overlays) || !af.ifr_overlays.length) continue;
    for (const sheet of af.ifr_overlays) out.push({ icao: af.name, sheet });
  }
  return out;
}
const ifrKeyOf = (entry) => entry.icao + '|' + entry.sheet.png;
// ONE chart is drawn, not one per field. The picker names a particular sheet -- "LLBG ·
// ILS 08" -- so choosing another must put that one on the map and take the last one off.
// Drawing every field's current sheet at once meant picking an approach at Ben Gurion left
// Rosh Pina's departure lying there too, which is not what was asked for.
function ifrChosen() {
  const list = ifrSheets();
  if (!list.length) return null;
  let want = null;
  try { want = lsGet(IFR_SHEET_KEY); } catch (e) { /* storage unavailable */ }
  return list.find(e => ifrKeyOf(e) === want) || list[0];
}
function setIfrSheet(key, opts = {}) {
  try { localStorage.setItem(IFR_SHEET_KEY, key); } catch (e) { /* storage unavailable */ }
  if (ifrLayerGroup) { ifrLayerGroup.remove(); ifrLayerGroup = null; }
  if (!window.showIfr) return;
  loadIfrOverlays();
  if (!ifrLayerGroup) return;
  ifrLayerGroup.addTo(map);
  // Asking for Ben Gurion's ILS 08 while looking at Rosh Pina drew a chart off screen and
  // said nothing. Picking a sheet takes the map to it -- but only when the PILOT picks one:
  // restoring the last sheet at start-up must not drag the map away from where they left it,
  // and neither must anything while a fix is driving it.
  if (!opts.move) return;
  if (typeof gpsPositionLive === 'function' && gpsPositionLive()) return;
  let bounds = null;
  ifrLayerGroup.eachLayer(l => { if (l && l.getBounds) bounds = l.getBounds(); });
  // Padding comes from the tuning panel like every other fit in the app -- a literal here is
  // what let Fit-to-screen and the route fit drift apart, and tunable-map-fit.spec.js says so.
  if (bounds && bounds.isValid()) map.fitBounds(bounds, fitOpts('fitPlatePaddingPx', 'fitPlateMaxZoom'));
}
function loadIfrOverlays() {
  if (ifrLayerGroup) return;
  if (!airfields) return;
  ifrLayerGroup = L.layerGroup();
  const chosen = ifrChosen();
  if (chosen) {
    buildOverlayLayer(ifrImgBase(), chosen.sheet, '2', 'ifr_overlay').addTo(ifrLayerGroup);
  }
  applyIfrPoints(chosen);
}
// The positions the sheet prints in full -- a VOR, an IAF, the field -- joined to the chart
// points the app already draws, so they can be tapped, inspected and put in a route while
// the sheet is showing. They are the CAA's own digits off that plate; a fix the sheet names
// without a position is not among them, because there would be nothing to place it by.
//
// Carried in navWP, tagged, so every path that already knows about chart points -- drawing,
// the hit test, the inspector, search -- treats them as what they are without learning a new
// kind of thing. Tagged is also how they leave again: the tagged rows are dropped whenever
// the sheet changes, so a plate's points never outlive the plate.
function applyIfrPoints(chosen) {
  if (!Array.isArray(navWP)) return;
  for (let i = navWP.length - 1; i >= 0; i--) if (navWP[i] && navWP[i]._plate) navWP.splice(i, 1);
  const points = (chosen && chosen.sheet && chosen.sheet.points) || [];
  for (const p of points) {
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    // A point the chart dataset already carries stays the dataset's: same name, same place,
    // and its comm-change and report status come with it.
    if (navWP.some(w => w && w.name === p.name)) continue;
    // ...and so does one that is a VOR: ROP, BGN and NAT are printed on their sheets with the
    // station's own position, and a second "ROP" drawn as a waypoint on top of the station
    // gave a tap two identical choices (reported). The station is already tappable.
    if (typeof vors !== 'undefined' && Array.isArray(vors) && vors.some(v => v && v.ident === p.name)) continue;
    navWP.push({ lat: p.lat, lng: p.lng, name: p.name, en: p.name,
                 _plate: (chosen.icao + ' ' + chosen.sheet.code) });
  }
  if (typeof scheduleDraw === 'function') scheduleDraw();
}
// A shown sheet's points live in navWP tagged _plate. loadNavWaypoints() REPLACES navWP for the
// new base layer (switching to ATS loads the ATS set, which has no SFAIM), which drops them --
// so re-inject the active sheet's points after every navWP reload. The LLHZ SID's reporting
// points must be tappable on ANY layer the sheet is shown over, not just the one navWP happened
// to carry them on. loadNavWaypoints calls this right after it assigns navWP.
function reapplyPlatePoints() {
  if (!window.showIfr) return;                              // only while a sheet is on the map
  const chosen = (typeof ifrChosen === 'function') ? ifrChosen() : null;
  if (chosen) applyIfrPoints(chosen);
}
window.reapplyPlatePoints = reapplyPlatePoints;

// ── Helicopter routes overlay ─────────────────────────────────────────────────
const HELI_SHOW_KEY    = 'navaid.showHeli';
const HELI_OPACITY_KEY = 'navaid.heliOpacity';

window.showHeli = lsGet(HELI_SHOW_KEY) === '1';
window.heliLayerGroup = null;
let heliOpacity = lsNum(HELI_OPACITY_KEY, overlayDefaultOpacity());

// Same resolution rule as cvfrImgBase(): heli-img PNGs ship with every
// preview, so resolve them relative to the document base without stripping.
function heliImgBase() {
  // Own copy, or the deployed root's when this preview shares it (navAssetBase).
  return navAssetBase('heli-img');
}

function loadHeliOverlays() {
  if (heliLayerGroup) return;
  if (!airfields) return;
  heliLayerGroup = L.layerGroup();
  for (const af of airfields) {
    const ho = af.heli_overlay;
    if (!ho) continue;
    if (!plateAirfieldAllowed(af.name)) continue;
    buildOverlayLayer(heliImgBase(), ho, '4', 'heli_overlay')
      .addTo(heliLayerGroup);
  }
}

function applyHeliOpacity(v) {
  heliOpacity = v;
  const valEl = document.getElementById('heli-opacity-val');
  if (valEl) valEl.textContent = Math.round(v * 100) + '%';
  if (heliLayerGroup) heliLayerGroup.eachLayer(l => l.setOpacity(v));
}

// ── Comm-failure entry overlay ────────────────────────────────────────────────
const COMMFAIL_SHOW_KEY    = 'navaid.showCommfail';
const COMMFAIL_OPACITY_KEY = 'navaid.commfailOpacity';

window.showCommfail = lsGet(COMMFAIL_SHOW_KEY) === '1';
window.commfailLayerGroup = null;
let commfailOpacity = lsNum(COMMFAIL_OPACITY_KEY, overlayDefaultOpacity());

// Same resolution rule as cvfrImgBase(): commfail-img PNGs ship with every
// preview, so resolve them relative to the document base without stripping.
function commfailImgBase() {
  // Own copy, or the deployed root's when this preview shares it (navAssetBase).
  return navAssetBase('commfail-img');
}

function loadCommfailOverlays() {
  if (commfailLayerGroup) return;
  if (!airfields) return;
  commfailLayerGroup = L.layerGroup();
  for (const af of airfields) {
    const co = af.commfail_overlay;
    if (!co) continue;
    if (!plateAirfieldAllowed(af.name)) continue;
    buildOverlayLayer(commfailImgBase(), co, '4', 'commfail_overlay')
      .addTo(commfailLayerGroup);
  }
}

// ── Aerodrome chart (נספח א' -- "תרשים השדה" / "תרשים המנחת") ────────────────
// The field's own diagram: runways, taxiways, aprons, hotspots. Anchored on its runway
// (scripts/georef-adc.py), drawn like the other airfield plates and one of them at a time.
const ADC_SHOW_KEY = 'navaid.showAdc';
window.showAdc = lsGet(ADC_SHOW_KEY) === '1';
window.adcLayerGroup = null;
function adcImgBase() { return navAssetBase('adc-img'); }
function loadAdcOverlays() {
  if (adcLayerGroup) return;
  if (!airfields) return;
  adcLayerGroup = L.layerGroup();
  for (const af of airfields) {
    const ov = af.adc_overlay;
    if (!ov) continue;
    if (!plateAirfieldAllowed(af.name)) continue;
    buildOverlayLayer(adcImgBase(), ov, '2', 'adc_overlay').addTo(adcLayerGroup);
  }
}
function applyCommfailOpacity(v) {
  commfailOpacity = v;
  const valEl = document.getElementById('commfail-opacity-val');
  if (valEl) valEl.textContent = Math.round(v * 100) + '%';
  if (commfailLayerGroup) commfailLayerGroup.eachLayer(l => l.setOpacity(v));
}

// ── Per-airfield plate filter ("Show plates for") ────────────────────────────
// Airfield plates of the same type overlap for close fields (e.g. LLKS & LLIB
// CVFR). This picker limits every plate overlay to a single airfield.
const PLATE_AIRFIELD_KEY = 'navaid.plateAirfield';
window.plateAirfield = (() => {
  try { return lsGet(PLATE_AIRFIELD_KEY) || ''; } catch (_) { return ''; }
})();
const PLATE_OTYPES = ['circuit_overlay', 'training_overlay', 'cvfr_overlay',
                      'heli_overlay', 'commfail_overlay', 'adc_overlay'];

function plateFields() {
  return (window.airfields || [])
    .filter(a => a.name && PLATE_OTYPES.some(t => a[t])).map(a => a.name);
}
// First & last airfield (with plates) appearing as route waypoints.
function routeEndpointAirfields() {
  const set = new Set();
  const have = new Set(plateFields());
  const wps = (typeof state === 'object' && state && Array.isArray(state.waypoints))
    ? state.waypoints : [];
  const on = wps.map(w => w && w.name).filter(n => have.has(n));
  if (on.length) { set.add(on[0]); set.add(on[on.length - 1]); }
  return set;
}
// '' = every field; 'auto' = route first/last airfield; else a single ICAO.
function plateAirfieldAllowed(name) {
  if (window.plateAirfield === 'auto') {
    // With no route (or none of its waypoints on a plate-carrying airfield)
    // a saved 'auto' must not silently blank every plate toggle — fall back
    // to showing every field until the route provides endpoints.
    const ends = routeEndpointAirfields();
    return ends.size ? ends.has(name) : true;
  }
  if (window.plateAirfield) return name === window.plateAirfield;
  return true;
}

function populatePlateAirfieldSelect() {
  const sel = document.getElementById('plate-airfield');
  if (!sel || !window.airfields) return;
  const names = airfields.filter(a => a.name && PLATE_OTYPES.some(t => a[t]))
    .map(a => a.name).sort();
  const allLabel = (typeof S === 'object' && S.tbPlateAirfieldAll) || 'All airfields';
  sel.innerHTML = '';
  const optAll = document.createElement('option');
  optAll.value = ''; optAll.textContent = allLabel; sel.appendChild(optAll);
  const autoLabel = (typeof S === 'object' && S.tbPlateAirfieldAuto) || 'Auto (route start + end)';
  const optAuto = document.createElement('option');
  optAuto.value = 'auto'; optAuto.textContent = autoLabel; sel.appendChild(optAuto);
  const labelField = (typeof S === 'object' && S.airfieldLabelField) || 'en';
  for (const name of names) {
    const af = airfields.find(a => a.name === name);
    const label = af && af[labelField] ? name + ' \u00b7 ' + af[labelField] : name;
    const o = document.createElement('option'); o.value = name; o.textContent = label;
    sel.appendChild(o);
  }
  // A saved filter for an unknown field falls back to "all".
  window.plateAirfield = (names.includes(window.plateAirfield) || window.plateAirfield === 'auto')
    ? window.plateAirfield : '';
  sel.value = window.plateAirfield;
}

// Rebuild whichever plate layers are shown so they honour the current filter.
function rebuildPlateOverlays() {
  // The align editor may hold a layer inside a group we're about to destroy —
  // deselect it first so its handles can't keep editing an orphaned layer.
  if (window.overlayAlign && typeof overlayAlign.onPlatesRebuilt === 'function') {
    overlayAlign.onPlatesRebuilt();
  }
  const defs = [
    ['showCircuit', 'circuitLayerGroup', loadCircuitOverlays],
    ['showTraining', 'trainingLayerGroup', loadTrainingOverlays],
    ['showCvfr', 'cvfrLayerGroup', loadCvfrOverlays],
    ['showHeli', 'heliLayerGroup', loadHeliOverlays],
    ['showCommfail', 'commfailLayerGroup', loadCommfailOverlays],
    ['showAdc', 'adcLayerGroup', loadAdcOverlays],
  ];
  for (const [, gname] of defs) {
    const g = window[gname]; if (g) g.remove(); window[gname] = null;  // force rebuild
  }
  for (const [flag, gname, load] of defs) {
    if (!window[flag]) continue;
    load(); const g = window[gname]; if (g) g.addTo(map);
  }
}

// Route-aware: when Auto is selected and the route's endpoint airfields change,
// re-filter the shown plates. Called from syncLegs().
let _plateAutoKey = '';
function onRouteChangedForPlates() {
  if (window.plateAirfield !== 'auto') { _plateAutoKey = ''; return; }
  const key = [...routeEndpointAirfields()].sort().join(',');
  if (key === _plateAutoKey) return;
  _plateAutoKey = key;
  rebuildPlateOverlays();
}

(function wirePlateAirfieldSelect() {
  const sel = document.getElementById('plate-airfield');
  if (!sel) return;
  populatePlateAirfieldSelect();
  sel.onchange = () => {
    window.plateAirfield = sel.value;
    try { localStorage.setItem(PLATE_AIRFIELD_KEY, sel.value); } catch (_) {}
    _plateAutoKey = sel.value === 'auto' ? [...routeEndpointAirfields()].sort().join(',') : '';
    rebuildPlateOverlays();
    // Naming one field is asking to look at it: the plates you just chose are drawn around
    // that airfield, and leaving the map where it was showed none of them. Only for a named
    // field -- "all" and "auto" are not a place -- and never while a fix is driving the map.
    if (sel.value === 'auto' || sel.value === 'all') return;
    if (typeof gpsPositionLive === 'function' && gpsPositionLive()) return;
    const af = (airfields || []).find(a => a.name === sel.value);
    if (af && Number.isFinite(af.lat) && Number.isFinite(af.lng)) {
      map.setView([af.lat, af.lng], Math.max(map.getZoom(), tune('plateFieldZoom')));
    }
  };
})();

// ── Overlay align editor ──────────────────────────────────────────────────────
// Lets a user pan / scale / rotate a shown chart overlay by eye. Geometry is
// tracked as { center:[lat,lng], a, b, rot } (a = N-S half-deg, b = E-W half in
// metric deg = lngHalf·cos(lat), rot = degrees) so rotation looks right on the
// map. Edits auto-save as a per-PNG localStorage override (see
// saveOverlayOverride) and can be copied out to bake into airfields.json.
const overlayAlign = (function () {
  const DEG = Math.PI / 180;
  // The instrument sheets are here too: they are the ones most likely to need an eye. A
  // plate whose graticule labels are set differently on each side places a few hundred
  // metres out with residuals that look healthy, and no automatic anchor can see it -- but a
  // pilot can, against the field or a VOR rose the sheet draws.
  const GTYPES = ['circuit_overlay', 'training_overlay', 'cvfr_overlay',
                  'heli_overlay', 'commfail_overlay', 'ifr_overlay', 'adc_overlay'];
  const GVAR = {
    circuit_overlay: 'circuitLayerGroup', training_overlay: 'trainingLayerGroup',
    cvfr_overlay: 'cvfrLayerGroup', heli_overlay: 'heliLayerGroup',
    commfail_overlay: 'commfailLayerGroup', ifr_overlay: 'ifrLayerGroup',
    adc_overlay: 'adcLayerGroup',
  };
  const GLOAD = {
    circuit_overlay: () => loadCircuitOverlays(), training_overlay: () => loadTrainingOverlays(),
    cvfr_overlay: () => loadCvfrOverlays(), heli_overlay: () => loadHeliOverlays(),
    commfail_overlay: () => loadCommfailOverlays(), ifr_overlay: () => loadIfrOverlays(),
    adc_overlay: () => loadAdcOverlays(),
  };
  let active = false, sel = null, editLayer = null, state = null;
  let handles = {}, panel = null, mapClick = null;

  const grp = (t) => window[GVAR[t]];
  const kf = (lat) => Math.cos(lat * DEG);
  const r5 = (n) => Math.round(n * 1e5) / 1e5;

  function corners(st) {
    const kk = kf(st.center[0]), c = Math.cos(st.rot * DEG), s = Math.sin(st.rot * DEG);
    const pt = (x, y) => {
      const xr = x * c - y * s, yr = x * s + y * c;
      return [st.center[0] + yr, st.center[1] + xr / kk];
    };
    return { tl: pt(-st.b, st.a), tr: pt(st.b, st.a),
             bl: pt(-st.b, -st.a), br: pt(st.b, -st.a) };
  }
  function rotHandle(st) {
    const kk = kf(st.center[0]), c = Math.cos(st.rot * DEG), s = Math.sin(st.rot * DEG);
    const y = st.a * 1.25, x = 0, xr = x * c - y * s, yr = x * s + y * c;
    return [st.center[0] + yr, st.center[1] + xr / kk];
  }
  function stateFromGeom(g) {
    if (g.rot) {
      const tl = g.tl, tr = g.tr, bl = g.bl;
      const br = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1]];
      const center = [(tl[0] + br[0]) / 2, (tl[1] + br[1]) / 2];
      const kk = kf(center[0]);
      const ex = (tr[1] - tl[1]) * kk, ey = tr[0] - tl[0];
      const lx = (bl[1] - tl[1]) * kk, ly = bl[0] - tl[0];
      return { center, a: Math.hypot(lx, ly) / 2, b: Math.hypot(ex, ey) / 2,
               rot: Math.atan2(ey, ex) / DEG };
    }
    const center = [(g.sw[0] + g.ne[0]) / 2, (g.sw[1] + g.ne[1]) / 2];
    return { center, a: (g.ne[0] - g.sw[0]) / 2,
             b: (g.ne[1] - g.sw[1]) / 2 * kf(center[0]), rot: 0 };
  }
  function geomFromState(st) {
    if (Math.abs(st.rot) < 0.05) {
      const kk = kf(st.center[0]);
      return { sw: [r5(st.center[0] - st.a), r5(st.center[1] - st.b / kk)],
               ne: [r5(st.center[0] + st.a), r5(st.center[1] + st.b / kk)] };
    }
    const c = corners(st);
    return { tl: c.tl.map(r5), tr: c.tr.map(r5), bl: c.bl.map(r5) };
  }

  function containsPoint(g, ll) {
    if (!g.rot) {
      return ll.lat >= g.sw[0] && ll.lat <= g.ne[0] &&
             ll.lng >= g.sw[1] && ll.lng <= g.ne[1];
    }
    const tl = g.tl, tr = g.tr, bl = g.bl;
    const br = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1]];
    const poly = [tl, tr, br, bl];
    let inside = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const yi = poly[i][0], xi = poly[i][1], yj = poly[j][0], xj = poly[j][1];
      if (((yi > ll.lat) !== (yj > ll.lat)) &&
          (ll.lng < (xj - xi) * (ll.lat - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function geomArea(g) {
    if (!g.rot) return (g.ne[0] - g.sw[0]) * (g.ne[1] - g.sw[1]);
    const st = stateFromGeom(g);
    return st.a * st.b;
  }
  function hitTest(ll) {
    let best = null, bestArea = Infinity;
    for (const t of GTYPES) {
      const G = grp(t);
      if (!G || !map.hasLayer(G)) continue;
      G.eachLayer((l) => {
        if (!l._ovData) return;
        const g = (l === editLayer) ? geomFromState(state) : overlayGeom(l._ovData);
        g.rot = g.rot || !!g.tl;
        if (containsPoint(g, ll)) {
          const area = geomArea(g);
          if (area < bestArea) { bestArea = area; best = l; }
        }
      });
    }
    return best;
  }

  function makeHandle(ll, cls, onDrag) {
    const m = L.marker(ll, {
      draggable: true, keyboard: false, pane: 'markerPane',
      icon: L.divIcon({ className: 'ov-handle ' + cls, iconSize: [18, 18],
                        iconAnchor: [9, 9] }),
    });
    m.on('drag', (e) => { onDrag(e.target.getLatLng()); });
    m.on('dragend', save);
    return m;
  }
  function positionHandles(except) {
    const c = corners(state);
    const pos = { center: state.center, tl: c.tl, tr: c.tr, bl: c.bl, br: c.br,
                  rot: rotHandle(state) };
    for (const key in handles) {
      if (key !== except) handles[key].setLatLng(pos[key]);
    }
  }
  function refresh(except) {
    const c = corners(state);
    editLayer.reposition(c.tl, c.tr, c.bl);
    positionHandles(except);
    updateReadout();
  }
  function fromCorner(ll) {
    const kk = kf(state.center[0]);
    const dx = (ll.lng - state.center[1]) * kk, dy = ll.lat - state.center[0];
    const c = Math.cos(state.rot * DEG), s = Math.sin(state.rot * DEG);
    state.b = Math.max(1e-4, Math.abs(dx * c + dy * s));
    state.a = Math.max(1e-4, Math.abs(-dx * s + dy * c));
  }
  function fromRotate(ll) {
    const kk = kf(state.center[0]);
    const dx = (ll.lng - state.center[1]) * kk, dy = ll.lat - state.center[0];
    state.rot = Math.atan2(dy, dx) / DEG - 90;
  }

  function buildHandles() {
    clearHandles();
    const c = corners(state);
    handles.center = makeHandle(state.center, 'ov-h-center',
      (ll) => { state.center = [ll.lat, ll.lng]; refresh('center'); });
    handles.rot = makeHandle(rotHandle(state), 'ov-h-rot',
      (ll) => { fromRotate(ll); refresh('rot'); });
    for (const key of ['tl', 'tr', 'bl', 'br']) {
      handles[key] = makeHandle(c[key], 'ov-h-corner',
        (ll) => { fromCorner(ll); refresh(key); });
    }
    for (const k in handles) handles[k].addTo(map);
  }
  function clearHandles() {
    for (const k in handles) map.removeLayer(handles[k]);
    handles = {};
  }

  function select(layer) {
    deselect();
    sel = layer;
    state = stateFromGeom(overlayGeom(layer._ovData));
    const G = grp(layer._ovType), c = corners(state);
    editLayer = L.imageOverlay.rotated(layer._ovUrl, c.tl, c.tr, c.bl,
      { opacity: Math.max(0.5, plateOpacity), interactive: false, pane: 'overlayPane' });
    editLayer._ovPng = layer._ovPng; editLayer._ovType = layer._ovType;
    editLayer._ovUrl = layer._ovUrl; editLayer._ovData = layer._ovData;
    G.removeLayer(layer); editLayer.addTo(G);
    buildHandles();
    updatePanel();
  }
  function save() {
    if (sel) saveOverlayOverride(sel._ovPng, geomFromState(state));
  }
  function deselect() {
    if (!sel) return;
    save();
    clearHandles();
    const t = sel._ovType;
    sel = null; editLayer = null; state = null;
    reloadType(t);
  }
  function reloadType(t) {
    const G = grp(t);
    const wasShown = G && map.hasLayer(G);
    if (G) map.removeLayer(G);
    window[GVAR[t]] = null;
    // A type that is switched off is only dropped -- its toggle rebuilds it when shown. Building
    // it here without adding it counted each sheet into "Loading charts…" with no load ever to
    // come (Reset all rebuilds every type), and rebuilding IFR put a plate's points back into
    // navWP while IFR was off.
    if (!wasShown) return;
    GLOAD[t]();
    if (grp(t)) grp(t).addTo(map);
  }

  // ── panel ──
  function updateReadout() {
    if (!panel) return;
    const g = geomFromState(state);
    const ro = panel.querySelector('.ov-readout');
    if (g.sw) {
      ro.textContent = `sw ${g.sw[0]}, ${g.sw[1]}  ne ${g.ne[0]}, ${g.ne[1]}`;
    } else {
      ro.textContent = `rot ${state.rot.toFixed(1)}°  tl ${g.tl[0]}, ${g.tl[1]}`;
    }
  }
  function updatePanel() {
    if (!panel) return;
    const has = !!sel;
    panel.querySelector('.ov-sel').textContent = has
      ? (sel._ovPng + '  (' + sel._ovType.replace('_overlay', '') + ')')
      : (S.ovAlignPick || 'Tap an overlay to select');
    panel.querySelector('.ov-reset-sel').disabled = !has;
    panel.querySelector('.ov-readout').textContent = has ? '' : '';
    if (has) updateReadout();
  }
  function buildPanel() {
    panel = document.createElement('div');
    panel.className = 'ov-align-panel';
    panel.innerHTML =
      '<div class="ov-title">' + (S.ovAlignTitle || 'Align overlays') + '</div>' +
      '<div class="ov-sel"></div>' +
      '<div class="ov-readout"></div>' +
      '<div class="ov-hint">' + (S.ovAlignHint ||
        'Drag centre = move · corners = scale · top dot = rotate') + '</div>' +
      '<div class="ov-btns">' +
        '<button type="button" class="ov-reset-sel">' + (S.ovAlignResetSel || 'Reset this') + '</button>' +
        '<button type="button" class="ov-reset-all">' + (S.ovAlignResetAll || 'Reset all') + '</button>' +
        '<button type="button" class="ov-copy">' + (S.ovAlignCopy || 'Copy coords') + '</button>' +
        '<button type="button" class="ov-done">' + (S.ovAlignDone || 'Done') + '</button>' +
      '</div>';
    document.body.appendChild(panel);
    panel.querySelector('.ov-done').onclick = () => exit();
    panel.querySelector('.ov-reset-sel').onclick = () => {
      if (!sel) return;
      const png = sel._ovPng, t = sel._ovType;
      saveOverlayOverride(png, null);
      clearHandles(); sel = null; editLayer = null; state = null;
      reloadType(t); updatePanel();
    };
    panel.querySelector('.ov-reset-all').onclick = async () => {
      if (!(await appConfirm(S.ovAlignResetAllConfirm || 'Clear all overlay alignments?'))) return;
      localStorage.removeItem(OVERLAY_OVERRIDES_KEY);
      clearHandles(); sel = null; editLayer = null; state = null;
      GTYPES.forEach(reloadType); updatePanel();
    };
    panel.querySelector('.ov-copy').onclick = () => {
      const json = JSON.stringify(overlayOverrides(), null, 2);
      const say = (m) => { if (typeof showToast === 'function') showToast(m); };
      navigator.clipboard.writeText(json).then(
        () => say(S.ovAlignCopied || 'Overlay coords copied'),
        () => say(json));
    };
    updatePanel();
  }

  function enter() {
    if (active) return;
    active = true;
    document.body.classList.add('ov-align-active');
    const cb = document.getElementById('overlay-align-cb');
    if (cb) cb.checked = true;
    buildPanel();
    mapClick = (e) => {
      if (e.originalEvent && e.originalEvent.target &&
          e.originalEvent.target.closest &&
          e.originalEvent.target.closest('.ov-handle')) return;
      const l = hitTest(e.latlng);
      if (l && l !== sel) select(l);
    };
    map.on('click', mapClick);
  }
  function exit() {
    if (!active) return;
    deselect();
    map.off('click', mapClick); mapClick = null;
    if (panel) { panel.remove(); panel = null; }
    document.body.classList.remove('ov-align-active');
    const cb = document.getElementById('overlay-align-cb');
    if (cb) cb.checked = false;
    active = false;
  }
  function toggle() { active ? exit() : enter(); }

  // External hook: plate layer groups are being rebuilt (filter change /
  // Auto route-follow) — drop the current selection so edits can't target a
  // detached layer.
  function onPlatesRebuilt() { if (sel) deselect(); }
  return { toggle, enter, exit, isActive: () => active, onPlatesRebuilt };
})();
window.overlayAlign = overlayAlign;

// Hidden tool, like ?editor=1 / ?tune=1: the align toggle only appears with
// ?align=1 in the URL. Otherwise its group stays hidden and unwired.
(function wireOverlayAlignToggle() {
  if (!/[?&]align=1\b/.test(location.search)) return;
  const group = document.getElementById('overlay-align-group');
  const cb = document.getElementById('overlay-align-cb');
  if (!group || !cb) return;
  group.hidden = false;
  cb.onchange = () => { cb.checked ? overlayAlign.enter() : overlayAlign.exit(); };
})();

// ── Shared airfield-plate opacity ─────────────────────────────────────────────
// The five plate overlays (circuit, training, CVFR, helicopter, comm-failure)
// are mutually exclusive, so one slider at the top of the "Airfield plates"
// frame drives whichever plate is showing. All plate imageOverlays are created
// with `plateOpacity`, and this applies live to every plate layer group.
const PLATE_OPACITY_KEY = 'navaid.plateOpacity';
let plateOpacity = (() => {
  const v = parseFloat(lsGet(PLATE_OPACITY_KEY));
  if (!isNaN(v)) return v;
  // One-time migration: adopt a value saved under any of the old per-layer
  // opacity keys (before the sliders were united) so customised users keep it.
  for (const k of ['navaid.circuitOpacity', 'navaid.trainingOpacity',
                   'navaid.cvfrOpacity', 'navaid.heliOpacity', 'navaid.commfailOpacity']) {
    const ov = parseFloat(lsGet(k));
    if (!isNaN(ov)) {
      try { localStorage.setItem(PLATE_OPACITY_KEY, String(ov)); } catch (_) {}
      return ov;
    }
  }
  return overlayDefaultOpacity();
})();
function applyPlateOpacity(v) {
  plateOpacity = v;
  const valEl = document.getElementById('plate-opacity-val');
  if (valEl) valEl.textContent = Math.round(v * 100) + '%';
  [circuitLayerGroup, trainingLayerGroup, cvfrLayerGroup, heliLayerGroup, commfailLayerGroup, adcLayerGroup]
    .forEach(g => { if (g) g.eachLayer(l => l.setOpacity(v)); });
}

const AIRFIELDS_KEY = 'navaid.showAirfields';
try {
  const stored = lsGet(AIRFIELDS_KEY);
  if (stored !== null) window.showAirfields =stored === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('airfield-cb').checked = showAirfields;
document.getElementById('airfield-cb').onchange = async e => {
  window.showAirfields =e.target.checked;
  try { localStorage.setItem(AIRFIELDS_KEY, showAirfields ? '1' : '0'); }
  catch (err) { /* storage unavailable */ }
  if (showAirfields) {
    await loadAirfields();
    snapExistingWaypoints();
  }
  draw();
};
// A row with a slider in it gets marked as one, so the stylesheet can give the slider a
// line of its own on a phone. Marked here rather than with :has() in CSS: the APK's WebView
// is whatever Android shipped, and a selector that silently does nothing there would leave
// exactly the 24px-wide sliders this is fixing.
(function markSliderRows() {
  for (const range of document.querySelectorAll('#toolbar .navtoggle input[type="range"]')) {
    const row = range.closest('.navtoggle');
    if (row) row.classList.add('navtoggle-slider');
  }
}());

// --- AIP airspace (prohibited / restricted / TMA) toggle (Extra layers) ---
const AIRSPACE_KEY = 'navaid.showAirspace';
try {
  const stored = lsGet(AIRSPACE_KEY);
  if (stored !== null) window.showAirspace = stored === '1';
  else if (typeof tune === 'function') window.showAirspace = tune('defaultShowAirspace') === true;
} catch (e) { /* storage unavailable */ }
const airspaceCb = document.getElementById('airspace-cb');
if (airspaceCb) {
  airspaceCb.checked = showAirspace;
  airspaceCb.onchange = e => {
    window.showAirspace = e.target.checked;
    try { localStorage.setItem(AIRSPACE_KEY, showAirspace ? '1' : '0'); }
    catch (err) { /* storage unavailable */ }
    // Asking again deserves an answer again: the load-failure warning is said once per
    // outage, and without this the second look at a still-broken layer is a silent empty map.
    if (showAirspace && typeof airspaceWarningReset === 'function') airspaceWarningReset();
    draw();          // drawAirspace() lazy-loads the dataset on the first draw that needs it
  };
}

// --- Airways (AIP ENR 3.1) toggle (Airspace group) ---
const AIRWAYS_KEY = 'navaid.showAirways';
try {
  const stored = lsGet(AIRWAYS_KEY);
  if (stored !== null) window.showAirways = stored === '1';
  else if (typeof tune === 'function') window.showAirways = tune('defaultShowAirways') === true;
} catch (e) { /* storage unavailable */ }
const airwaysCb = document.getElementById('airways-cb');
if (airwaysCb) {
  airwaysCb.checked = showAirways;
  airwaysCb.onchange = e => {
    window.showAirways = e.target.checked;
    try { localStorage.setItem(AIRWAYS_KEY, showAirways ? '1' : '0'); }
    catch (err) { /* storage unavailable */ }
    if (showAirways && typeof airwaysWarningReset === 'function') airwaysWarningReset();
    draw();          // drawAirways() lazy-loads the dataset on the first draw that needs it
  };
}

// --- SIGMET overlay toggle (Extra layers) -------------------------------
// The SIGMET areas the feed gives as polygons, drawn dashed in their hazard colour. Off by
// default (the feed covers the neighbouring FIRs too); the list's "show on map" turns it on.
const SIGMET_KEY = 'navaid.showSigmet';
try {
  const stored = lsGet(SIGMET_KEY);
  if (stored !== null) window.showSigmet = stored === '1';
  else if (typeof tune === 'function') window.showSigmet = tune('defaultShowSigmet') === true;
} catch (e) { /* storage unavailable */ }
const sigmetCb = document.getElementById('sigmet-cb');
// Feed freshness under each toggle, as the NOTAM layer shows it: whenever the feed has loaded,
// with the layer on or off (the age is part of deciding whether to show it). Older than
// metStaleHours, it turns into the same amber caution as a stale NOTAM feed.
function metStale(t) {
  const h = typeof tune === 'function' ? tune('metStaleHours') : 2;
  return h > 0 && !!t && !isNaN(t) && (Date.now() - t.getTime()) / 3600000 > h;
}
function refreshMetUpdated(kind) {
  const el = document.getElementById(kind + '-updated');
  if (!el) return;
  const meta = kind === 'sigmet' ? window.sigmetMeta : window.airmetMeta;
  const t = meta && meta.generatedAt ? new Date(meta.generatedAt) : null;
  let txt = (t && !isNaN(t) && typeof S.notamUpdated === 'function')
    ? S.notamUpdated((typeof notamStampUtc === 'function' ? notamStampUtc(t) : t.toISOString().slice(0, 16).replace('T', ' ') + 'Z')) : '';
  const stale = !!txt && metStale(t);
  if (stale && S.notamStaleNote) txt += ' \u2014 ' + S.notamStaleNote;
  el.textContent = txt;
  el.hidden = !txt;
  el.classList.toggle('notam-stale', stale);
}
window.refreshMetUpdated = refreshMetUpdated;
function setMetLayer(kind, on) {
  const key = kind === 'sigmet' ? SIGMET_KEY : AIRMET_KEY;
  const cb = kind === 'sigmet' ? sigmetCb : document.getElementById('airmet-cb');
  if (kind === 'sigmet') window.showSigmet = !!on; else window.showAirmet = !!on;
  try { localStorage.setItem(key, on ? '1' : '0'); } catch (err) { /* storage unavailable */ }
  if (cb) cb.checked = !!on;
  refreshMetUpdated(kind);
  draw();
}
window.setMetLayer = setMetLayer;
if (sigmetCb) {
  sigmetCb.checked = !!window.showSigmet;
  sigmetCb.onchange = e => setMetLayer('sigmet', e.target.checked);
}
function refreshSigmetLayerCount() {
  const n = (typeof activeSigmets === 'function' && typeof metAreaLatLngs === 'function')
    ? activeSigmets().filter(metAreaLatLngs).length : 0;
  setLayerCount('sigmet-layer-count', n);
  setLayerIdle('sigmet-cb', !(typeof sigmetsInLookahead === 'function' && sigmetsInLookahead().length), S.whyNoSigmet);
  refreshMetUpdated('sigmet');
}
window.refreshSigmetLayerCount = refreshSigmetLayerCount;

// --- AIRMET overlay toggle (Extra layers) -------------------------------
// IMS Tel Aviv FIR AIRMETs, drawn as dotted hazard polygons. The group box is hidden until
// the feed reports at least one active AIRMET, the same way the SIGMET list button appears
// only when there is something to show.
const AIRMET_KEY = 'navaid.showAirmet';
try {
  const stored = lsGet(AIRMET_KEY);
  if (stored !== null) window.showAirmet = stored === '1';
  else if (typeof tune === 'function') window.showAirmet = tune('defaultShowAirmet') === true;
} catch (e) { /* storage unavailable */ }
const airmetCb = document.getElementById('airmet-cb');
function refreshAirmetGroup() {
  const group = document.getElementById('airmet-group');
  // The Show AIRMETs toggle stays put like every other layer toggle -- a control must not
  // vanish when its data is momentarily absent. The layer just draws nothing while none is in force.
  if (group) group.hidden = false;
  // What the layer draws: an AIRMET without a usable area (metAreaLatLngs) is listed in Charts,
  // not drawn, so -- like the SIGMET layer -- it is not counted on the map toggle.
  setLayerCount('airmet-count', (typeof activeAirmets === 'function' && typeof metAreaLatLngs === 'function')
    ? activeAirmets().filter(metAreaLatLngs).length : 0);
  setLayerIdle('airmet-cb', !(typeof airmetsInLookahead === 'function' && airmetsInLookahead().length), S.whyNoAirmet);
  if (typeof refreshMetUpdated === 'function') refreshMetUpdated('airmet');
}
if (airmetCb) {
  airmetCb.checked = showAirmet;
  airmetCb.onchange = e => {
    window.showAirmet = e.target.checked;
    try { localStorage.setItem(AIRMET_KEY, showAirmet ? '1' : '0'); }
    catch (err) { /* storage unavailable */ }
    if (typeof refreshMetUpdated === 'function') refreshMetUpdated('airmet');
    draw();
  };
}
// Eager load on boot: reveal the toggle if an AIRMET is active, and draw it if the pilot
// (or the gist default) already had the layer on.
if (typeof loadAirmets === 'function') {
  loadAirmets().then(() => {
    refreshAirmetGroup();
    if (typeof refreshAirmetBtn === 'function') refreshAirmetBtn();
    if (window.showAirmet) draw();
  });
}
window.refreshAirmetGroup = refreshAirmetGroup;
// The decoded-text list lives in Charts, beside the SIGMET button, and appears only when an
// AIRMET is active -- the same pattern SIGMET uses. refreshAirmetGroup already tracks the
// Extra-layers toggle group; this tracks the Charts button.
const airmetBtn = document.getElementById('airmet-btn');
function refreshAirmetBtn() {
  // The list button never disappears either -- it dims when there is nothing to list.
  if (airmetBtn) {
    airmetBtn.hidden = false;
    setButtonWhy(airmetBtn, (typeof airmetsInLookahead === 'function' && airmetsInLookahead().length > 0)
      ? null : (S.whyNoAirmet || 'No AIRMET in force in the next 24 hours'));
  }
  setLayerCount('airmet-btn-count', (typeof activeAirmets === 'function') ? activeAirmets().length : 0);
}
if (airmetBtn) {
  airmetBtn.onclick = () => {
    if (typeof showAirmetDecoded !== 'function') return;
    const now = (typeof activeAirmets === 'function') ? activeAirmets() : [];
    showAirmetDecoded(now.length ? undefined : airmetsInLookahead());
  };
}
window.refreshAirmetBtn = refreshAirmetBtn;

// --- LSA airspace bubbles overlay toggle (Extra layers) ------------------
const LSA_BUBBLES_KEY = 'navaid.showLsaBubbles';
try {
  const stored = lsGet(LSA_BUBBLES_KEY);
  if (stored !== null) window.showLsaBubbles = stored === '1';
} catch (e) { /* storage unavailable */ }
const lsaCb = document.getElementById('lsa-cb');
if (lsaCb) {
  lsaCb.checked = showLsaBubbles;
  lsaCb.onchange = e => {
    window.showLsaBubbles = e.target.checked;
    try { localStorage.setItem(LSA_BUBBLES_KEY, showLsaBubbles ? '1' : '0'); }
    catch (err) { /* storage unavailable */ }
    if (typeof refreshLsaListBtn === 'function') refreshLsaListBtn();  // list button follows the toggle
    draw();   // drawAreas() lazy-loads the areas file if needed
  };
}
// LSA "bubble chart": a list of named bubbles (shown only on the Low Alt layer
// once areas load). Clicking a row zooms to it and highlights it.
function refreshLsaListBtn() {
  const onLsa = typeof layerDataPrefix === 'function' && layerDataPrefix() === 'lsa';
  // The bubbles exist on the Low Alt layer only. The toggle and the list button used to be hidden
  // everywhere else; never hide a button -- dimmed, and a tap says where they are (asked: "never
  // hide buttons").
  const grp = document.getElementById('lsa-group');
  if (grp) grp.hidden = false;
  const offLayer = onLsa ? '' : (S.whyLsaOtherChart || 'LSA bubbles are on the Low Alt chart: switch Chart to it');
  if (typeof setLayerIdle === 'function') setLayerIdle('lsa-cb', !onLsa, offLayer);
  // The list follows the overlay too: with the bubbles off, its "locate" would zoom to a bubble
  // that is not drawn (drawAreas early-returns) -- so it is dimmed then, with the reason.
  const btn = document.getElementById('lsa-list-btn');
  if (btn) {
    btn.hidden = false;
    setButtonWhy(btn, offLayer || (!showLsaBubbles ? (S.whyLsaBubblesOff || 'Turn on Show LSA bubbles first')
      : (!(Array.isArray(areas) && areas.length > 0) ? (S.whyLsaNoAreas || 'The LSA bubbles have not loaded yet') : null)));
  }
}
function showLsaChart() {
  if (typeof closeOpenChartModals === 'function') closeOpenChartModals();
  const list = Array.isArray(areas) ? areas : [];
  // Reuse the shared modal builder so the LSA list behaves like every other
  // chart: Escape-to-close, drag, click-outside, and closeOpenChartModals().
  const title = (S.lsaModalTitle || 'LSA bubbles') + ' — ' + list.length;
  const { box, close, show } = createDraggableModal(title, 'modal wide lsa-modal', null, { chartKind: 'lsa-list' });
  const ul = document.createElement('div');
  ul.className = 'lsa-list';
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'lsa-empty'; empty.textContent = S.lsaEmpty || 'No LSA areas on this layer.';
    ul.appendChild(empty);
  }
  list.forEach((a, i) => {
    const row = document.createElement('button');
    row.type = 'button'; row.className = 'lsa-row';
    if (a.active === 'weekend') row.classList.add('lsa-row-weekend');
    const base = (typeof areaLabel === 'function' && areaLabel(a)) ||
      ((S.lsaUnnamed || 'Unnamed area') + ' #' + (i + 1));
    row.textContent = a.active === 'weekend' ? (base + ' · ' + (S.lsaWeekend || 'weekend')) : base;
    row.onclick = () => {
      try {
        const b = L.latLngBounds(a.coords.map(c => L.latLng(c[0], c[1])));
        map.fitBounds(b, fitOpts('fitAreaPaddingPx', 'fitAreaMaxZoom'));
      } catch (err) { /* */ }
      window.__lsaHighlight = a; draw();
      setTimeout(() => { if (window.__lsaHighlight === a) { window.__lsaHighlight = null; draw(); } }, 2000);
      close();
    };
    ul.appendChild(row);
  });
  box.appendChild(ul);
  show();
}
const lsaListBtn = document.getElementById('lsa-list-btn');
if (lsaListBtn) lsaListBtn.onclick = showLsaChart;
refreshLsaListBtn();

// Shown while an Extra-layers plate overlay is fetching its airfield data / building its
// image layers, so the toggle doesn't sit silent before anything appears.
//
// This used to be a toast of its own, which meant a pilot turning on a layer saw TWO
// notices in two wordings for one wait: this one, and the marker the plates themselves
// raise as each image loads. It now feeds that same counted marker, so the wait is
// announced once and stays up until the last plate is in.
let _chartsLoadingOn = false;
const _chartsLoadingOwners = new Set();
let _chartsLoadingGeneration = 0;
function chartsLoadingRefresh() {
  const active = _chartsLoadingOwners.size > 0;
  if (active === _chartsLoadingOn) return;
  _chartsLoadingOn = active;
  overlayLoadingTick(active ? 1 : -1);
}
function chartsLoading(on, owner) {
  const key = owner || 'charts';
  if (on) _chartsLoadingOwners.add(key);
  else _chartsLoadingOwners.delete(key);
  chartsLoadingRefresh();
}
function chartsLoadingStart(group) {
  const owner = { group, generation: ++_chartsLoadingGeneration };
  chartsLoading(true, owner);
  return owner;
}
function chartsLoadingCancelGroup(group) {
  for (const owner of _chartsLoadingOwners) {
    if (owner && owner.group === group) _chartsLoadingOwners.delete(owner);
  }
  chartsLoadingRefresh();
}
// Keep the indicator up until the overlay group's images have actually loaded
// (the perceptible wait is the chart PNGs, not just adding the layer), then
// dismiss. A timeout guards against an image that never loads.
function chartsLoadingUntilReady(group, owner) {
  if (!group) { chartsLoading(false, owner); return; }
  let pending = 0, done = false;
  const finish = () => { if (!done) { done = true; chartsLoading(false, owner); } };
  group.eachLayer(l => {
    const img = l && l._image;
    if (img && img.complete && img.naturalWidth) return;   // already loaded
    if (l && l.once) { pending++; l.once('load error', () => { if (--pending <= 0) finish(); }); }
  });
  if (pending === 0) finish(); else setTimeout(finish, 8000);
}
// Circuit overlay toggle
(function () {
  const cb       = document.getElementById('circuit-cb');
  const controls = document.getElementById('circuit-controls');
  const opEl     = document.getElementById('circuit-opacity');
  const opReset  = document.getElementById('circuit-opacity-reset');

  if (cb) {
    cb.checked = showCircuit;
    if (controls) controls.hidden = !showCircuit;

    cb.onchange = async function (e) {
      window.showCircuit = e.target.checked;
      try { localStorage.setItem(CIRCUIT_SHOW_KEY, showCircuit ? '1' : '0'); } catch (_) {}
      if (controls) controls.hidden = !showCircuit;
      if (showCircuit) {
        const loadingOwner = chartsLoadingStart('circuit');
        if (!airfields) await loadAirfields();
        // Re-check: a toggle-off (or mutual-exclusion switch) during the
        // cold-start await would otherwise leave an orphaned overlay.
        if (!window.showCircuit) { chartsLoading(false, loadingOwner); return; }
        loadCircuitOverlays();
        if (circuitLayerGroup) circuitLayerGroup.addTo(map);
        chartsLoadingUntilReady(circuitLayerGroup, loadingOwner);
      } else {
        if (circuitLayerGroup) circuitLayerGroup.remove();
        chartsLoadingCancelGroup('circuit');
      }
    };
  }

  if (opEl) {
    opEl.value = String(circuitOpacity);
    applyCircuitOpacity(circuitOpacity);    // sets val label on load
    opEl.oninput = function () {
      const v = parseFloat(opEl.value);
      try { localStorage.setItem(CIRCUIT_OPACITY_KEY, String(v)); } catch (_) {}
      applyCircuitOpacity(v);
    };
  }

  if (opReset) {
    opReset.onclick = function () {
      if (!opEl) return;
      opEl.value = String(overlayDefaultOpacity());
      try { localStorage.setItem(CIRCUIT_OPACITY_KEY, String(overlayDefaultOpacity())); } catch (_) {}
      applyCircuitOpacity(overlayDefaultOpacity());
    };
  }
})();
// Training-area overlay toggle
(function () {
  const cb       = document.getElementById('training-cb');
  const controls = document.getElementById('training-controls');
  const opEl     = document.getElementById('training-opacity');
  const opReset  = document.getElementById('training-opacity-reset');

  if (cb) {
    cb.checked = showTraining;
    if (controls) controls.hidden = !showTraining;

    cb.onchange = async function (e) {
      window.showTraining = e.target.checked;
      try { localStorage.setItem(TRAINING_SHOW_KEY, showTraining ? '1' : '0'); } catch (_) {}
      if (controls) controls.hidden = !showTraining;
      if (showTraining) {
        const loadingOwner = chartsLoadingStart('training');
        if (!airfields) await loadAirfields();
        // Re-check: a toggle-off (or mutual-exclusion switch) during the
        // cold-start await would otherwise leave an orphaned overlay.
        if (!window.showTraining) { chartsLoading(false, loadingOwner); return; }
        loadTrainingOverlays();
        if (trainingLayerGroup) trainingLayerGroup.addTo(map);
        chartsLoadingUntilReady(trainingLayerGroup, loadingOwner);
      } else {
        if (trainingLayerGroup) trainingLayerGroup.remove();
        chartsLoadingCancelGroup('training');
      }
    };
  }

  if (opEl) {
    opEl.value = String(trainingOpacity);
    applyTrainingOpacity(trainingOpacity);    // sets val label on load
    opEl.oninput = function () {
      const v = parseFloat(opEl.value);
      try { localStorage.setItem(TRAINING_OPACITY_KEY, String(v)); } catch (_) {}
      applyTrainingOpacity(v);
    };
  }

  if (opReset) {
    opReset.onclick = function () {
      if (!opEl) return;
      opEl.value = String(overlayDefaultOpacity());
      try { localStorage.setItem(TRAINING_OPACITY_KEY, String(overlayDefaultOpacity())); } catch (_) {}
      applyTrainingOpacity(overlayDefaultOpacity());
    };
  }
})();
// CVFR routes / comm-failure overlay toggle
(function () {
  const cb       = document.getElementById('cvfr-cb');
  const controls = document.getElementById('cvfr-controls');
  const opEl     = document.getElementById('cvfr-opacity');
  const opReset  = document.getElementById('cvfr-opacity-reset');

  if (cb) {
    cb.checked = showCvfr;
    if (controls) controls.hidden = !showCvfr;

    cb.onchange = async function (e) {
      window.showCvfr = e.target.checked;
      try { localStorage.setItem(CVFR_SHOW_KEY, showCvfr ? '1' : '0'); } catch (_) {}
      if (controls) controls.hidden = !showCvfr;
      if (showCvfr) {
        const loadingOwner = chartsLoadingStart('cvfr');
        if (!airfields) await loadAirfields();
        // Re-check: a toggle-off (or mutual-exclusion switch) during the
        // cold-start await would otherwise leave an orphaned overlay.
        if (!window.showCvfr) { chartsLoading(false, loadingOwner); return; }
        loadCvfrOverlays();
        if (cvfrLayerGroup) cvfrLayerGroup.addTo(map);
        chartsLoadingUntilReady(cvfrLayerGroup, loadingOwner);
      } else {
        if (cvfrLayerGroup) cvfrLayerGroup.remove();
        chartsLoadingCancelGroup('cvfr');
      }
    };
  }

  if (opEl) {
    opEl.value = String(cvfrOpacity);
    applyCvfrOpacity(cvfrOpacity);    // sets val label on load
    opEl.oninput = function () {
      const v = parseFloat(opEl.value);
      try { localStorage.setItem(CVFR_OPACITY_KEY, String(v)); } catch (_) {}
      applyCvfrOpacity(v);
    };
  }

  if (opReset) {
    opReset.onclick = function () {
      if (!opEl) return;
      opEl.value = String(overlayDefaultOpacity());
      try { localStorage.setItem(CVFR_OPACITY_KEY, String(overlayDefaultOpacity())); } catch (_) {}
      applyCvfrOpacity(overlayDefaultOpacity());
    };
  }
})();
// Helicopter routes overlay toggle
(function () {
  const cb       = document.getElementById('heli-cb');
  const controls = document.getElementById('heli-controls');
  const opEl     = document.getElementById('heli-opacity');
  const opReset  = document.getElementById('heli-opacity-reset');

  if (cb) {
    cb.checked = showHeli;
    if (controls) controls.hidden = !showHeli;

    cb.onchange = async function (e) {
      window.showHeli = e.target.checked;
      try { localStorage.setItem(HELI_SHOW_KEY, showHeli ? '1' : '0'); } catch (_) {}
      if (controls) controls.hidden = !showHeli;
      if (showHeli) {
        const loadingOwner = chartsLoadingStart('heli');
        if (!airfields) await loadAirfields();
        // Re-check: a toggle-off (or mutual-exclusion switch) during the
        // cold-start await would otherwise leave an orphaned overlay.
        if (!window.showHeli) { chartsLoading(false, loadingOwner); return; }
        loadHeliOverlays();
        if (heliLayerGroup) heliLayerGroup.addTo(map);
        chartsLoadingUntilReady(heliLayerGroup, loadingOwner);
      } else {
        if (heliLayerGroup) heliLayerGroup.remove();
        chartsLoadingCancelGroup('heli');
      }
    };
  }

  if (opEl) {
    opEl.value = String(heliOpacity);
    applyHeliOpacity(heliOpacity);    // sets val label on load
    opEl.oninput = function () {
      const v = parseFloat(opEl.value);
      try { localStorage.setItem(HELI_OPACITY_KEY, String(v)); } catch (_) {}
      applyHeliOpacity(v);
    };
  }

  if (opReset) {
    opReset.onclick = function () {
      if (!opEl) return;
      opEl.value = String(overlayDefaultOpacity());
      try { localStorage.setItem(HELI_OPACITY_KEY, String(overlayDefaultOpacity())); } catch (_) {}
      applyHeliOpacity(overlayDefaultOpacity());
    };
  }
})();
// Comm-failure entry overlay toggle
(function () {
  const cb       = document.getElementById('commfail-cb');
  const controls = document.getElementById('commfail-controls');
  const opEl     = document.getElementById('commfail-opacity');
  const opReset  = document.getElementById('commfail-opacity-reset');

  if (cb) {
    cb.checked = showCommfail;
    if (controls) controls.hidden = !showCommfail;

    cb.onchange = async function (e) {
      window.showCommfail = e.target.checked;
      try { localStorage.setItem(COMMFAIL_SHOW_KEY, showCommfail ? '1' : '0'); } catch (_) {}
      if (controls) controls.hidden = !showCommfail;
      if (showCommfail) {
        const loadingOwner = chartsLoadingStart('commfail');
        if (!airfields) await loadAirfields();
        // Re-check: a toggle-off (or mutual-exclusion switch) during the
        // cold-start await would otherwise leave an orphaned overlay.
        if (!window.showCommfail) { chartsLoading(false, loadingOwner); return; }
        loadCommfailOverlays();
        if (commfailLayerGroup) commfailLayerGroup.addTo(map);
        chartsLoadingUntilReady(commfailLayerGroup, loadingOwner);
      } else {
        if (commfailLayerGroup) commfailLayerGroup.remove();
        chartsLoadingCancelGroup('commfail');
      }
    };
  }

  if (opEl) {
    opEl.value = String(commfailOpacity);
    applyCommfailOpacity(commfailOpacity);    // sets val label on load
    opEl.oninput = function () {
      const v = parseFloat(opEl.value);
      try { localStorage.setItem(COMMFAIL_OPACITY_KEY, String(v)); } catch (_) {}
      applyCommfailOpacity(v);
    };
  }

  if (opReset) {
    opReset.onclick = function () {
      if (!opEl) return;
      opEl.value = String(overlayDefaultOpacity());
      try { localStorage.setItem(COMMFAIL_OPACITY_KEY, String(overlayDefaultOpacity())); } catch (_) {}
      applyCommfailOpacity(overlayDefaultOpacity());
    };
  }
})();
// Aerodrome chart toggle (a hidden state adapter behind the plate-type picker, like the rest).
(function () {
  const cb = document.getElementById('adc-cb');
  if (!cb) return;
  cb.checked = showAdc;
  cb.onchange = async function (e) {
    window.showAdc = e.target.checked;
    try { localStorage.setItem(ADC_SHOW_KEY, showAdc ? '1' : '0'); } catch (_) {}
    if (showAdc) {
      const loadingOwner = chartsLoadingStart('adc');
      if (!airfields) await loadAirfields();
      if (!window.showAdc) { chartsLoading(false, loadingOwner); return; }
      loadAdcOverlays();
      if (adcLayerGroup) adcLayerGroup.addTo(map);
      chartsLoadingUntilReady(adcLayerGroup, loadingOwner);
    } else {
      if (adcLayerGroup) adcLayerGroup.remove();
      chartsLoadingCancelGroup('adc');
    }
  };
})();
// Which map layer, if any, draws a given plate -- the link the "Show on map" button in the
// chart viewer follows. Instrument sheets say so themselves: the builder records the plate
// each overlay was made from. The older families do not, so they are recognised by what the
// CAA calls the sheet, which is the same thing the Charts list shows the pilot.
const PLATE_LAYER_BY_TITLE = [
  // Order matters: "הצטרפות בתקלת קשר מנתיבי CVFR" is a comm-failure sheet that mentions
  // CVFR, so the comm-failure rule has to be asked first. The last rule is deliberately
  // broad -- entry/exit routes are what the CVFR overlay draws, whether the sheet calls them
  // CVFR, "נתיבי כניסה ויציאה" or "נתיבי התובלה הנמוכים".
  [/תרשים השדה|תרשים המנחת|aerodrome chart/i,     'adc-cb'],
  [/הקפה|circuit/i,                              'circuit-cb'],
  [/אזורי ה?אימון|training area/i,               'training-cb'],
  [/תקלת קשר|אובדן קשר|comm-?failure|loss of comm/i, 'commfail-cb'],
  [/מסוק|helicopter/i,                           'heli-cb'],
  [/CVFR|כניסה ויציאה|כניסה-יציאה|התובלה הנמוכים/i, 'cvfr-cb'],
];
function plateMapLayer(filename) {
  if (!filename || !airfields) return null;
  const icao = String(filename).split('_')[0];
  const af = airfields.find(a => a.name === icao);
  if (!af) return null;
  // An instrument sheet: switch the layer on and pick this exact sheet.
  const sheet = (af.ifr_overlays || []).find(o => o.plate === filename);
  if (sheet) {
    return { kind: 'ifr', show: () => {
      const cb = document.getElementById('ifr-cb');
      if (cb && !cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
      setIfrSheet(icao + '|' + sheet.png, { move: true });
      if (typeof window.refreshIfrSheets === 'function') window.refreshIfrSheets();
      const sel = document.getElementById('ifr-sheet');
      if (sel) sel.value = icao + '|' + sheet.png;
    } };
  }
  // One of the older families: it draws that field's sheet of that kind, so the layer plus
  // the airfield filter is the whole answer.
  // The viewer has already loaded these to print the chip; this reads the same cache.
  const meta = (window.plateTitles && window.plateTitles[filename]) || {};
  const text = [meta.he, meta.en, filename].filter(Boolean).join(' ');
  const hit = PLATE_LAYER_BY_TITLE.find(([re]) => re.test(text));
  if (!hit) return null;
  const cbId = hit[1];
  const overlayKey = { 'circuit-cb': 'circuit_overlay', 'training-cb': 'training_overlay',
                       'commfail-cb': 'commfail_overlay', 'heli-cb': 'heli_overlay',
                       'cvfr-cb': 'cvfr_overlay', 'adc-cb': 'adc_overlay' }[cbId];
  if (!af[overlayKey]) return null;               // that field has no such overlay to show
  return { kind: cbId, show: () => {
    const filter = document.getElementById('plate-airfield');
    if (filter && filter.value !== icao) {
      filter.value = icao;
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const cb = document.getElementById(cbId);
    if (cb && !cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
    if (Number.isFinite(af.lat) && Number.isFinite(af.lng) &&
        !(typeof gpsPositionLive === 'function' && gpsPositionLive())) {
      map.setView([af.lat, af.lng], Math.max(map.getZoom(), tune('plateFieldZoom')));
    }
  } };
}
window.plateMapLayer = plateMapLayer;

// The plate layers one airfield has, offered in its inspector (asked for: "in the inspector of
// an airfield, allow adding the extra layers which are available for it"). Only the kinds that
// field actually publishes are listed, and its instrument sheets one by one. The plate layers
// are one-at-a-time (see the mutual-exclusion wiring below), so this is a single choice, and it
// drives the same hidden switches the toolbar picker does -- one implementation of loading,
// persistence and the on-map close button, not two.
const AF_LAYER_TYPES = [
  ['circuit-cb', 'circuit_overlay', 'plateTypeCircuit'],
  ['training-cb', 'training_overlay', 'plateTypeTraining'],
  ['cvfr-cb', 'cvfr_overlay', 'plateTypeCvfr'],
  ['heli-cb', 'heli_overlay', 'plateTypeHeli'],
  ['commfail-cb', 'commfail_overlay', 'plateTypeCommfail'],
  ['adc-cb', 'adc_overlay', 'plateTypeAdc'],
];
function airfieldLayers(af) {
  const out = [];
  if (!af) return out;
  for (const [cbId, key, label] of AF_LAYER_TYPES) {
    if (af[key]) out.push({ value: cbId, label: S[label] || key });
  }
  for (const sheet of (Array.isArray(af.ifr_overlays) ? af.ifr_overlays : [])) {
    if (!sheet || !sheet.png) continue;
    out.push({ value: 'ifr|' + af.name + '|' + sheet.png,
               label: (S.inspLayerIfr || 'Instrument') + ': ' + (sheet.code || sheet.png),
               title: sheet.title || '' });
  }
  return out;
}
// Which of this field's layers is on the map now ('' when none of them is). A layer that is
// on for another field only -- the airfield filter names a different one -- is not this
// field's, and reads as off here.
function airfieldLayerShown(af) {
  if (!af) return '';
  for (const [cbId, key] of AF_LAYER_TYPES) {
    const box = document.getElementById(cbId);
    if (box && box.checked && af[key] && plateAirfieldAllowed(af.name)) return cbId;
  }
  const ifr = document.getElementById('ifr-cb');
  if (ifr && ifr.checked) {
    const chosen = ifrChosen();
    if (chosen && chosen.icao === af.name) return 'ifr|' + ifrKeyOf(chosen);
  }
  return '';
}
function showAirfieldLayer(af, value) {
  if (!af) return;
  const setBox = (id, on) => {
    const box = document.getElementById(id);
    if (!box || box.checked === on) return;
    box.checked = on;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  };
  if (!value) {
    const cur = airfieldLayerShown(af);
    if (cur) setBox(cur.indexOf('ifr|') === 0 ? 'ifr-cb' : cur, false);
    return;
  }
  if (value.indexOf('ifr|') === 0) {
    const key = value.slice(4);
    const ifr = document.getElementById('ifr-cb');
    if (ifr && ifr.checked) setIfrSheet(key, { move: true });
    else { setIfrSheet(key); setBox('ifr-cb', true); }
    if (typeof window.refreshIfrSheets === 'function') window.refreshIfrSheets();
    return;
  }
  // This field's sheet, not every field's: the airfield filter goes to this field, the way
  // "show on map" from its charts already does (plateMapLayer).
  const filter = document.getElementById('plate-airfield');
  if (filter && filter.value !== af.name) {
    filter.value = af.name;
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  }
  setBox(value, true);
}
window.airfieldLayers = airfieldLayers;
window.airfieldLayerShown = airfieldLayerShown;
window.showAirfieldLayer = showAirfieldLayer;
// The inspector's choice follows the map: a layer closed from its ✕, from the toolbar, or
// replaced by another plate reads as such in the open panel, not as still showing.
function syncAirfieldLayerSelect() {
  const sel = document.getElementById('insp-af-layer');
  if (!sel || !Array.isArray(window.airfields)) return;
  const af = airfields.find(a => a.name === sel.dataset.icao);
  if (af) sel.value = airfieldLayerShown(af);
}
for (const id of ['circuit-cb', 'training-cb', 'cvfr-cb', 'heli-cb', 'commfail-cb', 'adc-cb',
                  'ifr-cb', 'ifr-sheet', 'plate-airfield']) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('change', syncAirfieldLayerSelect);
}

// Public NavAid pilots: everyone who ticked Public when sharing (followme.js publicPilots).
// Remembered on this device; the frame goes when the gist switches public sharing off.
(function () {
  const cb = document.getElementById('public-pilots-cb');
  if (!cb) return;
  const KEY = 'navaid.showPublicPilots';
  const offered = () => typeof tune !== 'function' || tune('featureFollowMePublic') !== false;
  const group = document.getElementById('public-pilots-mode');
  const F = () => (window.NavAid && NavAid.followMe) || null;
  const sharingPublic = () => { const f = F(); return !!(f && f.sharing() && f.publicOn()); };
  // Seeing others is the other half of being seen. One control, three answers:
  //   Off         -- nobody shown, and this device is not public;
  //   See others  -- everyone shown without being seen: on a secret pilots link (?pilots=<secret>),
  //                  or for the rest of a share that was public; dimmed otherwise, saying why;
  //   Share & see -- public sharing on (starting a share if none is running) and everyone shown.
  // Public sharing from either place -- this control or the Follow me dialog's Public box -- is
  // Share & see: you are seen, so you see. The hidden checkbox is the viewing choice, remembered
  // on this device.
  const seeAllowed = (P) => P.unlocked() || sharingPublic() || P.keepSeeing();
  const viewing = () => cb.checked || sharingPublic();
  function mode() {
    const P = window.NavAid && NavAid.publicPilots;
    if (!P) return 'off';
    if (sharingPublic()) return 'share';
    if (cb.checked && (P.unlocked() || P.keepSeeing())) return 'see';
    return 'off';
  }
  const apply = () => {
    const P = window.NavAid && NavAid.publicPilots;
    if (!P) return;
    if (group) {
      const m = mode();
      const seeOk = seeAllowed(P);
      const shareOk = typeof followMeOffered !== 'function' || followMeOffered();
      for (const b of group.querySelectorAll('[data-mode]')) {
        const k = b.dataset.mode;
        b.setAttribute('aria-pressed', String(k === m));
        const dim = (k === 'see' && !seeOk) || (k === 'share' && !shareOk);
        b.classList.toggle('is-dim', dim);
        b.setAttribute('aria-disabled', String(dim));
        const tip = { off: S.ppTipOff, see: S.ppTipSee, share: S.ppTipShare }[k] || '';
        b.title = k === 'see' && !seeOk ? (S.tbShowPublicPilotsLocked || tip)
          : k === 'share' && !shareOk ? (S.ppModeNoFollowMe || tip) : tip;
      }
      // What the chosen answer means, in words: three bare labels did not say it (reported).
      const hint = document.getElementById('public-pilots-hint');
      if (hint) hint.textContent = { off: S.ppHintOff, see: S.ppHintSee, share: S.ppHintShare }[m] || '';
    }
    if (viewing() && offered() && P.allowed()) P.start(); else P.stop();
  };
  function setViewing(on) {
    cb.checked = !!on;
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (_) {}
  }
  function choose(k) {
    const f = F(), P = window.NavAid && NavAid.publicPilots;
    if (!f || !P) return;
    if (k === 'off') {
      setViewing(false);
      P.setKeepSeeing(false);
      if (f.publicOn()) {
        f.setPublic(false);
        if (f.sharing() && typeof showToast === 'function') showToast(S.followMePublicOffToast || 'Not public: your link only');
      }
    } else if (k === 'see') {
      if (!seeAllowed(P)) {
        if (typeof showToast === 'function') showToast(S.tbShowPublicPilotsLocked || 'Choose Share & see');
        return;
      }
      // From a public share: off the public channel, still seeing everyone until it ends.
      if (sharingPublic()) P.setKeepSeeing(true);
      setViewing(true);
      if (f.publicOn()) {
        f.setPublic(false);
        if (f.sharing() && typeof showToast === 'function') showToast(S.followMePublicOffToast || 'Not public: your link only');
      }
    } else if (k === 'share') {
      if (typeof followMeOffered === 'function' && !followMeOffered()) {
        if (typeof showToast === 'function') showToast(S.ppModeNoFollowMe || '');
        return;
      }
      const wasPublic = f.publicOn(), wasViewing = cb.checked;
      P.setKeepSeeing(false);
      setViewing(true);
      if (!wasPublic) f.setPublic(true);
      if (f.sharing()) {
        if (typeof showToast === 'function') showToast(S.followMePublicOnToast || 'Public: every NavAid user can see you now');
      } else if (typeof window.followMePress === 'function') {
        // The share itself starts the usual way: the identifier, then the link to hand round.
        // Cancelled there, nothing is left switched on behind the pilot's back.
        apply();
        return window.followMePress().then(() => {
          if (!f.sharing()) {
            if (!wasPublic) f.setPublic(false);
            setViewing(wasViewing);
          }
          apply();
        });
      }
    }
    apply();
  }
  if (group) {
    group.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('[data-mode]') : null;
      if (b) choose(b.dataset.mode);
    });
  }
  cb.checked = lsGet(KEY) === '1';
  window.refreshPublicPilotsFeature = function () {
    const frame = document.getElementById('public-pilots-frame');
    if (frame) frame.hidden = !offered();
    apply();
  };
  // followme.js loads after this file: wire up once everything is there. A secret viewing
  // link (?pilots=<secret>) switches the layer on for this page and fits everyone in view.
  window.addEventListener('load', async () => {
    // index.html has already moved it out of the address (before analytics could report it),
    // into memory only; used once and dropped.
    const secret = window.__navaidPilotsSecret || null;
    try { delete window.__navaidPilotsSecret; } catch (e) { window.__navaidPilotsSecret = undefined; }
    const P = window.NavAid && NavAid.publicPilots;
    if (secret && P && await P.unlock(secret)) {
      cb.checked = true;
      P.fitNext();
    }
    window.refreshPublicPilotsFeature();
  });
}());

// Live traffic toggle. The layer itself only ever draws while a fix is driving the map
// (traffic.js), so this switch says "when I am flying, show it" rather than "show it now".
(function () {
  const cb = document.getElementById('traffic-cb');
  if (!cb) return;
  // traffic.js may not have run yet, so fall back to the same stored-then-default reading
  // it does -- not to `true`, which put the box on while the layer underneath was off.
  // Read through lsGet: with site data blocked, a bare localStorage call throws
  // SecurityError and takes the rest of this file's setup down with it.
  cb.checked = (function () {
    if (typeof trafficEnabled === 'function') return trafficEnabled();
    const stored = lsGet('navaid.showTraffic');
    if (stored === '0') return false;
    if (stored === '1') return true;
    return tune('defaultShowTraffic') !== false;
  })();
  cb.onchange = () => {
    try { localStorage.setItem('navaid.showTraffic', cb.checked ? '1' : '0'); } catch (_) {}
    if (typeof window.trafficRefresh === 'function') window.trafficRefresh();
  };
  // Switched off from the gist: the whole frame goes, not just the tick-box. A lone
  // disabled switch invites a pilot to wonder what is broken. Re-checked when the gist
  // lands, which is after boot.
  window.refreshTrafficFeature = function refreshTrafficFeature() {
    const offered = typeof window.trafficOffered === 'function'
      ? window.trafficOffered() : tune('featureLiveTraffic') === true;
    const usable = typeof window.trafficUsable !== 'function' || window.trafficUsable();
    const frame = cb.closest('.tb-layer-frame');
    // The gist is the only thing that takes the switch away. A browser keeps it, dimmed,
    // with the reason on it: a control that disappears between the phone and the desktop
    // leaves the pilot wondering what else moved.
    if (frame) frame.style.display = offered ? '' : 'none';
    cb.disabled = !usable;
    const label = cb.closest('label');
    if (label) {
      label.classList.toggle('navtoggle-disabled', !usable);   // the app's own dimmed-toggle idiom
      label.title = usable ? (S.tbShowTrafficTitle || '') : (S.tbShowTrafficApkOnly || '');
    }
    if (typeof window.trafficRefresh === 'function') window.trafficRefresh();
  };
  window.refreshTrafficFeature();
})();

// IFR chart toggle + its sheet picker.
(function () {
  const cb = document.getElementById('ifr-cb');
  const sel = document.getElementById('ifr-sheet');
  const opEl = document.getElementById('ifr-opacity');
  const opReset = document.getElementById('ifr-opacity-reset');
  if (!cb) return;
  cb.checked = showIfr;
  const fillSheets = () => {
    if (!sel) return;
    const list = ifrSheets();
    const fields = new Set(list.map(e => e.icao));
    sel.textContent = '';
    for (const entry of list) {
      const opt = document.createElement('option');
      opt.value = ifrKeyOf(entry);
      // The field's name only when more than one is on offer: with the filter on a single
      // field, "LLBG · ILS 08" is that field's name nineteen times over.
      const label = (typeof navName === 'function' ? navName(entry.icao) : entry.icao);
      opt.textContent = fields.size > 1 ? label + ' · ' + entry.sheet.code : entry.sheet.code;
      opt.title = entry.sheet.title || '';
      sel.appendChild(opt);
    }
    const chosen = ifrChosen();
    sel.value = chosen ? ifrKeyOf(chosen) : '';
    sel.disabled = !sel.options.length;
    const row = sel.closest('label');
    if (row) row.hidden = !showIfr || !sel.options.length;
  };
  window.refreshIfrSheets = fillSheets;
  cb.onchange = async function (e) {
    window.showIfr = e.target.checked;
    try { localStorage.setItem(IFR_SHOW_KEY, showIfr ? '1' : '0'); } catch (_) {}
    if (showIfr) {
      const loadingOwner = chartsLoadingStart('ifr');
      if (!airfields) await loadAirfields();
      if (!window.showIfr) { chartsLoading(false, loadingOwner); return; }
      loadIfrOverlays();
      if (ifrLayerGroup) ifrLayerGroup.addTo(map);
      chartsLoadingUntilReady(ifrLayerGroup, loadingOwner);
    } else {
      if (ifrLayerGroup) ifrLayerGroup.remove();
      ifrLayerGroup = null;
      applyIfrPoints(null);                    // the plate's points go with the plate
      chartsLoadingCancelGroup('ifr');
    }
    fillSheets();
  };
  if (sel) sel.onchange = () => { if (sel.value) setIfrSheet(sel.value, { move: true }); };
  if (opEl) {
    opEl.value = String(ifrOpacity);
    applyIfrOpacity(ifrOpacity);
    opEl.oninput = () => {
      const value = parseFloat(opEl.value);
      try { localStorage.setItem(IFR_OPACITY_KEY, String(value)); } catch (_) {}
      applyIfrOpacity(value);
    };
  }
  if (opReset) opReset.onclick = () => {
    if (!opEl) return;
    opEl.value = String(overlayDefaultOpacity());
    try { localStorage.setItem(IFR_OPACITY_KEY, opEl.value); } catch (_) {}
    applyIfrOpacity(parseFloat(opEl.value));
  };
  if (airfields) fillSheets();
  else loadAirfields().then(fillSheets).catch(() => {});
})();

// Airfield-plate overlays are mutually exclusive — only one plate layer shows at
// a time, so turning one on turns the others off (each toggle's own change
// handler then removes its layer + persists the off state).
(function () {
  // The instrument chart is in this group too, even though it lives in a section of its
  // own: an approach plate and a VFR entry sheet drawn over each other are two pictures of
  // the same few miles, and neither can be read through the other. One chart at a time.
  const boxes = ['circuit-cb', 'training-cb', 'cvfr-cb', 'heli-cb', 'commfail-cb', 'adc-cb', 'ifr-cb']
    .map(id => document.getElementById(id))
    .filter(Boolean);
  for (const cb of boxes) {
    cb.addEventListener('change', () => {
      if (!cb.checked) return;
      for (const other of boxes) {
        if (other !== cb && other.checked) {
          other.checked = false;
          other.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    });
  }
})();
// The five VFR airfield plates are one choice, not five independent layers. Keep their
// established checkboxes as state adapters so saved settings, chart shortcuts and each
// loader retain one implementation; this compact pair is the visible control.
(function wirePlateTypePicker() {
  const enabled = document.getElementById('plate-enabled-cb');
  const select = document.getElementById('plate-type');
  if (!enabled || !select) return;
  const key = 'navaid.plateType';
  const boxes = Array.from(select.options)
    .map(option => document.getElementById(option.value))
    .filter(Boolean);
  if (!boxes.length) return;
  const selectRow = select.closest('label');
  // "Show plates for" chooses among plates that are not being shown while the box is off, so
  // it goes with the type picker rather than standing there offering a choice about nothing.
  const airfieldRow = document.querySelector('.tb-plate-airfield');
  const saved = lsGet(key);
  const active = boxes.find(box => box.checked);
  select.value = active ? active.id
    : boxes.some(box => box.id === saved) ? saved : boxes[0].id;

  const remember = () => {
    try { localStorage.setItem(key, select.value); } catch (_) {}
  };
  const refresh = () => {
    const shown = boxes.find(box => box.checked);
    enabled.checked = !!shown;
    if (selectRow) selectRow.hidden = !enabled.checked;
    if (airfieldRow) airfieldRow.hidden = !enabled.checked;
    if (shown) {
      select.value = shown.id;
      remember();
    }
  };
  const setBox = (box, checked) => {
    if (!box || box.checked === checked) return;
    box.checked = checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  };

  enabled.onchange = () => {
    if (enabled.checked) {
      setBox(document.getElementById(select.value), true);
    } else {
      for (const box of boxes) setBox(box, false);
    }
    refresh();
  };
  select.onchange = () => {
    remember();
    if (enabled.checked) setBox(document.getElementById(select.value), true);
    refresh();
  };
  for (const box of boxes) box.addEventListener('change', refresh);
  refresh();
  window.refreshPlateTypePicker = refresh;
})();
// Shared airfield-plate opacity slider — one control at the top of the frame
// drives whichever plate overlay is showing.
(function () {
  const opEl    = document.getElementById('plate-opacity');
  const opReset = document.getElementById('plate-opacity-reset');
  if (opEl) {
    opEl.value = String(plateOpacity);
    applyPlateOpacity(plateOpacity);          // sets val label on load
    opEl.oninput = function () {
      const v = parseFloat(opEl.value);
      try { localStorage.setItem(PLATE_OPACITY_KEY, String(v)); } catch (_) {}
      applyPlateOpacity(v);
    };
  }
  if (opReset) {
    opReset.onclick = function () {
      if (!opEl) return;
      opEl.value = String(overlayDefaultOpacity());
      try { localStorage.setItem(PLATE_OPACITY_KEY, String(overlayDefaultOpacity())); } catch (_) {}
      applyPlateOpacity(overlayDefaultOpacity());
    };
  }
})();
// --- VOR/DME overlay + reference selector --------------------------------
const VOR_STATIONS_KEY = 'navaid.showVorStations';
const VOR_LEGACY_KEY = 'navaid.showVor';
const VOR_REF_KEY = 'navaid.vorRef';
const VOR_REF2_KEY = 'navaid.vorRef2';
const vorCb = document.getElementById('vor-cb');
const vorRefRow = document.getElementById('vor-ref-row');
const vorRefSelect = document.getElementById('vor-ref-select');
const vorRefRow2 = document.getElementById('vor-ref-row-2');
const vorRefSelect2 = document.getElementById('vor-ref-select-2');
try {
  const storedStations = lsGet(VOR_STATIONS_KEY);
  const legacyStations = lsGet(VOR_LEGACY_KEY);
  if (storedStations !== null) {
    window.showVorStations = storedStations === '1';
  } else if (legacyStations !== null) {
    window.showVorStations = legacyStations === '1';
    localStorage.setItem(VOR_STATIONS_KEY, window.showVorStations ? '1' : '0');
    localStorage.removeItem(VOR_LEGACY_KEY);
  }
  const ref = lsGet(VOR_REF_KEY);
  if (ref) window.vorRef = ref;
  const ref2 = lsGet(VOR_REF2_KEY);
  if (ref2) window.vorRef2 = ref2;
} catch (e) { /* storage unavailable */ }
function fillVorOptions(sel, current) {
  if (!sel) return;
  sel.innerHTML = '';
  const none = document.createElement('option');
  none.value = '';
  none.textContent = S.vorRefNone || '— none —';
  sel.appendChild(none);
  for (const v of (vors || [])) {
    const opt = document.createElement('option');
    opt.value = v.ident;
    opt.textContent = v.ident + ' · ' + v.name + ' (' + v.freq + ')';
    sel.appendChild(opt);
  }
  sel.value = current || '';
}
function populateVorRefSelect() {
  fillVorOptions(vorRefSelect, vorRef);
  fillVorOptions(vorRefSelect2, vorRef2);
}
function syncVorUI() {
  if (vorCb) vorCb.checked = showVorStations;
  // The reference selectors are always available: picking a VOR for
  // radial/DME readouts is independent of the map-marker overlay.
  if (vorRefRow) vorRefRow.style.display = '';
  if (vorRefRow2) vorRefRow2.style.display = '';
  populateVorRefSelect();
}
if (vorCb) {
  vorCb.onchange = async e => {
    window.showVorStations = e.target.checked;
    try {
      localStorage.setItem(VOR_STATIONS_KEY, showVorStations ? '1' : '0');
      localStorage.removeItem(VOR_LEGACY_KEY);
    } catch (err) { /* */ }
    if (showVorStations && vors === null) await loadVors();
    syncVorUI();
    draw();
    refreshInspectorIfVisible();   // refresh radial/DME rows
    if (typeof showCenterCoord === 'function') showCenterCoord();
    if (typeof refreshFlightPlan === 'function' && refreshFlightPlan) refreshFlightPlan();
  };
}
if (vorRefSelect) {
  vorRefSelect.onchange = e => {
    setReferenceVor(e.target.value);
    draw();
    refreshInspectorIfVisible();
    if (typeof showCenterCoord === 'function') showCenterCoord();
    // Keep an open flight plan's Radial/DME columns in sync.
    if (typeof refreshFlightPlan === 'function' && refreshFlightPlan) refreshFlightPlan();
  };
}
if (vorRefSelect2) {
  vorRefSelect2.onchange = e => {
    setReferenceVor2(e.target.value);
    draw();
    refreshInspectorIfVisible();
    if (typeof showCenterCoord === 'function') showCenterCoord();
    if (typeof refreshFlightPlan === 'function' && refreshFlightPlan) refreshFlightPlan();
  };
}
// Boot: keep the reference selector populated even when markers are hidden.
loadVors().then(() => {
  syncVorUI();
  retryPendingInspectorSelection();
  if (typeof showCenterCoord === 'function') showCenterCoord();
  if (showVorStations) draw();
});
const FORCE_SNAP_KEY = 'navaid.forceSnap';
try {
  const stored = lsGet(FORCE_SNAP_KEY);
  if (stored !== null) window.forceSnap = stored === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('force-snap-cb').checked = forceSnap;
document.getElementById('force-snap-cb').onchange = e => {
  window.forceSnap = e.target.checked;
  try { localStorage.setItem(FORCE_SNAP_KEY, forceSnap ? '1' : '0'); }
  catch (err) { /* storage unavailable */ }
};
// Toggle buttons standing in for a checkbox (Edit's Auto-route and Snap): a press flips the
// hidden checkbox and fires its change, so its own handler runs exactly as before; aria-pressed
// follows the checkbox, including when the gist default sets it (that dispatches change too).
function refreshToggleButtons() {
  document.querySelectorAll('button[data-toggle-for]').forEach((btn) => {
    const cb = document.getElementById(btn.dataset.toggleFor);
    if (cb) btn.setAttribute('aria-pressed', cb.checked ? 'true' : 'false');
  });
}
document.querySelectorAll('button[data-toggle-for]').forEach((btn) => {
  const cb = document.getElementById(btn.dataset.toggleFor);
  if (!cb) return;
  btn.addEventListener('click', () => {
    // Dimmed (its checkbox is disabled, e.g. Show return path on a route with a turning point):
    // say why rather than do nothing.
    if (cb.disabled) {
      if (btn.title && typeof showToast === 'function') showToast(btn.title);
      return;
    }
    cb.checked = !cb.checked;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  });
  cb.addEventListener('change', refreshToggleButtons);
});
refreshToggleButtons();
window.refreshToggleButtons = refreshToggleButtons;
// Comm-change overlay toggle. The dataset lives in
// the route graph's comm-change nodes and rings are drawn on top of the nav-WP dots
// in draw.js. This key intentionally replaced the legacy
// navaid.showCommChange key so users who had stored the old default-off
// state get the new default-on behavior.
const COMMCHANGE_KEY = 'navaid.showFreqChanges';
try {
  const stored = lsGet(COMMCHANGE_KEY);
  if (stored !== null) window.showCommChange = stored === '1';
} catch (e) { /* storage unavailable */ }
document.getElementById('commchange-cb').checked = showCommChange;
// The radial/DME arrows at the waypoints (draw.js vorFixLines): on unless the pilot turned
// them off; the gist's featureVorFixLines removes the switch.
{
  const cb = document.getElementById('vor-fix-cb');
  if (cb) {
    try { cb.checked = localStorage.getItem('navaid.vorFixLines') !== '0'; } catch (e) { /* storage unavailable */ }
    const label = cb.closest('label');
    const gone = typeof tune === 'function' && tune('featureVorFixLines') === false;
    if (label) label.hidden = gone;
    // The arrow's colour goes with the switch: removed with it, dimmed (saying why) while it is off.
    const color = document.getElementById('vor-fix-color');
    const colorRow = color && color.closest('label');
    const refreshColorRow = () => {
      if (!colorRow) return;
      colorRow.hidden = gone;
      colorRow.classList.toggle('navtoggle-idle', !cb.checked);
      if (typeof setButtonWhy === 'function') setButtonWhy(color, cb.checked ? null : (S.whyVorFixColorOff || 'Shown with Radial/DME at waypoints'));
    };
    refreshColorRow();
    cb.onchange = () => {
      try { localStorage.setItem('navaid.vorFixLines', cb.checked ? '1' : '0'); } catch (e) { /* storage unavailable */ }
      refreshColorRow();
      draw();
    };
  }
}
document.getElementById('commchange-cb').onchange = async e => {
  window.showCommChange = e.target.checked;
  try { localStorage.setItem(COMMCHANGE_KEY, showCommChange ? '1' : '0'); }
  catch (err) { /* storage unavailable */ }
  // Rings draw independently of the nav-WP dot layer but reuse
  // its positions, so load navWP too even when that layer is off.
  if (showCommChange) await Promise.all([loadCommChange(), loadNavWaypoints()]);
  let changed = false;
  if (showCommChange && typeof seedCommChangeNotes === 'function') {
    changed = seedCommChangeNotes();
  }
  if (!showCommChange && state.selected && state.selected.type === 'note') {
    const n = state.notes[state.selected.index];
    if (n && n.cc) {
      state.selected = null;
      showInspector();
    }
  }
  draw();
  if (state.selected && (changed || state.selected.type === 'wp')) showInspector();
};
const THEME_KEY = 'navaid.theme';
let displayTheme = 'light';                 // default light; a stored choice wins below
try {
  const stored = lsGet(THEME_KEY);
  if (stored === 'light' || stored === 'dark') displayTheme = stored;
  if (stored === 'day') displayTheme = 'light';
} catch (e) { /* storage unavailable */ }
function applyDisplayTheme() {
  document.body.classList.toggle('theme-light', displayTheme === 'light');
  document.body.classList.toggle('theme-dark', displayTheme !== 'light');
  // The Zulu clock's default palette is theme-aware (see applyTuningCssVars) and
  // reads the body theme class, so refresh it now that the class is set.
  if (typeof applyTuningCssVars === 'function') applyTuningCssVars();
}
// Settings -> Theme: a Light / Dark choice, the same kind of row as the language beside it.
const THEME_SELECT_EL = document.getElementById('theme-select');
applyDisplayTheme();
if (THEME_SELECT_EL) {
  THEME_SELECT_EL.value = displayTheme === 'light' ? 'light' : 'dark';
  THEME_SELECT_EL.onchange = () => {
    displayTheme = THEME_SELECT_EL.value === 'light' ? 'light' : 'dark';
    applyDisplayTheme();
    try { localStorage.setItem(THEME_KEY, displayTheme); }
    catch (err) { /* storage unavailable */ }
  };
}
// Date format: how every user-visible date is written (navDateFormat / fmtDate in core.js).
// Changing it redraws so a shown stamp -- the NOTAM "updated" line -- re-renders at once.
const DATE_FORMAT_EL = document.getElementById('date-format');
if (DATE_FORMAT_EL) {
  DATE_FORMAT_EL.value = (typeof navDateFormat === 'function') ? navDateFormat() : 'dmy';
  DATE_FORMAT_EL.onchange = () => {
    const v = DATE_FORMAT_EL.value;
    try { localStorage.setItem('navaid.dateFormat', (v === 'mdy' || v === 'ymd') ? v : 'dmy'); }
    catch (err) { /* storage unavailable */ }
    unitSettingChanged();
  };
}
// The date format or the pressure unit changed: everything on screen written with it is written
// again, and the phone widget and the watch are told.
function unitSettingChanged() {
  if (typeof draw === 'function') draw();
  if (typeof refreshNotamListBtn === 'function') refreshNotamListBtn();
  syncNotamTime();                    // the look-ahead clock, and its copies on the map and the panel
  if (window.NavAid && NavAid.refreshMapClock) NavAid.refreshMapClock();
  if (typeof refreshInspectorIfVisible === 'function') refreshInspectorIfVisible();
  if (window.NavAid && NavAid.homeWidget) NavAid.homeWidget.sync();
  if (window.NavAid && NavAid.notamAlerts && NavAid.notamAlerts.sync) NavAid.notamAlerts.sync();
  if (window.NavAid && NavAid.pushAlerts) NavAid.pushAlerts.sync(false);
}
// Clear store: wipe every navaid.* key (routes, saved-route library, all
// settings) from local + session storage, then reload to a clean slate.
// The nuclear reset: wipe every navaid.* key (local + session) and reload to a clean
// slate. Called from the Storage window's last-resort row (showStorageModal). Returns
// false if the pilot backs out of the confirm.
async function navClearLocalStore() {
  if (!(await appConfirm(S.tbClearStoreConfirm ||
    'Delete ALL saved routes and settings stored on this device? This cannot be undone.'))) return false;
  // Suppress the beforeunload/visibilitychange autosave so reload() can't
  // re-persist the in-memory route right after we wipe storage.
  window.__clearingStore = true;
  try {
    Object.keys(localStorage).filter(k => k.indexOf('navaid.') === 0)
      .forEach(k => localStorage.removeItem(k));
    Object.keys(sessionStorage).filter(k => k.indexOf('navaid.') === 0)
      .forEach(k => sessionStorage.removeItem(k));
  } catch (e) { /* storage unavailable */ }
  // The installed app's native copy goes too, or the next launch would put it all back.
  try { if (window.NavAidNativeStore) await window.NavAidNativeStore.forget(); } catch (e) { /* gone */ }
  location.reload();
  return true;
}
window.navClearLocalStore = navClearLocalStore;
// The wipe is reached only from the Settings > Storage window now (the former toolbar
// button in Export/Import was removed), where it is the marked last resort.
const ALPHA_KEY = 'navaid.yellowAlpha';
try {
  const v = parseFloat(lsGet(ALPHA_KEY));
  if (!isNaN(v)) window.yellowAlpha =Math.max(0, Math.min(1, v));
} catch (e) { /* storage unavailable */ }
function updateSliderVal(el, val) {
  const span = document.getElementById(el.id + '-val');
  if (span) span.textContent = val;
}
// Small ↻ button next to a Display slider that restores its HTML-default
// value. Re-fires the slider's own `input` handler so the var, the
// localStorage write, the value label and the redraw all run as if the
// user had dragged it back — no per-slider reset wiring needed.
function addSliderReset(el) {
  if (!el || !el.parentElement) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'slider-reset';
  btn.textContent = '↻';
  btn.title = S.sliderReset || 'Reset to default';
  btn.setAttribute('aria-label', btn.title);
  btn.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    el.value = el.defaultValue;
    // Fire both: many sliders live-update on 'input', but some (e.g. the
    // wind-field altitude) do the real work — a refetch — on 'change'.
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  el.parentElement.appendChild(btn);
}

const YELLOW_EL = document.getElementById('yellow-alpha');
YELLOW_EL.min = '0'; YELLOW_EL.max = '100'; YELLOW_EL.step = '5';
YELLOW_EL.value = Math.round(yellowAlpha * 100);
updateSliderVal(YELLOW_EL, YELLOW_EL.value + '%');
YELLOW_EL.oninput = e => {
  window.yellowAlpha =parseFloat(e.target.value) / 100;
  updateSliderVal(e.target, e.target.value + '%');
  try { localStorage.setItem(ALPHA_KEY, String(yellowAlpha)); }
  catch (err) { /* storage unavailable */ }
  draw();
};

// Kite / cumulative-kite / note fill opacity. This writes the SAME tune key every
// drawing path reads (tune('kiteNoteAlpha') in draw.js), so the value propagates to the
// PNG export and the print sheet with no second code path -- there is one number, not a
// screen one and a paper one.
//
// The slider's default is whatever the gist (or the shipped default) says, not a
// hardcoded 50%: gistKiteAlpha remembers that value so the reset button returns to it,
// and the gist arrives asynchronously, so syncKiteAlphaSlider() re-reads it once the
// remote config lands -- unless the pilot has already chosen their own value.
// Display controls that write TUNE keys (rather than plain globals) have to be re-applied
// after the remote config lands: loadRemoteConfig() writes NavAid.tuning wholesale, and
// the gist ships every one of these keys, so a stored user choice was silently clobbered
// on each load -- the picker still showed the chosen colour while the map drew the gist's.
// Registered here, applied at boot AND again after the gist.
const STORED_TUNE_OVERRIDES = [];
function registerTuneOverride(storageKey, tuneKeys, validate) {
  STORED_TUNE_OVERRIDES.push({ storageKey, keys: tuneKeys, validate });
  applyStoredTuneOverride(STORED_TUNE_OVERRIDES[STORED_TUNE_OVERRIDES.length - 1]);
}
function applyStoredTuneOverride(entry) {
  let stored = null;
  try { stored = lsGet(entry.storageKey); } catch (e) { return null; }
  if (stored === null) return null;
  const v = entry.validate ? entry.validate(stored) : stored;
  if (v === null || v === undefined) return null;
  entry.keys.forEach(k => setTune(k, v));
  return v;
}
// Called after loadRemoteConfig(): the pilot's saved choices outrank the gist.
function reapplyStoredTuneOverrides() {
  for (const entry of STORED_TUNE_OVERRIDES) applyStoredTuneOverride(entry);
}

// Default leg speed. Seeds a new leg that has no earlier leg to copy from, so it
// belongs beside the layer picker rather than in the hidden tuning panel — it is
// the one performance number every pilot needs to set once for their aircraft.
// Registered as a tune override so it outranks the gist and survives its reload.
// Settings -> Pressure unit and Altitude from: two pilot choices read where they are used
// (core.js pressureUnit, gps.js gpsAltSource); here they are shown, saved and applied at once.
(function pressureSettings() {
  const pairs = [['pressure-unit', 'navaid.pressureUnit', () => pressureUnit()],
                 ['alt-source', 'navaid.altSource', () => (typeof gpsAltSource === 'function' ? gpsAltSource() : 'gps')]];
  for (const [id, key, current] of pairs) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.value = current();
    el.addEventListener('change', () => {
      try { localStorage.setItem(key, el.value); } catch (e) { /* storage off: this session only */ }
      if (typeof gpsUpdateReadout === 'function') gpsUpdateReadout();
      if (window.NavAid && NavAid.gpsStatus) NavAid.gpsStatus.tick();
      unitSettingChanged();
    });
  }
}());
const DEFAULTSPEED_KEY = 'navaid.defaultSpeed';
const DEFAULTSPEED_EL = document.getElementById('default-speed');
const defaultSpeedOk = n => Number.isFinite(n) && n >= 20 && n <= 400;
const DEFAULTSPEED_RESET = document.getElementById('default-speed-reset');
function syncDefaultSpeedInput() {
  if (DEFAULTSPEED_EL) DEFAULTSPEED_EL.value = String(Math.round(tune('defaultLegSpeedKt')));
  if (DEFAULTSPEED_RESET) {
    // Back to the default: the gist's speed if it sets one, else the built-in. Dimmed, never
    // hidden, when that is already the speed in force; the title names the number it goes to.
    const base = Math.round(tuneBaseline('defaultLegSpeedKt'));
    DEFAULTSPEED_RESET.disabled = Math.round(tune('defaultLegSpeedKt')) === base;
    const t = S.tbDefaultSpeedReset;
    DEFAULTSPEED_RESET.title = typeof t === 'function' ? t(base) : 'Back to the default (' + base + ' kt)';
  }
}
// Single carry point. The toolbar input is not the only writer of the in-force
// default -- the gist reload, the dev tuning panel (and its per-key reset), and a
// Drive settings win all move it -- and every one of them used to leave the legs
// still tracking it behind at the old number, showing a control whose value the
// route did not match and which the pilot had no reason to touch.
function carryDefaultSpeedToRoute() {
  if (typeof applyDefaultSpeedToAutoLegs !== 'function') return false;
  if (!applyDefaultSpeedToAutoLegs(tune('defaultLegSpeedKt'))) return false;
  if (typeof persist === 'function') persist();
  draw();
  refreshInspectorIfVisible();
  return true;
}
if (DEFAULTSPEED_EL) {
  registerTuneOverride(DEFAULTSPEED_KEY, ['defaultLegSpeedKt'], v => {
    const n = Math.round(Number(v));
    return defaultSpeedOk(n) ? n : null;
  });
  syncDefaultSpeedInput();
  DEFAULTSPEED_EL.onchange = () => {
    const n = Math.round(Number(DEFAULTSPEED_EL.value));
    if (!defaultSpeedOk(n)) { syncDefaultSpeedInput(); return; }   // reject junk, show what is in force
    setTune('defaultLegSpeedKt', n);
    try { localStorage.setItem(DEFAULTSPEED_KEY, String(n)); } catch (e) { /* storage unavailable */ }
    // Carry the legs that never had a speed typed on them, so setting the aircraft's
    // cruise once fixes the whole route rather than only the legs drawn after.
    carryDefaultSpeedToRoute();
    syncDefaultSpeedInput();
  };
  if (DEFAULTSPEED_RESET) {
    DEFAULTSPEED_RESET.onclick = (e) => {
      e.preventDefault();                 // inside a <label>: do not also focus the input
      try { localStorage.removeItem(DEFAULTSPEED_KEY); } catch (err) { /* storage unavailable */ }
      setTune('defaultLegSpeedKt', tuneBaseline('defaultLegSpeedKt'));
      syncDefaultSpeedInput();
      carryDefaultSpeedToRoute();
    };
  }
}

// Magnetic variation (menu, under the default speed). Automatic is the World Magnetic Model
// where the headings are; manual is the pilot's number, degrees east or west. Both are stored
// the way the default speed is -- tune overrides, so the pilot's choice outranks the gist.
const MAGVAR_AUTO_KEY = 'navaid.magVarAuto';
const MAGVAR_MANUAL_KEY = 'navaid.magVarManual';
const magVarMode = document.getElementById('magvar-mode');
const magVarDeg = document.getElementById('magvar-deg');
const magVarEw = document.getElementById('magvar-ew');

function refreshMagVarControl() {
  if (!magVarMode) return;
  const info = typeof magVarInfo === 'function' ? magVarInfo() : null;
  const auto = typeof magVarIsAuto === 'function' ? magVarIsAuto() : true;
  magVarMode.value = auto ? 'auto' : 'manual';
  // The fields hold the variation in force: in automatic the model's, read-only, so the number
  // on screen is always the one the headings use; in manual the pilot's own.
  const east = info && Number.isFinite(info.east) ? info.east : -Number(tune('magneticVariationDeg'));
  if (document.activeElement !== magVarDeg) magVarDeg.value = String(Math.round(Math.abs(east)));
  magVarEw.value = east < 0 ? 'W' : 'E';
  magVarDeg.readOnly = auto;
  magVarEw.disabled = auto;              // a select has no read-only; it shows its value either way
  magVarDeg.classList.toggle('magvar-readonly', auto);
  // Where the automatic value was taken, on the number itself: the row stays one line.
  const from = info && info.auto ? ((S.magVarFrom && S.magVarFrom[info.from]) || info.from) : '';
  magVarDeg.title = from ? (S.tbMagVarAuto || 'Automatic') + ' \u2014 ' + from : (S.tbMagVarManualTitle || '');
}
window.refreshMagVarControl = refreshMagVarControl;
if (magVarMode) {
  registerTuneOverride(MAGVAR_AUTO_KEY, ['magVarAuto'], v => (v === '1' ? true : v === '0' ? false : null));
  registerTuneOverride(MAGVAR_MANUAL_KEY, ['magneticVariationDeg'], v => {
    const n = Number(v);
    return Number.isFinite(n) && Math.abs(n) <= 30 ? n : null;
  });
  const changed = () => {
    refreshMagVarControl();
    // Every heading on the chart and in the plan is drawn through toMagnetic.
    if (typeof draw === 'function') draw();
    refreshInspectorIfVisible();
    if (typeof refreshDial === 'function') refreshDial();
    if (typeof refreshOrientControl === 'function') refreshOrientControl();
  };
  magVarMode.onchange = () => {
    const auto = magVarMode.value === 'auto';
    // Manual starts from the value automatic was using here, not from an old number: the pilot
    // who switches over is adjusting what they see.
    if (!auto && magVarIsAuto()) {
      const mv = currentMagVar();
      setTune('magneticVariationDeg', mv);
      try { localStorage.setItem(MAGVAR_MANUAL_KEY, String(mv)); } catch (e) { /* */ }
    }
    setTune('magVarAuto', auto);
    try { localStorage.setItem(MAGVAR_AUTO_KEY, auto ? '1' : '0'); } catch (e) { /* */ }
    changed();
  };
  const setManual = () => {
    const n = Math.round(Number(magVarDeg.value));                    // whole degrees
    if (!Number.isFinite(n) || n < 0 || n > 30) { refreshMagVarControl(); return; }
    const mv = magVarEw.value === 'W' ? n : -n;              // magnetic = true + mv: east is negative
    setTune('magneticVariationDeg', mv);
    try { localStorage.setItem(MAGVAR_MANUAL_KEY, String(mv)); } catch (e) { /* */ }
    changed();
  };
  magVarDeg.onchange = () => { if (!magVarDeg.readOnly) setManual(); };
  magVarEw.onchange = setManual;
  refreshMagVarControl();
  // In automatic the value follows the aircraft, the route and the map: keep the line, and the
  // magnetic numbers beside the dial and on the orientation button, honest as it moves.
  let lastMv = currentMagVar();
  map.on('moveend', () => {
    if (!magVarIsAuto()) return;
    refreshMagVarControl();
    const mv = currentMagVar();
    if (mv === lastMv) return;
    lastMv = mv;
    if (typeof refreshDial === 'function') refreshDial();
    if (typeof refreshOrientControl === 'function') refreshOrientControl();
  });
}

const KITEALPHA_KEY = 'navaid.legArrowAlpha';
let gistKiteAlpha = tune('kiteNoteAlpha');
const KITEALPHA_EL = document.getElementById('kite-alpha');
function syncKiteAlphaSlider(fromGist) {
  if (!KITEALPHA_EL) return;
  if (fromGist) {
    // Remember what the gist asked for (that is what reset returns to), then let the
    // pilot's stored choice win again -- reapplyStoredTuneOverrides() has already
    // rewritten the tune key by the time this runs.
    gistKiteAlpha = tune('kiteNoteAlpha');
    let stored = null;
    try { stored = lsGet(KITEALPHA_KEY); } catch (e) { /* */ }
    if (stored !== null) return;
  }
  KITEALPHA_EL.value = String(Math.round(tune('kiteNoteAlpha') * 100));
  updateSliderVal(KITEALPHA_EL, KITEALPHA_EL.value + '%');
}
if (KITEALPHA_EL) {
  KITEALPHA_EL.min = '0'; KITEALPHA_EL.max = '100'; KITEALPHA_EL.step = '5';
  registerTuneOverride(KITEALPHA_KEY, ['kiteNoteAlpha'], v => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  });
  syncKiteAlphaSlider();
  KITEALPHA_EL.oninput = e => {
    setTune('kiteNoteAlpha', parseFloat(e.target.value) / 100);
    updateSliderVal(e.target, e.target.value + '%');
    try { localStorage.setItem(KITEALPHA_KEY, String(tune('kiteNoteAlpha'))); }
    catch (err) { /* storage unavailable */ }
    draw();
  };
}

// The identification points' opacity, apart from the leg arrows' (asked: "seperate nav arrow
// opacity and identification point opacity"): the same slider, its own key and tune value.
const RPALPHA_KEY = 'navaid.rpAlpha';
let gistRpAlpha = tune('rpNoteAlpha');
const RPALPHA_EL = document.getElementById('rp-alpha');
function syncRpAlphaSlider(fromGist) {
  if (!RPALPHA_EL) return;
  if (fromGist) {
    gistRpAlpha = tune('rpNoteAlpha');
    let stored = null;
    try { stored = lsGet(RPALPHA_KEY); } catch (e) { /* */ }
    if (stored !== null) return;
  }
  RPALPHA_EL.value = String(Math.round(tune('rpNoteAlpha') * 100));
  updateSliderVal(RPALPHA_EL, RPALPHA_EL.value + '%');
}
if (RPALPHA_EL) {
  RPALPHA_EL.min = '0'; RPALPHA_EL.max = '100'; RPALPHA_EL.step = '5';
  registerTuneOverride(RPALPHA_KEY, ['rpNoteAlpha'], v => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  });
  syncRpAlphaSlider();
  RPALPHA_EL.oninput = e => {
    setTune('rpNoteAlpha', parseFloat(e.target.value) / 100);
    updateSliderVal(e.target, e.target.value + '%');
    try { localStorage.setItem(RPALPHA_KEY, String(tune('rpNoteAlpha'))); }
    catch (err) { /* storage unavailable */ }
    draw();
  };
}

// A swipe up or down that starts on a slider scrolls; it never changes the slider (asked: "When
// scrolling in mobile, a slider moves with finger on a roll up down"). CSS gives vertical pans to
// the page (touch-action: pan-y), but a browser may already have moved the thumb to where the
// finger landed. So until the finger has gone one way or lifted, the slider's own handlers hear
// nothing: putting the number back afterwards did not undo what they had done (one touch on the
// brightness slider switches the phone's own brightness off). Up or down: the thumb goes back,
// and nobody was told. Sideways, or a tap: they hear it then.
(function sliderScrollGuard() {
  const DECIDE_PX = 8, LATE_MS = 400;
  let t = null;          // the touch on a slider: { el, x, y, v, way: null | 'side' | 'scroll', held }
  let after = null;      // a scroll just ended: { el, v, until }, for a change the browser sends late
  let own = false;       // our own event, let through
  const quiet = e => {
    if (own) return;
    if (t && e.target === t.el && t.way !== 'side') {
      t.held = true;
      e.stopImmediatePropagation();
      if (t.way === 'scroll') t.el.value = t.v;
    } else if (after && e.target === after.el && Date.now() < after.until) {
      e.stopImmediatePropagation();
      after.el.value = after.v;
    }
  };
  window.addEventListener('input', quiet, true);
  window.addEventListener('change', quiet, true);
  const tell = (el, type) => {
    own = true;
    try { el.dispatchEvent(new Event(type, { bubbles: true })); } finally { own = false; }
  };
  document.addEventListener('touchstart', e => {
    const el = e.target;
    after = null;
    if (!(el instanceof HTMLInputElement) || el.type !== 'range' || e.touches.length !== 1) { finish(true); return; }
    const p = e.touches[0];
    t = { el, x: p.clientX, y: p.clientY, v: el.value, way: null, held: false };
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', e => {
    if (!t || !e.touches.length) return;
    if (t.way === null) {
      const dx = e.touches[0].clientX - t.x, dy = e.touches[0].clientY - t.y;
      if (Math.hypot(dx, dy) < DECIDE_PX) return;
      t.way = Math.abs(dy) > Math.abs(dx) ? 'scroll' : 'side';
      if (t.way === 'side' && t.held) tell(t.el, 'input');
    }
    if (t.way === 'scroll' && t.el.value !== t.v) t.el.value = t.v;
  }, { capture: true, passive: true });
  // cancelled: the browser took the touch for its own scroll before 8 px said so.
  function finish(cancelled) {
    if (!t) return;
    const { el, v, way, held } = t;
    t = null;
    if (way === 'scroll' || (way === null && cancelled)) {
      if (el.value !== v) el.value = v;
      after = { el, v, until: Date.now() + LATE_MS };
    } else if (way === null && held) { tell(el, 'input'); tell(el, 'change'); }
  }
  document.addEventListener('touchend', () => finish(false), { capture: true, passive: true });
  document.addEventListener('touchcancel', () => finish(true), { capture: true, passive: true });
})();

// Colour pickers for the two fills a pilot actually tweaks: waypoint labels and the leg
// arrows. Both write the tune key the drawing code reads, so screen, PNG export and print
// stay one value -- and both remember the gist/shipped colour so their reset returns to it
// rather than to a hardcoded hex.
function wireColorPicker(elId, tuneKeys, storageKey) {
  const keys = Array.isArray(tuneKeys) ? tuneKeys : [tuneKeys];
  const el = document.getElementById(elId);
  if (!el) return;
  const applyAll = v => keys.forEach(k => setTune(k, v));
  registerTuneOverride(storageKey, keys,
    v => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null));
  el.value = tune(keys[0]);
  el.oninput = () => {
    applyAll(el.value);
    try { localStorage.setItem(storageKey, tune(keys[0])); } catch (e) { /* */ }
    draw();
  };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'slider-reset';
  btn.textContent = '↻';
  btn.title = S.resetToDefault || 'Reset to default';
  btn.setAttribute('aria-label', btn.title);
  btn.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    try { localStorage.removeItem(storageKey); } catch (err) { /* */ }
    // Back to the gist's colour, read now: a value captured at wiring time predates the gist
    // (which lands later, over the network), so reset used to restore the built-in colour.
    keys.forEach(k => setTune(k, tuneBaseline(k)));
    el.value = tune(keys[0]);
    draw();
  };
  el.parentElement.appendChild(btn);
}
// Waypoint colour drives waypointFillColor -- the same fill the Waypoint-opacity slider
// fades. (labelFillColor exists in the registry but nothing draws with it: yellowFill()
// has no callers, which is why pointing the picker at it changed nothing on screen.)
wireColorPicker('waypoint-color', 'waypointFillColor', 'navaid.waypointColor');
// One "leg arrow" control covers the nav arrow AND the cumulative arrow, which carry
// separate fill keys. The RETURN arrows keep their own colours on purpose -- they are
// deliberately different so the return path reads as the return path.
wireColorPicker('leg-arrow-color', ['legKiteFillColor', 'cumKiteFillColor'], 'navaid.legArrowColor');
wireColorPicker('return-arrow-color', ['returnKiteFillColor', 'returnCumKiteFillColor'], 'navaid.returnArrowColor');
wireColorPicker('minute-to-color', ['minuteMarkerToColor'], 'navaid.minuteToColor');
wireColorPicker('minute-from-color', ['minuteMarkerFromColor'], 'navaid.minuteFromColor');
wireColorPicker('rp-color', ['rpNoteFillColor'], 'navaid.rpColor');
wireColorPicker('vor-fix-color', ['vorFixColor'], 'navaid.vorFixColor');
// The way-back colours act only while the return path shows: dimmed otherwise, saying so
// (dim, never hide -- the pilot still finds them where they belong).
function refreshReturnColorRows() {
  for (const id of ['minute-from-color', 'return-arrow-color']) {
    const el = document.getElementById(id);
    const row = el && el.closest('label');
    if (!row) continue;
    const off = !showReturn;
    row.classList.toggle('navtoggle-idle', off);
    if (typeof setButtonWhy === 'function') setButtonWhy(el, off ? (S.whyReturnColorOff || 'Shown with Show return path (B)') : null);
  }
}
window.refreshReturnColorRows = refreshReturnColorRows;
refreshReturnColorRows();
{
  const rc = document.getElementById('ret-cb');
  if (rc) rc.addEventListener('change', () => setTimeout(refreshReturnColorRows, 0));
}

const MAPOPACITY_KEY = 'navaid.mapOpacity.v2';
// `var` (not `let`) so writes from any module via window.mapOpacity reach
// the same binding the export reads — same hazard documented for every
// other mutable global in core.js.
var mapOpacity = 0.8;
function applyMapOpacity() {
  for (const n in layers) {
    if (map.hasLayer(layers[n])) layers[n].setOpacity(mapOpacity);
  }
}
try {
  const v = parseFloat(lsGet(MAPOPACITY_KEY));
  if (!isNaN(v)) mapOpacity = Math.max(0.1, Math.min(1, v));
} catch (e) { /* storage unavailable */ }
const MAPOPACITY_EL = document.getElementById('map-opacity');
MAPOPACITY_EL.min = '10'; MAPOPACITY_EL.max = '100'; MAPOPACITY_EL.step = '5';
MAPOPACITY_EL.value = Math.round(mapOpacity * 100);
updateSliderVal(MAPOPACITY_EL, MAPOPACITY_EL.value + '%');
applyMapOpacity();
MAPOPACITY_EL.oninput = e => {
  mapOpacity = parseFloat(e.target.value) / 100;
  updateSliderVal(e.target, e.target.value + '%');
  applyMapOpacity();
  try { localStorage.setItem(MAPOPACITY_KEY, String(mapOpacity)); }
  catch (err) { /* storage unavailable */ }
};

const WPSIZE_KEY = 'navaid.wpSize';
const WP_SIZE_MIN = 0.1, WP_SIZE_MAX = 2, WP_SIZE_STEP = 0.1;
try {
  const v = parseFloat(lsGet(WPSIZE_KEY));
  if (!isNaN(v)) window.wpSize =Math.max(WP_SIZE_MIN, Math.min(WP_SIZE_MAX, v));
} catch (e) { /* storage unavailable */ }
// Symbol-size readout. Selector 1 IS the printed standard -- the fixed physical sizes
// (7mm waypoint disc, 18.5mm leg arrow, 9.5mm cum arrow, 21x14mm note) are pinned at
// selector 1 and everything else multiplies them. The slider can now go below 1 as well
// as above, so say so when it sits on the standard: departing from it should be visible,
// not silent, because it changes what comes out of the printer.
function sizeSliderVal(v) {
  const n = parseFloat(v);
  const txt = n.toFixed(2);
  return Math.abs(n - 1) < 1e-9 ? txt + ' ' + (S.sliderStandardSuffix || '(standard)') : txt;
}

const WP_EL = document.getElementById('wp-size');
WP_EL.min = String(WP_SIZE_MIN); WP_EL.max = String(WP_SIZE_MAX); WP_EL.step = String(WP_SIZE_STEP);
WP_EL.value = wpSize;
updateSliderVal(WP_EL, sizeSliderVal(wpSize));
WP_EL.oninput = e => {
  window.wpSize =parseFloat(e.target.value);
  updateSliderVal(e.target, sizeSliderVal(e.target.value));
  try { localStorage.setItem(WPSIZE_KEY, String(wpSize)); }
  catch (err) { /* storage unavailable */ }
  draw();
};

// Radial/DME arrows' label size (draw.js vorFixFontPx), the waypoint slider's range.
const VORTEXT_KEY = 'navaid.vorTextScale';
const VORTEXT_MIN = 0.5, VORTEXT_MAX = 2, VORTEXT_STEP = 0.1;
try {
  const v = parseFloat(lsGet(VORTEXT_KEY));
  if (!isNaN(v)) window.vorTextScale = Math.max(VORTEXT_MIN, Math.min(VORTEXT_MAX, v));
} catch (e) { /* storage unavailable */ }
const VORTEXT_EL = document.getElementById('vor-text-size');
if (VORTEXT_EL) {
  VORTEXT_EL.min = String(VORTEXT_MIN); VORTEXT_EL.max = String(VORTEXT_MAX); VORTEXT_EL.step = String(VORTEXT_STEP);
  VORTEXT_EL.value = vorTextScale;
  updateSliderVal(VORTEXT_EL, sizeSliderVal(vorTextScale));
  VORTEXT_EL.oninput = e => {
    window.vorTextScale = parseFloat(e.target.value);
    updateSliderVal(e.target, sizeSliderVal(e.target.value));
    try { localStorage.setItem(VORTEXT_KEY, String(vorTextScale)); } catch (err) { /* storage unavailable */ }
    draw();
  };
}

// Map text size: every chart label drawn on the map (mapTextPx), 1 in the middle-ish of
// 0.6..2 -- small text was the complaint, so the travel leans towards larger.
const MAPTEXT_KEY = 'navaid.mapTextScale';
const MAPTEXT_MIN = 0.6, MAPTEXT_MAX = 2, MAPTEXT_STEP = 0.1;
try {
  const v = parseFloat(lsGet(MAPTEXT_KEY));
  if (!isNaN(v)) window.mapTextScale = Math.max(MAPTEXT_MIN, Math.min(MAPTEXT_MAX, v));
} catch (e) { /* storage unavailable */ }
const MAPTEXT_EL = document.getElementById('map-text-size');
if (MAPTEXT_EL) {
  MAPTEXT_EL.min = String(MAPTEXT_MIN); MAPTEXT_EL.max = String(MAPTEXT_MAX); MAPTEXT_EL.step = String(MAPTEXT_STEP);
  MAPTEXT_EL.value = mapTextScale;
  updateSliderVal(MAPTEXT_EL, sizeSliderVal(mapTextScale));
  MAPTEXT_EL.oninput = e => {
    window.mapTextScale = parseFloat(e.target.value);
    updateSliderVal(e.target, sizeSliderVal(e.target.value));
    try { localStorage.setItem(MAPTEXT_KEY, String(mapTextScale)); } catch (err) { /* storage unavailable */ }
    draw();
  };
}
// ... and whether that text also grows as the map zooms in (on unless the pilot said no).
const MAPTEXT_ZOOM_KEY = 'navaid.mapTextZoom';
try { if (lsGet(MAPTEXT_ZOOM_KEY) === '0') window.mapTextZoomOn = false; } catch (e) { /* storage unavailable */ }
const MAPTEXT_ZOOM_EL = document.getElementById('map-text-zoom-cb');
// Beside the switch: how much the current zoom adds on top of the slider (the slider itself
// keeps the pilot's base size and never moves with the zoom). Empty while the switch is off.
function refreshMapTextZoomVal() {
  const el = document.getElementById('map-text-zoom-val');
  if (!el) return;
  el.textContent = mapTextZoomOn && typeof mapTextZoomFactor === 'function'
    ? S.tbMapTextZoomNow.replace('{f}', mapTextZoomFactor().toFixed(2)) : '';
}
if (MAPTEXT_ZOOM_EL) {
  MAPTEXT_ZOOM_EL.checked = mapTextZoomOn;
  MAPTEXT_ZOOM_EL.onchange = e => {
    window.mapTextZoomOn = !!e.target.checked;
    try { localStorage.setItem(MAPTEXT_ZOOM_KEY, mapTextZoomOn ? '1' : '0'); } catch (err) { /* storage unavailable */ }
    refreshMapTextZoomVal();
    draw();
  };
  refreshMapTextZoomVal();
  map.on('zoomend', refreshMapTextZoomVal);
}

const LEGARROW_KEY = 'navaid.legArrowSize';
// 1.0 sits in the MIDDLE of the travel, not at the start: the range was 1..3, so the
// shipped size was the smallest available and the slider could only enlarge. 0.2..1.8
// on a 0.1 grid keeps 1.0 exactly centred and lands on the tick.
const LEGARROW_MIN = 0.2, LEGARROW_MAX = 1.8, LEGARROW_STEP = 0.1;
try {
  const v = parseFloat(lsGet(LEGARROW_KEY));
  if (!isNaN(v)) window.legArrowSize =Math.max(LEGARROW_MIN, Math.min(LEGARROW_MAX, v));
} catch (e) { /* storage unavailable */ }
const LEGARROW_EL = document.getElementById('leg-arrow-size');
LEGARROW_EL.min = String(LEGARROW_MIN); LEGARROW_EL.max = String(LEGARROW_MAX); LEGARROW_EL.step = String(LEGARROW_STEP);
LEGARROW_EL.value = legArrowSize;
updateSliderVal(LEGARROW_EL, sizeSliderVal(legArrowSize));
LEGARROW_EL.oninput = e => {
  window.legArrowSize =parseFloat(e.target.value);
  updateSliderVal(e.target, sizeSliderVal(e.target.value));
  try { localStorage.setItem(LEGARROW_KEY, String(legArrowSize)); }
  catch (err) { /* storage unavailable */ }
  draw();
};

// Minute markers size: the same scale and grid as the leg arrows, 1.0 in the middle.
const MINSIZE_KEY = 'navaid.minuteMarkerSize';
try {
  const v = parseFloat(lsGet(MINSIZE_KEY));
  if (!isNaN(v)) window.minuteMarkerSize = Math.max(LEGARROW_MIN, Math.min(LEGARROW_MAX, v));
} catch (e) { /* storage unavailable */ }
const MINSIZE_EL = document.getElementById('minute-size');
if (MINSIZE_EL) {
  MINSIZE_EL.min = String(LEGARROW_MIN); MINSIZE_EL.max = String(LEGARROW_MAX); MINSIZE_EL.step = String(LEGARROW_STEP);
  MINSIZE_EL.value = minuteMarkerSize;
  updateSliderVal(MINSIZE_EL, sizeSliderVal(minuteMarkerSize));
  MINSIZE_EL.oninput = e => {
    window.minuteMarkerSize = parseFloat(e.target.value);
    updateSliderVal(e.target, sizeSliderVal(e.target.value));
    try { localStorage.setItem(MINSIZE_KEY, String(minuteMarkerSize)); } catch (err) { /* storage unavailable */ }
    draw();
  };
}

// A slider whose RANGE changed needs a new key, or an out-of-range saved value gets
// silently clamped and the pilot sees a width they never chose. Bumping alone would
// reset everyone, including the majority whose value still fits — so adopt the old
// value when it falls inside the new range, and fall back to the shipped default
// only when it genuinely cannot be honoured. Same shape as navLangPosRead's adoption.
function adoptRangedNumber(key, legacyKeys, min, max, shipped) {
  const inRange = v => Number.isFinite(v) && v >= min && v <= max;
  try {
    const own = parseFloat(lsGet(key));
    if (inRange(own)) return own;
    for (const old of legacyKeys) {
      const v = parseFloat(lsGet(old));
      if (inRange(v)) { localStorage.setItem(key, String(v)); return v; }
    }
  } catch (e) { /* storage unavailable */ }
  return shipped;
}

// Key bumped again (v3): v2 was introduced for a 0.1–2.0 range, and the range was
// later narrowed to 0.1–0.9 WITHOUT a bump — so a saved 1.5 was quietly clamped to
// 0.9, the exact failure the first bump existed to prevent.
const LEGLINEWIDTH_KEY = 'navaid.legLineWidth3';
const LEGLINEWIDTH_LEGACY = ['navaid.legLineWidth2', 'navaid.legLineWidth'];
// Shipped default (0.5) centred on the travel: it used to sit at 21% of a 0.1..2 range,
// so the slider mostly thickened and barely thinned. 0.1..0.9 on a 0.1 grid puts 0.5
// in the middle and on a tick.
const LEGLINEWIDTH_MIN = 0.1, LEGLINEWIDTH_MAX = 0.9, LEGLINEWIDTH_STEP = 0.1;
window.legLineWidth = adoptRangedNumber(LEGLINEWIDTH_KEY, LEGLINEWIDTH_LEGACY,
  LEGLINEWIDTH_MIN, LEGLINEWIDTH_MAX, window.legLineWidth);
const LEGLINEWIDTH_EL = document.getElementById('leg-line-width');
LEGLINEWIDTH_EL.min = String(LEGLINEWIDTH_MIN); LEGLINEWIDTH_EL.max = String(LEGLINEWIDTH_MAX); LEGLINEWIDTH_EL.step = String(LEGLINEWIDTH_STEP);
LEGLINEWIDTH_EL.value = legLineWidth;
updateSliderVal(LEGLINEWIDTH_EL, parseFloat(legLineWidth).toFixed(1));
LEGLINEWIDTH_EL.oninput = e => {
  window.legLineWidth = parseFloat(e.target.value);
  updateSliderVal(e.target, parseFloat(e.target.value).toFixed(1));
  try { localStorage.setItem(LEGLINEWIDTH_KEY, String(legLineWidth)); }
  catch (err) { /* storage unavailable */ }
  draw();
};

// Versioned for the same reason: this slider went 0.5–6 -> 0.2–1.8 on the original
// key, so a saved 3 was clamped to 1.8.
const DRIFTLINEWIDTH_KEY = 'navaid.driftLineWidth2';
const DRIFTLINEWIDTH_LEGACY = ['navaid.driftLineWidth'];
// Same treatment: the default (1) sat at 9% of a 0.5..6 range. 0.2..1.8 on a 0.1 grid
// centres it, and the finer step gives 17 stops instead of a coarse half-unit jump.
const DRIFTLINEWIDTH_MIN = 0.2, DRIFTLINEWIDTH_MAX = 1.8, DRIFTLINEWIDTH_STEP = 0.1;
window.driftLineWidth = adoptRangedNumber(DRIFTLINEWIDTH_KEY, DRIFTLINEWIDTH_LEGACY,
  DRIFTLINEWIDTH_MIN, DRIFTLINEWIDTH_MAX, window.driftLineWidth);
const DRIFTLINEWIDTH_EL = document.getElementById('drift-line-width');
DRIFTLINEWIDTH_EL.min = String(DRIFTLINEWIDTH_MIN); DRIFTLINEWIDTH_EL.max = String(DRIFTLINEWIDTH_MAX); DRIFTLINEWIDTH_EL.step = String(DRIFTLINEWIDTH_STEP);
DRIFTLINEWIDTH_EL.value = driftLineWidth;
updateSliderVal(DRIFTLINEWIDTH_EL, parseFloat(driftLineWidth).toFixed(1));
DRIFTLINEWIDTH_EL.oninput = e => {
  window.driftLineWidth = parseFloat(e.target.value);
  updateSliderVal(e.target, parseFloat(e.target.value).toFixed(1));
  try { localStorage.setItem(DRIFTLINEWIDTH_KEY, String(driftLineWidth)); }
  catch (err) { /* storage unavailable */ }
  draw();
};
// Outline width of the route's waypoints and of the identification points, as scales. The shipped
// lines are thin (1 and 1.5 px), so there is far more room to thicken than to thin. A waypoint stops
// at 3: thicker, the circle's line covers part of the name inside it.
for (const [name, key, id, max] of [['wpLineWidth', 'navaid.wpLineWidth', 'wp-line-width', 3],
  ['rpLineWidth', 'navaid.rpLineWidth', 'rp-line-width', 4]]) {
  const el = document.getElementById(id);
  el.min = '0.5'; el.max = String(max); el.step = '0.5';
  window[name] = adoptRangedNumber(key, [], 0.5, max, window[name]);
  el.value = window[name];
  updateSliderVal(el, window[name].toFixed(1));
  el.oninput = () => {
    window[name] = parseFloat(el.value);
    updateSliderVal(el, window[name].toFixed(1));
    try { localStorage.setItem(key, String(window[name])); }
    catch (err) { /* storage unavailable */ }
    draw();
  };
}
// Per-slider reset buttons for the Display section sliders + the magnifier
// zoom and wind-field altitude sliders (each restores its HTML default value
// and re-fires the slider's own input handler).
// The kite-opacity reset returns to the GIST value, so it is wired by hand rather than
// through addSliderReset (which restores the HTML default attribute).
if (KITEALPHA_EL) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'slider-reset';
  btn.textContent = '↻';
  btn.title = S.resetToDefault || 'Reset to default';
  btn.setAttribute('aria-label', btn.title);
  btn.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    try { localStorage.removeItem(KITEALPHA_KEY); } catch (err) { /* */ }
    setTune('kiteNoteAlpha', gistKiteAlpha);
    syncKiteAlphaSlider();
    draw();
  };
  KITEALPHA_EL.parentElement.appendChild(btn);
}
if (RPALPHA_EL) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'slider-reset';
  btn.textContent = '↻';
  btn.title = S.resetToDefault || 'Reset to default';
  btn.setAttribute('aria-label', btn.title);
  btn.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    try { localStorage.removeItem(RPALPHA_KEY); } catch (err) { /* */ }
    setTune('rpNoteAlpha', gistRpAlpha);
    syncRpAlphaSlider();
    draw();
  };
  RPALPHA_EL.parentElement.appendChild(btn);
}
['yellow-alpha', 'map-opacity', 'wp-size', 'vor-text-size', 'map-text-size', 'leg-arrow-size', 'minute-size', 'leg-line-width', 'drift-line-width',
 'wp-line-width', 'rp-line-width', 'mag-zoom', 'windfield-alt']
  .forEach(id => addSliderReset(document.getElementById(id)));
// Magnetic variation has its own control under the default speed (magvar-mode).

document.getElementById('page-a3').onclick = () => setPage('A3');
document.getElementById('page-a4').onclick = () => setPage('A4');
const _a4x2Btn = document.getElementById('page-a4x2');
if (_a4x2Btn) _a4x2Btn.onclick = () => setPage('A4x2');
// Restore last-used orientation and wire the toolbar toggle button.
try {
  const stored = lsGet('navaid.pageOrient');
  if (stored === 'portrait' || stored === 'landscape') window.pageOrient = stored;
} catch (e) { /* storage unavailable */ }
document.getElementById('page-orient').onclick = toggleOrientation;
// One-click fix for a route that overruns the page: pick the smallest page that holds
// it and centre it there. Hidden unless the route actually overruns (refreshPrintFit).
const _printFitBtn = document.getElementById('print-fit');
if (_printFitBtn) _printFitBtn.onclick = () => {
  const pick = (typeof fitPageToRoute === 'function') ? fitPageToRoute() : false;
  if (!pick) return;                       // nothing fits; the warning already says so
  try {
    localStorage.setItem('navaid.pageSize', pageSize);
    localStorage.setItem('navaid.pageOrient', pageOrient);
  } catch (e) { /* storage unavailable */ }
  if (typeof refreshPageButtons === 'function') refreshPageButtons();
  if (typeof refreshOrientButton === 'function') refreshOrientButton();
  draw();
};
refreshOrientButton();
// Restore the A3/A4 page frame across reloads — the frame re-centres on the
// current map view, so it reappears over the same area.
try {
  const sp = lsGet('navaid.pageSize');
  if ((sp === 'A3' || sp === 'A4' || sp === 'A4x2') && typeof setPage === 'function') setPage(sp);
} catch (e) { /* storage unavailable */ }
document.getElementById('print').onclick = showExportModal;
createMagnifier();
document.getElementById('tool-magnifier').onclick = toggleMagnifier;
document.getElementById('tool-reset-all-markers').onclick = async () => {
  // Confirm before wiping every manual leg-marker offset —
  // this button is in the always-visible Build section so an accidental
  // click on a hand-tuned route was costly.
  if (!(await appConfirm(S.resetAllConfirm || 'Reset all marker positions?'))) return;
  for (let i = 0; i < state.legs.length; i++) {
    const d = _defaultLegLabels();
    state.legs[i].inLabel = d.inLabel;
    state.legs[i].outLabel = d.outLabel;
    state.legs[i].cumLabel = d.cumLabel;
    state.legs[i].cumLabelRet = d.cumLabelRet;
  }
  // Radial/DME arrows: a dragged far end is kept as vorTail on its waypoint or
  // identification point; without one it lies at its default heading (draw.js vorFixGeom).
  for (const wp of state.waypoints) if (wp) delete wp.vorTail;
  for (const note of state.notes) if (note) delete note.vorTail;
  for (const note of state.notes) {
    if (!note || !note.cc) continue;
    const target = typeof commCalloutTarget === 'function' ? commCalloutTarget(note) : null;
    if (target && typeof commCalloutDefaultTail === 'function') {
      const tail = commNoteDefaultTail(note, target);
      note.lat = tail.lat;
      note.lng = tail.lng;
    }
  }
  draw();
};
// --- Inspector text zoom ---------------------------------------------------
// The app ships user-scalable=no, so the browser's own pinch cannot enlarge a panel that
// is mostly small print -- frequencies, runway designators, a decoded METAR. CSS `zoom`
// (not `transform: scale`) because it REFLOWS: the bottom sheet keeps its width, wraps,
// and scrolls normally at any size, which a transform would break.
const INSP_ZOOM_KEY = 'navaid.inspZoom';       // device-local: a reading preference for THIS screen
// Read from the tuning gist at use time, so a change applies without a reload. The floor
// defaults to 1, the size the panel has always been: this control exists to make small print
// readable, and anything below today's size is a way to make the panel worse, not better.
const inspZoomMin = () => tune('inspZoomSmallest');
const inspZoomMax = () => tune('inspZoomLargest');

function inspZoomGet() {
  // Reading localStorage THROWS where site data is blocked, not just writing to it. This
  // runs during load, so an unguarded read took the rest of ui.js down with it.
  let v = NaN;
  try { v = parseFloat(localStorage.getItem(INSP_ZOOM_KEY)); } catch (e) { /* blocked */ }
  return Number.isFinite(v) ? Math.min(inspZoomMax(), Math.max(inspZoomMin(), v)) : inspZoomMin();
}

function applyInspZoom(next) {
  const z = Math.min(inspZoomMax(), Math.max(inspZoomMin(), Math.round(next * 20) / 20));
  const body = document.getElementById('insp-body');
  if (body) body.style.zoom = String(z);
  // The panel's minimum width follows (style.css #inspector): larger text needs a wider row.
  const panel = document.getElementById('inspector');
  if (panel) panel.style.setProperty('--insp-zoom', String(z));
  try { localStorage.setItem(INSP_ZOOM_KEY, String(z)); } catch (e) { /* private mode */ }
  // Dimmed at the ends of the range, never removed.
  const out = document.getElementById('insp-zoom-out');
  const inn = document.getElementById('insp-zoom-in');
  if (out) out.disabled = z <= inspZoomMin();
  if (inn) inn.disabled = z >= inspZoomMax();
  return z;
}

(function wireInspectorZoom() {
  const out = document.getElementById('insp-zoom-out');
  const inn = document.getElementById('insp-zoom-in');
  const body = document.getElementById('insp-body');
  if (!out || !inn || !body) return;
  // Header buttons must not start the panel drag that the header bar owns.
  const stop = e => { e.stopPropagation(); };
  for (const b of [out, inn]) { b.addEventListener('mousedown', stop); b.addEventListener('touchstart', stop, { passive: true }); }
  out.onclick = () => applyInspZoom(inspZoomGet() - tune('inspZoomStep'));
  inn.onclick = () => applyInspZoom(inspZoomGet() + tune('inspZoomStep'));

  // Pinch anywhere in the panel body. Two fingers raise no click, so the rows underneath
  // keep working; one finger stays a plain scroll of the sheet.
  let d0 = 0, z0 = 1;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  body.addEventListener('touchstart', e => {
    if (e.touches.length !== 2) return;
    d0 = dist([e.touches[0], e.touches[1]]);
    z0 = inspZoomGet();
  }, { passive: true });
  body.addEventListener('touchmove', e => {
    if (e.touches.length !== 2 || !d0) return;
    e.preventDefault();
    applyInspZoom(z0 * (dist([e.touches[0], e.touches[1]]) / d0));
  }, { passive: false });
  const end = e => { if (e.touches.length < 2) d0 = 0; };
  body.addEventListener('touchend', end, { passive: true });
  body.addEventListener('touchcancel', end, { passive: true });

  applyInspZoom(inspZoomGet());     // restore the size this screen was left at
})();

// --- Inspector resize ------------------------------------------------------
// A 280px panel is right for a waypoint and cramped for a big airfield -- charts, comms,
// two weather reports.
//
// An explicit grip rather than CSS `resize`, because the CSS resizer cannot be moved off
// the corner the writing direction puts it on: bottom-right in LTR, bottom-LEFT in Hebrew.
// The panel pins its LEFT edge (applyInspPos does the same when dragged), so in Hebrew the
// CSS grip landed on the pinned edge and could not follow the finger at all. Pinning left
// and top makes right and bottom the free edges in BOTH directions, so one physical
// bottom-right grip is correct either way.
//
// Desktop only, like the header drag: on a phone the inspector is a full-width bottom sheet
// with a capped height, so there is no free dimension to drag.
const INSP_SIZE_KEY = 'navaid.inspSize';   // device-local: geometry for THIS screen
const INSP_MIN_W = 220, INSP_MIN_H = 120;

// One size per KIND of panel. A single remembered size meant the panel an airfield had been
// stretched to fit -- weather, frequencies, charts -- came back for an LSA bubble with two
// rows in it, mostly empty (reported with a screenshot). Each kind keeps the size it was last
// given; a kind never resized fits its content (capped by the viewport), at the width last used.
//   stored: { kinds: { airfield: {w,h}, lsaArea: {w,h}, ... }, w }   (w = last width, any kind)
function inspSizeKind() {
  return (typeof state === 'object' && state && state.selected && state.selected.type) || 'none';
}
function inspSizeStore() {
  // Reading localStorage throws where site data is blocked, not just writing.
  try {
    const o = JSON.parse(localStorage.getItem(INSP_SIZE_KEY) || 'null');
    if (o && o.kinds && typeof o.kinds === 'object') return o;
    // The old single size: keep its width for every kind, drop its height.
    if (o && Number.isFinite(o.w)) return { kinds: {}, w: o.w };
  } catch (e) { /* blocked or malformed */ }
  return { kinds: {} };
}
function inspSizeGet() {
  const store = inspSizeStore();
  const own = store.kinds[inspSizeKind()];
  if (own && Number.isFinite(own.w) && Number.isFinite(own.h)) return own;
  return Number.isFinite(store.w) ? { w: store.w, h: null } : null;
}

function inspSizeSave(w, h) {
  const store = inspSizeStore();
  store.kinds[inspSizeKind()] = { w: Math.round(w), h: Math.round(h) };
  store.w = Math.round(w);
  try { localStorage.setItem(INSP_SIZE_KEY, JSON.stringify(store)); } catch (e) { /* private mode */ }
}

// Same breakpoint as the header-drag guard. That one's isNarrow() is a const inside another
// function, so it cannot be borrowed here -- a `typeof isNarrow === 'function'` test would
// silently be false and leave the grip on the phone sheet.
const inspNarrow = () => !!(window.matchMedia && window.matchMedia('(max-width: 680px)').matches);

function inspResizeEnabled() {
  return tune('featureInspectorResize') && !inspNarrow();
}

function applyInspSize() {
  const insp = document.getElementById('inspector');
  if (!insp) return;
  const on = inspResizeEnabled();
  insp.classList.toggle('insp-resizable', on);
  if (!on) {
    // Everything the grip wrote has to go, not just the size. The grip pins left/top inline,
    // and inline styles beat the phone layout's own left/right/bottom -- so a panel resized
    // on a desktop kept `left: 936px` after a rotation and sat off the side of a 390px
    // screen with no way to reach it.
    insp.style.width = '';
    insp.style.height = '';
    insp.style.left = '';
    insp.style.top = '';
    insp.style.right = '';
    return;
  }
  const sz = inspSizeGet();
  insp.style.width = sz ? Math.max(INSP_MIN_W, sz.w) + 'px' : '';
  // No height of its own: fit the content (the CSS max-height still caps it).
  insp.style.height = (sz && Number.isFinite(sz.h)) ? Math.max(INSP_MIN_H, sz.h) + 'px' : '';
  clampInspToViewport();
}
window.applyInspSize = applyInspSize;

// A desktop window can also be made smaller than the panel that was sized in it. Keep the
// panel inside the viewport whatever it was left at: a control the pilot cannot reach is
// worse than one that is smaller than they asked for.
function clampInspToViewport() {
  const insp = document.getElementById('inspector');
  if (!insp || insp.classList.contains('hidden')) return;
  const vw = window.innerWidth, vh = window.innerHeight;
  const r = insp.getBoundingClientRect();
  const w = Math.min(r.width, Math.max(INSP_MIN_W, vw - 16));
  const h = Math.min(r.height, Math.max(INSP_MIN_H, vh - 16));
  if (Math.round(w) !== Math.round(r.width)) insp.style.width = Math.round(w) + 'px';
  if (Math.round(h) !== Math.round(r.height)) insp.style.height = Math.round(h) + 'px';
  // Only reposition a panel the grip or the drag has actually pinned; an untouched one is
  // still anchored by CSS and must stay that way.
  if (insp.style.left) {
    const left = Math.max(8, Math.min(parseFloat(insp.style.left) || 0, vw - w - 8));
    insp.style.left = Math.round(left) + 'px';
  }
  if (insp.style.top) {
    const top = Math.max(8, Math.min(parseFloat(insp.style.top) || 0, vh - h - 8));
    insp.style.top = Math.round(top) + 'px';
  }
}

(function wireInspectorResize() {
  const insp = document.getElementById('inspector');
  if (!insp) return;
  attachResizeGrip(insp, {
    className: 'insp-grip', minW: INSP_MIN_W, minH: INSP_MIN_H,
    enabled: inspResizeEnabled,
    onStart: clampInspToViewport,
    onEnd: () => {
      clampInspToViewport();
      const r = insp.getBoundingClientRect();
      inspSizeSave(r.width, r.height);
    },
  });

  applyInspSize();
  // The phone/desktop split is a media query, so a rotation or a window resize can move the
  // panel between the two layouts.
  window.addEventListener('resize', applyInspSize);
  // Weather and chart content can grow after the inspector has opened.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      if (!inspNarrow()) clampInspToViewport();
    }).observe(insp);
  }
})();

// The inspector title is a readonly input assigned from a dozen places, and a long name
// ("LLBG / Tel Aviv / Ben Gurion") is simply cut off -- no ellipsis, nothing to hover. Make
// the tooltip follow the value once, here, rather than at each assignment: a call site added
// later then cannot forget it. CSS adds the ellipsis so the clip at least looks deliberate.
(function wireInspectorTitleTooltip() {
  const el = document.getElementById('insp-title');
  if (!el) return;
  const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (!d || !d.get || !d.set) return;
  Object.defineProperty(el, 'value', {
    configurable: true,
    get() { return d.get.call(this); },
    set(v) { d.set.call(this, v); this.title = v == null ? '' : String(v); },
  });
})();

(function keepInspectorWheelGesture() {
  const insp = document.getElementById('inspector');
  const mapEl = document.getElementById('map');
  let lastWheel = -Infinity;
  let pointerX = 0, pointerY = 0;
  // A panel over the map: the inspector, and every window and popover -- the flight plan, the
  // NOTAM list, the charts, the layers popover... (reported: scrolling the flight plan zoomed the
  // map on a Mac). A trackpad gesture keeps sending wheel samples after the fingers lift; once
  // the panel under the cursor is gone (closed with Escape mid-scroll, shrunk, re-laid out) the
  // rest land on the map and zoom it.
  const PANEL = '#inspector, .modal-back .modal, .modal-back > div, .quick-layers, #toolbar';
  const onPanel = t => !!(t && t.closest && t.closest(PANEL)) && !mapEl.contains(t);
  // Closing the sheet exposes the map to the same trackpad gesture's remaining samples.
  window.addEventListener('wheel', e => {
    const now = performance.now();
    if (insp.contains(e.target) || onPanel(e.target)) {
      lastWheel = now;
      pointerX = e.clientX; pointerY = e.clientY;
    } else if (mapEl.contains(e.target) && now - lastWheel < 250) {
      lastWheel = now;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, { capture: true, passive: false });
  // The cursor moved onto the map: a new wheel there is the pilot's, and zooms as usual.
  window.addEventListener('pointermove', e => {
    if (mapEl.contains(e.target) &&
        Math.hypot(e.clientX - pointerX, e.clientY - pointerY) > 8) lastWheel = -Infinity;
    pointerX = e.clientX; pointerY = e.clientY;
  }, { capture: true, passive: true });
  window.addEventListener('pointerdown', e => {
    if (mapEl.contains(e.target)) lastWheel = -Infinity;
  }, { capture: true, passive: true });
})();

(function wireInspectorFold() {
  const b = document.getElementById('insp-fold'), header = document.getElementById('insp-header');
  if (!b || !header) return;
  // Not the start of a panel drag (the header's own).
  b.addEventListener('mousedown', e => e.stopPropagation());
  b.onclick = (e) => { e.stopPropagation(); setInspFolded(b.getAttribute('aria-expanded') === 'true'); };
  // On a phone the whole hidden bar shows the details again (a panel's header is its drag handle).
  header.addEventListener('click', (e) => {
    if (inspNarrow() && !e.target.closest('button') && b.getAttribute('aria-expanded') === 'false') setInspFolded(false);
  });
  setInspFolded(false);
})();
document.getElementById('insp-close').onclick = () => {
  if (typeof window.trafficClearFollow === 'function') window.trafficClearFollow();
  state.selected = null;
  showInspector(); draw();
};

// --- toolbar drag / responsive menu mode -----------------------------
// A wide screen is not a desktop. An iPad is 1080 CSS px in landscape and gets the menubar
// layout on width alone -- where the collapse toggle is inert (setCollapsed force-returns
// false) and the dropdowns are absolutely positioned with no room to scroll, so View and
// Weather ran 170-200px past the bottom of the screen with no way to reach the rest.
//
// Not a user-agent test: iPadOS deliberately reports a DESKTOP Safari UA, so sniffing calls
// an iPad a Mac. What actually differs is the pointer -- a touch screen is coarse and cannot
// hover, and those are the two things the menubar layout assumes it has.
const toolbarDesktopMenuQuery = window.matchMedia
  ? window.matchMedia('(min-width: 681px) and (hover: hover) and (pointer: fine)')
  : null;
// The gist's `featureTabletDesktop` supplies the default tablet layout. A local Settings choice
// can override it on this device, so an iPad user can choose the desktop menubar or phone deck.
const toolbarTabletQuery = window.matchMedia
  ? window.matchMedia('(min-width: 681px) and (pointer: coarse)')
  : null;
const TABLET_LAYOUT_KEY = 'navaid.tabletLayout';
const toolbarDesktopMenuListeners = [];
let tabletLayoutTransientChoice = null;

function tabletLayoutPreference() {
  if (tabletLayoutTransientChoice) return tabletLayoutTransientChoice;
  try {
    const value = localStorage.getItem(TABLET_LAYOUT_KEY);
    return value === 'desktop' || value === 'mobile' ? value : 'auto';
  } catch (e) { return 'auto'; }
}

function refreshTabletLayoutControl() {
  const row = document.getElementById('tablet-layout-row');
  const select = document.getElementById('tablet-layout');
  if (!row || !select) return;
  row.hidden = !(toolbarTabletQuery && toolbarTabletQuery.matches);
  select.value = tabletLayoutPreference();
}

function toolbarUsesDesktopMenu() {
  if (toolbarDesktopMenuQuery && toolbarDesktopMenuQuery.matches) return true;
  if (!(toolbarTabletQuery && toolbarTabletQuery.matches)) return false;
  const preference = tabletLayoutPreference();
  if (preference === 'desktop') return true;
  if (preference === 'mobile') return false;
  return typeof tune === 'function' && tune('featureTabletDesktop') === true;
}

function refreshToolbarDesktopMenu() {
  refreshTabletLayoutControl();
  const on = toolbarUsesDesktopMenu();
  const root = document.documentElement;
  if (root.classList.contains('menubar') === on) return;
  root.classList.toggle('menubar', on);
  for (const fn of toolbarDesktopMenuListeners) fn();
}
window.NavAid = window.NavAid || {};
NavAid.usesDesktopMenu = toolbarUsesDesktopMenu;
NavAid.refreshDesktopMenu = refreshToolbarDesktopMenu;
const tabletLayoutSelect = document.getElementById('tablet-layout');
if (tabletLayoutSelect) {
  tabletLayoutSelect.addEventListener('change', () => {
    const value = tabletLayoutSelect.value;
    tabletLayoutTransientChoice = value === 'desktop' || value === 'mobile' ? value : 'auto';
    try {
      if (value === 'desktop' || value === 'mobile') localStorage.setItem(TABLET_LAYOUT_KEY, value);
      else localStorage.removeItem(TABLET_LAYOUT_KEY); // return to the gist-configured default
    } catch (e) { /* honor the choice for this page even when storage is unavailable */ }
    refreshToolbarDesktopMenu();
    if (NavAid.refreshMobileDeck) NavAid.refreshMobileDeck();
  });
}
refreshTabletLayoutControl();

// The app's update row (installed app only). On the phone layout it is the toolbar's footer line;
// the desktop menu bar has no footer, and hid it -- so the app on a Mac (a window wider than a
// phone, with a mouse) had no way to take an update until the window was narrowed (reported).
// There it goes to the bottom of the Settings menu instead, and back when the layout changes.
function placeAppUpdateRow() {
  const row = document.getElementById('app-update');
  const tb = document.getElementById('toolbar');
  if (!row || !tb) return;
  const settingsBody = tb.querySelector('.tb-section[data-sec="settings"] > .tb-section-body');
  if (toolbarUsesDesktopMenu() && settingsBody) {
    if (row.parentNode !== settingsBody) settingsBody.appendChild(row);
  } else {
    const links = document.getElementById('footer-links');
    if (links && links.parentNode === tb && row.nextElementSibling !== links) tb.insertBefore(row, links);
  }
}
toolbarDesktopMenuListeners.push(placeAppUpdateRow);
placeAppUpdateRow();
for (const mq of [toolbarDesktopMenuQuery, toolbarTabletQuery]) {
  if (!mq) continue;
  if (mq.addEventListener) mq.addEventListener('change', refreshToolbarDesktopMenu);
  else if (mq.addListener) mq.addListener(refreshToolbarDesktopMenu);
}

refreshToolbarDesktopMenu();

function onToolbarDesktopMenuChange(fn) {
  toolbarDesktopMenuListeners.push(fn);
}
// The live readout (fixes, time, speed, altitude, pressure) in a frame of its own under the
// desktop menu bar. Inside the bar it lengthened the bar's last row the moment Location or
// Record started, and the whole bar wrapped onto two rows -- reported: "recording or location
// changes the menu layout, make the additional info in a new frame, not change top menu size".
// The element itself moves (same id: gpsSetReadout writes it, the phone deck reads it), and
// moves back when the layout stops being the desktop menu bar.
(function readoutFrame() {
  const el = document.getElementById('gps-readout');
  if (!el || !el.parentNode) return;
  const home = el.parentNode;
  const frame = document.createElement('div');
  frame.id = 'gps-readout-frame';
  document.body.appendChild(frame);
  // Under the bar's actual bottom, as the GPS chip is (gps-status.js): the bar can wrap to a
  // second row on a narrower screen. The chip steps down below this frame while it shows.
  const tb = document.getElementById('toolbar');
  const setTop = () => {
    const r = tb && tb.getClientRects().length ? tb.getBoundingClientRect() : null;
    frame.style.top = Math.round((r ? r.bottom : 50) + 8) + 'px';
  };
  const place = () => {
    const desk = document.documentElement.classList.contains('menubar');
    if (desk && el.parentNode !== frame) frame.appendChild(el);
    else if (!desk && el.parentNode === frame) home.appendChild(el);
    setTop();
  };
  place();                                  // the class may already be set by index.html
  onToolbarDesktopMenuChange(place);
  window.addEventListener('resize', setTop);
  if (window.ResizeObserver && tb) new ResizeObserver(setTop).observe(tb);
})();

function refreshMapAfterToolbarModeChange() {
  requestAnimationFrame(() => {
    try { if (map && typeof map.invalidateSize === 'function') map.invalidateSize(); }
    catch (e) { /* map not ready */ }
    try { if (typeof resizeOverlay === 'function') resizeOverlay(); }
    catch (e) { /* overlay not ready */ }
    try { if (typeof draw === 'function') draw(); }
    catch (e) { /* draw not ready */ }
  });
}

(function makeToolbarDraggable() {
  // The menubar is the only floating form of the menu left: on a phone or a tablet the menu is
  // the deck's Menu sheet (deck.js hostToolbar). So the bar is dragged, and its position kept,
  // only while it is the menubar.
  const bar = document.getElementById('toolbar');
  const handle = document.getElementById('toolbar-handle');
  // The desktop key: before the floating phone card was retired it had a key of its own.
  const KEY_DESKTOP = 'navaid.toolbarPosDesktop';
  // Position is per-language (RTL mirrors LTR, so the spot differs by language).
  const posKey = () => navLangPosKey(KEY_DESKTOP);
  let dx = 0, dy = 0, dragging = false;
  // The gist's `featureMenubarDrag` off pins the menubar where the stylesheet puts it: no grip,
  // no drag, and a position saved from before is not applied (it stays stored for if it returns).
  const menubarPinned = () => toolbarUsesDesktopMenu()
    && typeof tune === 'function' && tune('featureMenubarDrag') === false;
  const draggable = () => toolbarUsesDesktopMenu() && !menubarPinned();

  function clampPos(x, y) {
    const w = bar.offsetWidth, h = bar.offsetHeight;
    return {
      x: Math.max(8, Math.min(window.innerWidth - w - 8, x)),
      y: Math.max(8, Math.min(window.innerHeight - h - 8, y)),
    };
  }
  function setPos(x, y) {
    const c = clampPos(x, y);
    bar.style.left = c.x + 'px';
    bar.style.top = c.y + 'px';
    bar.style.right = 'auto';
    if (typeof window.reconcileLegendPosition === 'function') {
      window.reconcileLegendPosition({ persist: false });
    }
  }

  function restorePos() {
    if (!draggable()) return;
    try {
      const raw = navLangPosRead(KEY_DESKTOP);
      if (raw) {
        const p = JSON.parse(raw);
        requestAnimationFrame(() => {
          // A resize can leave the menubar before this frame runs; its coordinates mean
          // nothing to the deck's sheet.
          if (!draggable()) return;
          setPos(p.x, p.y);
        });
      }
    } catch (e) { /* storage unavailable */ }
  }

  function clearInlineToolbarPos() {
    bar.style.left = '';
    bar.style.top = '';
    bar.style.right = '';
  }

  function start(cx, cy) {
    if (!draggable()) return;
    const r = bar.getBoundingClientRect();
    dx = cx - r.left;
    dy = cy - r.top;
    dragging = true;
    bar.classList.add('dragging');
  }
  function move(cx, cy) {
    if (!dragging) return;
    setPos(cx - dx, cy - dy);
  }
  function end() {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove('dragging');
    const r = bar.getBoundingClientRect();
    try { localStorage.setItem(posKey(), JSON.stringify({ x: r.left, y: r.top })); }
    catch (e) { /* storage unavailable */ }
    if (typeof window.reconcileLegendPosition === 'function') {
      window.reconcileLegendPosition();
    }
  }

  handle.addEventListener('mousedown', e => {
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
  });

  handle.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    e.preventDefault();
    const t = e.touches[0];
    start(t.clientX, t.clientY);
  }, { passive: false });
  window.addEventListener('touchmove', e => {
    if (!dragging || e.touches.length !== 1) return;
    e.preventDefault();
    const t = e.touches[0];
    move(t.clientX, t.clientY);
  }, { passive: false });
  window.addEventListener('touchend', end);
  window.addEventListener('touchcancel', end);

  function refreshMenubarPin() {
    const pinned = menubarPinned();
    if (bar.classList.contains('menubar-pinned') === pinned) return;
    bar.classList.toggle('menubar-pinned', pinned);
    if (pinned) {
      dragging = false;
      bar.classList.remove('dragging');
      clearInlineToolbarPos();
    } else {
      restorePos();
    }
    if (typeof window.reconcileLegendPosition === 'function') {
      window.reconcileLegendPosition({ persist: false });
    }
  }
  window.refreshMenubarPin = refreshMenubarPin;

  function applyResponsiveToolbarMode() {
    refreshMenubarPin();
    dragging = false;
    bar.classList.remove('dragging');
    clearInlineToolbarPos();
    restorePos();                    // a saved menubar position, if the bar is the menubar
    refreshMapAfterToolbarModeChange();
    // A stale dropdown nudge from the other layout must not survive the switch.
    if (typeof window.reclampToolbarSections === 'function') window.reclampToolbarSections();
  }

  window.addEventListener('resize', () => {
    // Keep a dragged menubar on-screen after a resize.
    if (bar.style.left && draggable()) setPos(parseFloat(bar.style.left), parseFloat(bar.style.top));
  });

  onToolbarDesktopMenuChange(applyResponsiveToolbarMode);
  applyResponsiveToolbarMode();
})();

// --- section toggles -------------------------------------------------
(function makeSectionToggle() {
  // .tb-standalone entries (Flight plan) are plain actions wearing the section-head
  // look — they have no body to open, so they stay out of the accordion, the
  // hover-open, the persisted open state and the open-count bookkeeping.
  const sections = Array.from(document.querySelectorAll('.tb-section:not(.tb-standalone)'));
  const toolbar = document.getElementById('toolbar');
  function updateToolbarOpenCount() {
    const count = sections.filter(sec => sec.classList.contains('open')).length;
    if (!toolbar) return;
    toolbar.classList.toggle('multi-open', toolbarUsesDesktopMenu() && count > 1);
    toolbar.dataset.openCount = String(count);
  }
  function persist(sec, open) {
    try { localStorage.setItem('navaid.sec.' + sec.dataset.sec, open ? '1' : '0'); }
    catch (e) { /* storage unavailable */ }
  }
  function setSectionOpen(sec, open) {
    sec.classList.toggle('open', open);
    const head = sec.querySelector('.tb-section-head');
    if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
    persist(sec, open);
    updateToolbarOpenCount();
    clampSectionBody(sec, open);
  }
  // Keep an open section dropdown inside the viewport. When the desktop menu bar
  // wraps to a second row, a section head can sit near a screen edge and its
  // dropdown (fixed left/right rules) overflows off-screen — e.g. the Print
  // menu's Save-PNG button became unreachable in RTL. Nudge the body back in.
  function clampSectionBody(sec, open) {
    const body = sec.querySelector('.tb-section-body');
    if (!body) return;
    // Cleared up front so neither the deck cap below nor a layout switch (deck -> desktop with a
    // section open) leaves a stale inline height on the body.
    body.style.transform = '';
    body.style.maxHeight = '';
    body.style.overflowY = '';
    // Deck Menu: an open section shows every row -- asked "expanding a menu should show all it's
    // items, not scroll to see them". (A capped body with its own scroll also let the column flex
    // shrink its rows, so a slider ran under its label.) The sheet scrolls instead, and opening a
    // section brings its head to the top of the sheet; the head stays sticky (style.css).
    if (document.body.classList.contains('deck-on') && !toolbarUsesDesktopMenu()) {
      if (!open) return;
      const sheetBody = document.querySelector('#deck-sheet .deck-sheet-body');
      if (!sheetBody || !sheetBody.contains(sec)) return;
      requestAnimationFrame(() => {
        const dy = sec.getBoundingClientRect().top - sheetBody.getBoundingClientRect().top;
        if (Math.abs(dy) > 1) sheetBody.scrollTop += dy;
      });
      return;
    }
    if (!open || !toolbarUsesDesktopMenu()) return;
    const r = body.getBoundingClientRect();
    const vw = window.innerWidth;
    let dx = 0;
    if (r.right > vw - 4) dx = (vw - 4) - r.right;
    else if (r.left < 4) dx = 4 - r.left;
    if (dx) body.style.transform = 'translateX(' + Math.round(dx) + 'px)';
  }
  function closeOthers(sec) {
    for (const other of sections) {
      if (other !== sec && other.classList.contains('open')) {
        setSectionOpen(other, false);
      }
    }
  }
  function anySectionOpen() {
    return sections.some(sec => sec.classList.contains('open'));
  }
  function closeDesktopMenus() {
    if (!toolbarUsesDesktopMenu()) return;
    for (const sec of sections) {
      if (sec.classList.contains('open')) setSectionOpen(sec, false);
    }
  }
  // Close every open section (any layout) — called when a modal opens so the
  // toolbar dropdown doesn't sit on top of it.
  window.closeToolbarMenus = function () {
    for (const sec of sections) {
      if (sec.classList.contains('open')) setSectionOpen(sec, false);
    }
  };

  // Re-apply the viewport clamp to whatever is currently open. Two gaps this
  // closes: a section restored open from localStorage at boot only gets
  // classList.add('open') and never goes through setSectionOpen, so it was never
  // clamped — that is the original off-screen dropdown (an unreachable Save-PNG
  // button in RTL on a wrapped menu bar), which only healed after manually
  // closing and reopening. And an already-applied translateX goes stale when the
  // viewport resizes or the toolbar switches desktop<->mobile, leaving the
  // dropdown nudged away from its section head.
  function reclampOpenSections() {
    for (const sec of sections) clampSectionBody(sec, sec.classList.contains('open'));
  }
  window.reclampToolbarSections = reclampOpenSections;
  window.addEventListener('resize', reclampOpenSections);
  // After this IIFE finishes (so the restore loop below has run) and layout has
  // settled, clamp whatever was restored open.
  requestAnimationFrame(reclampOpenSections);

  for (const sec of sections) {
    const head = sec.querySelector('.tb-section-head');
    if (!head) continue;
    const key = 'navaid.sec.' + sec.dataset.sec;
    try {
      if (lsGet(key) === '1') sec.classList.add('open');
    } catch (e) { /* storage unavailable */ }
    head.setAttribute('aria-expanded', sec.classList.contains('open') ? 'true' : 'false');
    function toggle() {
      const willOpen = !sec.classList.contains('open');
      if (willOpen && typeof dismissRoutePriming === 'function') dismissRoutePriming();
      // Accordion behaviour: opening a section closes the others.
      if (willOpen) closeOthers(sec);
      // Extra layers, like the column's layers popover: the inspector stood over the chart being
      // changed, so opening the menu dismisses it.
      if (willOpen && sec.dataset.sec === 'weather' && typeof window.closeInspectorIfOpen === 'function') {
        window.closeInspectorIfOpen();
      }
      setSectionOpen(sec, willOpen);
    }
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      if (toolbarUsesDesktopMenu() && e.key === 'ArrowDown') {
        e.preventDefault();
        if (typeof dismissRoutePriming === 'function') dismissRoutePriming();
        closeOthers(sec);
        setSectionOpen(sec, true);
      }
      if (toolbarUsesDesktopMenu() && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        const dir = (e.key === 'ArrowRight') === (document.documentElement.dir !== 'rtl') ? 1 : -1;
        const idx = sections.indexOf(sec);
        const next = sections[(idx + dir + sections.length) % sections.length];
        next?.querySelector('.tb-section-head')?.focus();
        if (sec.classList.contains('open') || anySectionOpen()) {
          if (typeof dismissRoutePriming === 'function') dismissRoutePriming();
          closeOthers(next);
          setSectionOpen(next, true);
        }
      }
      if (toolbarUsesDesktopMenu() && e.key === 'Escape') {
        e.preventDefault();
        closeDesktopMenus();
        head.focus();
      }
    });
  }
  document.addEventListener('pointerdown', e => {
    if (e.target && e.target.closest && e.target.closest('#toolbar')) return;
    if (toolbarUsesDesktopMenu()) {
      if (toolbar && toolbar.classList.contains('multi-open')) return;
      closeDesktopMenus();
    }
  });
  // Mobile / floating toolbar: close the open section on a tap outside it.
  // Uses 'click' (not pointerdown) because on touch devices Leaflet's map can
  // swallow the pointer event before it bubbles to document — the same 'click'
  // path that dismisses the inspector.
  document.addEventListener('click', e => {
    if (toolbarUsesDesktopMenu()) return;
    // The deck counts as inside: its Layers and Plan buttons OPEN these sections, and this
    // listener fired on the same click and closed them again.
    if (e.target && e.target.closest && e.target.closest('#toolbar, #deck-bar')) return;
    if (anySectionOpen()) window.closeToolbarMenus();
  });
  // ...but the document 'click' above is exactly what Leaflet swallows on a real
  // touch: it handles the tap itself and re-fires it as the map's OWN 'click' event
  // rather than letting a native click bubble to document, so tapping the map left
  // the menu open on a phone. Hook that map 'click' -- it fires reliably on a tap on
  // every device (and Leaflet suppresses it after a drag, so a pan-release does not
  // count). 'mousedown' is added for the mouse, where it closes on the press. Desktop
  // is already handled by the pointerdown listener above, so this is mobile-only.
  if (typeof map !== 'undefined' && map && typeof map.on === 'function') {
    map.on('click mousedown', () => {
      if (toolbarUsesDesktopMenu()) return;
      // An open section in the deck's Menu sheet is put away by a tap on the map.
      if (anySectionOpen()) window.closeToolbarMenus();
    });
  }
  document.addEventListener('keydown', e => {
    if (toolbarUsesDesktopMenu() && e.key === 'Escape') closeDesktopMenus();
  });
  if (toolbar) {
    // Commands that close the desktop submenu after opening their modal. EVERY
    // modal-opening Charts-section item is listed so the submenu closes
    // uniformly whenever any chart item is opened (previously sigwx-btn/pwx-btn/
    // sigmet-btn/notam-list-btn/lsa-list-btn/mosaic-btn were missing, leaving
    // the submenu open behind those — the bug this fixes).
    const closeAfterCommandIds = new Set([
      'search-trigger',
      'route-templates',
      'plan',
      'freq-table',
      'alt-pairs',
      'charts',
      'sigwx-btn',
      'pwx-btn',
      'sigmet-btn',
      'airmet-btn',
      'notam-list-btn',
      'route-check-btn',
      'lsa-list-btn',
      'mosaic-btn',
      'load',
      'route-library',
      'share',
      'live-route',
      'fly',
      'print',
    ]);
    toolbar.addEventListener('click', e => {
      if (!toolbarUsesDesktopMenu()) return;
      const command = e.target && e.target.closest
        ? e.target.closest('.tb-section-body button')
        : null;
      if (!command) return;
      if (!closeAfterCommandIds.has(command.id)) return;
      window.setTimeout(closeDesktopMenus, 0);
    });
  }
  onToolbarDesktopMenuChange(updateToolbarOpenCount);
  window.closeToolbarDesktopMenus = closeDesktopMenus;
  updateToolbarOpenCount();
})();

// --- hidden tuning panel --------------------------------------------
// Developer-only preview surface for visual constants. It is intentionally
// page-local: no localStorage/sessionStorage writes, and reload restores the
// source defaults. Open with ?tune=1.
function tuningPanelEnabled() {
  const params = new URLSearchParams(location.search);
  // `?tune` / `?tune=1` enables; `?tune=0` (or false/no/off) explicitly
  // disables — a bare presence check wrongly treated tune=0 as "on".
  if (params.has('tune')) {
    const v = (params.get('tune') || '').trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'no' || v === 'off');
  }
  return params.get('dev') === 'tune' || location.hash === '#tune';
}

function formatTuneValue(spec, value) {
  if (spec.type === 'bool') return value ? 'on' : 'off';
  if (spec.type === 'color' || spec.type === 'select' || spec.type === 'text') return String(value);
  const step = String(spec.step || 1);
  const dot = step.indexOf('.');
  const places = dot === -1 ? 0 : step.length - dot - 1;
  return places ? value.toFixed(places) : String(Math.round(value));
}

function redrawAfterTune() {
  applyTuningCssVars();
  // The tuning panel can move defaultLegSpeedKt too (Route defaults group), so the
  // legs following it come along -- and the toolbar input re-reads the new value.
  if (typeof applyDefaultSpeedToAutoLegs === 'function') applyDefaultSpeedToAutoLegs(tune('defaultLegSpeedKt'));
  if (typeof syncDefaultSpeedInput === 'function') syncDefaultSpeedInput();
  if (typeof mapMinZoomFor === 'function') map.setMinZoom(mapMinZoomFor());
  // ...and the variation row (Navigation group: magVarAuto, magneticVariationDeg).
  if (typeof refreshMagVarControl === 'function') refreshMagVarControl();
  if (typeof refreshDial === 'function') refreshDial();
  draw();
  refreshInspectorIfVisible();
  // The IMS overlay is a Leaflet layer (not part of draw()) — refresh it so
  // tuning its opacity / lat-lng offset updates it live.
  if (window.NavAid && typeof NavAid.refreshImsPwx === 'function') NavAid.refreshImsPwx();
  if (window.NavAid && typeof NavAid.refreshSigwxOv === 'function') NavAid.refreshSigwxOv();
  if (window.NavAid && typeof NavAid.refreshWindField === 'function') NavAid.refreshWindField();
  // Feature flags the panel can move have to reach their controls without a reload.
  if (typeof refreshRouteCheckBtn === 'function') refreshRouteCheckBtn();
  if (typeof NavAid.refreshMapClock === 'function') NavAid.refreshMapClock();
}

function createTuningPanel() {
  if (!tuningPanelEnabled()) return;
  if (!NavAid.tuningDefaults || !NavAid.tuningGroups) return;

  const panel = document.createElement('aside');
  panel.id = 'tuning-panel';
  panel.setAttribute('aria-label', 'Tuning panel');
  panel.addEventListener('click', e => e.stopPropagation());
  panel.addEventListener('pointerdown', e => e.stopPropagation());
  panel.addEventListener('keydown', e => e.stopPropagation());
  panel.addEventListener('wheel', e => e.stopPropagation(), { passive: true });

  const header = document.createElement('div');
  header.className = 'tune-head';
  const title = document.createElement('strong');
  title.textContent = 'Tuning';
  const subtitle = document.createElement('span');
  subtitle.id = 'tune-subtitle';
  subtitle.textContent = 'Preview only. Resets on reload.';
  const left = document.createElement('div');
  left.style.cssText = 'display:flex;gap:12px;align-items:baseline';
  left.append(title, subtitle);
  const closeBtn = document.createElement('button');
  closeBtn.className = 'tune-close';
  closeBtn.type = 'button';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Close tuning panel');
  closeBtn.onclick = () => { panel.style.display = 'none'; };
  header.append(left, closeBtn);
  panel.appendChild(header);

  // Drag to reposition via header.
  {
    const KEY = 'navaid.tunePanelPos';
    let dx = 0, dy = 0, dragging = false;
    function clampPos(x, y) {
      const w = panel.offsetWidth, h = panel.offsetHeight;
      return {
        x: Math.max(8, Math.min(window.innerWidth - w - 8, x)),
        y: Math.max(Math.max(8, typeof menuFloorY === 'function' ? menuFloorY() : 0), Math.min(window.innerHeight - h - 8, y)),
      };
    }
    function setPos(x, y) {
      const c = clampPos(x, y);
      panel.style.left = c.x + 'px';
      panel.style.top = c.y + 'px';
      panel.style.right = 'auto';
    }
    try {
      const raw = navLangPosRead(KEY);
      if (raw) {
        const p = JSON.parse(raw);
        requestAnimationFrame(() => setPos(p.x, p.y));
      }
    } catch (e) { /* storage unavailable */ }
    function start(cx, cy) {
      const r = panel.getBoundingClientRect();
      dx = cx - r.left;
      dy = cy - r.top;
      dragging = true;
      panel.classList.add('dragging');
    }
    function move(cx, cy) {
      if (!dragging) return;
      setPos(cx - dx, cy - dy);
    }
    function end() {
      if (!dragging) return;
      dragging = false;
      panel.classList.remove('dragging');
      const r = panel.getBoundingClientRect();
      try { localStorage.setItem(navLangPosKey(KEY), JSON.stringify({ x: r.left, y: r.top })); }
      catch (e) { /* storage unavailable */ }
    }
    header.addEventListener('mousedown', e => {
      if (e.target.closest('button')) return;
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
    });
  }

  const actions = document.createElement('div');
  actions.className = 'tune-actions';
  const resetAll = document.createElement('button');
  resetAll.type = 'button';
  resetAll.id = 'tune-reset-all';
  resetAll.textContent = '↻';
  resetAll.title = 'Reset all tuning values';
  resetAll.setAttribute('aria-label', resetAll.title);
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.id = 'tune-copy-json';
  copy.textContent = 'Copy JSON';
  actions.append(resetAll, copy);
  panel.appendChild(actions);

  // Find box — filters rows/groups by label or key (the registry is large).
  const find = document.createElement('input');
  find.type = 'search';
  find.id = 'tune-find';
  find.className = 'tune-find';
  find.placeholder = 'Find…';
  find.setAttribute('aria-label', 'Find tuning parameter');
  panel.appendChild(find);
  const filterGroups = [];   // { details, rows: [{ el, text }] }

  const controlSets = {};
  const syncControl = key => {
    const spec = NavAid.tuningDefaults[key];
    const v = tune(key);
    const text = formatTuneValue(spec, v);
    const set = controlSets[key];
    if (!set) return;
    if (set.range) set.range.value = String(v);
    if (set.number) set.number.value = text;
    if (set.color) set.color.value = String(v);
    if (set.text) set.text.value = text;
    if (set.select) set.select.value = String(v);
    if (set.textValue) set.textValue.value = String(v);
    if (set.check) set.check.checked = !!v;
  };
  const applyValue = (key, raw) => {
    const spec = NavAid.tuningDefaults[key];
    if (spec && spec.type === 'bool') {
      setTune(key, raw);
      syncControl(key);
      // A default-visibility toggle only affects a fresh visitor; re-run the
      // reconciliation so the change is visible immediately in this session too
      // (for toggles the current user hasn't explicitly set).
      if (typeof NavAid.applyDefaultVisibility === 'function') NavAid.applyDefaultVisibility();
      if (typeof refreshShowReturnFeature === 'function') refreshShowReturnFeature();
      // The gist decides whether Follow me exists at all, and it lands after this file.
      // A gist that turns it OFF also ends a session already running -- including one this
      // device resumed on boot -- because a control that has just been hidden cannot be used
      // to stop sharing. Only here, where the gist demonstrably arrived: a failed fetch
      // in the air must never read as "the feature was withdrawn".
      if (key === 'featureFollowMe' && raw !== true) {
        const F = (window.NavAid && window.NavAid.followMe) || null;
        if (F && F.sharing()) F.stop();
      }
      if (typeof refreshFollowMeControl === 'function') refreshFollowMeControl();
      if (typeof refreshFollowMeMapControl === 'function') refreshFollowMeMapControl();
      if (typeof refreshAssistantFeature === 'function') refreshAssistantFeature();
      if (typeof refreshEmptyRouteHint === 'function') refreshEmptyRouteHint();
      if (typeof refreshTrafficFeature === 'function') refreshTrafficFeature();
      if (typeof refreshPublicPilotsFeature === 'function') refreshPublicPilotsFeature();
      // The ATC radio switch shows the button at once, as the gist does (asked: "should the
      // checkbox show it immediately from the tune?").
      if (typeof window.refreshAtcRadioFeature === 'function') window.refreshAtcRadioFeature();
      redrawAfterTune();
      return;
    }
    if (spec && (spec.type === 'color' || spec.type === 'select' || spec.type === 'text')) {
      setTune(key, raw);
    } else {
      const v = parseFloat(raw);
      if (!Number.isFinite(v)) {
        syncControl(key);
        return;
      }
      setTune(key, v);
    }
    syncControl(key);
    redrawAfterTune();
  };

  for (const group of NavAid.tuningGroups) {
    const details = document.createElement('details');
    details.className = 'tune-group';
    const summary = document.createElement('summary');
    summary.textContent = group.name;
    details.appendChild(summary);
    const groupEntry = { details, name: group.name.toLowerCase(), rows: [] };
    filterGroups.push(groupEntry);

    for (const key of group.keys) {
      const spec = NavAid.tuningDefaults[key];
      if (!spec) continue;
      const row = document.createElement('label');
      row.className = 'tune-row';
      row.htmlFor = 'tune-' + key + '-number';

      const name = document.createElement('span');
      name.className = 'tune-label';
      name.textContent = spec.label || key;
      // The registry key is what a gist edit needs, and nothing showed it: hover the label
      // for the key, click it to copy the key to the clipboard (with a brief confirmation
      // in place of the label, so the copy is felt without a toast layer).
      name.title = key;
      name.style.cursor = 'copy';
      // The restore target is the ORIGINAL label, captured once: capturing it inside the
      // handler let a double click within the toast window capture "✓ copied" as the
      // label and stick it permanently.
      const origLabel = name.textContent;
      let copyTimer = 0;
      name.addEventListener('click', ev => {
        ev.preventDefault();          // the row is a <label>; don't toggle the control
        const done = () => {
          name.textContent = key + ' ✓ copied';
          clearTimeout(copyTimer);
          copyTimer = setTimeout(() => { name.textContent = origLabel; }, 1200);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(key).then(done, done);
        } else { done(); }
      });

      const reset = document.createElement('button');
      reset.type = 'button';
      reset.id = 'tune-' + key + '-reset';
      reset.className = 'tune-reset';
      reset.textContent = '↻';
      reset.title = 'Reset ' + (spec.label || key);
      reset.setAttribute('aria-label', reset.title);

      const set = {};
      if (spec.type === 'bool') {
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.id = 'tune-' + key + '-check';
        check.setAttribute('aria-label', spec.label || key);
        set.check = check;
        check.addEventListener('change', () => applyValue(key, check.checked));
        row.htmlFor = check.id;
        row.append(name, check, reset);
      } else if (spec.type === 'color') {
        const color = document.createElement('input');
        color.type = 'color';
        color.id = 'tune-' + key + '-color';
        color.setAttribute('aria-label', spec.label || key);

        const text = document.createElement('input');
        text.type = 'text';
        text.id = 'tune-' + key + '-text';
        text.inputMode = 'text';
        text.pattern = '#[0-9a-fA-F]{6}';
        text.setAttribute('aria-label', spec.label || key);

        set.color = color;
        set.text = text;
        color.addEventListener('input', () => applyValue(key, color.value));
        text.addEventListener('input', () => applyValue(key, text.value));
        row.append(name, color, text, reset);
      } else if (spec.type === 'text') {
        // A free-text value (a URL). The numeric branch below would render a range slider
        // with min/max of undefined -- a control that cannot express the value it holds.
        const field = document.createElement('input');
        field.type = 'text';
        field.id = 'tune-' + key + '-text';
        field.className = 'tune-text';
        field.setAttribute('aria-label', spec.label || key);
        field.dir = 'ltr';
        set.textValue = field;
        field.addEventListener('change', () => applyValue(key, field.value));
        row.append(name, field, reset);
      } else if (spec.type === 'select') {
        const select = document.createElement('select');
        select.id = 'tune-' + key + '-select';
        select.setAttribute('aria-label', spec.label || key);
        for (const opt of spec.options || []) {
          const option = document.createElement('option');
          option.value = opt;
          option.textContent = opt;
          select.appendChild(option);
        }

        set.select = select;
        select.addEventListener('change', () => applyValue(key, select.value));
        row.append(name, select, reset);
      } else {
        const range = document.createElement('input');
        range.type = 'range';
        range.id = 'tune-' + key + '-range';
        range.min = String(spec.min);
        range.max = String(spec.max);
        range.step = String(spec.step);

        const number = document.createElement('input');
        number.type = 'number';
        number.id = 'tune-' + key + '-number';
        number.min = String(spec.min);
        number.max = String(spec.max);
        number.step = String(spec.step);
        number.inputMode = 'decimal';
        number.setAttribute('aria-label', spec.label || key);

        set.range = range;
        set.number = number;
        range.addEventListener('input', () => applyValue(key, range.value));
        number.addEventListener('input', () => applyValue(key, number.value));
        row.append(name, range, number, reset);
      }

      groupEntry.rows.push({ el: row, text: ((spec.label || key) + ' ' + key).toLowerCase() });
      controlSets[key] = set;
      syncControl(key);
      reset.addEventListener('click', e => {
        e.preventDefault();
        resetTune(key);
        syncControl(key);
        redrawAfterTune();
      });

      details.appendChild(row);
    }

    panel.appendChild(details);
  }

  find.addEventListener('input', () => {
    const q = find.value.trim().toLowerCase();
    for (const g of filterGroups) {
      let shown = 0;
      for (const r of g.rows) {
        const hit = !q || r.text.includes(q) || g.name.includes(q);
        r.el.style.display = hit ? '' : 'none';
        if (hit) shown++;
      }
      g.details.style.display = shown ? '' : 'none';
      if (q) g.details.open = shown > 0;   // auto-expand matching groups while searching
    }
  });

  resetAll.addEventListener('click', () => {
    resetTune();
    for (const key of Object.keys(controlSets)) syncControl(key);
    redrawAfterTune();
  });
  copy.addEventListener('click', async () => {
    const current = {};
    for (const key of Object.keys(NavAid.tuningDefaults)) current[key] = tune(key);
    const text = JSON.stringify(current, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Copied';
      setTimeout(() => { copy.textContent = 'Copy JSON'; }, 1200);
    } catch (e) {
      copy.textContent = 'Copy failed';
      setTimeout(() => { copy.textContent = 'Copy JSON'; }, 1200);
    }
  });

  document.body.appendChild(panel);
  NavAid.tuningPanel = panel;
  // Lets a late source of overrides (e.g. the remote gist config, which lands
  // asynchronously after the panel is built) push its values into the controls.
  NavAid.syncTuningPanel = () => {
    for (const key of Object.keys(controlSets)) syncControl(key);
  };
}
createTuningPanel();

// --- boot ------------------------------------------------------------
resizeOverlay();
setMode(null);
// If the URL carries share-link params (?r=…&n=…&l=…), the receiver
// gets the shared route. URL wins over localStorage so a paste of someone
// else's link doesn't appear to do nothing for a user who has their own
// saved route. If the share-link parse fails we fall through to restore.
const _sharedLoaded = tryLoadRouteFromUrl();
let _restoreResult = null;
if (!_sharedLoaded) {
  // restoreRoute() returns 'corrupt' when the saved blob exists but is
  // unparseable / has invalid coords. Set a flag so persist() refuses to
  // overwrite the potentially recoverable blob with empty state.
  _restoreResult = restoreRoute();
  if (_restoreResult === 'corrupt') {
    NavAid.corruptCache = true;
    const msg = S.errSavedRouteCorrupt(NavAid.corruptCacheError || '');
    console.warn('NavAid: ' + msg);
    refuse(msg);
  }
} else {
  syncLegs();
}
let pendingInspectorSelection = null;
function retryPendingInspectorSelection() {
  if (!pendingInspectorSelection || typeof tryRestoreInspectorSelection !== 'function') return;
  const result = tryRestoreInspectorSelection(pendingInspectorSelection);
  if (result === 'restored' || result === 'invalid') {
    pendingInspectorSelection = null;
  }
}
try {
  pendingInspectorSelection = typeof readStoredInspectorSelection === 'function'
    ? readStoredInspectorSelection() : null;
  retryPendingInspectorSelection();
} catch (e) {}
// Restore the persisted viewport (center + zoom + bearing) so
// a reload lands on the user's last view. Falls back to fitView() only
// when no valid saved view exists. The bearing was already applied above
// from `navaid.view` (or `navaid.bearing`), so we only re-apply center +
// zoom here. `animate: false` avoids a visible pan on boot.
const _savedView = readSavedView();
if (_savedView) {
  map.setView([_savedView.lat, _savedView.lng], _savedView.zoom, { animate: false });
} else if (state.waypoints.length) {
  fitView();                              // first-time / cleared-storage path
}
draw();
// Comm failure left on by the last page load (a language switch reloads) comes back now that
// its route is on the map.
if (window.NavAid && NavAid.commFail && typeof NavAid.commFail.resume === 'function') NavAid.commFail.resume();
// Always load nav-waypoints in the background — they power both the
// overlay toggle and the auto-snap on drop / drag.
loadNavWaypoints().then(() => {
  retryPendingInspectorSelection();
  snapExistingWaypoints();
  applyLegAltitudesToRoute();
  draw();
});
// Same pattern for airfields: powering both the overlay and snap.
// Also re-render inspector so plates section appears if a waypoint
// was restored from sessionStorage before airfields loaded.
loadAirfields().then(() => {
  retryPendingInspectorSelection();
  snapExistingWaypoints();
  applyLegAltitudesToRoute();
  if (showCommChange && typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
  draw();
  refreshInspectorIfVisible();
  // Airfield-plate overlays are mutually exclusive — restore only the first
  // enabled plate and clear any stale extras, so a past double-on state (e.g.
  // from a cold-start toggle race) can never stack two plates on load.
  (function restorePlateOverlays() {
    const plates = [
      ['showCircuit',  CIRCUIT_SHOW_KEY,  'circuit-cb',  loadCircuitOverlays,  () => circuitLayerGroup],
      ['showTraining', TRAINING_SHOW_KEY, 'training-cb', loadTrainingOverlays, () => trainingLayerGroup],
      ['showCvfr',     CVFR_SHOW_KEY,     'cvfr-cb',     loadCvfrOverlays,     () => cvfrLayerGroup],
      ['showHeli',     HELI_SHOW_KEY,     'heli-cb',     loadHeliOverlays,     () => heliLayerGroup],
      ['showCommfail', COMMFAIL_SHOW_KEY, 'commfail-cb', loadCommfailOverlays, () => commfailLayerGroup],
      ['showAdc',      ADC_SHOW_KEY,      'adc-cb',      loadAdcOverlays,      () => adcLayerGroup],
      ['showIfr',      IFR_SHOW_KEY,      'ifr-cb',      loadIfrOverlays,      () => ifrLayerGroup],
    ];
    let shown = false;
    for (const [flag, key, cbId, load, group] of plates) {
      if (!window[flag]) continue;
      if (!shown) {
        load();
        const g = group(); if (g) g.addTo(map);
        shown = true;
      } else {
        // A second enabled plate — drop it so only one shows.
        window[flag] = false;
        try { localStorage.setItem(key, '0'); } catch (_) {}
        const cb = document.getElementById(cbId);
        if (cb) cb.checked = false;
      }
    }
  })();
});
// Leg-altitude green-route altitude table: fills only freshly-created legs, and
// leaves saved/imported/manual leg values authoritative.
loadLegAltitudes().then(() => {
  if (applyLegAltitudesToRoute()) {
    draw();
    refreshInspectorIfVisible();
  }
});
// Comm-change dataset: parallel fetch so the rings appear
// on first paint and the inspector badge is available immediately for
// a selection restored from sessionStorage. Rings draw independently of
// the nav-WP dot layer, so when comm-change is on we also
// load navWP positions even if that layer is off.
loadCommChange().then(() => showCommChange ? loadNavWaypoints() : null)
  .then(() => {
    retryPendingInspectorSelection();
    if (showCommChange && typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
    draw();
    refreshInspectorIfVisible();
  });
// Restore flight-plan modal if it was open before refresh / language change.
let restoredFlightPlan = false;
try {
  if (sessionStorage.getItem('navaid.fpOpen')) {
    sessionStorage.removeItem('navaid.fpOpen');
    if (state.waypoints.length && typeof showFlightPlan === 'function') {
      showFlightPlan();
      restoredFlightPlan = true;
    }
  }
} catch (e) {}
if (!restoredFlightPlan) restoreOpenChartModal();

// Save selected waypoint and flight-plan state on refresh / tab-close.
window.addEventListener('beforeunload', function () {
  if (window.__clearingStore) return;   // clear-store wiped storage; don't re-save
  if (typeof flushPersist === 'function') flushPersist();
  if (typeof persistInspectorSelection === 'function') persistInspectorSelection();
  if (window.fpOpen) {
    try { sessionStorage.setItem('navaid.fpOpen', '1'); } catch (e) {}
  }
});

function showBuildUpdateNotice() {
  if (document.getElementById('build-update-notice')) return;
  const el = document.createElement('div');
  el.id = 'build-update-notice';
  el.className = 'build-update-notice';
  el.setAttribute('role', 'status');
  const msg = document.createElement('span');
  msg.textContent = S.updateAvailable ||
    'New NavAid build available. Hard refresh or reload to update.';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.className = 'update-reload';
  reload.textContent = S.updateReload || 'Reload';
  reload.onclick = () => window.location.reload();
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'update-dismiss';
  dismiss.textContent = S.updateDismiss || 'Dismiss';
  dismiss.onclick = () => el.remove();
  el.append(msg, reload, dismiss);
  document.body.appendChild(el);
}

// Announcing an update is not the same as one having happened.
//
// Reported from an iPad browser: it keeps asking to reload for a new version. The service
// worker's lifecycle is the only signal the notice had, and on iOS that signal fires for
// reasons that are not a new build -- Safari evicts a worker and re-installs the SAME bytes,
// and a claim can arrive more than once. Each of those looked like a deploy.
//
// So the lifecycle now only prompts the question, and the answer comes from the build id
// itself: sw.js carries CACHE='navaid-<sha>' and the running page carries the same sha in
// NavAid.version. Different means a real deploy; equal means the worker churned and the pilot
// is told nothing. Announced once per build per tab session, so a page that cannot pick the
// new build up (an iOS cache serving the old HTML back) asks once instead of on every check.
//
// A dev build has no sha to compare, so there the lifecycle is still all there is.
const BUILD_NOTICE_KEY = 'navaid.buildNoticeFor';
function announceBuildUpdate(opts) {
  opts = opts || {};
  const running = opts.buildId != null ? opts.buildId : currentBuildId();
  if (!running) { showBuildUpdateNotice(); return Promise.resolve(true); }
  const doFetch = opts.fetch || ((typeof fetch === 'function') ? (u, o) => fetch(u, o) : null);
  if (!doFetch) { showBuildUpdateNotice(); return Promise.resolve(true); }
  const store = opts.storage !== undefined ? opts.storage
    : (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  const now = (opts.now || Date.now)();
  return Promise.resolve(doFetch('sw.js?fresh=' + now, { cache: 'no-store' }))
    .then(r => (r && r.ok && typeof r.text === 'function') ? r.text() : '')
    .then(txt => {
      const m = /navaid-([A-Za-z0-9]+)/.exec(txt || '');
      const live = m ? m[1] : '';
      if (!live || live === 'v6' || live === running) return false;   // unknown / dev / churn
      let already = '';
      try { already = (store && store.getItem(BUILD_NOTICE_KEY)) || ''; } catch (e) { /* */ }
      if (already === live) return false;
      try { if (store) store.setItem(BUILD_NOTICE_KEY, live); } catch (e) { /* */ }
      showBuildUpdateNotice();
      return true;
    })
    .catch(() => false);
}
window.announceBuildUpdate = announceBuildUpdate;

const BUILD_UPDATE_CHECK_MIN_MS = 5 * 60 * 1000;
const BUILD_UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
let buildUpdateRegistration = null;
let buildUpdateCheckInFlight = null;
let lastBuildUpdateCheckAt = -Infinity;
let buildUpdateCheckTriggersBound = false;

function requestBuildUpdateCheck(reason, opts) {
  opts = opts || {};
  const sw = opts.serviceWorker ||
    (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? navigator.serviceWorker
      : null);
  if (!sw && !buildUpdateRegistration) return Promise.resolve(null);

  const now = Date.now();
  if (!opts.force && now - lastBuildUpdateCheckAt < BUILD_UPDATE_CHECK_MIN_MS) {
    return buildUpdateCheckInFlight || Promise.resolve(buildUpdateRegistration);
  }
  lastBuildUpdateCheckAt = now;

  const regPromise = buildUpdateRegistration
    ? Promise.resolve(buildUpdateRegistration)
    : (sw && typeof sw.getRegistration === 'function'
      ? sw.getRegistration()
      : Promise.resolve(null));

  buildUpdateCheckInFlight = regPromise.then(reg => {
    if (!reg) return null;
    buildUpdateRegistration = reg;
    if (typeof reg.update !== 'function') return reg;
    return Promise.resolve(reg.update()).then(() => reg);
  }).catch(() => null).finally(() => {
    buildUpdateCheckInFlight = null;
  });
  return buildUpdateCheckInFlight;
}

function watchBuildUpdateCheckTriggers() {
  if (buildUpdateCheckTriggersBound) return;
  buildUpdateCheckTriggersBound = true;
  const request = reason => requestBuildUpdateCheck(reason);

  window.addEventListener('focus', () => request('focus'));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) request('visible');
  });

  document.addEventListener('click', e => {
    const target = e.target && e.target.closest ? e.target : null;
    if (!target || !target.closest('#toolbar')) return;
    if (target.closest('button, .tb-section-head')) request('toolbar');
  });
  document.addEventListener('change', e => {
    const target = e.target && e.target.closest ? e.target : null;
    if (!target || !target.closest('#toolbar')) return;
    if (target.closest('select, input')) request('toolbar-change');
  });

  window.setInterval(() => {
    if (!document.hidden) request('interval');
  }, BUILD_UPDATE_CHECK_INTERVAL_MS);
}

function watchServiceWorkerUpdates(sw) {
  if (!sw || typeof sw.register !== 'function') return Promise.resolve(null);
  const controlledAtStart = !!sw.controller;
  let hadController = controlledAtStart;
  let firstInstallWorker = null;
  // Dedup by an update GENERATION, not by worker-object identity. sw.js calls skipWaiting()
  // + clients.claim(), so every deploy fires a controllerchange -- and a browser can fire it
  // more than once, each time handing back a DIFFERENT controller wrapper. Keying the "have I
  // already asked?" flag on the worker object therefore re-armed on the second controllerchange
  // and prompted again for the same build. The generation advances only when a genuinely new
  // INSTALLING worker appears (updatefound / the initial registration); controllerchange never
  // starts a new generation, it only announces the current one, once.
  let generation = 0;
  let notifiedGeneration = -1;
  const maybeNotice = () => {
    if (!hadController) return;                    // the first control is not an update
    if (notifiedGeneration === generation) return; // already asked for this build
    notifiedGeneration = generation;
    // ...and then only if the build actually changed. See announceBuildUpdate.
    announceBuildUpdate();
  };
  const watchInstalling = worker => {
    if (!worker || typeof worker.addEventListener !== 'function') return;
    // The very first install on a page that had no controller is the app arriving, not an
    // update -- it must never prompt, and must not consume a generation.
    const isInitial = !controlledAtStart && worker === firstInstallWorker;
    if (!isInitial) generation += 1;
    worker.addEventListener('statechange', () => {
      if ((worker.state === 'installed' || worker.state === 'activated') && !isInitial) {
        maybeNotice();
      }
    });
  };
  if (typeof sw.addEventListener === 'function') {
    sw.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; }
      maybeNotice();
    });
  }
  return sw.register('sw.js').then(reg => {
    if (!reg) return reg;
    if (!controlledAtStart) firstInstallWorker = reg.installing || reg.waiting || null;
    // A build that finished installing before this code attached its listeners is already
    // waiting: announce it once (a real update, since the page is controlled).
    if (reg.waiting && hadController && reg.waiting !== firstInstallWorker) {
      generation += 1;
      maybeNotice();
    }
    buildUpdateRegistration = reg;
    watchInstalling(reg.installing);
    if (typeof reg.addEventListener === 'function') {
      reg.addEventListener('updatefound', () => watchInstalling(reg.installing));
    }
    requestBuildUpdateCheck('load', { force: true, serviceWorker: sw });
    return reg;
  }).catch(() => null);
}

// --- APK self-update (native remote-URL shell) -----------------------
// The Capacitor WebView loads the live site once at launch and keeps the page
// alive across app resumes — it only re-navigates on a cold start, which
// Android seldom does. The SW-based notice above can't cover it: the SW update
// lifecycle (reg.update / controllerchange) is unreliable inside Android
// WebView. So an installed APK would sit frozen on its first-loaded bundle,
// breaking the README's "updates itself with every web deploy" promise.
//
// Fix: on resume, read the live build id straight from the network (sw.js
// carries CACHE='navaid-<sha>', rewritten at deploy in lockstep with
// NavAid.version='1.0-<sha>') and reload when it differs from the running
// build. Guards: dev builds (a version with no '-<sha>' suffix) never reload;
// a per-build sessionStorage marker prevents a reload loop if a CDN briefly
// serves a newer sw.js than the running page.
const APK_UPDATE_CHECK_MIN_MS = 30 * 1000;
const APK_RELOADED_FOR_KEY = 'navaid.apkReloadedForBuild';
let apkUpdateCheckInFlight = null;
let lastApkUpdateCheckAt = -Infinity;

function currentBuildId(version) {
  let v = version != null ? version
    : ((typeof window !== 'undefined' && window.NavAid && window.NavAid.version) || '');
  v = String(v);
  const dash = v.indexOf('-');
  return dash >= 0 ? v.slice(dash + 1) : '';   // '' for a dev build (no sha suffix)
}

function checkApkForUpdate(opts) {
  opts = opts || {};
  const running = opts.buildId != null ? opts.buildId : currentBuildId();
  if (!running) return Promise.resolve(false);            // dev build — never reload
  const now = (opts.now || Date.now)();
  if (!opts.force && now - lastApkUpdateCheckAt < APK_UPDATE_CHECK_MIN_MS) {
    return apkUpdateCheckInFlight || Promise.resolve(false);
  }
  lastApkUpdateCheckAt = now;
  const doFetch = opts.fetch ||
    ((typeof fetch === 'function') ? (u, o) => fetch(u, o) : null);
  if (!doFetch) return Promise.resolve(false);
  const reload = opts.reload || (() => window.location.reload());
  const store = opts.storage !== undefined ? opts.storage
    : (typeof sessionStorage !== 'undefined' ? sessionStorage : null);

  apkUpdateCheckInFlight = Promise.resolve(doFetch('sw.js?fresh=' + now, { cache: 'no-store' }))
    .then(r => (r && r.ok && typeof r.text === 'function') ? r.text() : '')
    .then(txt => {
      const m = /navaid-([A-Za-z0-9]+)/.exec(txt || '');
      const live = m ? m[1] : '';
      if (!live || live === 'v6' || live === running) return false;   // unknown / dev / unchanged
      let already = '';
      try { already = (store && store.getItem(APK_RELOADED_FOR_KEY)) || ''; } catch (e) {}
      if (already === live) return false;    // already reloaded for this build — don't loop
      // Never mid-flight. The track being recorded lives in memory only (gpsTrack), and
      // nothing restores a recording on boot -- so reloading here ends the recording and
      // discards every point of it, silently, at the one moment the pilot is relying on it.
      // The check runs again on the next resume/focus/interval, so the update lands as soon
      // as the recording stops. Deliberately NOT stamping APK_RELOADED_FOR_KEY: that marker
      // means "already reloaded for this build", and claiming it here would skip the reload
      // for good once the flight ended.
      if (opts.recording !== undefined ? opts.recording
        : (typeof window !== 'undefined' && window.gpsRecording)) return false;
      try { if (store) store.setItem(APK_RELOADED_FOR_KEY, live); } catch (e) {}
      reload();
      return true;
    })
    .catch(() => false)
    .finally(() => { apkUpdateCheckInFlight = null; });
  return apkUpdateCheckInFlight;
}

// --- PWA: service worker --------------------------------------------
// Registering the worker makes the app installable; the browser shows
// the install control in the address bar — no in-app button needed.
// --- Android Back, in the APK ---------------------------------------------------------
// A phone's Back button is one press away from the pilot's thumb for the whole flight, and in
// a WebView with no history it closes the app outright. Back should mean "go back one step"
// while there is a step to go back to, and only then ask before leaving.
//
// APK only: in a browser, Back is the browser's to handle, and beforeunload can raise nothing
// but a generic dialog nobody worded.
function backButtonStep() {
  // Innermost first, the way the pilot stacked them: a plate over the charts list over the
  // map. Each returns true when it consumed the press.
  const shown = (el) => !!(el && !el.classList.contains('hidden') && !el.hidden && el.getClientRects().length);
  // The tour sits over everything: Back ends it, as its own Skip does.
  if (document.getElementById('map-tour') && window.NavAid && NavAid.tour) { NavAid.tour.close(); return true; }
  if (typeof closeQuickLayers === 'function' && closeQuickLayers()) return true;
  if (closeDrawTools()) return true;
  // A popover inside a panel closes before the panel (the flight plan's departure / Columns /
  // the aircraft's Figures).
  const pop = document.querySelector('details.fp-when[open], details.fp-columns[open], details.ac-custom[open]');
  if (pop) { pop.open = false; return true; }
  const modals = Array.from(document.querySelectorAll('.modal-back'));
  const top = modals.reverse().find(el => !el.hidden &&
    getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden');
  if (top) {
    if (typeof top._navaidClose === 'function') top._navaidClose();
    else top.remove();
    return true;
  }
  if (typeof fpOpen !== 'undefined' && fpOpen && typeof closeFlightPlan === 'function') {
    closeFlightPlan();
    return true;
  }
  // The legend key, open over the chart: Back closes it, as its own button does -- after any window
  // or the flight plan, which cover the dock (it steps aside under them) and are what the pilot sees.
  const legendKey = document.getElementById('map-legend');
  if (legendKey && !legendKey.classList.contains('map-legend-collapsed') && typeof window.setLegendCollapsed === 'function') {
    window.setLegendCollapsed(true, true);
    return true;
  }
  // Windows that are not .modal-back backdrops: the simulator, the assistant, the More menu.
  const sim = document.getElementById('sim-modal');
  if (shown(sim)) { const x = document.getElementById('sim-modal-close'); if (x) x.click(); else sim.classList.add('hidden'); return true; }
  const ai = document.querySelector('.assistant-panel');
  if (shown(ai)) { const fab = document.querySelector('.assistant-fab'); if (fab) fab.click(); else ai.classList.add('hidden'); return true; }
  const more = document.getElementById('footer-more-menu');
  if (more && !more.hidden) { more.hidden = true; return true; }
  const insp = document.getElementById('inspector');
  if (insp && !insp.classList.contains('hidden')) {
    state.selected = null;
    showInspector();
    if (typeof draw === 'function') draw();
    return true;
  }
  if (NavAid.debrief && NavAid.debrief.isOpen()) { NavAid.debrief.close(); return true; }
  // The measure tool, like add / note: a map tool to leave before leaving the app.
  if (typeof measureOn === 'function' && measureOn() && typeof measureToggle === 'function') {
    measureToggle(false);
    return true;
  }
  // The search results list under the search bar (the bar itself stays).
  const results = document.getElementById('wp-results');
  if (shown(results) && typeof closeSearch === 'function') { closeSearch(); return true; }
  if (typeof state !== 'undefined' && (state.mode === 'add' || state.mode === 'note' || state.mode === 'freq')) {
    setMode(null);
    if (typeof draw === 'function') draw();
    return true;
  }
  // The phone's Menu (and any deck sheet): it was missed here, so Back went straight to "Close
  // NavAid?" -- and that question, opening as a modal, closed the sheet under it: one press
  // closed the menu AND offered to quit.
  if (window.NavAid && typeof NavAid.deckSheetOpen === 'function' && NavAid.deckSheetOpen()) {
    NavAid.closeDeckSheet();
    return true;
  }
  if (typeof window.closeToolbarMenus === 'function' &&
      document.querySelector('#toolbar .tb-section.open')) {
    window.closeToolbarMenus();
    return true;
  }
  return false;
}

let backButtonArming = false;
async function armAndroidBackButton(attempt) {
  if (!isNativeCapacitorShell()) return;
  const app = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (!app || typeof app.addListener !== 'function') {
    // The APK loads the live site, so this file can run before the native bridge has finished
    // injecting its plugins. Giving up on the first look meant Back stayed unhandled for the
    // whole session -- try again for a few seconds, then leave it alone.
    const n = (attempt || 0) + 1;
    if (n <= 20) setTimeout(() => armAndroidBackButton(n), 250);
    return;
  }
  if (backButtonArming) return;                         // don't let the retry chain stack a second
  backButtonArming = true;
  // A build-update check reloads the web view, which re-runs this file while the native backButton
  // listener from the previous load is still attached. Two listeners meant one Back both closed a
  // panel (the first handler) and offered to quit (the second) -- reported from the app with the
  // Layers panel open. App's only listener here is backButton, so clearing all of them before we
  // add ours leaves exactly one, whatever stacked up across reloads.
  try { if (typeof app.removeAllListeners === 'function') await app.removeAllListeners(); } catch (e) { /* add ours anyway */ }
  app.addListener('backButton', async () => {
    if (backButtonStep()) return;                       // something on screen to close first
    // Nothing left to close: this press leaves NavAid. Asked every time, because the press
    // that ends a flight looks exactly like the press that closed a panel. Asked in the app
    // (bilingual, themed) rather than with the native English-only confirm. A second Back
    // while the question is up closes it (backButtonStep), i.e. "stay".
    // The question is the title (a bare "NavAid" said nothing); the line under it says what
    // closing does not cost, which is the thing a pilot hesitating over Back wants to know.
    const msg = (S && S.exitConfirm) || 'Close NavAid?';
    let leave;
    try {
      leave = await appConfirm(S.exitConfirmBody || 'Your route, recordings and settings are kept.',
        S.exitConfirmOk || 'Close NavAid', msg);
    } catch (e) { leave = true; }
    if (!leave) return;
    // "Recordings are kept" has to be true of the one in progress too: a track is stored only
    // when Stop is pressed, and closing the app ended it with nothing saved. Stop and save it.
    if (typeof gpsRecording !== 'undefined' && gpsRecording && typeof stopGpsRecordingAndSave === 'function') {
      try { stopGpsRecordingAndSave(); } catch (e) { /* closing still beats hanging on the question */ }
    }
    if (typeof flushPersist === 'function') flushPersist();
    if (typeof app.exitApp === 'function') app.exitApp();
  });
}
window.backButtonStep = backButtonStep;

// About, Privacy and Terms in the installed app. Their links open a new tab on the web; in the
// app's web view a same-site page replaced NavAid itself -- no close button, and Back, finding
// nothing of NavAid's open, offered to leave and restarted it (reported). There they open in a
// window over the map with a close X, which Back closes like any other (backButtonStep above).
// Caught for every link to them -- the menu's rows and the first-run notice's alike.
const IN_APP_DOCS = { 'about.html': 'tbAbout', 'privacy.html': 'tbPrivacy', 'terms.html': 'tbTerms' };
function openDocInApp(page, titleKey) {
  if (typeof createDraggableModal !== 'function') return false;
  const fallback = { tbAbout: 'About', tbPrivacy: 'Privacy', tbTerms: 'Terms' }[titleKey];
  const modal = createDraggableModal((S && S[titleKey]) || fallback, 'modal wide doc-modal', null);
  const frame = document.createElement('iframe');
  frame.className = 'doc-modal-frame';
  frame.title = (S && S[titleKey]) || fallback;
  frame.src = page + '?lang=' + encodeURIComponent((window.__navLang === 'en') ? 'en' : 'he');
  modal.box.appendChild(frame);
  if (typeof modal.show === 'function') modal.show();
  return true;
}
window.openDocInApp = openDocInApp;
document.addEventListener('click', (e) => {
  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return;
  const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (!a) return;
  const page = (a.getAttribute('href') || '').split(/[?#]/)[0].replace(/^\.\//, '');
  if (!Object.prototype.hasOwnProperty.call(IN_APP_DOCS, page)) return;
  if (openDocInApp(page, IN_APP_DOCS[page])) e.preventDefault();
}, true);
window.armAndroidBackButton = armAndroidBackButton;

// The ATC-IL radio: the gist's featureAtcIlEmbed, in the apps only (atc-radio.js).
function atcRadioOffered() {
  return typeof tune === 'function' && tune('featureAtcIlEmbed') === true && isNativeCapacitorShell();
}
window.atcRadioOffered = atcRadioOffered;
function isNativeCapacitorShell() {
  return location.hostname === 'app.navaid.local' ||
    location.protocol === 'capacitor:' ||
    !!(window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform());
}
// The old STATIC shell served assets from a local native origin, where a
// service worker was pointless (assets already on-device) — so it skipped SW
// boot for any native shell. The remote-URL shell (capacitor.config
// server.url) loads the production site instead, and offline (app shell +
// downloaded chart packs) DEPENDS on the SW — so only skip the legacy local
// origins, and register normally when the shell shows the live site.
// The embedded build (APK, App Store) is local too: the app is in the package, and on Android
// it is served at https://navaid.supino.org, which the tests above do not catch. A service
// worker there would only cache files that are already on the phone -- and would serve the old
// ones after an update bundle has replaced them.
function isNativeLocalOrigin() {
  return location.hostname === 'app.navaid.local' || location.protocol === 'capacitor:' ||
    window.__navaidEmbedded === true;
}

// The APK before 1.9 loaded the live site, and its service worker is still registered for
// https://navaid.supino.org -- the address the embedded APK is served at, so it would go on
// answering requests there. Unregistered here. Its caches are left alone: they hold chart
// packs, not the app, and a worker that is gone serves none of them.
function retireServiceWorkers() {
  if (!isNativeLocalOrigin() || !('serviceWorker' in navigator) ||
      typeof navigator.serviceWorker.getRegistrations !== 'function') return Promise.resolve(0);
  return navigator.serviceWorker.getRegistrations()
    .then(regs => Promise.all(regs.map(r => r.unregister())).then(() => regs.length))
    .catch(() => 0);
}
window.retireServiceWorkers = retireServiceWorkers;
retireServiceWorkers();

if ('serviceWorker' in navigator && !isNativeLocalOrigin()) {
  watchBuildUpdateCheckTriggers();
  window.addEventListener('load', () => {
    watchServiceWorkerUpdates(navigator.serviceWorker);
  });
}

// The remote-URL native shell can't rely on the SW update lifecycle, so poll
// the live build id on resume and reload when a newer web deploy is live.
if (isNativeCapacitorShell() && !isNativeLocalOrigin()) {
  const check = () => { if (!document.hidden) checkApkForUpdate(); };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
}

// Android Back, in the APK: close what is open, and ask before the press that leaves.
armAndroidBackButton();

// Preload the terrain grid so MSA / terrain clearance is ready when a
// leg inspector opens. No-op (coverage:false) until a real DEM is bundled.
// An inspector already open when it arrives -- restored after a reload, as a language switch
// is -- is drawn again, or its Highest terrain / MSA rows stay missing until it is reopened.
if (typeof loadTerrain === "function") {
  loadTerrain().then(() => {
    // Not under a pilot typing in it (a waypoint name): a rebuild would take the caret away.
    const a = document.activeElement;
    if (a && a.closest && a.closest('#inspector') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    if (typeof refreshInspectorIfVisible === 'function') refreshInspectorIfVisible();
  });
}
// CTR boundary points: the route clock starts there, not at the field.
if (typeof loadCtrBoundaries === "function") loadCtrBoundaries();

// Pull optional remote tuning overrides (gist) over the baked-in defaults, then
// repaint so they take effect. Silent fallback to defaults if the fetch fails.
if (typeof loadRemoteConfig === "function") {
  loadRemoteConfig().then(n => {
    // The gist has just overwritten NavAid.tuning: restore the pilot's saved overrides
    // on top of it, then let the controls re-read.
    if (typeof reapplyStoredTuneOverrides === 'function') reapplyStoredTuneOverrides();
    if (typeof syncKiteAlphaSlider === 'function') syncKiteAlphaSlider(true);
    if (typeof syncRpAlphaSlider === 'function') syncRpAlphaSlider(true);
    // Show whatever is in force now — the gist's value, or the pilot's saved one
    // that reapplyStoredTuneOverrides() just put back on top of it.
    if (typeof syncDefaultSpeedInput === 'function') syncDefaultSpeedInput();
    // The zoom-out floor is a gist setting too.
    if (typeof mapMinZoomFor === 'function') map.setMinZoom(mapMinZoomFor());
    // The variation row too: the gist can set the mode and the manual value.
    if (typeof refreshMagVarControl === 'function') refreshMagVarControl();
    if (typeof refreshDial === 'function') refreshDial();
    // A gist-shipped default is in force now, so the legs following it move too.
    if (typeof carryDefaultSpeedToRoute === 'function') carryDefaultSpeedToRoute();
    for (const [id, keys] of [['waypoint-color', ['waypointFillColor']],
      ['leg-arrow-color', ['legKiteFillColor', 'cumKiteFillColor']],
      ['return-arrow-color', ['returnKiteFillColor', 'returnCumKiteFillColor']],
      ['minute-to-color', ['minuteMarkerToColor']], ['minute-from-color', ['minuteMarkerFromColor']],
      ['rp-color', ['rpNoteFillColor']], ['vor-fix-color', ['vorFixColor']]]) {
      const el = document.getElementById(id);
      if (el) el.value = tune(keys[0]);
    }
    if (!n) return;
    if (typeof applyTuningCssVars === "function") applyTuningCssVars();
    // Gist may have flipped a default-layer-visibility bool — reconcile the
    // toolbar checkboxes for any toggle the user hasn't explicitly set.
    if (NavAid && typeof NavAid.applyDefaultVisibility === "function") NavAid.applyDefaultVisibility();
    // Same reason: the gist may have switched the return path back on.
    if (typeof refreshShowReturnFeature === "function") refreshShowReturnFeature();
    if (typeof refreshFollowMeControl === "function") refreshFollowMeControl();
    if (typeof refreshFollowMeMapControl === "function") refreshFollowMeMapControl();
    if (typeof refreshAssistantFeature === "function") refreshAssistantFeature();
    if (typeof refreshToolbarDesktopMenu === "function") refreshToolbarDesktopMenu();
    if (typeof window.refreshSearchClose === "function") window.refreshSearchClose();
    if (typeof window.refreshAutoRecordControl === "function") window.refreshAutoRecordControl();
    if (typeof window.refreshToggleButtons === "function") window.refreshToggleButtons();
    if (typeof window.refreshMenubarPin === "function") window.refreshMenubarPin();
    if (typeof window.refreshSearchPin === "function") window.refreshSearchPin();
    if (NavAid && typeof NavAid.refreshMobileDeck === "function") NavAid.refreshMobileDeck();
    if (typeof refreshEmptyRouteHint === "function") refreshEmptyRouteHint();
    if (typeof refreshTrafficFeature === "function") refreshTrafficFeature();
    if (typeof window.refreshAtcRadioFeature === "function") window.refreshAtcRadioFeature();
    if (typeof window.refreshZuluClockPlacement === "function") window.refreshZuluClockPlacement();
    // The gist may have turned base layers on or off -- rebuild the picker to match, and
    // the nav-data source list with it: its entries are those same charts.
    if (typeof rebuildLayerPicker === "function") rebuildLayerPicker();
    if (typeof window.rebuildNavWpSource === "function") window.rebuildNavWpSource();
    // ...and the map-under-the-chart list, whose entries are those charts too. A gist that
    // ships defaultBaseLayer also has to reach a device that never chose one.
    if (typeof window.rebuildBaseLayerPicker === "function") window.rebuildBaseLayerPicker();
    if (typeof updateBasemapUnderlay === "function") updateBasemapUnderlay();
    if (typeof scheduleDraw === "function") scheduleDraw();
    // Apply gist overrides to the IMS overlay too (opacity / lat-lng offset),
    // so alignment + opacity can be tuned from the gist without a redeploy.
    if (NavAid && typeof NavAid.refreshImsPwx === "function") NavAid.refreshImsPwx();
    // Reflect the loaded gist values in the tuning panel if it's open (?tune=1).
    if (NavAid && typeof NavAid.syncTuningPanel === "function") NavAid.syncTuningPanel();
    const sub = document.getElementById("tune-subtitle");
    if (sub) sub.textContent = "Loaded " + n + " value(s) from gist. Resets on reload.";
  });
}

// --- IMS PWX wind/temperature chart overlay --------------------------
// Index of the forecast time closest to "now" (Zulu) in an IMS times array —
// entries carry { valid:'HH:MM', day:'DD/MM/YYYY' } (UTC). Used so the PWX /
// SIGWX overlays default to the current valid time instead of the first one.
function imsNearestTimeIndex(times) {
  if (!Array.isArray(times) || !times.length) return 0;
  const now = Date.now();
  let best = 0, bestD = Infinity;
  for (let i = 0; i < times.length; i++) {
    const tm = /^(\d{1,2}):(\d{2})$/.exec(times[i].valid || '');
    if (!tm) continue;
    const dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(times[i].day || '');
    let ms;
    if (dm) ms = Date.UTC(+dm[3], +dm[2] - 1, +dm[1], +tm[1], +tm[2]);
    else { const d = new Date(); ms = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), +tm[1], +tm[2]); }
    const diff = Math.abs(ms - now);
    if (diff < bestD) { bestD = diff; best = i; }
  }
  return best;
}
// Valid-time dropdowns for the IMS weather-chart overlays. Wind/temp (PWX) and
// significant-weather (SIGWX) each have their own (#ims-pwx-time, #sigwx-time): the feeds do
// not publish the same hours, and one shared dropdown kept landing on an hour only one of
// them had, stamping the other "unavailable" (the user, Dec 1: "the time selector should
// show for both charts", then chose separate selectors). makeWxTime builds one; NavWxTime
// is the pair, for the map clock, which moves both.
//
// The option value carries the DAY as well as the valid time ("05/08/2026|18:00"), because
// the two feeds do not always offer the same days: deduping on the valid string alone let
// PWX's 18:00 on the 5th swallow SIGWX's 18:00 on the 4th, and since each overlay resolved
// its own entry by valid alone, whichever feed lost the race then rendered a chart 24 h from
// the day printed on the selected option. Use NavWxTime.match(entry) to resolve rather than
// comparing to the raw value.
// "05/08/2026" + "18:00" -> epoch ms. The option carries the day precisely so a valid time
// can be resolved without guessing which day it belongs to.
function wxOptionEpoch(day, valid) {
  const d = String(day || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const v = String(valid || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!v) return null;
  const now = new Date();
  const [Y, M, D] = d ? [+d[3], +d[2] - 1, +d[1]]
                      : [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  return Date.UTC(Y, M, D, +v[1], +v[2]);
}

function makeWxTime(sel, KEY) {
  // The pilot's own choice, which nothing may override. Everything else is a default the
  // dropdown is still free to improve as more options arrive: PWX and SIGWX are fetched
  // independently, so seeding once off whichever answered first made RESPONSE ORDER decide
  // the default. Near midnight PWX could seed yesterday's 18:00 and a later SIGWX response
  // could add today's 00:00 without selecting it -- the newer chart visibly in the list,
  // the overlay nearly six hours stale.
  let pinned = false;
  // Consumers of the shared selection. The overlays used to listen for the DOM `change`
  // event only, which a programmatic assignment does not fire -- so re-seeding moved the
  // dropdown to a newer valid time while an already-drawn overlay kept its old PNG, and
  // the UI labelled an 18:00 chart as 00:00. Anything that renders the selected time
  // subscribes here instead and is told whether the pilot made the change.
  const subs = [];
  function notify(programmatic) {
    for (const fn of subs) {
      try { fn({ programmatic: !!programmatic }); } catch (e) { /* one bad subscriber */ }
    }
  }
  // Merge a feed's times into the dropdown (deduped by valid), and seed the
  // initial selection once — the saved time if still offered, else nearest now.
  // "day|valid", or just "valid" when the feed gives no day.
  const keyOf = t => (t && t.day ? t.day + '|' + t.valid : (t ? String(t.valid || '') : ''));
  function parse(v) {
    const s = String(v || '');
    const i = s.indexOf('|');
    return i < 0 ? { day: '', valid: s } : { day: s.slice(0, i), valid: s.slice(i + 1) };
  }
  function ensure(times) {
    if (!sel || !Array.isArray(times)) return;
    const have = new Set(Array.from(sel.options, o => o.value));
    for (const t of times) {
      if (!t || !t.valid || have.has(keyOf(t))) continue;
      const o = document.createElement('option');
      o.value = keyOf(t);
      o.textContent = (t.day ? t.day + ' ' : '') + t.valid + 'Z';
      sel.appendChild(o); have.add(o.value);
    }
    // Chronological, so a 00:00 belonging to tomorrow does not sort above today's 18:00.
    const opts = Array.from(sel.options).sort((a, b) => {
      const A = parse(a.value), B = parse(b.value);
      const norm = d => String(d).split('/').reverse().join('');   // dd/mm/yyyy -> yyyymmdd
      return (norm(A.day) + A.valid).localeCompare(norm(B.day) + B.valid);
    });
    for (const o of opts) sel.appendChild(o);
    reseed();
  }
  // What each chart layer can draw right now, so a move can respect the others. An overlay
  // registers once; `on()` says whether it is currently on the map and `times()` what it
  // publishes. Without this the two layers pull the one shared dropdown in opposite
  // directions and each takes the other off the map.
  const drawers = [];
  function drawing(on, times) {
    if (typeof on !== 'function' || typeof times !== 'function') return null;
    const d = { on, times };
    drawers.push(d);
    return d;                                  // the caller hands this back to prefer()
  }
  // The options EVERY enabled chart layer can draw, or null when that is no help: no layer
  // is on, or the layers that are on share no hour at all. The dropdown is shared and the
  // feeds do not publish the same hours, so choosing by "nearest to now" across the whole
  // union regularly lands on an hour only one of them has -- and the other then stamps
  // "unavailable" over a chart it could have drawn.
  function drawablePool(except) {
    if (!sel) return null;
    const lists = drawers.filter(d => d !== except && d.on())
      .map(d => d.times()).filter(list => Array.isArray(list) && list.length);
    if (!lists.length) return null;
    const out = Array.from(sel.options)
      .filter(o => lists.every(list => list.some(t => keyOf(t) === o.value)));
    return out.length ? out : null;
  }
  // Choose the default. Re-run on every merge until the selection is pinned, so a feed that
  // arrives second can still supply a closer time.
  function reseed() {
    if (pinned || !sel || !sel.options.length) return;
    const was = sel.value;
    const changed = () => { if (sel.value !== was) notify(true); };
    let saved = '';
    try { saved = lsGet(KEY) || ''; } catch (e) {}
    const savedValid = parse(saved).valid;
    const exact = Array.from(sel.options).find(o => o.value === saved);
    if (exact) {
      // A day-qualified stored value is a decision this pilot made earlier, not a guess:
      // honour it and stop reconsidering.
      sel.value = exact.value;
      if (parse(saved).day) pinned = true;
      changed();
      return;
    }
    // A value stored by a build that keyed on the valid time alone: the HOUR is a real
    // preference, the day was never recorded. Keep the hour and let imsNearestTimeIndex pick
    // which day of it -- assuming the first one offered put the pilot on yesterday's chart.
    const sameHour = savedValid &&
      Array.from(sel.options).filter(o => parse(o.value).valid === savedValid);
    if (sameHour && sameHour.length) {
      const pool = within(sameHour);
      const i = Math.max(0, imsNearestTimeIndex(pool.map(o => parse(o.value))));
      sel.value = pool[i].value;
      changed();
      return;
    }
    // ...and the day goes to imsNearestTimeIndex, which has always known how to use one.
    // Without it every hour was assumed to be TODAY, so at 23:45 the dropdown seeded to a
    // chart hours old instead of the one about to become valid.
    const pool = within(Array.from(sel.options));
    sel.value = pool[Math.max(0, imsNearestTimeIndex(pool.map(o => parse(o.value))))].value;
    changed();
  }
  // Narrow a candidate list to what the enabled layers can draw, when that leaves anything.
  function within(options) {
    const pool = drawablePool(null);
    if (!pool) return options;
    const kept = options.filter(o => pool.includes(o));
    return kept.length ? kept : options;
  }
  // Move to a time the caller can actually render, if the current one is not among them.
  // The dropdown accumulates options from both feeds and every PWX level, so a level change
  // used to leave a time selected that the new level does not publish: currentTime() then
  // found nothing and the overlay was REMOVED, even though that level had valid charts.
  // Changing level is itself a request to see that level, so this overrides a pin.
  function prefer(times, force, caller) {
    if (!sel || !Array.isArray(times) || !times.length) return false;
    // A pinned choice stands unless the pilot just asked for a different level: PWX must not
    // drag the shared dropdown off a SIGWX-only time the pilot chose deliberately.
    if (pinned && !force) return false;
    const offered = times.filter(t => t && t.valid);
    if (!offered.length) return false;
    if (offered.some(t => api.match(t))) return false;          // already showable
    const keys = new Set(offered.map(keyOf));
    const usable = Array.from(sel.options).filter(o => keys.has(o.value));
    if (!usable.length) return false;
    // Prefer a time EVERY enabled layer can draw. A time only this one publishes fixes this
    // overlay by breaking the other, and the two would then take turns moving the dropdown.
    // Falling back to our own list is the honest outcome when the feeds share nothing: one
    // chart can be shown, and the other says so with its watermark.
    const others = drawablePool(caller);
    const shared = others ? usable.filter(o => others.includes(o)) : [];
    const pool = shared.length ? shared : usable;
    const near = Math.max(0, imsNearestTimeIndex(pool.map(o => parse(o.value))));
    const was = sel.value;
    sel.value = pool[near].value;
    if (sel.value !== was) notify(true);
    return true;
  }
  if (sel) sel.addEventListener('change', () => {
    pinned = true;
    try { localStorage.setItem(KEY, sel.value); } catch (e) {}
    notify(false);
  });
  // --- Live re-poll: keep the shared dropdown current without a page reload ---
  // Each weather feed registers a refetch that re-reads its manifest (so the
  // overlays redraw against the newest run) and reports two lists: `add` -- the
  // times that belong in the dropdown for the current view -- and `avail` --
  // every time the feed still offers. We poll them on a timer so a left-open
  // tab picks up newly published valid times and advances its auto-selected
  // time as Zulu passes; and if the pilot's PINNED time has aged out of EVERY
  // feed we drop the pin and fall back to nearest-now, rather than leaving the
  // overlay pointing at a chart that no longer exists.
  // Each feed keeps the times it last successfully published, so a round where it fails can
  // reuse them instead of looking like "this feed offers nothing" (which would prune away
  // every time only it publishes, taking its overlay off the map for ten minutes).
  const feeds = [];
  function register(refetch) { if (typeof refetch === 'function') feeds.push({ fn: refetch, lastAvail: [] }); }
  function prune(keys) {
    if (!sel) return;
    for (const o of Array.from(sel.options)) if (!keys.has(o.value)) sel.removeChild(o);
  }
  async function poll() {
    if (!sel || !feeds.length) return;
    let add = [], avail = [];
    // A feed that fails this round contributes its LAST-GOOD times rather than nothing, so a
    // single 500/timeout cannot prune away every time only that feed publishes (which took its
    // overlay off the map until the next successful poll).
    for (const f of feeds) {
      let r = null;
      try { r = await f.fn(); } catch (e) { /* one feed unreachable this round */ }
      if (r && Array.isArray(r.add)) add = add.concat(r.add);
      if (r && Array.isArray(r.avail)) {
        f.lastAvail = r.avail;
        avail = avail.concat(r.avail);
      } else {
        avail = avail.concat(f.lastAvail);      // failed this round -> keep what it last offered
      }
    }
    const availKeys = new Set(avail.filter(t => t && t.valid).map(keyOf));
    if (!availKeys.size) return;          // every feed unreachable -> keep what we have
    ensure(add);                          // add new options; advance the default while unpinned
    // The selection BEFORE pruning: removing the selected <option> makes the browser re-run
    // its selectedness algorithm and fall back to options[0], so testing sel.value after the
    // prune always sees an available key and the release below could never fire -- a pinned
    // time that vanished from the feed silently became "whatever is first", usually the
    // oldest chart, with the pin still set so no later poll could re-seed it.
    const was = sel.value;
    prune(availKeys);
    if (sel.options.length && !availKeys.has(was)) {
      // The selected time -- a pilot pin or an earlier default -- is gone from every feed.
      pinned = false;
      try { localStorage.removeItem(KEY); } catch (e) {}
      reseed();
    }
    notify(true);                         // overlays redraw against the refreshed manifests
  }
  if (sel) setInterval(poll, 10 * 60 * 1000);
  if (sel) window.addEventListener('online', poll);    // weather that failed offline comes back with the link
  const api = {
    value: () => (sel ? sel.value : ''),
    // Does this manifest entry belong to the selected option? Both sides may lack a day
    // (older manifests), in which case the valid time is all there is to go on.
    match: t => {
      if (!sel || !t) return false;
      const sel1 = parse(sel.value);
      if (String(t.valid || '') !== sel1.valid) return false;
      if (!sel1.day || !t.day) return true;
      return String(t.day) === sel1.day;
    },
    ensure,
    prefer,
    drawing,    // an overlay declares what it can draw, so prefer() can respect the others
    // Move to the chart nearest the hour `ms` names. The map clock is continuous and these
    // feeds are not -- they publish at 00/03/06/12/18Z -- so the sheet for 16:00Z is the
    // 18:00Z one, two hours out, not the 12:00Z one that is already four hours old. These
    // are FORECASTS valid AT a time, which is what the dropdown labels them and what the
    // seed rule has always assumed.
    //
    // This used to take the newest sheet issued at or BEFORE the hour, which is the rule for
    // an analysis, not a forecast -- and it disagreed with the rule at live. Stepping the
    // clock from live to +1h therefore moved the chart from 18:00Z back to 12:00Z: the clock
    // forward an hour, the weather back six. Reported as: the next step goes backwards in
    // time. One rule on both sides of live, and the sheet can only move forward as the clock
    // does.
    //
    // Within what the enabled layers can draw, like every other move: scrubbing used to be
    // able to land an overlay on an hour only the OTHER feed publishes and stamp the map
    // "unavailable" over a chart it had. Scrubbing is an explicit request and so overrides a
    // pin, exactly as changing level does. Returns the option text so the caller can say
    // which sheet is actually on screen.
    followInstant(ms) {
      if (!sel || !sel.options.length || !Number.isFinite(ms)) return '';
      const pool = drawablePool(null) || Array.from(sel.options);
      let best = null;
      for (const o of pool) {
        const { day, valid } = parse(o.value);
        const t = wxOptionEpoch(day, valid);
        if (t === null) continue;
        const d = Math.abs(t - ms);
        if (!best || d < best.d) best = { d, o };
      }
      // Every option unparseable: show the first rather than nothing, which is what the
      // dropdown would have seeded anyway.
      const pick = best ? best.o : pool[0];
      if (sel.value !== pick.value) {
        sel.value = pick.value;
        pinned = true;              // the clock is now the choice, and poll() must not re-seed it
        notify(true);
      }
      return pick.textContent || '';
    },
    // The option an unpinned dropdown would be sitting on -- the sheet valid now -- without
    // moving it. live() lands here, so it is also the answer to "are the charts off live?".
    liveValue() {
      if (!sel || !sel.options.length) return '';
      const i = Math.max(0, imsNearestTimeIndex(Array.from(sel.options, o => parse(o.value))));
      return sel.options[i].value;
    },
    // The pilot can move this dropdown from the toolbar without touching a slider, so the
    // map clock has to be able to ask whether the charts are somewhere other than now.
    offLive: () => !!sel && sel.options.length > 0 && sel.value !== api.liveValue(),
    // Back to live. Drops the pin -- the pilot's own pick, or the one followInstant set
    // while they scrubbed -- and re-seeds to the sheet valid now. "Now" means every layer
    // as it is right now, and the charts are a layer: leaving them on the hour the last
    // scrub chose put the map back at live with a three-hour-old prog chart still on it.
    // The stored preference goes too, or the next reload would resurrect the time the
    // pilot just asked to leave.
    live() {
      if (!sel || !sel.options.length) return '';
      pinned = false;
      try { localStorage.removeItem(KEY); } catch (e) {}
      reseed();                                 // notifies if the selection actually moved
      return sel.selectedIndex >= 0 ? (sel.options[sel.selectedIndex].textContent || '') : '';
    },
    // The selected option as it reads on screen ("21/06/2026 18:00Z"), for anything that has
    // to say WHICH valid time it is talking about.
    text: () => (sel && sel.selectedIndex >= 0)
      ? (sel.options[sel.selectedIndex].textContent || '') : '',
    register,   // a feed registers its refetch() so poll() keeps the dropdown live
    poll,       // exposed for tests to trigger a re-poll deterministically
    // Called for BOTH a pilot change and a programmatic re-seed; the argument says which,
    // so a subscriber can redraw either way but only persist a real choice.
    onChange: fn => { if (typeof fn === 'function') subs.push(fn); },
  };
  return api;
}
// The one shared dropdown kept its pick under navaid.wxTime. Hand it to both, once, so a
// pilot's earlier choice survives the split, then drop it.
(function migrateWxTime() {
  try {
    const old = lsGet('navaid.wxTime');
    if (!old) return;
    for (const k of ['navaid.wxTime.pwx', 'navaid.wxTime.sigwx']) if (!lsGet(k)) localStorage.setItem(k, old);
    localStorage.removeItem('navaid.wxTime');
  } catch (e) { /* storage unavailable */ }
}());
const NavWxTimePwx = makeWxTime(document.getElementById('ims-pwx-time'), 'navaid.wxTime.pwx');
const NavWxTimeSigwx = makeWxTime(document.getElementById('sigwx-time'), 'navaid.wxTime.sigwx');
// The pair, as the map clock sees it: scrubbing and Now move both, and "off live" / the
// sheet on screen are about the charts that are switched on.
const NavWxTime = (function () {
  const parts = [{ t: NavWxTimePwx, cb: 'ims-pwx-cb' }, { t: NavWxTimeSigwx, cb: 'sigwx-ov-cb' }];
  const on = p => { const c = document.getElementById(p.cb); return !!(c && c.checked); };
  // "21/06/2026 06:00Z", or both when they differ ("… 06:00Z · … 12:00Z").
  const text = () => {
    const shown = parts.filter(on).map(p => p.t.text()).filter(Boolean);
    return Array.from(new Set(shown)).join(' \u00b7 ');
  };
  return {
    pwx: NavWxTimePwx,
    sigwx: NavWxTimeSigwx,
    offLive: () => parts.some(p => on(p) && p.t.offLive()),
    live: () => { for (const p of parts) p.t.live(); return text(); },
    followInstant: ms => { for (const p of parts) p.t.followInstant(ms); return text(); },
    text,
    onChange: fn => { for (const p of parts) p.t.onChange(fn); },
    poll: () => Promise.all(parts.map(p => p.t.poll())),   // for tests: re-read both feeds now
  };
})();

// --- The map's own clock ----------------------------------------------------
// Every time-dependent layer answered to a control buried in a menu, and two different ones
// at that: a look-ahead slider for NOTAM and the winds, a valid-time dropdown for the
// weather charts. A pilot scrubbing forward is looking at the CHART, so the clock belongs
// on it -- and there should be one of them.
//
// This is the face of the existing look-ahead, not a second mechanism: it moves
// #lookahead-time, which already cascades to every mirror and carries the walk-back-to-live
// tick. What it adds is the weather charts, which publish at 00/03/06/12/18Z and so cannot
// follow an hourly clock exactly. They snap to the sheet valid NEAREST the chosen hour --
// they are forecasts valid at a time, so the sheet for 16:00Z is the 18:00Z one rather than
// a 12:00Z already four hours stale -- and the readout says which one that is, rather than
// leaving two layers quietly disagreeing about what "now + 3" means.
// How far down the floating menubar reaches, for the Zulu clock to sit under it (style.css,
// .zulu-clock). The bar wraps onto a second row when a live position's readout joins it, so a
// fixed offset cleared one row and let the second cover the clock. Only while the bar is in the
// top band: dragged down the screen, it is not over the clock and the clock stays put.
(function trackToolbarBottom() {
  const tb = document.getElementById('toolbar');
  if (!tb || typeof ResizeObserver !== 'function') return;
  const root = document.documentElement.style;
  const update = () => {
    const r = tb.getBoundingClientRect();
    const inTopBand = r.height > 0 && r.top < 60;
    root.setProperty('--navaid-toolbar-bottom', Math.round(inTopBand ? r.bottom : 48) + 'px');
  };
  new ResizeObserver(update).observe(tb);
  window.addEventListener('resize', update);
  // A drag moves the bar without resizing it.
  new MutationObserver(update).observe(tb, { attributes: true, attributeFilter: ['style', 'class'] });
  update();
}());

(function mapClock() {
  const el = document.getElementById('map-time');
  const slider = document.getElementById('map-time-slider');
  const read = document.getElementById('map-time-read');
  const charts = document.getElementById('map-time-charts');
  const nowBtn = document.getElementById('map-time-now');
  const master = document.getElementById('lookahead-time');
  // The same clock at the top of the inspector. On a phone the panel is a bottom sheet that
  // covers the map's copy, and the panel is full of readings that answer to it -- density
  // altitude, the wind on each runway, the NOTAM list. CSS decides where it is worth having;
  // this code treats it as one more face.
  const inspStrip = document.getElementById('insp-time');
  const inspSlider = document.getElementById('insp-time-slider');
  const inspRead = document.getElementById('insp-time-read');
  const inspNow = document.getElementById('insp-time-now');
  if (!el || !slider || !master) return;

  const featureOn = () => typeof tune !== 'function' || tune('featureMapClock') !== false;
  // A live position is the one state where this control is in the way rather than useful: the
  // pilot is reading the chart under it and the live readout beside it, and the hour they are
  // flying in is NOW by definition. The clock dims when nothing answers to it -- it has a
  // fixed place on the chart, and a control that vanishes is one you hunt for -- but flying
  // is not "nothing to scrub", it is "not now", and the strip sits across the bottom of a
  // phone screen that has an aircraft on it. Requested: hide the time slider on the map when
  // showing location. The gist owns the removal, as the house rule requires, and the
  // look-ahead itself is untouched: every layer still answers to it, and the sliders in Extra
  // layers and on the inspector still move it.
  //
  // Following someone else's aeroplane is the same state seen from the ground: the page is a
  // live tracker, the hour is now, and nothing on it answers to a look-ahead. Reported from a
  // follower window: there is a dimmed time slider on the map, although nothing needs it.
  const liveHides = () => {
    if (typeof tune === 'function' && tune('hideMapClockWhileLive') === false) return false;
    if (typeof gpsPositionLive === 'function' && gpsPositionLive()) return true;
    return !!(window.NavAid && NavAid.followMe && typeof NavAid.followMe.viewing === 'function'
      && NavAid.followMe.viewing());
  };
  // Which layers actually answer to a clock. Plates, airspace and terrain do not, so with
  // only those up the control has nothing to move and says so by going quiet.
  const TIMED = ['notam-cb', 'airmet-cb', 'show-wind-cb', 'windfield-cb', 'airfield-wind-cb', 'surface-wx-cb',
                 'airfield-ceiling-cb', 'ims-pwx-cb', 'sigwx-ov-cb'];
  const anyTimedLayer = () => TIMED.some(id => {
    const cb = document.getElementById(id);
    return !!(cb && cb.checked);
  });
  // On a phone the strip lies across the bottom of the chart, and the deck's own strip along
  // the top already carries this clock's readout beside the Zulu time. So when nothing
  // answers to it there, the dim is not a quieter control -- it is a control taking a band of
  // chart to say nothing that is not already said two lines away. Reported twice: there is a
  // dimmed time slider on the map although nothing needs it.
  //
  // The desktop keeps dimming: it has the room, the strip has a fixed place, and a control
  // that vanishes from a fixed place is one a pilot hunts for. The gist can put it back on a
  // phone too, which is the house rule for removing a control at all.
  const clockInStrip = () => document.body.classList.contains('deck-on')
    && !!document.querySelector('#deck-strip');
  const idleHidesOnPhone = () => document.body.classList.contains('deck-on')
    && (typeof tune !== 'function' || tune('hideIdleMapClockOnPhone') !== false);

  // An open airfield panel is a timed layer too: its density altitude answers to this clock
  // and is the number a pilot scrubs forward FOR. Reported: with no extra layer on, the
  // clock is barely visible -- and that is exactly when someone reading a field's density
  // altitude needs to find it.
  const inspectorTimed = () => !!document.querySelector('#inspector:not(.hidden) input.da-time');

  // The flight planning form is a timed consumer too, and a louder one: the forecast it fetches
  // is for whatever hour this clock is pointing at, so a pilot planning a departure two hours
  // out has to be able to find the slider. Reported as barely visible while the form is open,
  // which is exactly when it decides something.
  const planningFormOpen = () => !!document.querySelector('.navlog-modal');

  // A route that crosses a corridor a NOTAM closes is a timed consumer too, with no Extra layer
  // on: the closed legs are painted on the chart at this clock's hour, and the pilot scrubs to
  // find when the corridor opens. Requested: closed routes show without any layer, so the slider
  // must stay usable to see when they open.
  const routeTimed = () => typeof routeHasClosableLeg === 'function' && routeHasClosableLeg();

  // "+14h · 21:00Z" is a Hebrew word, a number and a clock in one string, and in an RTL
  // paragraph the bidi algorithm runs them together: "+14ש · 21:00Z" rendered as
  // "+1421:00 · שZ", with the digits merged and the Z adrift. Each part gets its own <bdi>
  // so no run can reach into its neighbour -- the same treatment the density-altitude
  // readout needs, for the same reason.
  function setParts(el, text) {
    if (!el) return;
    el.textContent = '';
    String(text || '').split(' · ').forEach((part, i) => {
      if (i) el.appendChild(document.createTextNode(' · '));
      const bdi = document.createElement('bdi');
      bdi.textContent = part;
      el.appendChild(bdi);
    });
  }
  const chartsOn = () => ['ims-pwx-cb', 'sigwx-ov-cb'].some(id => {
    const cb = document.getElementById(id);
    return !!(cb && cb.checked);
  });
  // Three things answer to this clock and can each be moved off live on their own: the
  // shared hour, the density-altitude slider on an open panel (its own control, which does
  // not drive the master), and the chart dropdown in the toolbar. Now resets all three, so
  // offering it only when the SLIDER had moved left a pilot looking at a future chart, or a
  // density altitude for an hour they had scrubbed to, beside a dead button.
  const daAhead = () => Array.from(document.querySelectorAll('#inspector:not(.hidden) input.da-time'))
    .some(s1 => (parseInt(s1.value, 10) || 0) > 0);
  const chartsAhead = () => chartsOn() && !!(NavWxTime.offLive && NavWxTime.offLive());
  const offLive = () => (parseInt(slider.value, 10) || 0) !== 0 || daAhead() || chartsAhead();
  function label() {
    const h = parseInt(slider.value, 10) || 0;
    const text = (typeof notamTimeLabel === 'function')
      ? notamTimeLabel(h) : (h ? '+' + h + 'h' : 'now');
    setParts(read, text);
    setParts(inspRead, text);
    const atLive = !offLive();
    if (nowBtn) nowBtn.disabled = atLive;
    if (inspNow) inspNow.disabled = atLive;
    if (inspSlider && inspSlider.value !== slider.value) inspSlider.value = slider.value;
  }
  // Pull the charts to the hour. ONLY on a scrub: moving the clock is a request about time,
  // but switching a layer on is not. Doing it on toggle overwrote a valid time the pilot had
  // chosen from the dropdown -- pick the SIGWX-only 18:00 sheet, enable the overlays, and the
  // selection jumped back to whatever was newest by now.
  function pullCharts() {
    if (!charts || !chartsOn()) return showCharts();
    const h = parseInt(slider.value, 10) || 0;
    // Back at live the charts go back to choosing for themselves: the dropdown is released
    // and re-seeded to the sheet valid now, instead of staying pinned to whatever the last
    // scrub chose. Pressing Now is a request for every layer as it is right now -- it used
    // to leave the prog chart on the hour the pilot had just scrubbed away from, and pinned
    // there, so the ten-minute re-poll could not move it either.
    if (!h) {
      if (NavWxTime.live) NavWxTime.live();
      return showCharts();
    }
    if (!NavWxTime.followInstant) return showCharts();
    const instant = (typeof topOfHour === 'function' ? topOfHour(Date.now()) : Date.now()) + h * 3600e3;
    NavWxTime.followInstant(instant);
    showCharts();
  }
  // Say which sheet is on screen, reading the shared dropdown rather than moving it.
  function showCharts() {
    if (!charts) return;
    const picked = chartsOn() ? NavWxTime.text() : '';
    charts.hidden = !picked;
    if (picked) {
      // Label and timestamp are separate runs: "מפות" beside "09/09/2026 18:00Z" ran
      // together into "Zמפות 09/09/2026 18:00", carrying the Z to the wrong end.
      charts.textContent = '';
      const word = document.createElement('bdi');
      word.textContent = S.mapTimeCharts || 'charts';
      const when = document.createElement('bdi');
      when.textContent = picked;
      charts.append(word, ' ', when);
      charts.title = S.mapTimeChartsTitle || '';
    }
  }
  function refresh() {
    const timed = anyTimedLayer() || inspectorTimed() || planningFormOpen() || routeTimed();
    const was = el.hidden;
    // On a phone the clock is a row under the strip, opened from the hour shown there, so it
    // spends no map while nobody is moving it; hiding it while idle is no longer needed there.
    el.hidden = !featureOn() || liveHides() || (!timed && idleHidesOnPhone() && !clockInStrip());
    if (el.hidden !== was) reseatLegend();
    // The panel's copy exists for one reason: on a phone the sheet covers the map's copy. So
    // it appears when there is something for a clock to move and not otherwise -- a waypoint,
    // an ADS-B aircraft or a note has nothing in it that answers to time, and a slider on
    // that panel is a control offering to change something the pilot cannot see. The map's
    // own copy dims instead of hiding, because it has a fixed place on the chart and a
    // control that vanishes from it is one you hunt for; this one is in a panel that is
    // rebuilt for every selection, so there is no place to keep.
    if (inspStrip) inspStrip.hidden = !featureOn() || !timed;
    el.classList.toggle('idle', !timed);
    // The slider stays usable even with no Extra layer: the look-ahead also drives the route's
    // leg status (a corridor a NOTAM closes, the last landing), so it is never truly idle with a route
    // up (asked: do not disable it). The `.idle` class only dims it as a quiet cue.
    slider.disabled = false;
    if (inspSlider) inspSlider.disabled = false;
    label();
  }
  NavAid.refreshMapClock = refresh;
  // The legend keeps clear of this strip, so it has to be told when the strip comes or goes
  // -- the gist withdrawing it, or a live position hiding it, frees the row again.
  const reseatLegend = () => {
    if (typeof window.reconcileLegendPosition === 'function') window.reconcileLegendPosition();
    if (typeof publishLegendDockWidth === 'function') publishLegendDockWidth();
  };
  // The inspector is rebuilt from scratch on every selection, so what it contains cannot be
  // asked once. Watching it is cheaper than making every caller that opens or closes a panel
  // remember to say so -- and refresh() is a class toggle and a label.
  // The BODY, not the whole panel. The strip above it is repainted by refresh() -- rewriting
  // the text of its own readout -- so observing the panel meant observing our own writes:
  // refresh, mutation, refresh, and the tab hung before the load event ever fired.
  const inspBody = document.getElementById('insp-body');
  if (inspBody && typeof MutationObserver === 'function') {
    new MutationObserver(() => refresh()).observe(inspBody, { childList: true, subtree: true });
  }
  // Dragging the density-altitude slider changes a value, not the tree, so the observer
  // above never sees it. It is still a move off live, and Now has to light up for it.
  if (inspBody) inspBody.addEventListener('input', e => {
    const t = e.target;
    if (t && t.classList && t.classList.contains('da-time')) label();
  });

  const scrubbed = () => {
    // Drive the master and let it cascade: NOTAM, wind effect, wind field and airfield wind
    // are already wired to it, and it owns the "+3h means 15:00Z" anchoring.
    master.value = slider.value;
    master.dispatchEvent(new Event('input'));
    label();
    pullCharts();
  };
  slider.addEventListener('input', scrubbed);
  if (inspSlider) inspSlider.addEventListener('input', () => {
    slider.value = inspSlider.value;
    scrubbed();
  });
  // The master moves on its own as the clock catches up (lookaheadTick walks it back toward
  // live). Follow it, or the map would keep showing an offset the layers no longer use.
  const followMaster = () => {
    const moved = slider.value !== master.value;
    if (moved) slider.value = master.value;
    // Relabel either way: at live the slider never moves, and the hour it names still does.
    label();
    if (moved) pullCharts();
  };
  master.addEventListener('input', followMaster);
  master.addEventListener('navaid:lookahead', followMaster);
  const backToLive = () => {
    slider.value = '0';
    slider.dispatchEvent(new Event('input'));
    // Back at live, the phone's clock row has done its job: it folds back into the strip.
    if (NavAid.setDeckClockOpen) NavAid.setDeckClockOpen(false);
  };
  if (nowBtn) nowBtn.addEventListener('click', backToLive);
  if (inspNow) inspNow.addEventListener('click', backToLive);
  // A layer switched on or off changes whether the clock has anything to move, and whether
  // the charts line needs to be there.
  for (const id of TIMED) {
    const cb = document.getElementById(id);
    // Only the label follows a toggle -- the selection is the pilot's until they scrub.
    if (cb) cb.addEventListener('change', () => { refresh(); showCharts(); });
  }
  slider.max = String(Math.round((typeof tune === 'function' && tune('mapClockHoursAhead')) || 24));
  if (inspSlider) inspSlider.max = slider.max;
  refresh();
  showCharts();
  // Keep the label honest when the dropdown moves for its own reasons (a feed arriving with
  // a closer valid time, or the pilot choosing one).
  // Wired AFTER NavWxTime is built, so this is a plain reference. It used to sit earlier in
  // the file behind a `typeof NavWxTime !== 'undefined'` guard -- which throws for a const in
  // its temporal dead zone rather than reporting "undefined", taking the whole script down
  // and leaving the weather dropdown empty.
  NavWxTime.onChange(() => { showCharts(); label(); });
}());


// Opacity of the IMS weather-chart overlays (wind/temp PWX and SIGWX). There is no slider in
// the menu: the value is the gist tunable wxOpacity (default 0.6), read at the point of use, so
// a value pushed from the gist applies on the next draw. onChange stays for the overlays'
// wiring; nothing in the page fires it now.
const NavWxOpacity = (function () {
  const value = () => {
    const v = (typeof tune === 'function') ? Number(tune('wxOpacity')) : NaN;
    return Number.isFinite(v) && v > 0 ? v : 0.6;
  };
  return { value, onChange: () => {} };
})();

// The shared valid-time selector is the union of the PWX and SIGWX feeds. A time can
// therefore be valid for one enabled overlay but absent from the other. Keep that absence
// visible on the map instead of silently removing the unavailable overlay.
const NavWxAvailability = (function () {
  const mapEl = document.getElementById('map');
  const missing = new Set();
  const labels = {
    pwx: () => S.wxPwxUnavailableWatermark || 'Wind/temp — Unavailable',
    sigwx: () => S.wxSigwxUnavailableWatermark || 'Significant weather — Unavailable',
  };
  let el = null;

  function render() {
    if (!mapEl) return;
    if (!el) {
      el = document.createElement('div');
      el.id = 'weather-unavailable-watermark';
      el.className = 'weather-unavailable-watermark';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.hidden = true;
      mapEl.appendChild(el);
    }
    // WHICH valid time has no chart. "Unavailable" alone reads as "this layer is broken",
    // when what it means is "not for the hour you are looking at" -- and the hour is the one
    // thing a pilot can act on, by picking another from the same dropdown.
    const timeOf = key => (typeof NavWxTime !== 'undefined' && NavWxTime[key]) ? NavWxTime[key].text() : '';
    const keys = ['pwx', 'sigwx'].filter(key => missing.has(key));
    el.replaceChildren(...keys.map(key => {
      const line = document.createElement('span');
      line.dataset.layer = key;
      // Each run in its own <bdi>. The name is Hebrew in a Hebrew session and the clock is
      // always Latin digits, and a bidi paragraph run together turns "18:00Z" into "00:18Z"
      // with the Z adrift -- the same treatment the map clock's readout needs, for the same
      // reason.
      const name = document.createElement('bdi');
      name.textContent = labels[key]();
      line.appendChild(name);
      const when = timeOf(key);
      if (when) {
        line.appendChild(document.createTextNode(' \u00b7 '));
        const at = document.createElement('bdi');
        // A clock is a clock in both languages. <bdi> is dir="auto", which resolves off the
        // first STRONG character -- here the trailing Z, since digits are not strong. That
        // happens to give LTR today, but it means the run order depends on the Z being
        // there: drop it, or print an hour without one, and dir="auto" falls back to the
        // paragraph's RTL and renders "21/06/2026 18:00" as "18:00 21/06/2026". Stating the
        // direction costs nothing and does not rely on the format.
        at.dir = 'ltr';
        at.textContent = when;
        line.appendChild(at);
      }
      return line;
    }));
    el.hidden = keys.length === 0;
  }

  return {
    set: (key, unavailable) => {
      if (!labels[key]) return;
      if (unavailable) missing.add(key); else missing.delete(key);
      render();
    },
  };
})();

// Manifest + PNGs are published by .github/workflows/ims-charts.yml to the
// ims-data orphan branch (the browser can't fetch ims.gov.il directly — no
// CORS). The control stays hidden until the manifest loads, so nothing shows
// before the first Action run.
(function imsPwxOverlay() {
  const RAW = 'https://raw.githubusercontent.com/msupino/NavigationApp/ims-data/';
  const box = document.getElementById('ims-pwx');
  const cb = document.getElementById('ims-pwx-cb');
  const controls = document.getElementById('ims-pwx-controls');
  const levelSel = document.getElementById('ims-pwx-level');
  const timeSel = document.getElementById('ims-pwx-time');   // this chart's own valid time
  if (!box || !cb || !levelSel || !timeSel || typeof map === 'undefined') return;

  let manifest = null;
  let layer = null;
  let pwxGen = 0, pwxUrl = null;      // in-flight chart generation + the URL it is loading

  const currentLevel = () => (manifest && manifest.levels.find(l => l.level === levelSel.value)) || null;
  const currentTime = () => {
    const lv = currentLevel();
    return lv && lv.times.find(t => NavWxTimePwx.match(t));
  };

  function removeLayer() {
    if (layer) { map.removeLayer(layer); layer = null; }
  }
  const off = k => (typeof tune === 'function' ? tune(k) : 0) || 0;
  const sc = k => { const v = typeof tune === 'function' ? tune(k) : 1; return v > 0 ? v : 1; };
  // These charts are large PNGs (a quarter of a megabyte, seconds on a phone link), and until
  // one decodes the map simply does not change -- so enabling the layer, changing level, or
  // scrubbing the valid time all looked like nothing was happening. Say so while it loads.
  const statusEl = document.getElementById('ims-pwx-status');
  const showLoading = (on) => {
    if (!statusEl) return;
    statusEl.classList.toggle('windfield-loading', !!on);
    statusEl.style.display = on ? '' : 'none';
    if (on) statusEl.textContent = S.wxChartLoading || 'Loading chart…';
  };
  // The model run under the chart. A chart the new run no longer lists is kept from the run
  // before (scripts/finalize-ims-manifests.mjs carries the one still in force) and names its
  // own run, so the readout follows the selected chart, not the manifest's newest run.
  function showRun() {
    const runEl = document.getElementById('ims-pwx-run');
    if (!runEl || !manifest) return;
    const t = currentTime();
    const r = (t && t.run) || manifest.run || '';
    if (!/^\d{12}$/.test(r)) return;
    runEl.textContent = (S.tbImsPwxRun || 'Model run') + ': ' +
      fmtDayMonth(r.slice(4, 6), r.slice(6, 8)) + ' ' + r.slice(8, 10) + ':' + r.slice(10, 12) + 'Z';
  }
  function updateLayer() {
    showRun();
    if (!cb.checked || !manifest) {
      removeLayer();
      showLoading(false);
      NavWxAvailability.set('pwx', false);
      return;
    }
    const t = currentTime();
    if (!t) {
      removeLayer();
      showLoading(false);
      NavWxAvailability.set('pwx', true);
      return;
    }
    NavWxAvailability.set('pwx', false);
    const b = manifest.bounds;
    // Tunable (?tune=1 → Weather (IMS)) for fine-aligning the overlay:
    // scale the span about its centre (zoom), then nudge lat/lng.
    const cLat = (b.s + b.n) / 2, cLng = (b.w + b.e) / 2;
    const hLat = (b.n - b.s) / 2 * sc('imsPwxLatScale');
    const hLng = (b.e - b.w) / 2 * sc('imsPwxLngScale');
    const dLat = off('imsPwxLatOffset'), dLng = off('imsPwxLngOffset');
    const bounds = [[cLat - hLat + dLat, cLng - hLng + dLng],
                    [cLat + hLat + dLat, cLng + hLng + dLng]];
    const url = RAW + t.png + '?t=' + (manifest.generatedAt || '');
    // Only banner a URL that is actually being fetched: re-rendering the same chart (an
    // opacity nudge, a pan) must not flash "Loading…". A generation token keeps a slow
    // earlier image from clearing the banner a newer selection has just raised.
    const gen = ++pwxGen;
    const settle = () => { if (gen === pwxGen) showLoading(false); };
    if (url !== pwxUrl) { pwxUrl = url; showLoading(true); }
    if (!layer) {
      layer = L.imageOverlay(url, bounds, { opacity: NavWxOpacity.value(), interactive: false, pane: 'overlayPane', className: 'ims-pwx-layer' });
      layer.on('load', settle);
      layer.on('error', settle);
      layer.addTo(map);
    } else {
      layer.once('load', settle);
      layer.once('error', settle);
      layer.setUrl(url);
      layer.setBounds(bounds);
      layer.setOpacity(NavWxOpacity.value());
    }
    applyRotation();
  }
  // L.imageOverlay has no native rotation — append a CSS rotate() to the image
  // (about its centre) on top of Leaflet's positioning transform, re-applied
  // whenever Leaflet repositions it (pan/zoom) so the rotation sticks.
  function applyRotation() {
    if (!layer || typeof layer.getElement !== 'function') return;
    const el = layer.getElement();
    if (!el) return;
    const deg = off('imsPwxRotationDeg');
    const base = el.style.transform.replace(/\s*rotate\([^)]*\)/g, '');
    el.style.transformOrigin = '50% 50%';
    el.style.transform = deg ? (base + ' rotate(' + deg + 'deg)') : base;
  }
  map.on('move zoom zoomend viewreset', applyRotation);
  // Merge this level's valid times into the #ims-pwx-time dropdown (deduped;
  // does not clear SIGWX's options). The selection persists in the element.
  // `force` = the pilot just changed level, so landing on a renderable time outranks a
  // pinned one. Only ever moves the shared selection while this overlay is actually on.
  // What this overlay can draw, for prefer(): the level currently selected, and only while
  // the overlay is actually on the map.
  const drawer = NavWxTimePwx.drawing(
    () => !!(cb && cb.checked),
    () => { const lv = currentLevel(); return (lv && Array.isArray(lv.times)) ? lv.times : []; });
  function fillTimes(force) {
    const lv = currentLevel();
    if (!lv) return;
    NavWxTimePwx.ensure(lv.times);
    // ...then make sure the selection is one THIS level publishes, or the overlay would be
    // removed on a level change despite valid charts being available at the new level.
    if (cb.checked) NavWxTimePwx.prefer(lv.times, force, drawer);
  }

  // Persist the on/off + selections so a reload keeps the overlay as it was.
  const KEY = 'navaid.imsPwx';
  const persist = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        on: cb.checked, level: levelSel.value, valid: timeSel.value,
      }));
    } catch (e) { /* storage unavailable */ }
  };
  // Let the tuning panel live-refresh the overlay when the offset/opacity
  // defaults change (the overlay isn't part of the canvas draw()).
  NavAid.refreshImsPwx = updateLayer;

  cb.addEventListener('change', () => {
    controls.hidden = !cb.checked;
    // Enabling an overlay must not move the pilot's shared date/time selection. If this PWX
    // level does not publish that time, updateLayer() explains the absence with its
    // watermark. A deliberate level change still calls fillTimes(true) above because the
    // pilot explicitly requested weather at that different level.
    updateLayer(); persist();
  });
  levelSel.addEventListener('change', () => { fillTimes(true); updateLayer(); persist(); });
  NavWxTimePwx.onChange(e => {
    updateLayer();
    // A re-seed is not a pilot pin, so it must not be written back as one.
    if (!e || !e.programmatic) persist();
  });
  // Opacity is the shared #wx-opacity slider (NavWxOpacity) — re-apply on change.
  NavWxOpacity.onChange(() => { if (layer) layer.setOpacity(NavWxOpacity.value()); });

  // Apply a (re-)fetched manifest. `first` restores the saved selection only on the
  // initial load; a later re-poll must not drag the pilot's choice around. Returns the
  // {add, avail} time lists NavWxTimePwx.poll uses (add = the selected level's times, the ones
  // that belong in the dropdown now; avail = every level's times, so a pinned time at any
  // level still counts as available and is not treated as gone).
  function ingest(m, first) {
    if (!m || !Array.isArray(m.levels) || !m.levels.length || !m.bounds) return null;
    manifest = m;
    // List levels lowest-altitude first (FL030 before FL050) so the default
    // selection is the lowest CVFR level — higher hPa number = lower altitude.
    // Only append levels not already listed, so a re-poll never duplicates them.
    const have = new Set(Array.from(levelSel.options, o => o.value));
    const ordered = m.levels.slice().sort((a, b) => Number(b.level) - Number(a.level));
    for (const lv of ordered) {
      if (have.has(lv.level)) continue;
      const o = document.createElement('option');
      o.value = lv.level;
      o.textContent = lv.label || (lv.level + ' hPa');
      levelSel.appendChild(o);
    }
    fillTimes();
    if (first) {
      // Restore the saved selection + on/off so a reload keeps the overlay.
      try {
        const sv = JSON.parse(lsGet(KEY) || 'null');
        if (sv) {
          if (sv.level && [...levelSel.options].some(o => o.value === sv.level)) {
            levelSel.value = sv.level; fillTimes();
          }
          if (sv.on) {
            cb.checked = true; controls.hidden = false;
            fillTimes();          // now that it is on: claim a time this level publishes
          }
        }
      } catch (e) { /* storage unavailable */ }
    }
    // #ims-pwx-time was seeded to now (Zulu) by NavWxTimePwx.
    updateLayer();
    // Show the model run time (cropped off the chart's bottom band).
    showRun();
    box.hidden = false;          // reveal the control now that data exists
    const cur = currentLevel();
    return {
      add: (cur && cur.times) || [],
      avail: m.levels.reduce((a, lv) => a.concat(lv.times || []), []),
    };
  }
  // A failed refresh must not read as "this feed offers nothing" -- that would prune away
  // every PWX-only valid time. Report the manifest still in memory instead.
  const heldTimes = () => (manifest && Array.isArray(manifest.levels))
    ? { add: [], avail: manifest.levels.reduce((a, lv) => a.concat(lv.times || []), []) }
    : null;
  function fetchPwx(first) {
    return fetch(RAW + 'ims/pwx.json?t=' + Date.now(), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(m => ingest(m, first) || heldTimes())
      .catch(() => heldTimes());   // no ims-data branch yet / offline → keep the list we have
  }
  fetchPwx(true);
  NavWxTimePwx.register(() => fetchPwx(false));
})();

// --- IMS SIGWX significant-weather charts (in-app image viewer) ------
// No map overlay — these are wide-area prognostic charts. The button opens a
// modal with a valid-time dropdown and the chart image. Hidden until the
// ims-data sigwx manifest loads.
// Pinch-zoom and pan for a chart image in a viewer. The app ships user-scalable=no, so a
// phone cannot zoom the page: without this the SIGWX sheet sat at ~330 px wide and its table
// could not be read. Two fingers zoom about the point between them, one finger pans once
// zoomed, a double tap toggles 1x / 2.5x; on a desktop the wheel zooms about the pointer and a
// drag pans. The image never leaves its frame. Returns reset(), for a new image.
function makeImageZoomable(frame, img) {
  const MAX = 6;
  let s = 1, tx = 0, ty = 0;
  const pts = new Map();
  let gesture = null;
  let lastTap = 0;
  const rel = e => { const r = frame.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function clamp() {
    const W = frame.clientWidth, H = frame.clientHeight;
    const w = img.offsetWidth * s, h = img.offsetHeight * s;
    tx = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, tx));
    ty = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, ty));
  }
  function apply() {
    clamp();
    img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
    frame.classList.toggle('zoomed', s > 1.001);
  }
  // Zoom to `ns`, keeping the image point under (px, py) under it.
  function zoomAt(ns, px, py) {
    ns = Math.max(1, Math.min(MAX, ns));
    const cx = (px - tx) / s, cy = (py - ty) / s;
    s = ns; tx = px - cx * s; ty = py - cy * s;
    apply();
  }
  function reset() { s = 1; tx = 0; ty = 0; pts.clear(); gesture = null; apply(); }
  frame.addEventListener('pointerdown', e => {
    if (frame.setPointerCapture) { try { frame.setPointerCapture(e.pointerId); } catch (err) { /* */ } }
    pts.set(e.pointerId, rel(e));
    const p = [...pts.values()];
    if (p.length === 2) {
      gesture = { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, s, tx, ty,
        mid: { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 } };
    } else if (p.length === 1) {
      gesture = { pan: true, x: p[0].x, y: p[0].y, tx, ty, at: Date.now(), moved: false };
    }
  });
  frame.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId) || !gesture) return;
    pts.set(e.pointerId, rel(e));
    const p = [...pts.values()];
    if (p.length >= 2 && !gesture.pan) {
      const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      const mid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      const ns = Math.max(1, Math.min(MAX, gesture.s * d / gesture.d));
      const cx = (gesture.mid.x - gesture.tx) / gesture.s, cy = (gesture.mid.y - gesture.ty) / gesture.s;
      s = ns; tx = mid.x - cx * s; ty = mid.y - cy * s;
      apply();
    } else if (gesture.pan) {
      if (Math.hypot(p[0].x - gesture.x, p[0].y - gesture.y) > 8) gesture.moved = true;
      if (s > 1.001) {
        tx = gesture.tx + (p[0].x - gesture.x); ty = gesture.ty + (p[0].y - gesture.y);
        apply();
      }
    }
  });
  const up = e => {
    const was = gesture;
    const at = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    const p = [...pts.values()];
    // A double tap is two real taps: one finger, down and up quickly, not moved. The fingers
    // of a pinch, or a pan that follows one, are not taps.
    if (was && was.pan && was.at && !was.moved && !p.length && e.pointerType !== 'mouse'
        && Date.now() - was.at < 250 && at) {
      const now = Date.now();
      if (now - lastTap < 300) { zoomAt(s > 1.001 ? 1 : 2.5, at.x, at.y); lastTap = 0; }
      else lastTap = now;
    }
    // One finger left after a pinch: carry on as a pan from where it is.
    gesture = p.length === 1 ? { pan: true, x: p[0].x, y: p[0].y, tx, ty } : null;
  };
  frame.addEventListener('pointerup', up);
  frame.addEventListener('pointercancel', up);
  frame.addEventListener('wheel', e => {
    e.preventDefault();
    const q = rel(e);
    zoomAt(s * Math.exp(-e.deltaY * 0.002), q.x, q.y);
  }, { passive: false });
  img.addEventListener('load', reset);
  return { reset, zoomAt, state: () => ({ s, tx, ty }) };
}
window.makeImageZoomable = makeImageZoomable;

(function imsSigwxViewer() {
  const RAW = 'https://raw.githubusercontent.com/msupino/NavigationApp/ims-data/';
  const btn = document.getElementById('sigwx-btn');
  if (!btn) return;
  let manifest = null;
  let back = null;

  let picked = '';
  function close() {
    if (back) { back.remove(); back = null; }
    document.removeEventListener('keydown', onEsc, true);
  }
  function onEsc(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }

  function open(want) {
    if (back || !manifest) return;   // open even with zero times (show broken)
    // Opened from the map's SIGWX legend: start on the chart the overlay is showing.
    if (want && typeof want === 'object' && want.valid) picked = (want.day || '') + '|' + want.valid;
    // Behave like every chart: close other open charts + the toolbar dropdowns.
    if (typeof closeOpenChartModals === 'function') closeOpenChartModals();
    if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
    back = document.createElement('div');
    back.className = 'modal-back';
    back.dataset.chartModal = 'sigwx';
    back._navaidClose = close;
    const box = document.createElement('div');
    box.className = 'modal wide sigwx-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    const title = document.createElement('div');
    title.className = 'modal-title';
    title.style.cursor = 'default';
    title.id = 'sigwx-viewer-title';
    box.setAttribute('aria-labelledby', title.id);
    title.textContent = S.sigwxModalTitle || 'Significant weather (SIGWX)';
    box.appendChild(title);

    const sel = document.createElement('select');
    sel.className = 'sigwx-time';
    sel.setAttribute('aria-label', S.tbSigwxTime || 'Valid time');
    // The option VALUE is the manifest index, which a refresh renumbers; remember the
    // pilot's pick by the time it names so a rebuilt list can find it again.
    const keyAt = i => {
      const t = manifest.times[i];
      return t ? (t.day || '') + '|' + t.valid : '';
    };
    function fillTimes() {
      sel.innerHTML = '';
      manifest.times.forEach((t, i) => {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = (t.day ? t.day + ' ' : '') + t.valid + 'Z';
        sel.appendChild(o);
      });
      // Open on the chart that is current NOW. Seeding to options[0] meant the viewer
      // always opened on the OLDEST sheet the run published, and a tab left open all day
      // kept opening on it -- the dropdown never moved with Zulu.
      const keep = picked
        ? manifest.times.findIndex(t => (t.day || '') + '|' + t.valid === picked)
        : -1;
      sel.selectedIndex = keep >= 0 ? keep : imsNearestTimeIndex(manifest.times);
    }
    fillTimes();
    box.appendChild(sel);

    const img = document.createElement('img');
    img.className = 'sigwx-img';
    img.alt = S.sigwxModalTitle || 'SIGWX chart';
    const note = document.createElement('div');
    note.className = 'sigwx-missing';
    note.hidden = true;
    note.textContent = S.sigwxMissing || 'Chart not available for this time yet.';
    // Read the png path from the trusted manifest by index — never from the
    // Avoid a DOM-held select value flowing into an HTML sink.
    const load = () => {
      const t = manifest.times[sel.selectedIndex];
      if (!t) return;
      note.hidden = true; img.hidden = false;
      if (img.parentNode) img.parentNode.hidden = false;
      img.src = RAW + t.png + '?t=' + (manifest.generatedAt || '');
    };
    // If the PNG is missing (a forecast hour not yet published), show a note
    // instead of a broken-image icon.
    img.addEventListener('error', () => {
      img.hidden = true; note.hidden = false;
      if (img.parentNode) img.parentNode.hidden = true;
    });
    sel.addEventListener('change', () => { picked = keyAt(sel.selectedIndex); load(); });
    if (manifest.times.length) {
      load();
    } else {
      // Charts exist as a feature but none are currently published (a run that
      // couldn't fetch them) — show it's broken, not hidden.
      sel.hidden = true; img.hidden = true;
      note.hidden = false;
      note.textContent = S.sigwxUnavailable || 'SIGWX charts are temporarily unavailable.';
    }
    // The image sits in a frame that pinch-zooms and pans it (see makeImageZoomable).
    const frame = document.createElement('div');
    frame.className = 'sigwx-zoom';
    frame.appendChild(img);
    box.appendChild(frame);
    box.appendChild(note);
    box._sigwxZoom = makeImageZoomable(frame, img);

    if (typeof addModalCloseX === 'function') addModalCloseX(box, close);
    back.appendChild(box);
    back.addEventListener('click', e => { if (e.target === back) close(); });
    document.addEventListener('keydown', onEsc, true);
    document.body.appendChild(back);
    sel.focus();
    // A tab open since this morning holds this morning's manifest. Re-read it now so the
    // list gains the runs published since; if it lands while we are still open, rebuild.
    refresh().then(changed => { if (changed && back && sel.isConnected) { fillTimes(); load(); } });
  }

  btn.addEventListener('click', () => open());
  NavAid.openSigwxViewer = open;

  // Reveal the button whenever the manifest exists — even with zero times — so a
  // broken/empty run is visible (button opens to an "unavailable" note) rather than
  // the whole feature silently disappearing.
  function refresh() {
    return fetch(RAW + 'ims/sigwx.json?t=' + Date.now(), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(m => {
        if (!m || !Array.isArray(m.times)) return false;
        const before = manifest && JSON.stringify(manifest.times);
        manifest = m;
        btn.hidden = false;
        return before !== JSON.stringify(m.times);
      })
      .catch(() => false);                   // manifest unreachable → keep what we have
  }
  refresh();
})();

// --- IMS wind/temperature (PWX) original-chart viewer ----------------
// Same image-modal pattern as the SIGWX viewer, but the PWX manifest is keyed
// by flight level → valid time. Shows the original IMS chart full-size; the
// on-map PWX overlay is a separate control in the Information section.
(function imsPwxChartsViewer() {
  const RAW = 'https://raw.githubusercontent.com/msupino/NavigationApp/ims-data/';
  const btn = document.getElementById('pwx-btn');
  if (!btn) return;
  let manifest = null, back = null;

  function close() {
    if (back) { back.remove(); back = null; }
    document.removeEventListener('keydown', onEsc, true);
  }
  function onEsc(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }

  function open() {
    if (back || !manifest) return;
    if (typeof closeOpenChartModals === 'function') closeOpenChartModals();
    if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
    back = document.createElement('div');
    back.className = 'modal-back';
    back.dataset.chartModal = 'pwx';
    back._navaidClose = close;
    const box = document.createElement('div');
    box.className = 'modal wide sigwx-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    const title = document.createElement('div');
    title.className = 'modal-title';
    title.style.cursor = 'default';
    title.id = 'pwx-viewer-title';
    box.setAttribute('aria-labelledby', title.id);
    title.textContent = S.pwxModalTitle || 'Wind / temperature charts (PWX)';
    box.appendChild(title);

    let levels = manifest.levels.slice().sort((a, b) => Number(b.level) - Number(a.level));
    const lvlSel = document.createElement('select');
    lvlSel.className = 'sigwx-time';
    lvlSel.setAttribute('aria-label', S.tbImsPwxLevel || 'Level');
    levels.forEach((lv, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = lv.label || (lv.level + ' hPa');
      lvlSel.appendChild(o);
    });
    box.appendChild(lvlSel);

    const timeSel = document.createElement('select');
    timeSel.className = 'sigwx-time';
    timeSel.setAttribute('aria-label', S.tbImsPwxTime || 'Valid time');
    box.appendChild(timeSel);

    const img = document.createElement('img');
    img.className = 'sigwx-img';
    img.alt = S.pwxModalTitle || 'PWX chart';
    const note = document.createElement('div');
    note.className = 'sigwx-missing';
    note.hidden = true;
    note.textContent = S.pwxMissing || 'Chart not available for this level/time yet.';

    // Read png paths from the trusted manifest by index, never the DOM value
    // (avoids js/xss-through-dom).
    const curLevel = () => levels[lvlSel.selectedIndex];
    // The option VALUE is an index into the level's times, which a level change or a
    // refreshed manifest renumbers; carry the pilot's pick as the time it names.
    let picked = '';
    const keyOf = t => (t ? (t.day || '') + '|' + t.valid : '');
    function fillTimes() {
      const lv = curLevel();
      timeSel.innerHTML = '';
      if (!lv || !Array.isArray(lv.times)) return;
      lv.times.forEach((t, i) => {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = (t.day ? t.day + ' ' : '') + t.valid + 'Z';
        timeSel.appendChild(o);
      });
      // Open on the chart that is current NOW, as #wx-time does. options[0] is the oldest
      // sheet of the run, and the viewer used to open on it however late in the day it was.
      const keep = picked ? lv.times.findIndex(t => keyOf(t) === picked) : -1;
      timeSel.selectedIndex = keep >= 0 ? keep : imsNearestTimeIndex(lv.times);
    }
    function load() {
      const lv = curLevel(); const t = lv && lv.times[timeSel.selectedIndex];
      if (!t) { img.hidden = true; note.hidden = false; return; }
      note.hidden = true; img.hidden = false;
      img.src = RAW + t.png + '?t=' + (manifest.generatedAt || '');
    }
    img.addEventListener('error', () => { img.hidden = true; note.hidden = false; });
    lvlSel.addEventListener('change', () => { fillTimes(); load(); });
    timeSel.addEventListener('change', () => {
      const lv = curLevel();
      picked = keyOf(lv && lv.times[timeSel.selectedIndex]);
      load();
    });
    if (levels.length) { fillTimes(); load(); }
    else {
      lvlSel.hidden = true; timeSel.hidden = true; img.hidden = true;
      note.hidden = false;
      note.textContent = S.pwxUnavailable || 'Wind/temp charts are temporarily unavailable.';
    }
    box.appendChild(img);
    box.appendChild(note);

    if (typeof addModalCloseX === 'function') addModalCloseX(box, close);
    back.appendChild(box);
    back.addEventListener('click', e => { if (e.target === back) close(); });
    document.addEventListener('keydown', onEsc, true);
    document.body.appendChild(back);
    lvlSel.focus();
    // Same as SIGWX: a long-open tab holds a stale manifest, so re-read on open and
    // rebuild the time list (the level list is fixed, so only the times can grow).
    refresh().then(changed => {
      if (!changed || !back || !timeSel.isConnected) return;
      levels = manifest.levels.slice().sort((a, b) => Number(b.level) - Number(a.level));
      fillTimes(); load();
    });
  }

  btn.addEventListener('click', open);

  function refresh() {
    return fetch(RAW + 'ims/pwx.json?t=' + Date.now(), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(m => {
        if (!m || !Array.isArray(m.levels) || !m.levels.length) return false;
        const before = manifest && JSON.stringify(manifest.levels);
        manifest = m;
        btn.hidden = false;
        return before !== JSON.stringify(m.levels);
      })
      .catch(() => false);                   // manifest unreachable → keep what we have
  }
  refresh();
})();

// --- SIGWX significant-weather MAP overlay --------------------------
// Overlays the low-level prog chart's map panel on the map (georeferenced like
// PWX). The chart is a rotated, projected regional chart with its own basemap,
// so alignment is approximate and fine-tuned via ?tune (SIGWX overlay group).
// We crop the IMS PNG to its map frame (drop the side table) before overlaying.
(function imsSigwxOverlay() {
  const RAW = 'https://raw.githubusercontent.com/msupino/NavigationApp/ims-data/';
  const box = document.getElementById('sigwx-ov');
  const cb = document.getElementById('sigwx-ov-cb');
  const controls = document.getElementById('sigwx-ov-controls');
  const timeSel = document.getElementById('sigwx-time');   // this chart's own valid time
  if (!box || !cb || !timeSel || typeof map === 'undefined' || typeof L === 'undefined') return;
  // Three panels of the 1755x1240 IMS chart: the full-width title/valid-time
  // HEADER strip, the left MAP frame, and the right weather TABLE. The MAP and
  // TABLE crops both start BELOW the header (y0=0.105); the header is shown as
  // its own strip shrunk to the table's width and parked above the table.
  const CROP_HEADER = { x0: 0.00000, x1: 0.99200, y0: 0.02258, y1: 0.10484 };
  const CROP_MAP = { x0: 0.01595, x1: 0.38860, y0: 0.10484, y1: 0.91774 };
  const CROP_TABLE = { x0: 0.39000, x1: 0.99200, y0: 0.10484, y1: 0.91774 };
  // Map-panel geographic extent (re-solved for the header-trimmed crop) as a
  // similarity fit over three airfields shared with our own layers — LLHA, LLBS
  // and LLIB; LLIB constrains the longitude scale. ~-0.8° tilt → sigwxRotationDeg.
  const BOUNDS_MAP = { n: 33.97, s: 29.37, w: 33.29, e: 36.80 };
  // Where the legend sits and how it looks are tunables (SIGWX overlay group): top edge
  // sigwxLegendTopLat, west edge sigwxLegendWestLng, width sigwxLegendWidthDeg, the step it
  // turns back in (sigwxLegendStepDeg), the gap left where blank paper is cut
  // (sigwxLegendGapPct) and whether it is a square (sigwxLegendSquare). Of the older table
  // tunables only sigwxTblOpacity still applies.
  const tv = (k, d) => { const v = typeof tune === 'function' ? Number(tune(k)) : NaN; return Number.isFinite(v) ? v : d; };

  let manifest = null, mapLayer = null, legendLayer = null;
  const off = k => (typeof tune === 'function' ? tune(k) : 0) || 0;
  const sc = k => { const v = typeof tune === 'function' ? tune(k) : 1; return v > 0 ? v : 1; };
  const cropCache = {};                      // key → cropped dataURL

  function removeLayers() {
    if (mapLayer) { map.removeLayer(mapLayer); mapLayer = null; }
    if (legendLayer) { map.removeLayer(legendLayer); legendLayer = null; }
  }
  // Crop a panel of the chart PNG client-side. `knockWhite` (map panel only)
  // makes the chart's white paper transparent so it doesn't read as a glaring
  // print sheet over a dark-mode map (the table keeps its white, for legibility).
  // raw.githubusercontent serves CORS so the canvas isn't tainted.
  function hexToRgb(h) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ''));
    const v = m ? parseInt(m[1], 16) : 0x1d4e89;
    return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
  }
  // The table crop is mostly paper: the rows, a blank band as tall as a quarter of it, the
  // notes, and another blank band. On the map that white block covered the chart for nothing.
  // Keep each band that has ink, close every blank gap to a small space, drop the blank edges.
  // Worked from the image itself: the number of rows changes with the day's areas. Resolves
  // { data, frac } -- frac is the new height over the old, for the table's footprint.
  const compactCache = {};
  function compactTable(key, dataUrl) {
    key = key + '|' + tv('sigwxLegendGapPct', 1.6);
    if (compactCache[key]) return Promise.resolve(compactCache[key]);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth, h = img.naturalHeight;
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, w, h).data;
          const ink = y => {
            for (let x = 0; x < w; x += 2) {
              const i = (y * w + x) * 4;
              if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) return true;
            }
            return false;
          };
          const GAP = Math.max(2, Math.round(h * tv('sigwxLegendGapPct', 1.6) / 100));
          const bands = [];
          let start = -1;
          for (let y = 0; y < h; y++) {
            if (ink(y)) { if (start < 0) start = y; }
            else if (start >= 0) { bands.push([start, y]); start = -1; }
          }
          if (start >= 0) bands.push([start, h]);
          // Join bands the paper between them is too thin to be a gap (table rules, text lines).
          const merged = [];
          for (const b of bands) {
            const last = merged[merged.length - 1];
            if (last && b[0] - last[1] <= GAP) last[1] = b[1]; else merged.push(b.slice());
          }
          if (!merged.length) { resolve({ data: dataUrl, frac: 1 }); return; }
          const pad = Math.round(GAP / 2);
          const outH = merged.reduce((n, b) => n + (b[1] - b[0]), 0) + GAP * (merged.length - 1) + pad * 2;
          const o = document.createElement('canvas');
          o.width = w; o.height = outH;
          const octx = o.getContext('2d');
          octx.fillStyle = tune('sigwxPaperColor');
          octx.fillRect(0, 0, w, outH);
          let y = pad;
          for (const b of merged) {
            octx.drawImage(c, 0, b[0], w, b[1] - b[0], 0, y, w, b[1] - b[0]);
            y += b[1] - b[0] + GAP;
          }
          const out = { data: o.toDataURL('image/png'), frac: outH / h };
          compactCache[key] = out;
          resolve(out);
        } catch (e) { reject(e); }
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }
  function cropPanel(url, crop, knockWhite) {
    // Map panel: drop the chart's pale paper AND terrain/sea (light + low
    // saturation) so the selected base layer (CVFR, etc.) shows through; the
    // saturated hazard areas + dark lines/labels stay. Table/header keep white.
    const thr = knockWhite ? Math.round(off('sigwxWhiteKnockout') || 170) : 999;
    const satThr = Math.round(off('sigwxKnockoutSat'));
    // Coast params only affect the knocked map panel — keep them out of the
    // table/header cache keys so coast tuning can't invalidate those crops.
    const coastKey = knockWhite
      ? off('sigwxCoastWidthPx') + '|' +
        (typeof tune === 'function' ? tune('sigwxCoastColor') : '') + '|' +
        (typeof tune === 'function' ? tune('sigwxCoastAlpha') : '')
      : '';
    const key = url + '|' + crop.x0 + '|' + crop.y0 + '|' + thr + '|' + satThr + '|' + coastKey;
    if (cropCache[key]) return Promise.resolve(cropCache[key]);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const W = img.naturalWidth, H = img.naturalHeight;
          const sx = Math.round(W * crop.x0), sy = Math.round(H * crop.y0);
          const sw = Math.round(W * (crop.x1 - crop.x0)), sh = Math.round(H * (crop.y1 - crop.y0));
          const c = document.createElement('canvas');
          c.width = sw; c.height = sh;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
          if (knockWhite && thr <= 255) {
            const im = ctx.getImageData(0, 0, sw, sh), d = im.data;
            const n = sw * sh;
            const cw = Math.max(0, Math.round(off('sigwxCoastWidthPx')));
            if (cw === 0) {
              // Coastline off (the default): plain single-pass knockout, no
              // scratch buffers.
              for (let i = 0; i < d.length; i += 4) {
                const r = d[i], g = d[i + 1], b = d[i + 2];
                const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                if (mx >= thr && (mx - mn) <= satThr) d[i + 3] = 0;
              }
            } else {
              // Pass 1 — classify. The chart draws no coastline stroke: the
              // coast is only the boundary between the pale-blue sea fill and
              // the pale land/paper, and the knockout erases both. Detect sea
              // pixels (pale AND blue-leaning) to re-stroke that boundary.
              const sea = new Uint8Array(n);
              const knock = new Uint8Array(n);
              for (let p = 0, i = 0; p < n; p++, i += 4) {
                const r = d[i], g = d[i + 1], b = d[i + 2];
                const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                if (mx >= thr && (mx - mn) <= satThr) {
                  knock[p] = 1;
                  if (b - r >= 10 && b >= g) sea[p] = 1;
                }
              }
              // Pass 2 — coastline = sea pixel with a knocked non-sea
              // neighbour (paper/terrain), thickened to cw. Marking is
              // clamped per row (no wrap to the opposite edge) and gated on
              // knock[q] so preserved dark ink (labels, hazard outlines) is
              // never painted over.
              const coast = new Uint8Array(n);
              for (let y = 1; y < sh - 1; y++) {
                for (let x = 1; x < sw - 1; x++) {
                  const p = y * sw + x;
                  if (!sea[p]) continue;
                  if ((knock[p - 1] && !sea[p - 1]) || (knock[p + 1] && !sea[p + 1]) ||
                      (knock[p - sw] && !sea[p - sw]) || (knock[p + sw] && !sea[p + sw])) {
                    for (let dy = -(cw - 1); dy <= cw - 1; dy++) {
                      const ny = y + dy;
                      if (ny < 0 || ny >= sh) continue;
                      for (let dx = -(cw - 1); dx <= cw - 1; dx++) {
                        const nx = x + dx;
                        if (nx < 0 || nx >= sw) continue;
                        const q = ny * sw + nx;
                        if (knock[q]) coast[q] = 1;
                      }
                    }
                  }
                }
              }
              // Pass 3 — knock out the pale fills, then paint the coastline.
              const cc = hexToRgb(typeof tune === 'function' ? tune('sigwxCoastColor') : '#1d4e89');
              const ca = Math.round(255 * (typeof tune === 'function' ? tune('sigwxCoastAlpha') : 0.9));
              for (let p = 0, i = 0; p < n; p++, i += 4) {
                if (coast[p]) {
                  d[i] = cc.r; d[i + 1] = cc.g; d[i + 2] = cc.b; d[i + 3] = ca;
                } else if (knock[p]) {
                  d[i + 3] = 0;
                }
              }
            }
            ctx.putImageData(im, 0, 0);
          }
          const data = c.toDataURL('image/png');
          cropCache[key] = data;
          resolve(data);
        } catch (e) { reject(e); }
      };
      img.onerror = reject;
      img.src = url;
    });
  }
  function currentTime() {
    // Resolve by valid string — the #sigwx-time dropdown's option order is
    // not this manifest's array order.
    return manifest && manifest.times.find(t => NavWxTimeSigwx.match(t));
  }
  function boundsFrom(B, latOff, lngOff, latSc, lngSc) {
    const cLat = (B.s + B.n) / 2, cLng = (B.w + B.e) / 2;
    const hLat = (B.n - B.s) / 2 * sc(latSc), hLng = (B.e - B.w) / 2 * sc(lngSc);
    const dLat = off(latOff), dLng = off(lngOff);
    return [[cLat - hLat + dLat, cLng - hLng + dLng], [cLat + hLat + dLat, cLng + hLng + dLng]];
  }
  function applyRotation() {       // only the map panel is tilted; the table is upright
    if (!mapLayer || typeof mapLayer.getElement !== 'function') return;
    const el = mapLayer.getElement(); if (!el) return;
    const deg = off('sigwxRotationDeg');
    const base = el.style.transform.replace(/\s*rotate\([^)]*\)/g, '');
    el.style.transformOrigin = '50% 50%';
    el.style.transform = deg ? (base + ' rotate(' + deg + 'deg)') : base;
  }
  map.on('move zoom zoomend viewreset', applyRotation);

  // The legend (the title header over the table) is one square image. The overlay pane turns
  // with the map; the legend is turned back by the map's bearing ROUNDED TO A QUARTER TURN, so
  // it moves in 90-degree steps and never leans more than 45 degrees -- and, being square, it
  // covers the same patch of chart whichever way it faces. Not tappable: no popup over a
  // crowded screen.
  function uprightLegend() {
    const el = legendLayer && legendLayer.getElement && legendLayer.getElement();
    if (!el) return;
    const bearing = map.getBearing ? map.getBearing() : 0;
    const step = tv('sigwxLegendStepDeg', 90);
    const quarter = step > 0 ? (Math.round(bearing / step) * step) % 360 : 0;
    const base = el.style.transform.replace(/\s*rotate\([^)]*\)/g, '');
    el.style.transformOrigin = '50% 50%';
    el.style.transform = quarter ? base + ' rotate(' + (-quarter) + 'deg)' : base;
  }
  map.on('rotate', uprightLegend);
  // Leaflet rewrites an overlay's transform whenever it re-places it (zoom, view reset), which
  // would drop the turn: re-apply it straight after, on the layer's own reset.
  function keepTurned(lyr) {
    const reset = lyr._reset;
    lyr._reset = function () { reset.apply(this, arguments); uprightLegend(); };
  }
  function place(which, data, bounds, op) {
    const ref = which === 'map' ? mapLayer : legendLayer;
    if (!ref) {
      const legend = which !== 'map';
      const lyr = L.imageOverlay(data, bounds, { opacity: op, interactive: false, pane: 'overlayPane',
        className: 'sigwx-ov-layer' + (legend ? ' sigwx-ov-legend' : '') });
      if (legend) keepTurned(lyr);
      lyr.addTo(map);
      if (legend) legendLayer = lyr; else mapLayer = lyr;
    } else {
      ref.setUrl(data); ref.setBounds(bounds); ref.setOpacity(op);
    }
    if (which !== 'map') uprightLegend();
  }
  // Cropping a SIGWX panel is asynchronous (image decode + canvas), and the pilot can
  // change the valid time while one is in flight. Without a generation token a slower crop
  // of the OLD chart lands after the new one and paints stale weather under the new label
  // -- the same class of defect as the simulator's ended-session poll.
  let sigwxGen = 0, sigwxUrl = null;   // in-flight crop generation + the chart URL it is for
  // The SIGWX sheet is the heaviest chart here -- a ~0.5 MB PNG, then three canvas crops
  // before anything paints, so several seconds can pass with the map unchanged. Say it is
  // loading, on enable AND on every valid-time change, and clear it when the map panel (the
  // one the pilot is waiting for) is placed, or on failure.
  const statusEl = document.getElementById('sigwx-ov-status');
  const showLoading = (on) => {
    if (!statusEl) return;
    statusEl.classList.toggle('windfield-loading', !!on);
    statusEl.style.display = on ? '' : 'none';
    if (on) statusEl.textContent = S.wxChartLoading || 'Loading chart…';
  };
  function updateLayer() {
    const gen = ++sigwxGen;
    if (!cb.checked || !manifest) {
      removeLayers();
      showLoading(false);
      NavWxAvailability.set('sigwx', false);
      return;
    }
    const t = currentTime();
    if (!t) {
      removeLayers();
      showLoading(false);
      NavWxAvailability.set('sigwx', true);
      return;
    }
    NavWxAvailability.set('sigwx', false);
    const url = RAW + t.png + '?t=' + (manifest.generatedAt || '');
    // A cached crop resolves immediately, so only banner what actually has to be fetched.
    if (url !== sigwxUrl) { sigwxUrl = url; showLoading(true); }
    cropPanel(url, CROP_MAP, true).then(data => {
      if (gen !== sigwxGen) return;                 // a newer selection won
      showLoading(false);
      if (!cb.checked) { removeLayers(); return; }
      place('map', data, boundsFrom(BOUNDS_MAP, 'sigwxLatOffset', 'sigwxLngOffset', 'sigwxLatScale', 'sigwxLngScale'), NavWxOpacity.value());
      applyRotation();
    }).catch(() => {
      // Guarded exactly like the success path above. Without the generation check an OLD
      // request rejecting late (slow decode, transient CORS) tore down the overlay a NEWER
      // selection had already placed: the chart went blank while the checkbox stayed on and
      // #wx-time still read the new time, so nothing on screen said the weather was gone.
      if (gen !== sigwxGen || !cb.checked) return;
      showLoading(false);
      removeLayers();
    });
    const tblOp = off('sigwxTblOpacity') || 0.92;
    // The legend: the title header over the trimmed table, as ONE square image, just east of
    // the chart, as wide as the table was, its top edge at LEGEND_TOP_LAT (33N).
    Promise.all([
      cropPanel(url, CROP_TABLE, false).then(data => compactTable(url, data).catch(() => ({ data, frac: 1 }))),
      cropPanel(url, CROP_HEADER, false).catch(() => null),
    ]).then(([tbl, hdr]) => squareLegend(url, hdr, tbl.data)).then(data => {
      if (gen !== sigwxGen || !cb.checked) return;
      // The legend's own settings only: the older table offsets were tuned for the old table's
      // place (the live gist shifts it 0.48 west) and would move the legend off where it is set.
      const w = tv('sigwxLegendWestLng', 36);
      const e = w + tv('sigwxLegendWidthDeg', 3.5);
      place('legend', data, legendBounds(tv('sigwxLegendTopLat', 33), w, e), tblOp);
    }).catch(() => { /* legend optional */ });
  }
  // A square on the screen: as tall in Web Mercator as it is wide, measured from its top edge.
  const mercY = lat => { const r = lat * Math.PI / 180; return Math.log(Math.tan(Math.PI / 4 + r / 2)); };
  const invMercY = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  // The legend's footprint from its top edge and width: as tall as the image is for that width
  // (in Web Mercator, so it keeps its shape on screen) -- a square when sigwxLegendSquare is on.
  const legendAspect = {};
  function legendBounds(north, west, east) {
    const width = (east - west) * Math.PI / 180;         // width in the same units as mercY
    const aspect = legendAspect.last || 1;               // height / width of the composed image
    return [[invMercY(mercY(north) - width * aspect), west], [north, east]];
  }
  // Header scaled to the table's width, table under it, on a white square as tall or as wide
  // as the two need -- equal sides, so a quarter turn leaves the footprint where it was.
  const squareCache = {};
  function loadImg(src) {
    return new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });
  }
  function squareLegend(key, hdrData, tblData) {
    const square = typeof tune !== 'function' || tune('sigwxLegendSquare') !== false;
    key = key + '|' + square;
    if (squareCache[key]) { legendAspect.last = squareCache[key].aspect; return Promise.resolve(squareCache[key].data); }
    return Promise.all([hdrData ? loadImg(hdrData) : null, loadImg(tblData)]).then(([h, t]) => {
      const W = t.naturalWidth;
      const hh = h ? Math.round(h.naturalHeight * W / h.naturalWidth) : 0;
      const contentH = hh + t.naturalHeight;
      const side = Math.max(W, contentH);
      const cw = square ? side : W, ch = square ? side : contentH;
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const ctx = c.getContext('2d');
      ctx.fillStyle = tune('sigwxPaperColor');
      ctx.fillRect(0, 0, cw, ch);
      const x = Math.round((cw - W) / 2);
      if (h) ctx.drawImage(h, x, 0, W, hh);
      ctx.drawImage(t, x, hh);
      const out = { data: c.toDataURL('image/png'), aspect: ch / cw };
      squareCache[key] = out;
      legendAspect.last = out.aspect;
      return out.data;
    });
  }
  const drawer = NavWxTimeSigwx.drawing(
    () => !!(cb && cb.checked),
    () => (manifest && Array.isArray(manifest.times)) ? manifest.times : []);
  // Merge into the #sigwx-time dropdown (deduped).
  function fillTimes() {
    if (!manifest) return;
    NavWxTimeSigwx.ensure(manifest.times);
    // ...and then claim a time this feed actually publishes, exactly as PWX does. The two
    // feeds do not carry the same hours -- PWX runs three-hourly from the latest model run,
    // SIGWX publishes the prog charts, and the nearest time in the UNION is regularly one
    // only PWX has. Seeding there left this overlay drawing nothing and showing its
    // "unavailable" watermark over a chart it was perfectly able to draw an hour later.
    if (cb.checked) NavWxTimeSigwx.prefer(manifest.times, false, drawer);
  }
  const KEY = 'navaid.sigwxOv';
  const persist = () => {
    try { localStorage.setItem(KEY, JSON.stringify({ on: cb.checked, valid: timeSel.value })); }
    catch (e) { /* */ }
  };
  NavAid.refreshSigwxOv = updateLayer;

  cb.addEventListener('change', () => {
    controls.hidden = !cb.checked;
    // Turning the layer on is a request to SEE it, which outranks an unpinned selection
    // sitting on an hour this feed does not publish.
    if (cb.checked) fillTimes();
    updateLayer();
    persist();
  });
  NavWxTimeSigwx.onChange(e => {
    updateLayer();
    if (!e || !e.programmatic) persist();     // a re-seed is not a pilot pin
  });
  // Opacity is the shared #wx-opacity slider (NavWxOpacity) — re-render on change.
  NavWxOpacity.onChange(() => updateLayer());

  // Apply a (re-)fetched manifest. `first` restores persisted state only on the initial
  // load. Returns {add, avail} for NavWxTimeSigwx.poll (SIGWX offers one flat time list, so the
  // two are identical). A re-poll's redraw is driven by poll()'s notify → onChange below.
  function ingest(m, first) {
    if (!m || !Array.isArray(m.times)) return null;
    // Initial load waits for a non-empty run before revealing the control; a re-poll
    // accepts an empty run (a feed that momentarily has no charts).
    if (first && !m.times.length) return null;
    manifest = m;
    fillTimes();
    box.hidden = false;
    if (first) {
      // Restore persisted state.
      let saved = null;
      try { saved = JSON.parse(lsGet(KEY) || 'null'); } catch (e) { /* */ }
      // #sigwx-time was seeded to now (Zulu) by NavWxTimeSigwx.
      if (saved && saved.on) {
        cb.checked = true;
        controls.hidden = false;
        // Again, now that the layer is ON. fillTimes() above ran with the checkbox still
        // false -- its claim on a renderable time is gated on the layer actually drawing --
        // and this path sets the checkbox directly, so the change listener never fires
        // either. A reload with the overlay on therefore kept the seeded union time and
        // stamped "unavailable" over a chart it could draw.
        fillTimes();
        updateLayer();
      }
    }
    return { add: m.times, avail: m.times };
  }
  // As in the PWX overlay: a failed refresh reports the times we still hold, so one bad round
  // cannot prune the SIGWX-only entries out of the shared dropdown.
  const heldTimes = () => (manifest && Array.isArray(manifest.times))
    ? { add: [], avail: manifest.times } : null;
  function fetchSigwx(first) {
    return fetch(RAW + 'ims/sigwx.json?t=' + Date.now(), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(m => ingest(m, first) || heldTimes())
      .catch(() => heldTimes());   // manifest unreachable → keep the list we have
  }
  fetchSigwx(true);
  NavWxTimeSigwx.register(() => fetchSigwx(false));
})();

// --- Default layer visibility ---------------------------------------------
// Reconcile the toolbar layer/display checkboxes to the tune-registry defaults
// (which the gist can override) for any toggle the current user has NOT set
// explicitly. Each row is [checkbox id, localStorage key, tune key]; the tune
// key's baked value mirrors the checkbox's shipped default, so for a nogist
// user this is a no-op — it only bites when the gist (or the ?tune=1 panel)
// flips a default. We dispatch the checkbox's own 'change' so every existing
// loader (network fetch, layer add, redraw) runs unchanged, then erase the key
// the handler persisted so the toggle stays gist-controlled next load.
NavAid.defaultVisibilityMap = [
  ['navwp-cb', 'navaid.showNavWP', 'defaultShowNavWP'],
  ['airfield-cb', 'navaid.showAirfields', 'defaultShowAirfields'],
  ['vor-cb', 'navaid.showVorStations', 'defaultShowVor'],
  ['hotspot-cb', 'navaid.showHotspots2', 'defaultShowHotspots'],
  ['wpname-cb', 'navaid.showWpNames', 'defaultShowWpNames'],
  ['wpname-angle-cb', 'navaid.autoWpNameAngle', 'defaultAutoWpNameAngle'],
  ['cumtime-cb', 'navaid.showCumTime', 'defaultShowCumTime'],
  ['drift-cb', 'navaid.showDrift', 'defaultShowDrift'],
  // Not a layer, but the same contract: a gist default until the pilot says otherwise, and
  // then their choice. Nothing to redraw -- the next tap reads it.
  ['insp-tracking-cb', 'navaid.inspectorWhileTracking', 'featureInspectorWhileTracking'],
  // No checkbox any more (the map button replaced it), so this row carries its own applier:
  // the gist default still has to reach the global the button reads.
  [null, 'navaid.voiceAlerts', 'defaultVoiceAlerts', (on) => {
    window.voiceAlerts = on;
    if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
  }],
  ['commchange-cb', 'navaid.showFreqChanges', 'defaultShowCommChange'],
  ['mid-cb', 'navaid.showMidLeg', 'defaultShowMidLeg'],
  ['diff-cb', 'navaid.highlightDiff', 'defaultHighlightDiff'],
  ['limit-kites-cb', 'navaid.limitLegKites', 'defaultLimitLegKites'],
  ['msa-cb', 'navaid.showMsa', 'defaultShowMsa'],
  ['reporting-cb', 'navaid.showReporting', 'defaultShowReporting'],
  ['force-snap-cb', 'navaid.forceSnap', 'defaultForceSnap'],
  ['ret-cb', 'navaid.showReturn', 'defaultShowReturn'],
  // Per-chart key (see notamPrefKey): a plain string would consult the legacy
  // shared key, conclude the pilot had never chosen, and stamp the shipped
  // default over the current chart's real preference.
  ['notam-cb', () => notamPrefKey(), 'defaultShowNotam'],
  ['airmet-cb', 'navaid.showAirmet', 'defaultShowAirmet'],
  ['show-wind-cb', 'navaid.showWind', 'defaultShowWind'],
  ['windfield-cb', 'navaid.windField', 'defaultWindField'],
  ['airfield-wind-cb', 'navaid.airfieldWind', 'defaultAirfieldWind'],
  ['surface-wx-cb', 'navaid.surfaceWx', 'defaultSurfaceWx'],
  ['airfield-ceiling-cb', 'navaid.airfieldCeiling', 'defaultAirfieldCeiling'],
  ['ims-pwx-cb', 'navaid.imsPwx', 'defaultImsPwx'],
  ['sigwx-ov-cb', 'navaid.sigwxOv', 'defaultSigwxOv'],
  ['lsa-cb', 'navaid.showLsaBubbles', 'defaultShowLsaBubbles'],
  ['autoroute-cb', 'navaid.autoRoute', 'defaultAutoRoute'],
  ['circuit-cb', 'navaid.showCircuit', 'defaultShowCircuit'],
  ['training-cb', 'navaid.showTraining', 'defaultShowTraining'],
  ['cvfr-cb', 'navaid.showCvfr', 'defaultShowCvfr'],
  ['heli-cb', 'navaid.showHeli', 'defaultShowHeli'],
  ['commfail-cb', 'navaid.showCommfail', 'defaultShowCommfail'],
  ['adc-cb', 'navaid.showAdc', 'defaultShowAdc'],
  ['ifr-cb', 'navaid.showIfr', 'defaultShowIfr'],
  ['traffic-cb', 'navaid.showTraffic', 'defaultShowTraffic'],
  ['airspace-cb', 'navaid.showAirspace', 'defaultShowAirspace'],
  ['airways-cb', 'navaid.showAirways', 'defaultShowAirways'],
];
NavAid.applyDefaultVisibility = function applyDefaultVisibility() {
  if (typeof tune !== 'function') return;
  for (const [cbId, lsKeyRaw, tuneKey, applyFn] of NavAid.defaultVisibilityMap) {
    const cb = cbId ? document.getElementById(cbId) : null;
    if (!cb && typeof applyFn !== 'function') continue;  // not wired yet
    // A row may carry a function when its key depends on state (the NOTAM
    // overlay is remembered per chart).
    const lsKey = typeof lsKeyRaw === 'function' ? lsKeyRaw() : lsKeyRaw;
    let stored = null;
    try { stored = lsGet(lsKey); } catch (e) { /* */ }
    if (stored !== null) continue;                       // user set this — leave it
    const desired = !!tune(tuneKey);
    // A control with no checkbox (the voice-alerts map button) applies the value itself.
    if (!cb) { applyFn(desired); continue; }
    if (cb.checked === desired) continue;                // already matches
    // The NOTAM handler also writes navaid.showNotam.last (what an untouched chart inherits).
    // Left behind, notamPrefRead copied it into the per-chart key, so the gist default became
    // a stored pilot choice and later gist changes were ignored. Put it back as it was.
    let lastBefore = null;
    const isNotam = cbId === 'notam-cb';
    if (isNotam) { try { lastBefore = lsGet(NOTAM_LAST_KEY); } catch (e) { /* */ } }
    cb.checked = desired;
    cb.dispatchEvent(new Event('change'));               // run the real loader
    // The handler persisted lsKey synchronously; erase it so this toggle keeps
    // following the gist/default (rather than freezing after the first boot).
    try { localStorage.removeItem(lsKey); } catch (e) { /* */ }
    if (isNotam) {
      try {
        if (lastBefore === null) localStorage.removeItem(NOTAM_LAST_KEY);
        else localStorage.setItem(NOTAM_LAST_KEY, lastBefore);
      } catch (e) { /* */ }
    }
  }
};
// Baked defaults mirror the shipped checkbox state, so this first pass is a
// no-op for a nogist user; the gist .then() re-runs it once overrides land.
NavAid.applyDefaultVisibility();

// Keep the empty-route nudge in step with the route. draw() runs on every route
// change, so wrap it once rather than touching every mutation site.
refreshEmptyRouteHint();
if (!window.__navaidHintWrapped) {
  window.__navaidHintWrapped = true;
  const _origDraw = window.draw;
  window.draw = function (...a) {
    const r = _origDraw.apply(this, a);
    try { refreshEmptyRouteHint(); } catch (e) { /* never break a draw */ }
    return r;
  };
}

document.documentElement.classList.remove('app-booting');
