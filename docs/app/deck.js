'use strict';
// Option B, first slice: a data strip along the top of the chart and a deck of five targets
// along the bottom, on narrow and touch screens.
//
// Why: measured at 390x844, the phone screen carried six floating islands -- the menu card,
// the Zulu clock, the look-ahead strip, the coordinate readout, the zoom column and the
// credits -- and the two actions a pilot reaches for in the air, Record and Location, sat in
// the top-left corner, the furthest point on the screen from a thumb. Every EFB worth the
// name (ForeFlight, Garmin Pilot, SkyDemon, OzRunways) answers this the same way: one data
// strip that is always readable, one deck at the bottom edge, and everything else as a sheet
// that arrives and leaves.
//
// This slice moves the furniture. It adds no new capability and removes none: each deck
// button drives a control that already exists, by clicking it, so state, persistence and
// every existing test of those controls still hold. The sheets with detents, the menu
// sections folded into Layers and Plan, and the long-press chart menu are the later steps.
(function mobileDeck() {
  const NARROW = '(max-width: 680px), (pointer: coarse)';

  // Always on, narrow and touch screens only: the floating menu it replaced is gone there.
  // `?deck=1` brings the deck up on a wide screen to look at it -- the same escape hatch `?tune=1`
  // gives the tuning panel.
  function flagOn() {
    let param = null;
    try { param = new URLSearchParams(location.search).get('deck'); } catch (e) { /* no URL */ }
    return param === '1' || param === 'true';
  }
  // A tablet gets the deck through the coarse pointer -- unless the gist's `featureTabletDesktop`
  // gives it the desktop menubar (ui.js toolbarUsesDesktopMenu), which the deck must not cover.
  const desktopMenu = () => !!(window.NavAid && typeof NavAid.usesDesktopMenu === 'function'
    && NavAid.usesDesktopMenu());
  const narrow = () => !window.matchMedia || (window.matchMedia(NARROW).matches && !desktopMenu());
  const wanted = () => flagOn() || narrow();

  const txt = (id) => {
    const el = document.getElementById(id);
    return el && !el.hidden ? (el.textContent || '').trim() : '';
  };
  const click = (id) => {
    const el = document.getElementById(id);
    if (el) el.click();
  };

  // "LLHZ → LLEV", or the single point a route of one begins at. The strip names the flight
  // before it names the numbers: a readout with no idea what it belongs to is a dashboard.
  function routeTitle() {
    const wps = (typeof state === 'object' && state && Array.isArray(state.waypoints))
      ? state.waypoints : [];
    const name = (w) => (w && (w.name || w.code || '')) || '';
    if (!wps.length) return (typeof S === 'object' && S && S.deckNoRoute) || 'No route';
    if (wps.length === 1) return name(wps[0]) || '1 point';
    const from = name(wps[0]);
    const to = name(wps[wps.length - 1]);
    return (from && to) ? (from + ' → ' + to) : (from || to || wps.length + ' points');
  }

  let strip = null;
  let stripLeg = null;
  let stripVals = null;
  let stripSub = null;
  let deck = null;
  let commBtn = null;
  let divertBtn = null;
  const buttons = {};
  let observers = [];

  function buildStrip() {
    strip = document.createElement('div');
    strip.id = 'deck-strip';
    strip.className = 'deck-strip';
    stripLeg = document.createElement('span');
    stripLeg.className = 'deck-strip-leg';
    stripLeg.dir = 'auto';             // its own text's direction: the ellipsis takes the name's end
    stripVals = document.createElement('span');
    stripVals.className = 'deck-strip-vals';
    const top = document.createElement('div');
    top.className = 'deck-strip-top';
    top.append(stripLeg, stripVals);
    stripSub = document.createElement('div');
    stripSub.className = 'deck-strip-sub';
    strip.append(top, stripSub);
    // Comm fail: the emergency action, in red at the top, always in reach and apart from the
    // five places on the bottom bar. It presses the toolbar's own button (one behaviour).
    // Icon-only like Divert beside it, so the readout keeps its room; red marks it out.
    commBtn = document.createElement('button');
    commBtn.type = 'button';
    commBtn.className = 'deck-strip-commfail deck-btn-commfail';
    const commLabel = (typeof S === 'object' && S && S.deckCommFail) || 'Comm fail';
    commBtn.innerHTML = typeof navIconSvg === 'function' ? navIconSvg('commfail', 20) : '';
    // The accessible name starts with the short label (voice control: "tap Comm fail"); the
    // longer explanation follows after a colon. The title shows the label on a mouse.
    const commHelp = (typeof S === 'object' && S && S.commFailTitle) || '';
    commBtn.setAttribute('aria-label', commHelp ? (commHelp.indexOf(commLabel) === 0 ? commHelp : commLabel + ': ' + commHelp) : commLabel);
    commBtn.title = commLabel;
    commBtn.setAttribute('aria-pressed', 'false');
    commBtn.addEventListener('click', () => { click('commfail-btn'); sync(); });
    // Language, findable without reading the current one: a globe and the other language's name.
    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    langBtn.className = 'deck-strip-lang';
    langBtn.innerHTML = (typeof navIconSvg === 'function' ? navIconSvg('globe', 18) : '')
      + '<span class="lang-quick-label"></span>';
    if (typeof dressLangQuick === 'function') dressLangQuick(langBtn);
    // Divert: the other in-flight decision, beside Comm fail. Not red -- it is not the emergency --
    // and icon-only so the readout keeps its room; the words are in the accessible name.
    divertBtn = document.createElement('button');
    divertBtn.type = 'button';
    divertBtn.className = 'deck-strip-divert';
    divertBtn.innerHTML = typeof navIconSvg === 'function' ? navIconSvg('divert', 20) : '';
    const divLabel = (typeof S === 'object' && S && S.divert) || 'Divert';
    const divHelp = (typeof S === 'object' && S && S.divertTitle) || '';
    divertBtn.setAttribute('aria-label', divHelp ? divLabel + ': ' + divHelp : divLabel);
    divertBtn.title = divLabel;
    divertBtn.setAttribute('aria-pressed', 'false');
    divertBtn.addEventListener('click', () => { click('divert-btn'); sync(); });
    strip.appendChild(langBtn);
    strip.appendChild(divertBtn);
    strip.appendChild(commBtn);
    document.body.appendChild(strip);
    // The menu opens under the strip, so it has to know how tall the strip is -- which
    // depends on the language, the font and whether the second line has anything to say.
    // Its bottom EDGE is a second number: the panels and the GPS line hang from where the strip
    // ends on screen, which is its height only when it starts at the very top. In the app the
    // status bar can push it down, and a panel placed a height's worth from the top went under it.
    const measure = () => {
      const r = strip.getBoundingClientRect();
      document.documentElement.style.setProperty('--navaid-deck-strip-h', Math.round(r.height) + 'px');
      if (typeof placeEditColumn === 'function') placeEditColumn();
      document.documentElement.style.setProperty('--navaid-deck-strip-bottom', Math.round(r.bottom) + 'px');
    };
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(strip);
      observers.push(ro);
    }
    measure();
    // A strip MOVED rather than resized (the app's status-bar inset arriving after start, a
    // rotation) changes its bottom edge without a resize the observer would see.
    window.addEventListener('resize', measure);
    [300, 1500, 4000].forEach((ms) => setTimeout(measure, ms));
  }

  // Each entry: the id of the button it drives, or a handler of its own. Nothing here
  // implements a feature -- it is five shortcuts to controls that already work. Five, not six:
  // a bottom bar holds the top-level places (at most five), and Comm fail is an emergency
  // action, not a place -- it is the red button in the strip above, apart from the rest.
  const ITEMS = [
    { key: 'map', icon: 'map', string: 'deckMap', run: showMap },
    { key: 'menu', icon: 'menu', string: 'deckMenu', run: showMenu },
    { key: 'plan', icon: 'plan', string: 'deckPlan', run: showPlan },
    { key: 'record', icon: 'record', string: 'deckRecord', run: () => click('gps-record') },
    { key: 'here', icon: 'location', string: 'deckLocation', run: () => click('gps-live') },
  ];
  const deckIcon = (name) => (typeof navIconSvg === 'function' ? navIconSvg(name, 22) : '');

  // ---- the sheet -------------------------------------------------------------------
  // One surface for everything that is not the chart, dragged between three heights and
  // dismissed downward. The heights are not decoration: PEEK is a glance that leaves the
  // aeroplane and the leg ahead of it visible, HALF is the working height for a list, FULL is
  // for reading. A phone has one screen, and a panel that can only be all-or-nothing forces
  // a pilot to choose between the chart and the thing they are reading about it.
  const DETENTS = { peek: 0.34, half: 0.62, full: 0.94 };
  const DETENT_ORDER = ['peek', 'half', 'full'];
  let sheet = null;
  let sheetBody = null;
  let sheetTitle = null;
  let sheetKey = '';
  let sheetDetent = 'half';
  let restore = null;                       // how to put borrowed DOM back where it was

  const sheetSpace = () => {
    const stripH = strip ? strip.getBoundingClientRect().height : 0;
    return Math.max(160, window.innerHeight - stripH - 52);
  };
  function applyDetent(name, animate) {
    sheetDetent = DETENTS[name] ? name : 'half';
    sheet.dataset.detent = sheetDetent;
    sheet.style.transition = animate === false ? 'none' : '';
    sheet.style.height = Math.round(sheetSpace() * DETENTS[sheetDetent]) + 'px';
    sheet.style.transform = '';
    // The Menu's open section is capped to the sheet's height so it scrolls inside it; a taller or
    // shorter sheet changes that cap. Recompute once the new height has settled.
    if (typeof window.reclampToolbarSections === 'function') {
      requestAnimationFrame(() => window.reclampToolbarSections());
    }
  }

  function buildSheet() {
    sheet = document.createElement('section');
    sheet.id = 'deck-sheet';
    sheet.className = 'deck-sheet';
    sheet.hidden = true;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'false');    // the chart stays live behind it
    const head = document.createElement('div');
    head.className = 'deck-sheet-head';
    const grip = document.createElement('button');
    grip.type = 'button';
    grip.className = 'deck-sheet-grip';
    grip.setAttribute('aria-label', (typeof S === 'object' && S && S.deckSheetGrip)
      || 'Drag to resize, tap to change height');
    sheetTitle = document.createElement('h2');
    sheetTitle.className = 'deck-sheet-title';
    sheetTitle.id = 'deck-sheet-title';
    sheet.setAttribute('aria-labelledby', sheetTitle.id);   // the dialog's accessible name
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'deck-sheet-close';
    close.textContent = '\u2715';
    close.setAttribute('aria-label', (typeof S === 'object' && S && S.close) || 'Close');
    close.addEventListener('click', () => closeSheet());
    head.append(grip, sheetTitle, close);
    sheetBody = document.createElement('div');
    sheetBody.className = 'deck-sheet-body';
    sheet.append(head, sheetBody);
    // Escape closes from anywhere inside the sheet, not only the grip. A dialog (e.g. an ask
    // card) opened over it handles its own Escape first and marks the event handled.
    sheet.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !ev.defaultPrevented && ev.target.tagName !== 'INPUT' && ev.target.tagName !== 'SELECT' && ev.target.tagName !== 'TEXTAREA') closeSheet();
    });
    document.body.appendChild(sheet);
    wireGrip(grip);
  }

  // Tap cycles up through the heights and back to the smallest; drag goes where the finger
  // goes and snaps to the nearest. Both, because a tap is what a gloved thumb manages on a
  // bumpy leg and a drag is what the gesture promises.
  function wireGrip(grip) {
    let startY = 0;
    let startH = 0;
    let dragged = false;
    let suppressClick = false;
    let id = null;
    const onMove = (ev) => {
      if (id === null) return;
      const dy = ev.clientY - startY;
      if (Math.abs(dy) > 6) dragged = true;
      const space = sheetSpace();
      const h = Math.min(space * DETENTS.full, Math.max(60, startH - dy));
      sheet.style.transition = 'none';
      sheet.style.height = Math.round(h) + 'px';
    };
    const onUp = () => {
      if (id === null) return;
      if (grip.releasePointerCapture && grip.hasPointerCapture && grip.hasPointerCapture(id)) {
        grip.releasePointerCapture(id);
      }
      id = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      // A tap is handled as a click, so the keyboard and assistive tech get it too. A drag
      // ends with a click as well, and that one is not a tap.
      if (!dragged) return;
      suppressClick = true;
      const space = sheetSpace();
      const frac = sheet.getBoundingClientRect().height / space;
      // Dragged below half of the smallest height: that is a dismissal, not a resize.
      if (frac < DETENTS.peek * 0.6) { closeSheet(); return; }
      let best = DETENT_ORDER[0];
      for (const name of DETENT_ORDER) {
        if (Math.abs(DETENTS[name] - frac) < Math.abs(DETENTS[best] - frac)) best = name;
      }
      applyDetent(best);
    };
    grip.addEventListener('pointerdown', (ev) => {
      id = ev.pointerId;
      dragged = false;
      startY = ev.clientY;
      startH = sheet.getBoundingClientRect().height;
      grip.setPointerCapture && grip.setPointerCapture(id);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      ev.preventDefault();
    });
    grip.addEventListener('click', () => {
      if (suppressClick) { suppressClick = false; return; }
      cycleDetent();
    });
    grip.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
        ev.preventDefault();
        const i = DETENT_ORDER.indexOf(sheetDetent);
        applyDetent(DETENT_ORDER[Math.min(DETENT_ORDER.length - 1, Math.max(0, i + (ev.key === 'ArrowUp' ? 1 : -1)))]);
      }
      if (ev.key === 'Escape') closeSheet();
    });
  }
  function cycleDetent() {
    const i = DETENT_ORDER.indexOf(sheetDetent);
    applyDetent(DETENT_ORDER[(i + 1) % DETENT_ORDER.length]);
  }

  // `reopen` says the sheet is being asked for with NEW content -- a second press on the
  // chart is a question about a different point, not a request to resize the answer to the
  // last one. A deck button asking for the sheet it already has cycles the height instead.
  function openSheet(key, title, fill, opts) {
    if (!sheet) return;
    if (sheetKey === key && !sheet.hidden && !(opts && opts.reopen)) { cycleDetent(); return; }
    closeSheet({ keepOpen: true });
    sheetKey = key;
    sheetTitle.textContent = title;
    fill(sheetBody);
    sheet.hidden = false;
    applyDetent(sheetDetent, false);
    sync();
  }

  function closeSheet(opts) {
    if (!sheet || (sheet.hidden && !restore)) return;
    // Anything borrowed goes back where it came from, before the sheet is emptied: the menu
    // is the app's only copy of those controls, and their handlers are on the elements.
    if (restore) { restore(); restore = null; }
    sheetBody.replaceChildren();
    sheetKey = '';
    if (!opts || !opts.keepOpen) sheet.hidden = true;
    sync();
  }
  NavAid.closeDeckSheet = () => closeSheet();
  // The map clock's row under the strip (style.css body.deck-clock-open).
  function syncClockButton() {
    const btn = stripSub && stripSub.querySelector('.deck-strip-clock');
    if (btn) btn.setAttribute('aria-expanded', String(document.body.classList.contains('deck-clock-open')));
  }
  function setClockOpen(on) {
    document.body.classList.toggle('deck-clock-open', !!on);
    syncClockButton();
  }
  NavAid.setDeckClockOpen = setClockOpen;
  // A map button pressed while the Menu is open is a move back to the chart: the Menu goes, and
  // the button does its own job (asked, with a screenshot: the chart picker opened ON the open
  // Menu, the two panels stacked). Every map button is a Leaflet control -- the edit column, the
  // right-hand column, the zoom keys, the legend. Capture phase, before the button's own handler,
  // so what the button opens is not closed with the Menu. Only the Menu: a point's details or the
  // plan in the sheet stay while the map is used.
  document.addEventListener('click', (ev) => {
    if (!sheet || sheet.hidden || sheetKey !== 'menu') return;
    const t = ev.target;
    if (!t || !t.closest || !t.closest('.leaflet-control') || t.closest('.deck-sheet')) return;
    closeSheet();
  }, true);
  // Android Back asks this first (ui.js backButtonStep): an open sheet is a step to go back.
  NavAid.deckSheetOpen = () => !!(sheet && !sheet.hidden && sheetKey);

  // The menu, in the sheet. Not a copy of it: the toolbar element itself is moved in and put
  // back on close, so every section, handler and stored state is the one that already works.
  // The search, at the top of the menu sheet, where a thumb already is.
  //
  // On a phone the only way in used to be Menu -> Edit -> Find, two taps into a section, for the
  // one control that is a text box rather than a switch. The OVERLAY element itself is moved in,
  // the way the toolbar is: same input, same results list, same handlers, and no second source
  // of truth to keep in step.
  function hostSearch(body) {
    const overlay = document.getElementById('search-overlay');
    if (!overlay) return null;
    const parent = overlay.parentNode;
    const next = overlay.nextSibling;
    const wasHidden = overlay.classList.contains('hidden');
    overlay.classList.remove('hidden');
    overlay.classList.add('deck-hosted-search');
    body.appendChild(overlay);
    return () => {
      overlay.classList.remove('deck-hosted-search');
      if (wasHidden) overlay.classList.add('hidden');
      if (next && next.parentNode === parent) parent.insertBefore(overlay, next);
      else if (parent) parent.appendChild(overlay);
    };
  }

  function hostToolbar(body) {
    const putSearchBack = hostSearch(body);
    const bar = document.getElementById('toolbar');
    if (!bar) { restore = putSearchBack; return; }
    const parent = bar.parentNode;
    const next = bar.nextSibling;
    const inline = bar.getAttribute('style') || '';
    bar.removeAttribute('style');              // a dragged position means nothing in a sheet
    bar.classList.add('deck-hosted');
    body.appendChild(bar);
    restore = () => {
      if (putSearchBack) putSearchBack();
      bar.classList.remove('deck-hosted');
      if (inline) bar.setAttribute('style', inline);
      if (next && next.parentNode === parent) parent.insertBefore(bar, next);
      else parent.appendChild(bar);
    };
  }

  // Map is "put everything away": the chart, and nothing over it. The sheet, the menu, any
  // section left open inside it, the inspector -- and everything that opened over the chart,
  // the flight plan and the chart viewers included. Reported twice, and the second time
  // settled it: a button labelled Map that leaves a table covering the map is a button that
  // has to be pressed and then followed by hunting for an X.
  //
  // Each overlay is closed through its own door, not by deleting the node: a modal built by
  // createDraggableModal carries a _navaidClose that also unhooks its Escape handler and its
  // listeners, and the flight plan has closeFlightPlan(), which clears fpOpen, the stored
  // session flag and the profile markers it drew on the chart. Removing the element would
  // leave every one of those behind.
  function closeOverlays() {
    if (typeof fpOpen !== 'undefined' && fpOpen && typeof closeFlightPlan === 'function') {
      closeFlightPlan();
    }
    for (const back of document.querySelectorAll('.modal-back, .sim-overlay')) {
      if (back.classList.contains('hidden')) continue;
      if (typeof back._navaidClose === 'function') { back._navaidClose(); continue; }
      const x = back.querySelector('.modal-close-x, .modal-close, .sim-modal-close');
      if (x) { x.click(); continue; }
      back.remove();
    }
  }

  function showMap() {
    closeSheet();
    closeOverlays();
    if (typeof window.closeToolbarMenus === 'function') window.closeToolbarMenus();
    if (typeof state === 'object' && state && state.selected) {
      state.selected = null;
      if (typeof showInspector === 'function') showInspector();
    }
    // The two panels that are neither modals nor the menu: the search overlay and the
    // assistant. Map means the chart and nothing over it, whatever put it there.
    // hideSearchOverlay, not closeSearch: the latter only empties the results list, and the
    // panel itself would stay up with nothing in it.
    if (typeof hideSearchOverlay === 'function') hideSearchOverlay();
    const assistant = document.querySelector('.assistant-panel:not(.hidden)');
    if (assistant) {
      const x = assistant.querySelector('.assistant-head .assistant-icon-btn:last-of-type');
      if (x) x.click();
      else assistant.classList.add('hidden');
    }
  }

  // The menu, in the sheet: the whole menu, at the top of it, with whatever sections the
  // pilot last left open. It used to jump to Extra layers, which is one section of eight and
  // not the one most taps are for.
  //
  // Opening it puts away what is over the chart first -- a menu drawn on top of the flight
  // plan is two documents fighting for one screen, and the plan is not what is being read
  // while a menu is open.
  // A deck button is a switch, not a way in: pressing the one that is already lit closes what
  // it opened. Reported from the phone -- pressing Menu again cycled the sheet's height, which
  // is the grip's job, and left the pilot with no way back to the chart except Map.
  function showMenu() {
    if (sheet && !sheet.hidden && sheetKey === 'menu') { closeSheet(); return; }
    closeOverlays();
    // Going to the menu is not answering the map's "tap to start a route", as the old card's
    // hamburger was not: the onboarding stands down.
    if (typeof dismissRoutePriming === 'function') dismissRoutePriming();
    openSheet('menu', (typeof S === 'object' && S && S.deckMenu) || 'Menu', hostToolbar);
  }

  // ...and the other way round. The plan is a document to be read; the menu is how you got
  // to it, and it has no business sitting on top of it. Closed here rather than left to the
  // watcher that closes the sheet when a modal appears: this is the button that means it,
  // and a button should not depend on being noticed.
  function showPlan() {
    // Open already: the same press puts it away. closeFlightPlan() rather than the element,
    // so fpOpen, the stored session flag and the TOC/TOD markers go with it.
    if (typeof fpOpen !== 'undefined' && fpOpen) {
      if (typeof closeFlightPlan === 'function') closeFlightPlan();
      sync();
      return;
    }
    closeSheet();
    click('plan');
  }

  // ---- press and hold on the chart -----------------------------------------------------
  // The last step of the layout: the chart itself answers a question. Press and hold anywhere
  // and the sheet says what is there -- the coordinates, the nearest field with its bearing
  // and distance, the highest terrain in that square -- and offers the two things a pilot
  // does with a point on a chart: fly to it, or add it to the plan.
  //
  // This is how SkyDemon replaces most of its menus, and it is the one part of the deck that
  // changes how a route is BUILT rather than where a button sits, so it lives here behind the
  // same switch and does nothing a tap already does.
  const LONG_PRESS_MS = 500;
  const LONG_PRESS_SLOP = 10;

  function hereRow(body, label, value) {
    const row = document.createElement('div');
    row.className = 'deck-here-row';
    const k = document.createElement('span');
    k.textContent = label;
    const v = document.createElement('bdi');
    v.className = 'deck-here-value';
    v.textContent = value;
    row.append(k, v);
    body.appendChild(row);
    return row;
  }

  // Nearest published field, by great-circle distance -- not by pixels, which is what the
  // map's own hit-testing uses and which would answer differently at every zoom.
  function nearestField(latlng) {
    const list = Array.isArray(window.airfields) ? window.airfields : [];
    let best = null;
    for (const af of list) {
      if (!af || !Number.isFinite(af.lat) || !Number.isFinite(af.lng)) continue;
      const g = geo(latlng, af);
      if (!best || g.dist < best.dist) best = { af, dist: g.dist, brg: g.brg };
    }
    return best;
  }

  function fmtBearing(deg) {
    const mag = (typeof toMagnetic === 'function') ? toMagnetic(deg) : deg;
    const r = ((Math.round(mag) % 360) + 360) % 360;
    return (typeof pad3 === 'function' ? pad3(r) : String(r)) + '\u00b0M';
  }

  // "Herzliya  3.2 NM  358°M": the numbers are one Latin run inside a Hebrew name, so they are
  // isolated (LRI..PDI) -- left to the bidi algorithm, Hebrew reordered them to "NM 358°M 3.2".
  function nearestFieldText(near) {
    const lang = (document.documentElement.lang || '').toLowerCase().startsWith('he') ? 'he' : 'en';
    const name = near.af[lang] || near.af.en || near.af.name || '';
    return name + '  \u2066' + near.dist.toFixed(1) + ' NM  ' + fmtBearing(near.brg) + '\u2069';
  }

  function openHere(latlng) {
    // On the ground a held spot gets the same inspector as a known point -- satellite view,
    // VOR radial, nearest field, terrain, Start route here -- rather than a thinner sheet of
    // its own (reported: "match the unknown point to the known one, with sat and all"). In
    // flight the inspector stays off the chart (inspectorAllowedNow), so there the compact
    // sheet is what keeps Direct to one hold away.
    const sel = { type: 'coord', lat: latlng.lat, lng: latlng.lng, held: true };
    if (typeof showInspector === 'function' && typeof state === 'object' && state
        && (typeof inspectorAllowedNow !== 'function' || inspectorAllowedNow(sel))) {
      closeSheet();
      state.selected = sel;
      showInspector();
      return;
    }
    // Falling back to the sheet: a held-point inspector from before the fix came on would sit
    // under it with stale buttons (Direct to dimmed for want of a position it now has).
    if (typeof state === 'object' && state && state.selected && state.selected.held
        && typeof showInspector === 'function') {
      state.selected = null;
      showInspector();
    }
    const title = (typeof S === 'object' && S && S.deckHereTitle) || 'What\'s here';
    openSheet('here-point', title, (body) => {
      body.classList.add('deck-here');
      hereRow(body, (typeof S === 'object' && S && S.deckHereCoords) || 'Position',
        typeof coordReadoutText === 'function'
          ? coordReadoutText(latlng.lat, latlng.lng)
          : latlng.lat.toFixed(4) + ', ' + latlng.lng.toFixed(4));
      const near = nearestField(latlng);
      if (near) {
        // The name the pilot reads on this chart, in the language they are reading it in.
        hereRow(body, (typeof S === 'object' && S && S.deckHereNearest) || 'Nearest field',
          nearestFieldText(near));
      }
      const terrain = (typeof terrainMaxAtLatLng === 'function')
        ? terrainMaxAtLatLng(latlng.lat, latlng.lng) : null;
      if (Number.isFinite(terrain)) {
        hereRow(body, (typeof S === 'object' && S && S.deckHereTerrain) || 'Highest terrain',
          Math.round(terrain) + ' ft');
      }

      const actions = document.createElement('div');
      actions.className = 'deck-here-actions';
      // The DELIBERATE lock refuses these; the automatic in-flight one does not. That lock
      // exists to stop a finger on a phone nudging a waypoint it landed on by accident --
      // "a default, not a rule", as the lock itself puts it, because a diversion gets
      // planned in the air. Holding the chart for half a second and then pressing a button
      // is not an accident, and refusing it would leave Direct to needing a position (so:
      // in flight) and no lock (so: not in flight), which is nothing at all.
      const locked = window.editLocked === true && window.editUnlockOverride !== true;
      const live = typeof gpsOwn === 'object' && gpsOwn
        && Number.isFinite(gpsOwn.lat) && Number.isFinite(gpsOwn.lng)
        && typeof gpsPositionLive === 'function' && gpsPositionLive();

      // Dim, never hide: both are real controls, and a control that disappears is one the
      // pilot hunts for. Each says why it cannot be used.
      const direct = document.createElement('button');
      direct.type = 'button';
      direct.className = 'deck-here-btn';
      direct.textContent = (typeof S === 'object' && S && S.deckDirectTo) || 'Direct to';
      direct.disabled = !live || locked;
      direct.title = locked
        ? ((typeof S === 'object' && S && S.editLockBlockedToast) || '')
        : (!live ? ((typeof S === 'object' && S && S.deckDirectNeedsFix)
          || 'No position yet — turn Location on') : '');
      direct.addEventListener('click', () => { directTo(latlng); });   // async: the sheet closes when it resolves

      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'deck-here-btn';
      // Same words as the inspector's button for a chart point: on an empty map this point
      // STARTS the route, and saying "add" there read as a different action from the
      // airfield panel's "Start route here" for the same tap.
      const empty = !(typeof state === 'object' && state && state.waypoints && state.waypoints.length);
      add.textContent = empty
        ? ((typeof S === 'object' && S && S.deckStartRouteHere) || 'Start route here')
        : ((typeof S === 'object' && S && S.deckAddWaypoint) || 'Add to route');
      add.disabled = locked;
      add.title = locked ? ((typeof S === 'object' && S && S.editLockBlockedToast) || '') : '';
      add.addEventListener('click', () => { addHere(latlng); });

      const note = document.createElement('button');
      note.type = 'button';
      note.className = 'deck-here-btn';
      note.textContent = S.ctxAddNoteHere;
      note.disabled = locked;
      note.title = locked ? (S.editLockBlockedToast || '') : '';
      note.addEventListener('click', () => { addNoteHere(latlng); closeSheet(); });

      const from = typeof measureLiveFrom === 'function' && measureLiveFrom();
      const distance = document.createElement('button');
      distance.type = 'button';
      distance.className = 'deck-here-btn';
      distance.textContent = S.ctxDistanceHere;
      distance.disabled = !from;
      distance.title = from ? '' : (S.whyMeasureNoPosition || '');
      distance.addEventListener('click', () => { distanceHere(latlng); closeSheet(); });

      actions.append(direct, add, note, distance);
      body.appendChild(actions);
    }, { reopen: true });
  }

  // A point on the chart, onto the end of the plan -- the same thing the Add tool does with a
  // tap, including the nav-point snap, so a held point and a tapped one produce the same
  // waypoint.
  function addHere(latlng) {
    if (typeof state !== 'object' || !state) return;
    // The Add tool's own add (addRoutePoint, interact.js): the snap, the frequency changes and
    // the published corridor, which this sheet used to leave out. One undo step, like a tap.
    if (typeof addRoutePoint === 'function') addRoutePoint({ lat: latlng.lat, lng: latlng.lng });
    if (typeof draw === 'function') draw();
    closeSheet();
  }

  // Straight there from where the aeroplane actually is. A plan already drawn is not thrown
  // away on a tap: this replaces it, so it asks first.
  async function directTo(latlng) {
    if (typeof state !== 'object' || !state || !gpsOwn) return;
    if (state.waypoints.length) {
      const ask = (typeof S === 'object' && S && S.deckDirectConfirm)
        || 'Replace the route with a direct leg to this point?';
      // The question is about throwing a drawn plan away, so it is asked in the app rather
      // than by the browser: readable in Hebrew, styled like the rest, and not something a
      // browser can suppress. It used to be confirm() with the failure taken as CONSENT --
      // the one path where a silent runtime would have replaced the route nobody agreed to
      // replace. No way to ask now means the route stays as the pilot planned it.
      let go = false;
      try {
        go = typeof askYesNo === 'function'
          ? await askYesNo((typeof S === 'object' && S && S.deckDirectTo) || 'Direct to', ask,
            (typeof S === 'object' && S && S.deckDirectOk) || 'Replace route')
          : false;
      } catch (e) { go = false; }
      if (!go) return;
    }
    const here = { lat: gpsOwn.lat, lng: gpsOwn.lng,
                   name: (typeof S === 'object' && S && S.deckHereNow) || 'NOW' };
    // A route waypoint or chart point brings its own name (Direct to "Bravo" keeps it); a
    // held spot has none and takes the chart point it snaps to, as before.
    const snapped = (typeof applyNavSnap === 'function') ? applyNavSnap(latlng, latlng.name || '') : latlng;
    state.waypoints = [here, { lat: snapped.lat, lng: snapped.lng, name: snapped.name || '' }];
    if (typeof syncLegs === 'function') syncLegs();
    // A new route, so its frequency changes too -- as every other way of building one.
    if (typeof seedCommChangeNotes === 'function') seedCommChangeNotes();
    if (typeof draw === 'function') draw();
    closeSheet();
  }

  // The press under way is holding something the route can drag (interact.js's touchDrag /
  // drag, both top-level script bindings).
  function grabPending() {
    const kinds = ['wp', 'note', 'vorcrs', 'label', 'cumlabel', 'cumlabelret'];
    const t = (typeof touchDrag !== 'undefined') ? touchDrag : null;
    const m = (typeof drag !== 'undefined') ? drag : null;
    return !!((t && kinds.indexOf(t.kind) !== -1) || (m && kinds.indexOf(m.kind) !== -1));
  }

  let longPress = null;
  function wireLongPress() {
    if (longPress || typeof map === 'undefined' || !map || !map.getContainer) return;
    const el = map.getContainer();
    let timer = 0;
    let sx = 0;
    let sy = 0;
    const cancel = () => { clearTimeout(timer); timer = 0; };
    const down = (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      // Not on the controls that float over the chart: a press there is a press on them.
      if (ev.target && ev.target.closest && ev.target.closest('.leaflet-control, #deck-sheet')) return;
      sx = ev.clientX;
      sy = ev.clientY;
      const touch = ev.pointerType !== 'mouse';
      cancel();
      timer = setTimeout(() => {
        timer = 0;
        if (!map.containerPointToLatLng) return;
        // A hold on a waypoint, a note or a kite is a GRAB of it (interact.js: TAP_MAX_MS),
        // not a question about the chart. Opening What's here here lasted only until the
        // finger lifted -- the release read as a hold and put the old selection back, so the
        // panel flashed open and shut, and it popped up under a drag that paused first.
        if (grabPending()) return;
        const box = el.getBoundingClientRect();
        // Felt, so the finger knows the hold has worked before it lifts. Not for a mouse.
        if (touch && window.NavAid && NavAid.device) NavAid.device.haptic('touch');
        openHere(map.containerPointToLatLng([sx - box.left, sy - box.top]));
      }, LONG_PRESS_MS);
    };
    const moved = (ev) => {
      if (!timer) return;
      if (Math.abs(ev.clientX - sx) > LONG_PRESS_SLOP || Math.abs(ev.clientY - sy) > LONG_PRESS_SLOP) cancel();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', moved);
    for (const name of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(name, cancel);
    longPress = () => {
      cancel();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', moved);
      for (const name of ['pointerup', 'pointercancel', 'pointerleave']) el.removeEventListener(name, cancel);
      longPress = null;
    };
  }

  function buildDeck() {
    deck = document.createElement('nav');
    deck.id = 'deck-bar';
    deck.className = 'deck-bar';
    deck.setAttribute('aria-label', (typeof S === 'object' && S && S.deckLabel) || 'Primary');
    for (const item of ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'deck-btn deck-btn-' + item.key;
      btn.dataset.deck = item.key;
      const icon = document.createElement('i');
      icon.innerHTML = deckIcon(item.icon);
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'deck-btn-label';
      label.textContent = (typeof S === 'object' && S && S[item.string]) || item.key;
      btn.append(icon, label);
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => { item.run(); sync(); });
      deck.appendChild(btn);
      buttons[item.key] = btn;
    }
    document.body.appendChild(deck);
    // How tall the bar is without the home-indicator inset: 52px at the normal font size, more
    // when the phone's font is larger. The sheet, the inspector, toasts and dialogs sit above it.
    const measureBar = () => {
      const pad = parseFloat(getComputedStyle(deck).paddingBottom) || 0;
      document.documentElement.style.setProperty('--navaid-deck-bar-h',
        Math.round(deck.getBoundingClientRect().height - pad) + 'px');
      if (typeof placeEditColumn === 'function') placeEditColumn();
    };
    if (typeof ResizeObserver === 'function') {
      const roBar = new ResizeObserver(measureBar);
      roBar.observe(deck);
      observers.push(roBar);
    }
    measureBar();
  }

  // What the strip says and which deck buttons read as engaged. Driven by the elements that
  // already carry these values rather than by a second copy of the arithmetic: the live
  // readout has just fitted itself to the width available, the Zulu clock is already ticking,
  // and the map clock already knows which hour is being shown.
  // The readout fits itself to the menu it lives in, and on a phone that menu is off screen,
  // so it fits to nothing and hands over every field it has. The strip does the fitting here,
  // in the readout's own order of importance: the subscale setting first (it is a setting, and
  // the airfield panel carries it too), then the point count, then the elapsed clock. Speed,
  // altitude and heading are the instrument and are never dropped -- the flight name gives way
  // instead, because a shortened name still names the flight.
  function stripDropRank(chunk) {
    if (/[\u2033"]|\bhPa$/.test(chunk)) return 0;      // the QNH, 29.85″ or 1011 hPa: first to go
    if (/\bpts\b/.test(chunk)) return 1;
    if (/^\d{1,4}:\d{2}$/.test(chunk)) return 2;           // elapsed mm:ss -- 125:30 on a long flight
    return 99;                                          // kt, ft, heading: the instrument
  }
  // Called on every map move (sync), and the fit below reads layout over and over: on a phone
  // it was a steady share of every pan (fitStripVals + getClientRects in the profile). The same
  // text in the same width fits the same way -- skip it.
  // The width comes from a ResizeObserver, not a read: reading clientWidth here forced a layout
  // on every move, which was most of what this cost.
  let fittedKey = '', lastSubKey = null, stripWidth = -1, observed = null;
  const stripRO = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { stripWidth = -1; }) : null;
  function watchStrip() {
    // The strip is rebuilt when the deck is (a layout change): watch whichever one is current.
    if (strip !== observed) {
      if (stripRO) { stripRO.disconnect(); stripRO.observe(strip); }
      observed = strip; stripWidth = -1; fittedKey = ''; lastSubKey = null; tightKey = '';
    }
    if (stripWidth < 0 || !stripRO) stripWidth = strip.clientWidth;
  }
  // The second line -- the Zulu clock and the hour the layers show, which is the way to the time
  // slider -- shares its column with the top line, and the buttons beside them take what is left.
  // On a phone in Hebrew "English" beside the globe left the hour cut to ":00Z", so the button
  // that opens the slider was half off the strip. The switch shows either the other language's
  // name or the globe, never both, and the same in both languages (asked): the name when it fits
  // in English AND in Hebrew, otherwise the globe -- its name stays in the title and the
  // accessible name, and the hour is whole again.
  let tightKey = '';
  // How much the clock line has shed to fit (see fitStripSub): 0 = nothing, up to 4.
  let stripShort = 0;
  function fitStripSub(parts) {
    watchStrip();
    const key = parts.map(p => p.length).join(',') + '|' + stripWidth + '|' + strip.classList.contains('deck-strip-live');
    if (key === tightKey) return;
    tightKey = key;
    strip.classList.remove('deck-strip-tight');
    if (stripSub.hidden || !strip.clientWidth) return;
    // Measured with both names in the button, so English and Hebrew come out the same.
    const lab = strip.querySelector('.deck-strip-lang .lang-quick-label');
    const own = lab ? lab.textContent : '';
    const over = () => stripSub.scrollWidth > stripSub.clientWidth + 1;
    let tight = false;
    for (const name of lab ? ['English', '\u05e2\u05d1\u05e8\u05d9\u05ea'] : ['']) {
      if (lab) lab.textContent = name;
      if (over()) { tight = true; break; }
    }
    if (lab) lab.textContent = own;
    if (tight) strip.classList.add('deck-strip-tight');
    // Even the globe alone can leave too little (a narrow phone, its wider monospace, the record
    // button live): "12-14 05:00Z" was cut to ".14 05:00Z". The line then sheds what it says
    // twice, one step at a time, until it fits: the Zulu clock's seconds, the look-ahead's
    // "+2h" (the time beside it says when), and its date when that date is today. A date that
    // is not today has to stay (00:00Z alone would read as this morning), so past 22:00Z on a
    // 320 px phone the line still did not fit: then the clock of now gives way to the hour the
    // layers show, which is the one the pilot chose. The hour itself is never cut.
    stripShort = 0;
    applyStripShort();
    while (tight && over() && stripShort < 4) { stripShort++; applyStripShort(); }
  }
  function applyStripShort() {
    const zulu = stripSub.querySelector(':scope > bdi');
    const clock = stripSub.querySelector('.deck-strip-clock > bdi');
    for (const el of [zulu, clock]) {
      if (!el) continue;
      if (el.dataset.full == null) el.dataset.full = el.textContent;
      el.textContent = el.dataset.full;
    }
    if (zulu && stripShort >= 1) zulu.textContent = zulu.textContent.replace(/\b(\d\d:\d\d):\d\d(?=Z)/, '$1');
    if (clock && stripShort >= 2) clock.textContent = clock.textContent.replace(/^\s*[+-]\d+\S*\s*\u00b7\s*/, '');
    const t = window.lookaheadTarget;
    const today = Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10);
    if (clock && stripShort >= 3 && today) clock.textContent = clock.textContent.replace(/\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{2,4})?\s+(?=\d\d:\d\dZ)/, '');
    // Last: the clock of now and its separator, only beside a look-ahead button.
    const sep = stripSub.querySelector(':scope > .deck-strip-sep');
    const dropNow = !!(zulu && clock && stripShort >= 4);
    if (zulu) zulu.hidden = dropNow;
    if (sep) sep.hidden = dropNow;
  }
  function fitStripVals(full) {
    watchStrip();
    // The route title shares the line, so it is part of what decides the fit.
    const key = full + '|' + stripWidth + '|' + (stripLeg ? stripLeg.textContent : '') + '|' + strip.classList.contains('deck-strip-live')
      + '|' + strip.classList.contains('deck-strip-tight');
    if (key === fittedKey) return;
    fittedKey = key;
    stripVals.textContent = full;
    stripVals.style.fontSize = '';
    if (!strip.clientWidth) return;
    const chunks = full.split(' \u00b7 ');
    const order = chunks
      .map((c, i) => ({ i, rank: stripDropRank(c) }))
      .filter(x => x.rank < 99)
      .sort((a, b) => a.rank - b.rank)
      .map(x => x.i);
    // Measured on the readout's own line, not the whole strip: Comm fail and the language
    // switch have columns of their own, so a readout too long for its line ran UNDER them
    // while the strip itself never overflowed -- and nothing was dropped.
    const line = stripVals.parentElement;
    const fits = () => line.scrollWidth <= line.clientWidth + 1 && strip.scrollWidth <= strip.clientWidth + 1;
    const gone = new Set();
    for (const idx of order) {
      if (fits()) return;
      gone.add(idx);
      stripVals.textContent = chunks.filter((c, i) => !gone.has(i)).join(' \u00b7 ');
    }
    // Speed, altitude and heading never go -- but at airliner height the altitude has five
    // digits, and a large phone font made the three of them wider than the line. The overflow
    // was clipped at the line's START, which in Hebrew is where the speed is: "451 kt" read
    // "1 kt". Shrink the text until they fit instead (not below 70 %).
    const base = parseFloat(getComputedStyle(stripVals).fontSize) || 12;
    for (let scale = 0.95; !fits() && scale >= 0.7; scale -= 0.05) {
      stripVals.style.fontSize = (base * scale).toFixed(1) + 'px';
    }
  }

  function sync() {
    if (!strip) return;
    stripLeg.textContent = routeTitle();
    // The live class decides how wide the language button is, so it is set BEFORE the readout is
    // fitted to its line (it used to follow, and the fit measured the roomier, not-live strip).
    strip.classList.toggle('deck-strip-live', !!(typeof gpsPositionLive === 'function' && gpsPositionLive()));
    // Each piece in its own isolate. The Zulu clock is Latin, the look-ahead readout is not
    // -- in Hebrew it is "+2ש 09:00Z" -- and pouring both into one left-to-right text node
    // let the bidi algorithm reorder them into "+209:00 · שZ", which is not a time at all.
    const parts = [txt('zulu-clock'), txt('map-time-read')].filter(Boolean);
    // Rebuilt only when it changes: it is rebuilt from scratch, on every map move.
    const subKey = parts.join('\u0000');
    if (subKey !== lastSubKey) {
      lastSubKey = subKey;
      stripSub.replaceChildren();
      const clockText = txt('map-time-read');
      parts.forEach((text, i) => {
        if (i) {
          const sep = document.createElement('span');
          sep.className = 'deck-strip-sep';
          sep.setAttribute('aria-hidden', 'true');
          sep.textContent = '·';
          stripSub.appendChild(sep);
        }
        const piece = document.createElement('bdi');
        piece.dir = 'auto';
        piece.textContent = text;
        // The hour the layers show is the way to the clock (asked: the card took too much of the
        // map). Tapped, it opens the slider as one row under this strip; tapped again, or Now,
        // closes it. Nothing of the map is spent on a clock nobody is moving.
        if (text === clockText && i === parts.length - 1) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'deck-strip-clock';
          btn.setAttribute('aria-controls', 'map-time');
          btn.setAttribute('aria-label', ((typeof S === 'object' && S && S.mapTimeLabel) || 'Map time') + ': ' + text);
          btn.appendChild(piece);
          const caret = document.createElement('span');
          caret.className = 'deck-strip-clock-caret';
          caret.setAttribute('aria-hidden', 'true');
          caret.textContent = '\u25be';
          btn.appendChild(caret);
          btn.addEventListener('click', () => setClockOpen(!document.body.classList.contains('deck-clock-open')));
          stripSub.appendChild(btn);
        } else {
          stripSub.appendChild(piece);
        }
      });
      syncClockButton();
    }
    stripSub.hidden = !parts.length;
    // The second line decides how wide the language button is, and that width is the readout's
    // room -- so it is fitted first.
    fitStripSub(parts);
    // Rebuilt every second (the clock ticks): the shortening chosen by the last fit is re-applied.
    applyStripShort();
    fitStripVals(txt('gps-readout'));
    // Measurements read left to right in Hebrew as well; the readout's own element says so
    // and the copy on the strip has to say it too.
    stripVals.dir = 'ltr';
    const live = typeof gpsPositionLive === 'function' && gpsPositionLive();
    strip.classList.toggle('deck-strip-live', !!live);
    if (buttons.record) {
      buttons.record.setAttribute('aria-pressed', String(!!(typeof gpsRecording !== 'undefined' && gpsRecording)));
    }
    if (commBtn) {
      const cf = document.getElementById('commfail-btn');
      commBtn.setAttribute('aria-pressed', String(!!(cf && cf.getAttribute('aria-pressed') === 'true')));
    }
    if (divertBtn) {
      const dv = document.getElementById('divert-btn');
      divertBtn.setAttribute('aria-pressed', String(!!(dv && dv.getAttribute('aria-pressed') === 'true')));
    }
    if (buttons.here) {
      buttons.here.setAttribute('aria-pressed', String(!!(typeof gpsLiveOn !== 'undefined' && gpsLiveOn)));
    }
    for (const key of ['menu']) {
      if (buttons[key]) buttons[key].setAttribute('aria-pressed', String(sheetKey === key));
    }
    if (buttons.plan) {
      const fp = document.getElementById('fp-modal') || document.querySelector('.fp-modal');
      buttons.plan.setAttribute('aria-pressed', String(!!(fp && !fp.hidden)));
    }
  }

  function watch(id) {
    const el = document.getElementById(id);
    if (!el || typeof MutationObserver !== 'function') return;
    const obs = new MutationObserver(() => sync());
    obs.observe(el, { childList: true, characterData: true, subtree: true, attributes: true,
                      attributeFilter: ['hidden'] });
    observers.push(obs);
  }

  function teardown() {
    closeSheet();
    if (longPress) longPress();
    modalWatch = null;                       // disconnected with the rest, just below
    if (sheet) { sheet.remove(); sheet = sheetBody = sheetTitle = null; }
    for (const obs of observers) obs.disconnect();
    observers = [];
    if (strip) strip.remove();
    if (deck) deck.remove();
    document.documentElement.style.removeProperty('--navaid-deck-strip-h');
    document.documentElement.style.removeProperty('--navaid-deck-strip-bottom');
    document.documentElement.style.removeProperty('--navaid-deck-bar-h');
    strip = deck = stripLeg = stripVals = stripSub = null;
    for (const key of Object.keys(buttons)) delete buttons[key];
    document.body.classList.remove('deck-on');
    if (NavAid.refreshMapClock) NavAid.refreshMapClock();
  }

  // A menu item that opens something -- a chart, the route templates, the NOTAM list -- has
  // finished being a menu. The sheet stayed open over the thing it had just opened, so the
  // pilot had to put the menu away by hand to see what they asked for. Reported: the menu
  // hides charts.
  //
  // Watched rather than wired into each button: every modal in the app arrives as a
  // .modal-back on the body, and there are dozens of buttons that make one.
  let modalWatch = null;
  function watchModals() {
    if (modalWatch || typeof MutationObserver !== 'function') return;
    modalWatch = new MutationObserver((records) => {
      if (!sheet || sheet.hidden) return;
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (!node.matches || !node.matches('.modal-back, .sim-overlay')) continue;
          // A yes/no question (askYesNo, appConfirm) is not somewhere the menu sent the pilot: it
          // asks about the menu's own button, and the answer comes back to it. Reported: Download
          // on mobile data asked, the menu was gone by the time it was answered, and the restart
          // offer that followed came up over the map instead of in the row that had asked.
          if (node.querySelector(':scope > .follow-me-ask-modal')) continue;
          closeSheet(); return;
        }
      }
    });
    modalWatch.observe(document.body, { childList: true });
    observers.push(modalWatch);
  }

  function apply() {
    const on = wanted();
    if (on === !!deck) { if (on) sync(); return; }
    if (!on) { teardown(); return; }
    buildStrip();
    buildDeck();
    buildSheet();
    wireLongPress();
    watchModals();
    document.body.classList.add('deck-on');
    // The map clock asks whether it is on a phone, so it has to be told when that changes.
    if (NavAid.refreshMapClock) NavAid.refreshMapClock();
    // The strip reads these three; nothing else needs to tell it anything.
    watch('gps-readout');
    watch('zulu-clock');
    watch('map-time-read');
    sync();
  }

  // The route title changes on every edit, and edits do not pass through any of the watched
  // elements. draw() is what every edit ends with.
  if (typeof window.draw === 'function') {
    const realDraw = window.draw;
    window.draw = function () {
      const out = realDraw.apply(this, arguments);
      if (deck) sync();
      return out;
    };
  }

  window.NavAid = window.NavAid || {};
  NavAid.refreshMobileDeck = apply;
  // The coordinate inspector offers the same Direct to and reads the same nearest field.
  NavAid.deckDirectTo = directTo;
  NavAid.deckAddHere = addHere;
  NavAid.deckNearestField = nearestField;
  NavAid.deckFmtBearing = fmtBearing;
  NavAid.deckNearestFieldText = nearestFieldText;
  if (window.matchMedia) {
    const onChange = () => apply();
    for (const mq of [window.matchMedia(NARROW), window.matchMedia('(min-width: 681px) and (pointer: coarse)')]) {
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }
  // The gist arrives after boot, so the first apply() runs on the code default and the
  // config's answer lands a moment later, like every other feature switch.
  apply();
}());
