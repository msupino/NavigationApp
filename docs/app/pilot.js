'use strict';
// Pilot info: the licence, ratings, medical and English level the pilot flies on, with the date
// each stays valid until (asked: "pilot info settings, license number, expiration date, medical
// certificate date etc"). The pilot types every date: NavAid never works a validity out of an
// age or a class -- a wrong rule would be worse than a blank. A blank date is never checked.
//
// Checked in four places, never blocking any of them:
//   - on opening the app (a notice, once a day per set of items) -- here;
//   - in the nav log, a Pilot go/no-go button beside Fuel check (io.js);
//   - when a plan is filed, against the plan's departure date (io.js);
//   - when a GPS recording starts (gps.js).
// Name and licence number are the flight plan's own fields (navaid.fpl.pic / .license), shown
// and edited here from that one source.

const PILOT_PREFIX = 'navaid.pilot.';
const PILOT_FIELDS = ['licenceType', 'ratingNight', 'ratingIr', 'ratingMe', 'ratingUntil',
  'medicalClass', 'medicalUntil', 'elpLevel', 'elpUntil', 'licenceUntil', 'homeBase'];
// Device-local: which items this device has already announced today.
const PILOT_NOTIFIED_KEY = PILOT_PREFIX + 'notifiedOn';
const PILOT_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function pilotRead() {
  const o = {};
  for (const f of PILOT_FIELDS) {
    let v = '';
    try { v = localStorage.getItem(PILOT_PREFIX + f) || ''; } catch (e) { /* storage off */ }
    o[f] = v;
  }
  return o;
}
function pilotWrite(field, value) {
  if (!PILOT_FIELDS.includes(field)) return;
  try {
    if (value === '' || value == null || value === false) localStorage.removeItem(PILOT_PREFIX + field);
    else localStorage.setItem(PILOT_PREFIX + field, String(value === true ? '1' : value));
  } catch (e) { /* storage off */ }
  try { window.dispatchEvent(new Event('navaid:pilot-changed')); } catch (e) { /* old browser */ }
}

// Today as a LOCAL calendar day. new Date('YYYY-MM-DD') is UTC midnight, which in Israel would
// move an expiry by a day either side; everything here compares 'YYYY-MM-DD' strings.
function pilotTodayIso() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function pilotDaysBetween(fromIso, toIso) {
  const p = s => s.split('-').map(Number);
  const [a, b, c] = p(fromIso), [x, y, z] = p(toIso);
  return Math.round((Date.UTC(x, y - 1, z) - Date.UTC(a, b - 1, c)) / 86400000);
}
function pilotWarnDays() {
  const v = typeof tune === 'function' ? Number(tune('pilotExpiryWarnDays')) : 30;
  return Number.isFinite(v) && v >= 0 ? v : 30;
}
function pilotItemLabel(item, p) {
  switch (item) {
    case 'medical': return S.pilotInfoMedicalItem ? S.pilotInfoMedicalItem(p.medicalClass) : 'Medical' + (p.medicalClass ? ' (class ' + p.medicalClass + ')' : '');
    case 'elp': return S.pilotInfoElpItem ? S.pilotInfoElpItem(p.elpLevel) : 'English level' + (p.elpLevel ? ' ' + p.elpLevel : '');
    case 'rating': return S.pilotInfoRatingItem || 'Rating';
    default: return S.pilotInfoLicenceItem || 'Licence';
  }
}

// Every dated item, as of a local day ('YYYY-MM-DD', default today): expired when its date has
// passed, soon within pilotExpiryWarnDays, ok otherwise. A date is valid through its own day.
function pilotDocStatus(onIso) {
  const on = PILOT_ISO_RE.test(String(onIso || '')) ? String(onIso) : pilotTodayIso();
  const p = pilotRead();
  const warn = pilotWarnDays();
  const out = [];
  for (const [item, key] of [['licence', 'licenceUntil'], ['rating', 'ratingUntil'], ['medical', 'medicalUntil'], ['elp', 'elpUntil']]) {
    const until = String(p[key] || '');
    if (!PILOT_ISO_RE.test(until)) continue;
    const days = pilotDaysBetween(on, until);
    const state = days < 0 ? 'expired' : days <= warn ? 'soon' : 'ok';
    out.push({ item, until, days, state, label: pilotItemLabel(item, p) });
  }
  return out;
}
// Expired first: the line a pilot must not miss leads.
function pilotFlagged(list) {
  const rank = { expired: 0, soon: 1 };
  return (list || []).filter(x => x.state in rank).sort((a, b) => rank[a.state] - rank[b.state]);
}
function pilotFmtIso(isoDay) {
  const [y, m, d] = isoDay.split('-').map(Number);
  return typeof fmtDateParts === 'function' ? fmtDateParts(y, m, d) : isoDay;
}
// One line per item: "Medical (class 2): expired on 14/03/2027".
function pilotItemText(x) {
  const date = pilotFmtIso(x.until);
  if (x.state === 'expired') return S.pilotInfoExpiredOn ? S.pilotInfoExpiredOn(x.label, date) : x.label + ': expired on ' + date;
  if (x.state === 'soon') return S.pilotInfoExpiresOn ? S.pilotInfoExpiresOn(x.label, date) : x.label + ': expires on ' + date;
  return S.pilotInfoValidUntil ? S.pilotInfoValidUntil(x.label, date) : x.label + ': valid until ' + date;
}
function pilotIssuesText(list) { return (list || []).map(pilotItemText).join(' \u00b7 '); }

// --- The route check (the ✓ on the map) -------------------------------------------------
// Asked: "the map V icon should also notify about license issue (night, ... medical or license
// expiration etc)". For the flight being checked (fromMs..toMs, the route check's own window):
//   - each document expired by the departure day: severity 'stop';
//   - each expiring within pilotExpiryWarnDays of it: 'warn';
//   - arriving after the destination's last landing (its published hours) with no night
//     rating ticked: 'stop'.
// A pilot who filled nothing in gets nothing: an empty Pilot page is not "no night rating".
function pilotHasAny() {
  const p = pilotRead();
  return PILOT_FIELDS.some(f => p[f]);
}
function pilotIsoOfMs(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function pilotRouteFindings(fromMs, toMs) {
  if (!pilotHasAny()) return [];
  const on = Number.isFinite(fromMs) ? pilotIsoOfMs(fromMs) : pilotTodayIso();
  const out = [];
  for (const x of pilotDocStatus(on)) {
    if (x.state === 'ok') continue;
    out.push({ kind: 'pilot', item: x.item, severity: x.state === 'expired' ? 'stop' : 'warn',
      head: x.label, detail: pilotItemText(x) });
  }
  const p = pilotRead();
  const wps = (typeof state === 'object' && state && state.waypoints) || [];
  const last = wps[wps.length - 1];
  if (p.ratingNight !== '1' && Number.isFinite(toMs) && last && typeof lastLandingAt === 'function') {
    const ll = lastLandingAt(last, new Date(toMs));
    if (ll && toMs > ll.at.getTime()) {
      const clock = d => (typeof etaClock === 'function' ? etaClock(d) : d.toISOString().slice(11, 16) + 'Z');
      out.push({ kind: 'pilot', item: 'night', severity: 'stop',
        head: S.pilotInfoNightHead || 'Night flight, no night rating',
        detail: S.pilotInfoNightDetail ? S.pilotInfoNightDetail(clock(new Date(toMs)), clock(ll.at))
          : 'Lands at ' + clock(new Date(toMs)) + ', after the last landing (' + clock(ll.at) + '). Your pilot details have no night rating.' });
    }
  }
  return out;
}

// --- Settings -> Pilot ------------------------------------------------------------------
function openPilotSettings() {
  if (typeof createDraggableModal !== 'function' || document.querySelector('.pilot-settings-modal')) return;
  const onChange = () => refreshChips();
  const m = createDraggableModal(S.pilotInfoTitle || 'Pilot details', 'modal pilot-settings-modal',
    () => window.removeEventListener('navaid:pilot-changed', onChange));
  const body = document.createElement('div');
  body.className = 'pilot-settings-body';
  const p = pilotRead();
  const fplKey = f => (typeof FPL_PROFILE_PREFIX === 'string' ? FPL_PROFILE_PREFIX : 'navaid.fpl.') + f;
  const lsGetSafe = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const chips = {};
  const row = (labelText, el, chipFor) => {
    const lab = document.createElement('label');
    lab.className = 'pilot-field';
    const sp = document.createElement('span');
    sp.className = 'pilot-field-k';
    sp.textContent = labelText;
    lab.append(sp, el);
    // Every row fills the grid's three cells; only a date row's third cell says anything.
    const chip = document.createElement('span');
    chip.className = 'pilot-chip';
    if (chipFor) { chip.setAttribute('aria-live', 'polite'); chips[chipFor] = chip; }
    lab.appendChild(chip);
    body.appendChild(lab);
    return lab;
  };
  const text = (id, value, onSave, opts) => {  // type text/date/tel/email
    const i = document.createElement('input');
    i.type = (opts && opts.type) || 'text'; i.id = id; i.value = value || '';
    if (opts && opts.inputMode) i.inputMode = opts.inputMode;
    i.dir = 'ltr';
    // opts.strip: a global regex of characters to drop as they are typed or pasted -- the name is
    // Latin-only and the licence is digits-only, because the flight-plan message carries neither
    // Hebrew nor a lettered licence. Sanitise the stored value too, and keep the caret put.
    const strip = opts && opts.strip;
    if (strip) {
      const clean = (s) => String(s).replace(strip, '');
      if (clean(i.value) !== i.value) i.value = clean(i.value);
      i.addEventListener('input', () => {
        const before = i.value, caret = i.selectionStart;
        const after = clean(before);
        if (opts.onStrip) opts.onStrip(after !== before);
        if (after === before) return;
        const removedBeforeCaret = caret - clean(before.slice(0, caret)).length;
        i.value = after;
        try { i.setSelectionRange(caret - removedBeforeCaret, caret - removedBeforeCaret); } catch (e) { /* unsupported type */ }
      });
    }
    i.addEventListener('change', () => onSave(i.value.trim()));
    return i;
  };
  const select = (id, field, options) => {
    const s = document.createElement('select');
    s.id = id;
    for (const [v, t] of options) { const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); }
    s.value = p[field] || '';
    s.addEventListener('change', () => pilotWrite(field, s.value));
    return s;
  };
  // Written the app's way, not the browser's (asked: "pilot dates should match date formatter").
  const date = (field) => dateFieldShow(text('pilot-' + field, p[field], v => pilotWrite(field, PILOT_ISO_RE.test(v) ? v : ''), { type: 'date' }));
  const saveFpl = f => v => { try { if (v) localStorage.setItem(fplKey(f), v); else localStorage.removeItem(fplKey(f)); } catch (e) { /* storage off */ } };

  // English letters only, said under the field (asked: "not clear its only english input"): what
  // else is typed is dropped, and the line stands out when that has just happened.
  const picHint = document.createElement('span');
  picHint.id = 'pilot-pic-hint';
  picHint.className = 'pilot-hint';
  picHint.textContent = S.pilotNameHint || 'English letters only';
  const pic = text('pilot-pic', lsGetSafe(fplKey('pic')), saveFpl('pic'),
    { strip: /[^A-Za-z .'-]/g, onStrip: (dropped) => picHint.classList.toggle('pilot-chip-expired', dropped) });
  pic.lang = 'en';
  pic.setAttribute('aria-describedby', picHint.id);
  const picCell = document.createElement('div');
  picCell.append(pic, picHint);
  row(S.xcPic || 'Pilot name', picCell);
  row(S.fplLicense || 'License number', text('pilot-license', lsGetSafe(fplKey('license')), saveFpl('license'), { inputMode: 'numeric', strip: /[^0-9]/g }));
  // The flight plan's contact fields too (asked: "phone number used in flight plan submit can
  // also come from pilot info, and email"): one value, shown and edited in both places.
  row(S.fplCell || 'Mobile #', text('pilot-cell', lsGetSafe(fplKey('cell')), saveFpl('cell'), { type: 'tel', inputMode: 'tel' }));
  row(S.pilotInfoEmail || 'Your email', text('pilot-replyTo', lsGetSafe(fplKey('replyTo')), saveFpl('replyTo'), { type: 'email', inputMode: 'email' }));
  // Home base: the pilot's usual departure. The route template chooser opens with this as its
  // From (asked: "pilot can set home base ... used as the default source in template"), so the
  // choices are only the airfields a template actually departs from -- not every field. Options
  // load with the templates; a stored value no longer an origin stays selectable so it is not
  // silently lost.
  const L = (typeof window !== 'undefined' && window.__navLang) || 'en';
  const homeSel = select('pilot-homeBase', 'homeBase', [['', S.pilotHomeBaseNone || '—']]);
  row(S.pilotHomeBase || 'Home base', homeSel);
  (async () => {
    let origins = [];
    try { origins = (typeof routeTemplateOrigins === 'function') ? await routeTemplateOrigins() : []; } catch (e) { /* templates offline */ }
    const byIcao = new Map((Array.isArray(window.airfields) ? window.airfields : []).map(a => [a.name, a]));
    const label = (code) => { const a = byIcao.get(code); const nm = a && (L === 'he' ? a.he : a.en); return code + (nm ? ' / ' + nm : ''); };
    const opts = [['', S.pilotHomeBaseNone || '—']]
      .concat(origins.map(c => [c, label(c)]).sort((x, y) => x[1].localeCompare(y[1], L)));
    const cur = p.homeBase || '';
    if (cur && !origins.includes(cur)) opts.push([cur, label(cur)]);   // keep a stored non-origin
    homeSel.textContent = '';
    for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; homeSel.appendChild(o); }
    homeSel.value = cur;
  })();
  row(S.pilotInfoLicenceType || 'Licence type', select('pilot-licenceType', 'licenceType',
    [['', '—'], ['student', S.pilotInfoStudent || 'Student'], ['PPL', 'PPL'], ['CPL', 'CPL'], ['ATPL', 'ATPL']]));
  row(S.pilotInfoLicenceUntil || 'Licence valid until', date('licenceUntil'), 'licence');
  // Ratings: three checkboxes in one row.
  const rat = document.createElement('div');
  rat.className = 'pilot-ratings';
  for (const [f, t] of [['ratingNight', S.pilotInfoNight || 'Night'], ['ratingIr', S.pilotInfoIr || 'Instrument'], ['ratingMe', S.pilotInfoMe || 'Multi-engine']]) {
    const l = document.createElement('label');
    const c = document.createElement('input');
    c.type = 'checkbox'; c.id = 'pilot-' + f; c.checked = p[f] === '1';
    c.addEventListener('change', () => pilotWrite(f, c.checked));
    const sp = document.createElement('span'); sp.textContent = t;
    l.append(c, sp);
    rat.appendChild(l);
  }
  row(S.pilotInfoRatings || 'Ratings', rat);
  row(S.pilotInfoRatingUntil || 'Rating valid until', date('ratingUntil'), 'rating');
  row(S.pilotInfoMedicalClass || 'Medical class', select('pilot-medicalClass', 'medicalClass', [['', '—'],
    ['1', S.pilotInfoMedicalClass1 || '1 (commercial)'], ['2', S.pilotInfoMedicalClass2 || '2 (private)']]));
  row(S.pilotInfoMedicalUntil || 'Medical valid until', date('medicalUntil'), 'medical');
  row(S.pilotInfoElpLevel || 'English level', select('pilot-elpLevel', 'elpLevel', [['', '—'], ['4', '4'], ['5', '5'], ['6', '6']]));
  row(S.pilotInfoElpUntil || 'English level valid until', date('elpUntil'), 'elp');
  const note = document.createElement('p');
  note.className = 'pilot-note';
  note.textContent = S.pilotInfoNote || 'Type each date as written on the document. Expired or soon-to-expire items are flagged when the app opens, in the nav log, when filing a plan and when recording starts. Nothing is blocked.';
  body.appendChild(note);
  m.box.appendChild(body);

  function refreshChips() {
    const st = pilotDocStatus();
    for (const [item, chip] of Object.entries(chips)) {
      const x = st.find(s => s.item === item);
      chip.className = 'pilot-chip' + (x && x.state !== 'ok' ? ' pilot-chip-' + x.state : '');
      chip.textContent = !x ? '' : x.state === 'expired' ? (S.pilotInfoChipExpired || 'Expired')
        : x.state === 'soon' ? (S.pilotInfoChipSoon ? S.pilotInfoChipSoon(x.days) : x.days + ' days left') : '✓';
    }
  }
  refreshChips();
  window.addEventListener('navaid:pilot-changed', onChange);
  if (typeof m.show === 'function') m.show();
}

// --- On opening the app --------------------------------------------------------------------
// At most once a day for the same set of items: a reload says nothing new, an item that has
// newly come into the window (or expired) is announced the same day.
function pilotNotifyOnOpen() {
  const flagged = pilotFlagged(pilotDocStatus());
  if (!flagged.length) return;
  const mark = pilotTodayIso() + '|' + flagged.map(x => x.item + ':' + x.state).join(',');
  let seen = '';
  try { seen = localStorage.getItem(PILOT_NOTIFIED_KEY) || ''; } catch (e) { /* storage off */ }
  if (seen === mark) return;
  try { localStorage.setItem(PILOT_NOTIFIED_KEY, mark); } catch (e) { /* storage off */ }
  const anyExpired = flagged.some(x => x.state === 'expired');
  const msg = (S.pilotInfoOpenNotice ? S.pilotInfoOpenNotice(pilotIssuesText(flagged)) : 'Pilot documents: ' + pilotIssuesText(flagged));
  if (typeof showToast === 'function') showToast(msg, { warn: anyExpired, onClick: openPilotSettings });
}

// The Pilot button on the map takes a colour while a document is about to expire or has (asked),
// and says which. The pilot's own dates only: nothing filled in, nothing coloured.
function pilotMarkButton(b) {
  b = b || document.getElementById('edit-col-pilot');
  if (!b) return;
  const flagged = pilotFlagged(pilotDocStatus()), why = pilotIssuesText(flagged);
  b.classList.toggle('pilot-expired', flagged.some(x => x.state === 'expired'));
  b.classList.toggle('pilot-soon', flagged.length > 0 && !b.classList.contains('pilot-expired'));
  b.title = why || S.pilotInfoBtnTitle;
  b.setAttribute('aria-label', S.pilotInfoBtn + (why ? ': ' + why : ''));
}
window.pilotMarkButton = pilotMarkButton;
window.addEventListener('navaid:pilot-changed', () => pilotMarkButton());
// An app left open overnight: the day has moved on.
document.addEventListener('visibilitychange', () => { if (!document.hidden) pilotMarkButton(); });

(function wirePilotSettings() {
  const btn = document.getElementById('pilot-settings');
  if (btn) btn.addEventListener('click', openPilotSettings);
})();

window.PILOT_FIELDS = PILOT_FIELDS;
window.pilotRead = pilotRead;
window.pilotWrite = pilotWrite;
window.pilotDocStatus = pilotDocStatus;
window.pilotFlagged = pilotFlagged;
window.pilotIssuesText = pilotIssuesText;
window.pilotItemText = pilotItemText;
window.openPilotSettings = openPilotSettings;
window.pilotRouteFindings = pilotRouteFindings;
// This file loads late: a nav log opened before it fills its Pilot button now.
try { window.dispatchEvent(new Event('navaid:pilot-changed')); } catch (e) { /* old browser */ }
pilotNotifyOnOpen();
