'use strict';
/* NavAid — right-click quick actions on the map (desktop).

   Asked: "can we capture right click for quick edit actions?" A right-click opens a small menu
   at the cursor with what can be done to whatever is under it:
     - open map: add a waypoint here (or start a route), add a note, Direct to, point details,
       distance from the aircraft;
     - a route waypoint, a leg, a chart point (nav point, airfield, VOR) or a note: the menu
       carries the actions of its own inspector, plus the one or two only a pointer can give
       (insert here, rename / edit). The inspector itself stays as it was, closed or on another
       item: only the menu opens (reported: "right click on llhz opens both menus").

   The item actions are the inspector's own buttons -- the menu mirrors them, label, pressed
   state and dimming reason included, and pressing an item presses that button -- so the two can
   never disagree about what a point allows (the route lock, a missing GPS fix, a turn the
   geometry already settles). Dimmed, never hidden: a dimmed item says why when pressed.

   A mouse only: on a touch screen a long press already opens the point details (deck.js), and a
   browser's own long-press context menu is left to it. Shift + right-click opens the browser's
   own menu, for copying a link or inspecting the page. */
(function () {
  if (typeof map === 'undefined' || !map || typeof L === 'undefined') return;
  const t = (key, fallback) => (typeof S === 'object' && S && S[key]) || fallback;

  let menu = null;
  function closeMenu() {
    if (!menu) return;
    menu.remove();
    menu = null;
    document.removeEventListener('mousedown', outside, true);
    window.removeEventListener('blur', closeMenu);
    map.off('movestart zoomstart', closeMenu);
  }
  function outside(e) { if (menu && !menu.contains(e.target)) closeMenu(); }

  // One item: { label, run, why (dimmed with this reason), pressed, danger }. Built as a real
  // button through setButtonWhy, so a dimmed one says why on a press, like everywhere else.
  function itemButton(it) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctx-item' + (it.danger ? ' ctx-danger' : '') + (it.pressed ? ' ctx-on' : '');
    b.setAttribute('role', 'menuitem');
    // An icon on every item, as on every button: the mirrored ones the same as their panel
    // button, the menu's own named below.
    if (it.icon && typeof navIconSvg === 'function') {
      const ic = document.createElement('span');
      ic.className = 'mi-icon';
      ic.setAttribute('aria-hidden', 'true');
      ic.innerHTML = navIconSvg(it.icon, 16);
      b.appendChild(ic);
    }
    b.appendChild(document.createTextNode(it.label));
    if (it.pressed) b.setAttribute('aria-checked', 'true');
    if (typeof setButtonWhy === 'function') setButtonWhy(b, it.why || null);
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') === 'true') return;   // the why toast has run
      closeMenu();
      it.run();
    });
    return b;
  }

  function openMenu(clientX, clientY, title, items) {
    closeMenu();
    if (!items.length) return;
    menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', title || t('ctxMenuLabel', 'Quick actions'));
    if (title) {
      const h = document.createElement('div');
      h.className = 'ctx-title';
      h.textContent = title;
      menu.appendChild(h);
    }
    let lastDanger = false;
    for (const it of items) {
      if (it.danger && !lastDanger && menu.querySelector('.ctx-item')) {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.appendChild(sep);
      }
      lastDanger = !!it.danger;
      if (it.control) {                       // a dropdown that acts by itself: its name and it, no button
        const row = document.createElement(Array.isArray(it.control) ? 'div' : 'label');
        row.className = 'ctx-choice';
        const ico = document.createElement('span');
        ico.className = 'mi-icon';
        ico.innerHTML = typeof navIconSvg === 'function' ? navIconSvg(it.icon, 16) : '';
        const text = document.createElement('span');
        text.textContent = it.label;
        row.append(ico, text, ...[].concat(it.control));
        menu.appendChild(row);
        continue;
      }
      menu.appendChild(itemButton(it));
    }
    document.body.appendChild(menu);
    // At the cursor, kept inside the window.
    const r = menu.getBoundingClientRect();
    const x = Math.max(4, Math.min(clientX, window.innerWidth - r.width - 4));
    const y = Math.max(4, Math.min(clientY, window.innerHeight - r.height - 4));
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.addEventListener('keydown', onKey);
    menu.addEventListener('contextmenu', (e) => e.preventDefault());
    const first = menu.querySelector('.ctx-item');
    if (first) first.focus({ preventScroll: true });
    setTimeout(() => {
      document.addEventListener('mousedown', outside, true);
      window.addEventListener('blur', closeMenu);
      map.on('movestart zoomstart', closeMenu);
    }, 0);
  }
  function onKey(e) {
    const list = menu ? [...menu.querySelectorAll('.ctx-item')] : [];
    const at = list.indexOf(document.activeElement);
    // In an item's dropdown the arrows and Home/End choose in it.
    if (e.target && e.target.tagName === 'SELECT' && e.key !== 'Escape') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); (list[(at + 1) % list.length] || list[0]).focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (list[(at - 1 + list.length) % list.length] || list[0]).focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0] && list[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1] && list[list.length - 1].focus(); }
  }

  // An inspector button as a menu item: its words, its pressed look, its dimming reason, and
  // pressing it. A button the inspector disables outright (no reason) is dimmed with its title.
  function mirror(btn, extra) {
    const dimmed = btn.disabled || btn.getAttribute('aria-disabled') === 'true';
    return Object.assign({
      // Words only: the panel draws its leading symbol (↻ 🔥 ⏱ 🗑 ➕) as an icon; a menu
      // reads as plain text.
      label: (btn.textContent || '').trim().replace(/^[^\p{L}\p{N}(]+/u, ''),
      pressed: btn.getAttribute('aria-pressed') === 'true' || btn.classList.contains('insp-btn-on'),
      danger: btn.classList.contains('insp-btn-danger'),
      icon: typeof navButtonIconName === 'function' ? navButtonIconName(btn) : '',
      why: dimmed ? (btn.dataset.why || btn.title || t('ctxUnavailable', 'Not available here')) : null,
      run: () => btn.click(),
    }, extra || {});
  }
  function inspectorButtons() {
    const body = document.getElementById('insp-body');
    const insp = document.getElementById('inspector');
    if (!body || !insp || insp.classList.contains('hidden')) return [];
    return [...body.querySelectorAll('.insp-actions button.insp-btn')];
  }
  // The target's own actions. Its panel is gone again by the time one is chosen, so choosing
  // builds it once more, presses the button there, and puts the panel back.
  function inspectorActions(target) {
    return inspectorButtons().map((b, at) => {
      const words = b.textContent;
      return mirror(b, { run: () => withInspectorOf(target, () => {
        const now = inspectorButtons();
        const btn = now[at] && now[at].textContent === words ? now[at] : now.find(x => x.textContent === words);
        if (btn) btn.click();
      }) });
    });
  }
  const selKey = (s) => (s ? [s.type, s.index, s.id, s.hex, s.lat, s.lng].join('|') : '');
  // Run fn with the target's inspector built, then put back what was on screen. All in one go, so
  // nothing of it is painted. An action that selected something else (a new frequency change)
  // keeps that open.
  function withInspectorOf(target, fn) {
    if (typeof showInspector !== 'function') return fn();
    const insp = document.getElementById('inspector'), body = document.getElementById('insp-body');
    const prev = insp.classList.contains('hidden') ? null : state.selected;
    const lists = { wp: 'waypoints', leg: 'legs', note: 'notes' };
    const list = prev && lists[prev.type];
    const item = list ? state[list][prev.index] : null;
    const was = { folded: insp.classList.contains('insp-folded'), top: body.scrollTop, vor: window.inspectorVorRef };
    if (selKey(prev) !== selKey(target)) {
      state.selected = Object.assign({}, target);
      showInspector();
    }
    const mine = selKey(state.selected);
    const out = fn();
    if ((state.selected && selKey(state.selected) !== mine) || (prev && selKey(prev) === mine)) return out;
    // The action may have added or removed points: the same item, wherever it is now.
    const at = item ? state[list].indexOf(item) : -1;
    state.selected = !list ? prev : at >= 0 ? Object.assign({}, prev, { index: at }) : null;
    window.inspectorVorRef = was.vor;
    showInspector();
    if (state.selected) {
      if (was.folded && typeof setInspFolded === 'function') setInspFolded(true);
      body.scrollTop = was.top;
    }
    return out;
  }
  function lockWhy() {
    return (typeof routeEditLocked === 'function' && routeEditLocked())
      ? t('editLockBlockedToast', 'The route is locked') : null;
  }
  function focusInspectorField(selector) {
    if (typeof setInspFolded === 'function') setInspFolded(false);   // a hidden field takes no focus
    const el = document.querySelector('#insp-body ' + selector);
    if (el) { el.focus(); if (typeof el.select === 'function') el.select(); }
  }
  function select(sel) {
    state.selected = sel;
    if (typeof showInspector === 'function') showInspector();
    if (typeof draw === 'function') draw();
  }

  // What is under the pointer, in the order a click resolves it: notes are drawn above
  // waypoints, then waypoints, legs, and the chart's own points.
  function targetAt(p, latlng) {
    if (typeof hitNote === 'function') {
      const n = hitNote(p.x, p.y);
      if (n >= 0) return { type: 'note', index: n };
    }
    if (typeof hitWaypointCandidates === 'function') {
      const w = hitWaypointCandidates(p.x, p.y);
      if (w.length) return { type: 'wp', index: w[0].index };
    }
    // A leg's kites (time, heading) are the leg too: a left click there opens its inspector,
    // so a right click opens its menu, not the bare map's.
    for (const fn of ['hitCumLabel', 'hitCumLabelRet', 'hitLegLabel']) {
      const k = typeof window[fn] === 'function' ? window[fn](p.x, p.y) : null;
      if (k && Number.isInteger(k.i)) return { type: 'leg', index: k.i, latlng };
    }
    if (typeof hitLeg === 'function') {
      const l = hitLeg(p.x, p.y);
      if (l >= 0) return { type: 'leg', index: l, latlng };
    }
    if (typeof hitOverlayMarkerCandidates === 'function') {
      const o = hitOverlayMarkerCandidates(p.x, p.y)
        .find(h => h && (h.type === 'navwp' || h.type === 'airfield' || h.type === 'vor'));
      if (o) return o;
    }
    return { type: 'map', latlng };
  }

  function itemsFor(target, latlng) {
    if (target.type === 'map') {
      // The inspector's own Direct to and Add to route, built for this spot without opening it.
      const tmp = document.createElement('div');
      const pt = { lat: latlng.lat, lng: latlng.lng };
      if (typeof appendAddToRouteButton === 'function') appendAddToRouteButton(tmp, pt);
      if (typeof appendDirectToButton === 'function') appendDirectToButton(tmp, pt);
      // Instructor station: only while a simulator is connected (simcontrol.js).
      if (typeof window.appendSimPlaceButton === 'function') window.appendSimPlaceButton(tmp, pt);
      const items = [...tmp.querySelectorAll('button')].map(b => mirror(b));
      const more = document.createElement('div');          // the held-point panel's own buttons, mirrored
      appendNoteHereButton(more, pt);
      appendDistanceHereButton(more, pt);
      const [note, distance] = [...more.children].map(b => mirror(b));
      note.run = () => { more.children[0].click(); focusInspectorField('textarea'); };
      items.push(note);
      items.push({
        label: t('deckHereTitle', 'What\'s here'), icon: 'location',
        run: () => select({ type: 'coord', lat: latlng.lat, lng: latlng.lng, held: true }),
      });
      // A VOR course from here: choosing the station opens the spot's What's here with the course (and its
      // range warning), and its arrow on the map. TO or FROM stands before it, to set first when it is not TO.
      if (typeof vors !== 'undefined' && vors === null && typeof loadVors === 'function') loadVors();
      const near = typeof vorsNearPoint === 'function' ? vorsNearPoint(latlng.lat, latlng.lng) : [];
      const pick = near.length && typeof vorCourseHereSelects === 'function'
        ? vorCourseHereSelects(latlng.lat, latlng.lng, { vor: '', dir: 'to' }, 'ctx-', true) : null;
      if (pick) {
        pick.vor.options[0].textContent = S.routeDestPick;
        // Said in the list, before the choice (asked: "Show the out of range on the right click menu").
        for (const o of [...pick.vor.options].slice(1)) {
          const v = near.find(x => x.v.ident === o.value);
          if (!(v.v.coverageNm > 0)) o.textContent += ' \u00b7 ' + S.vorNoRangeShort;
          else if (Number(v.dme) > v.v.coverageNm) o.textContent += ' \u00b7 ' + S.vorFarShort;
        }
        if (typeof browseThenChoose === 'function') browseThenChoose(pick.vor);
        pick.vor.addEventListener('change', () => {
          const vorCrs = { vor: pick.vor.value, dir: pick.dir.value };
          closeMenu();
          if (vorCrs.vor) select({ type: 'coord', lat: latlng.lat, lng: latlng.lng, held: true, vorCrs });
        });
      }
      items.push(pick
        ? { label: t('ctxVorCourseHere', 'VOR course from here'), icon: 'compass', control: [pick.dir, pick.vor] }
        : { label: t('ctxVorCourseHere', 'VOR course from here'), icon: 'compass', why: t('whyVorCourseNone', 'No VOR in reach of this spot') });
      items.push(distance);
      return { title: '', items };
    }

    const { own, title } = withInspectorOf(target, () => ({ own: inspectorActions(target),
      title: (document.getElementById('insp-title') || {}).value || '' }));
    const extra = [];
    if (target.type === 'wp') {
      const i = target.index;
      const next = state.waypoints[i + 1];
      const wp = state.waypoints[i];
      extra.push({
        label: t('ctxInsertAfter', 'Insert waypoint after'), icon: 'insert',
        why: lockWhy() || (next ? null : t('ctxLastPoint', 'The last point has no leg after it')),
        run: () => splitLegAt(i, { lat: (wp.lat + next.lat) / 2, lng: (wp.lng + next.lng) / 2 }),
      });
      extra.push({
        label: t('ctxRename', 'Rename'), icon: 'edit',
        run: () => { select(target); focusInspectorField('.row input[type="text"]'); },
      });
    } else if (target.type === 'leg') {
      extra.push({
        label: t('ctxInsertHere', 'Insert waypoint here'), icon: 'insert', why: lockWhy(),
        run: () => splitLegAt(target.index, latlng),
      });
    } else if (target.type === 'note') {
      // Delete is the note inspector's own button, mirrored below.
      const arrow = isFreqArrow(state.notes[target.index]);
      extra.push({ label: t('ctxEditNote', 'Edit text'), icon: 'edit',
        run: () => { select(target); focusInspectorField(arrow ? '.freq-arrow-station-row select' : 'textarea'); } });
    }
    // The ready-made routes from this airfield: one dropdown, and choosing in it builds the route.
    const field = target.type === 'airfield' && Array.isArray(airfields) ? airfields[target.index] : null;
    const dest = field && typeof routeDestSelect === 'function' ? routeDestSelect(field.name) : null;
    if (dest) {
      dest.addEventListener('change', () => { const id = dest.value; closeMenu(); buildRouteTo(id); });
      extra.push({ label: S.routeDest, icon: 'templates', control: dest });
    }
    // Insert / rename first, then the inspector's own actions in its order, Delete last.
    const items = (field ? own.concat(extra) : extra.concat(own)).filter(x => !x.danger).concat(
      extra.filter(x => x.danger), own.filter(x => x.danger));
    return { title, items };
  }

  function onContextMenu(ev) {
    if (ev.shiftKey) return;                                // the browser's own menu
    // A mouse only: a touch long press opens deck.js's point details.
    if (ev.sourceCapabilities && ev.sourceCapabilities.firesTouchEvents) return;
    if (window.matchMedia && !window.matchMedia('(pointer: fine)').matches) return;
    if (ev.target && ev.target.closest && ev.target.closest('.leaflet-control, #inspector')) return;
    ev.preventDefault();
    ev.stopPropagation();
    const p = map.mouseEventToContainerPoint(ev);
    const latlng = map.containerPointToLatLng(p);
    const target = targetAt(p, latlng);
    const { title, items } = itemsFor(target, latlng);
    openMenu(ev.clientX, ev.clientY, title, items);
  }
  map.getContainer().addEventListener('contextmenu', onContextMenu, true);

  window.NavAidContextMenu = { open: onContextMenu, close: closeMenu, targetAt };
}());
