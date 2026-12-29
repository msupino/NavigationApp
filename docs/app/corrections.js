'use strict';

// "Send this correction to NavAid": asked, "can the web app offer to send an email with update to
// navaid@supino.org when someone updates a route alt or freq of point?". When a pilot changes a PUBLISHED
// altitude or frequency, a small message offers it; a tap opens a window with what was changed, and Send
// opens the pilot's own mail app with it written. Nothing leaves the device unless the pilot sends that
// mail, and nothing about them is put in it.
//
// The edits report themselves: NavAid.corrections.altitude() from the leg panel, the flight plan and the
// altitude-pairs table, .frequency() from wherever a frequency override is written. A value put back to
// the published one, however it was (a reset, Restore all), is no correction and drops out; so does one
// sent, copied or answered "Not now". Offered once for each thing changed, while the app is
// open; "Don't offer this" (navaid.correctionsOff, this device) and Settings switch it off.
// Gist switch featureCorrections.
(function () {
  const TO = 'navaid@supino.org', OFF_KEY = 'navaid.correctionsOff', SETTLE_MS = 2500;
  const he = () => document.documentElement.lang === 'he';
  const EN = {
    offer: 'Is the published value wrong? Tap to send NavAid the correction', title: 'Send a correction',
    intro: 'These differ from what NavAid publishes. If the published value is wrong, send it and it will be checked against the chart. If you only plan to fly it differently, there is nothing to send.',
    where: 'Where is it written? (chart and edition, AIP, NOTAM)', send: 'Open email', copy: 'Copy text', copied: 'Copied', later: 'Not now', off: 'Don\'t offer this',
    offDone: 'Off. Settings turns it on again', sent: 'Your mail app should open with the message. If it does not, copy the text and send it to',
    setting: 'Offer to send corrections', settingTitle: 'After a published altitude or frequency is changed, offer to email the correction to NavAid', is: 'published', none: 'none',
  };
  const HE = {
    offer: 'הערך המפורסם שגוי? הקישו כדי לשלוח ל-NavAid תיקון', title: 'שליחת תיקון',
    intro: 'הערכים האלה שונים ממה ש-NavAid מפרסמת. אם הערך המפורסם שגוי, שלחו אותו והוא ייבדק מול המפה. אם רק מתוכננת טיסה אחרת, אין מה לשלוח.',
    where: 'היכן זה כתוב? (מפה ומהדורה, פמ"ת, NOTAM)', send: 'פתיחת מייל', copy: 'העתקת הטקסט', copied: 'הועתק', later: 'לא עכשיו', off: 'לא להציע יותר',
    offDone: 'כבוי. אפשר להדליק שוב בהגדרות', sent: 'אפליקציית המייל אמורה להיפתח עם ההודעה. אם לא, העתיקו את הטקסט ושלחו אל',
    setting: 'הצעה לשלוח תיקונים', settingTitle: 'אחרי שינוי של גובה או תדר מפורסם, להציע לשלוח את התיקון ל-NavAid במייל', is: 'מפורסם', none: 'אין',
  };
  const W = () => (he() ? HE : EN);
  const off = () => { try { return localStorage.getItem(OFF_KEY) === '1'; } catch (e) { return false; } };
  const setOff = (v) => { try { if (v) localStorage.setItem(OFF_KEY, '1'); else localStorage.removeItem(OFF_KEY); } catch (e) { /* private mode */ } };
  const on = () => (typeof tune !== 'function' || tune('featureCorrections') !== false) && !off();

  const items = new Map();       // key -> { code, name, was, now, unit, live }: what is changed and not answered yet
  const offered = new Set();
  let timer = 0;

  // Compared as shown: 118.4 and 118.40 are one frequency.
  const norm = (v) => (v == null || v === '' ? '' : String(Number(v)));
  // What still differs: a value can be put back without passing here, so each is read again (live) when asked.
  function current() {
    for (const [k, it] of items) {
      const v = it.live ? norm(it.live()) : null;
      if (v === '' || v === norm(it.was)) items.delete(k);
    }
    return [...items.values()];
  }
  const answered = (list) => { for (const [k, it] of items) if (list.includes(it)) items.delete(k); };
  function put(key, it) {
    if (norm(it.was) === norm(it.now) || norm(it.now) === '') { items.delete(key); return; }
    items.set(key, it);
    clearTimeout(timer);
    // After the typing: 1, 12, 120 and 1200 are one change.
    timer = setTimeout(offer, NavAid.corrections._settleMs);
  }
  function offer() {
    current();
    if (!on() || ![...items.keys()].some((k) => !offered.has(k))) return;
    // Not while the aircraft is being tracked: the map and the alerts come first. The next edit asks.
    if (NavAid.wear && NavAid.wear._live()) return;
    for (const k of items.keys()) offered.add(k);
    if (typeof showToast === 'function') showToast(W().offer, { ms: 9000, onClick: open });
  }

  const pointName = (code) => {
    const n = (typeof navWP !== 'undefined' && Array.isArray(navWP) ? navWP : []).concat(Array.isArray(window.airfields) ? airfields : []).find((x) => x && x.name === code);
    return n ? (he() ? n.he : n.en) || n.he || code : code;
  };
  // from, to: the direction flown; now: the altitude typed. Only a leg the chart gives an altitude for.
  function altitude(from, to, now) {
    if (!from || !to || typeof legAltitudeOriginMap === 'undefined' || !legAltitudeOriginMap) return;
    const row = legAltitudeOriginMap[legAltitudeKey(from, to)];
    if (!row) return;
    const was = row.from === from ? row.inboundAltitude : row.outboundAltitude;
    const live = () => { const r = typeof legAltitudeMap !== 'undefined' && legAltitudeMap && legAltitudeMap[legAltitudeKey(from, to)]; return r ? (r.from === from ? r.inboundAltitude : r.outboundAltitude) : now; };
    put('alt|' + from + '|' + to, { live: norm(live()) === norm(now) ? live : null, code: from + '-' + to, name: pointName(from) + (he() ? ' ← ' : ' → ') + pointName(to),
      was: Number.isFinite(was) ? was : null, now: Number.isFinite(now) ? Math.round(now) : null, unit: 'ft' });
  }
  function frequency(code, name, was, now, live) {
    put('freq|' + code, { live, code, name: name || code, was: was || null, now: now || null, unit: 'MHz' });
  }
  // An airfield's own frequency, by the key it is overridden under: 'LLHA|cat:secondary', 'LLHZ|clearance|0'.
  function airfieldFrequency(key, now) {
    const [code, field, i] = String(key).split('|');
    const af = (Array.isArray(window.airfields) ? airfields : []).find((a) => a && a.name === code);
    if (!af) return;
    let was = '', part = '';
    if (/^cat:/.test(field)) {
      const row = typeof commCatalogCallSignRow === 'function' && typeof AIRFIELD_CALL_SIGN_IDS !== 'undefined' ? commCatalogCallSignRow(AIRFIELD_CALL_SIGN_IDS[code]) : null;
      was = row && row[field.slice(4)];
    } else {
      // Ben Gurion's ATIS is two frequencies, Arrival and Departure: each its own correction, by its name.
      const parts = parseFreqParts(af[field]), p = parts[Number(i)] || {};
      was = p.freq;
      if (parts.length > 1) part = ' ' + (p.label && parts.filter((x) => x.label === p.label).length === 1 ? p.label : Number(i) + 1);
    }
    const kind = field.replace(/^cat:/, '');
    // By the panel's own name for it ("קלירנס"); the mail's first word is the code.
    const label = S[{ appPrimary: 'approach', appSecondary: 'approachSecondary', tmaPrimary: 'tma' }[kind] || kind] || kind;
    frequency(code + ' ' + kind + part, pointName(code) + ' (' + code + ') ' + label + part, was, now, () => airfieldFreqOverrides()[key]);
  }

  const line = (it) => it.code + (it.name && it.name !== it.code ? ' (' + it.name + ')' : '') + ': ' + (it.now == null ? '-' : it.now) + ' ' + it.unit + ' [' + W().is + ': ' + (it.was == null ? W().none : it.was + ' ' + it.unit) + ']';
  function text(list = current()) {
    const layer = typeof layerDataPrefix === 'function' ? layerDataPrefix() : '';
    return list.map(line).join('\n') + '\n\n' + W().where + '\n\n\n--\nNavAid ' + layer + ' ' + build();
  }
  // Which build it was seen in: the stamp on the app's own files.
  const build = () => { const s = document.querySelector('script[src*="?v="]'); return ((s && s.src.match(/[?&]v=([\w.-]+)/)) || [])[1] || ''; };
  function mailUrl(all = current()) {
    return 'mailto:' + TO + '?subject=' + encodeURIComponent('NavAid correction: ' + all.slice(0, 3).map((x) => x.code).join(', ') + (all.length > 3 ? ' +' + (all.length - 3) : '')) +
      '&body=' + encodeURIComponent(text(all));
  }

  function open() {
    const mine = current();         // this window's own: they leave the list once answered, and Copy still has them
    if (!mine.length || typeof createDraggableModal !== 'function') return;
    const w = W();
    const m = createDraggableModal(w.title, 'modal corrections-modal', null, { nonBlocking: true });
    const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t) e.textContent = t; return e; };
    m.box.appendChild(el('p', 'corrections-intro', w.intro));
    const list = el('ul', 'corrections-list');
    for (const it of mine) {
      const li = el('li');
      li.append(el('b', '', it.name), el('span', '', ' '), el('bdi', 'corrections-now', (it.now == null ? '-' : it.now) + ' ' + it.unit),
        el('span', 'corrections-was', ' (' + w.is + ': '), el('bdi', 'corrections-was', it.was == null ? w.none : it.was + ' ' + it.unit), el('span', 'corrections-was', ')'));
      list.appendChild(li);
    }
    m.box.appendChild(list);
    const note = el('p', 'corrections-note');
    note.hidden = true;
    note.setAttribute('role', 'status');
    const row = el('div', 'modal-btns');
    const btn = (t, cls, fn) => { const b = el('button', cls, t); b.type = 'button'; b.addEventListener('click', fn); row.appendChild(b); return b; };
    btn(w.send, 'corrections-send', () => {
      // A device with no mail app drops this without a word: say what should happen, with the address.
      note.textContent = w.sent + ' ';
      note.appendChild(el('bdi', '', TO));
      note.hidden = false;
      NavAid.corrections._go(mailUrl(mine));
      answered(mine);
    });
    btn(w.copy, 'corrections-copy btn-secondary', async () => {
      const ok = typeof navCopyText === 'function' ? await navCopyText(text(mine)).then((r) => r !== false, () => false) : false;
      if (ok) { answered(mine); if (typeof showToast === 'function') showToast(w.copied); }
      else if (typeof showCopyText === 'function') showCopyText(w.copy, text(mine));      // refused: to copy by hand
    });
    btn(w.later, 'corrections-later btn-secondary', () => { answered(mine); m.close(); });
    btn(w.off, 'corrections-off btn-secondary', () => { setOff(true); sync(); m.close(); if (typeof showToast === 'function') showToast(w.offDone); });
    row.append(...[...row.children].reverse());     // the main action last, as in every window
    m.box.append(row, note);
    m.show();
  }

  // Settings: the way back from "Don't offer this".
  let box = null;
  function sync() { if (box) box.checked = !off(); }
  (function row() {
    const slot = document.getElementById('corrections-slot');
    if (!slot || (typeof tune === 'function' && tune('featureCorrections') === false)) return;
    const l = document.createElement('label');
    l.className = 'navtoggle';
    l.title = W().settingTitle;
    box = document.createElement('input');
    box.type = 'checkbox'; box.id = 'corrections-cb';
    const t = document.createElement('span');
    t.textContent = W().setting;
    l.append(box, t);
    slot.replaceWith(l);
    box.addEventListener('change', () => setOff(!box.checked));
    sync();
  })();

  window.NavAid = window.NavAid || {};
  window.NavAid.corrections = { altitude, frequency, airfieldFrequency, open, _items: items, _mailUrl: mailUrl, _settleMs: SETTLE_MS, _go: (u) => { location.href = u; } };
})();
