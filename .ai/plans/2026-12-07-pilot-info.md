# Pilot info Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Pilot window in Settings holding licence, rating, medical and ELP dates. Expired or soon-expiring items are flagged on app open, in the nav log, at filing, and when recording starts.

**Architecture:** A new late-loaded module, `docs/app/pilot.js`, owns the storage, the status function, the window and the app-open notice. io.js (nav log, filing) and gps.js (recording) call `pilotDocStatus` behind `typeof` guards.

**Tech Stack:** vanilla JS, Leaflet app, Playwright specs.

**Spec:** `.ai/specs/2026-12-07-pilot-info-design.md`

## Global Constraints

- EN strings go in `docs/app/core.js` `S`; HE strings go in `docs/i18n/he/strings.js`. Prefix new keys with `pilotInfo` (`pilotTitle` and friends already belong to Follow me).
- Keys are `navaid.pilot.<field>`. All are Drive-synced (gdrive.js allowlist) except `navaid.pilot.notifiedOn`, which stays device-local.
- Name and licence come from `navaid.fpl.pic` and `navaid.fpl.license` (`FPL_PROFILE_PREFIX`), never from a copy.
- Tunable `pilotExpiryWarnDays` {value 30, min 0, max 180, step 1}, in a new tune group 'Pilot documents'.
- Nothing ever blocks a filing or a recording. Blank dates are never checked.
- Icons from NAV_ICONS. Dim, never hide. 44 px targets in the deck.

## Review Focus

- Dates are compared as local calendar days ('YYYY-MM-DD' strings), never through `new Date('YYYY-MM-DD')`, which is UTC. In Israel (UTC+2/3) that would expire an item a day early or late.
- The app-open notice repeats the same day only when the set of flagged items changes, not on every reload.
- A Hebrew-language app shows Hebrew item names in every toast and line.
- The nav-log button refreshes when the ETD changes and when the Pilot window saves.
- `pilot.js` loads late, so filing and recording must work, unchanged, when it has not loaded yet.

---

### Task 1: Data and status

**Files:** Create `docs/app/pilot.js`. Modify `docs/index.html` (the `later` list, after `airways.js`), `docs/app/core.js` (tunable and group), `docs/app/gdrive.js` (allowlist). Test: `tests/pilot-info.spec.js`.

**Produces:**
- `PILOT_FIELDS`: `['licenceType','ratingNight','ratingIr','ratingMe','ratingUntil','medicalClass','medicalUntil','elpLevel','elpUntil','licenceUntil']`
- `pilotRead() -> object` and `pilotWrite(field, value)`
- `pilotDocStatus(onIso?: 'YYYY-MM-DD') -> [{item: 'licence'|'rating'|'medical'|'elp', until, state: 'expired'|'soon'|'ok', label}]`; `onIso` defaults to today, local
- `pilotFlagged(list) -> list filtered to expired|soon`
- `pilotIssuesText(list) -> string`: "Medical (class 2): expired 14/03/2027; Rating: expires 31/05/2027", using `formatUserDate` or the existing date formatter

Tests:
- `pilotDocStatus('2027-03-15')` with medicalUntil '2027-03-14' gives medical expired.
- With '2027-03-14' it is soon, not expired (valid through its day).
- ratingUntil 40 days ahead is ok; 30 days ahead is soon.
- Blank dates are absent from the list.
- The keys are in the sync allowlist and `notifiedOn` is not.

### Task 2: Pilot window

**Files:** `docs/index.html` (a `#pilot-settings` button after `#aircraft-settings`), `docs/app/ui.js:204` (icon map: `'pilot-settings': 'check'`, or add a `pilot` icon to NAV_ICONS), `docs/app/pilot.js` (`openPilotSettings()` via `createDraggableModal(S.pilotInfoTitle, 'modal pilot-settings-modal', onClose)`), strings in EN and HE.

**Produces:** `openPilotSettings()`, and an event `navaid:pilot-changed` dispatched on `window` on every save.

Fields, saved on `change`:
- Name and licence: text inputs bound to the fpl keys.
- Licence type: a select.
- Three rating checkboxes.
- Dates: `<input type=date>`.
- Medical class and ELP level: selects.

Each date row shows a live state chip (expired/soon) beside it.

Tests:
- The button opens the window.
- Typing a medical date persists `navaid.pilot.medicalUntil`.
- The name field shows an existing `navaid.fpl.pic`.
- Hebrew labels are Hebrew.

### Task 3: App-open notice

**Files:** `docs/app/pilot.js` (`pilotNotifyOnOpen()` runs at load), `docs/app/io.js` `showToast` (adds `opts.onClick`: the toast gets a pointer cursor and `role=button`, and a click calls it and dismisses).

Behaviour:
- Shows the flagged items as a warn toast when any are expired; an info toast when the items are only soon.
- Key `navaid.pilot.notifiedOn` = `today + '|' + ids of the flagged items, joined`. Skip when it is equal.
- The toast links to `openPilotSettings`.

Tests:
- An expired medical shows the toast once; a reload shows none.
- Changing the item set shows it again.
- Nothing flagged shows no toast.

### Task 4: Nav log Pilot button

**Files:** `docs/app/io.js` (near `fuelSummary`, line ~5847). A `<details id="fp-pilot-check" class="fp-fuel fp-pilot">` reusing the fuel popover's classes. Its summary shows "Pilot ✓", or "⚠ Pilot" with class `fp-pilot-expired` / `fp-pilot-soon`. The menu lists the items and has a button that opens the window.

Behaviour:
- Compared with `etdRead().date`, or today when there is no ETD.
- Hidden when no dates are filled in at all.
- Refreshes in `refresh()` and on `navaid:pilot-changed`.

Tests:
- With an ETD after the medical expiry, the button is in the expired state while today is ok.
- No dates: hidden.

### Task 5: Filing

**Files:**
- `docs/app/io.js` `buildIcaoFpl`: push `{code:'warnFplPilotExpired', text}` or `{code:'warnFplPilotSoon', text}`, compared with `o.dateLocal`.
- ICAO dialog: when the expired code is present, add a required ack box `fpl-ack-pilot` ("I know: …, file anyway") to `ackList`.
- `showFplXcForm`: the same lines as `.fpl-warn.no-print` at the top of the form, against the form's date or the ETD.

Tests:
- Expired: the warning line and the ack box are shown, and Send stays disabled until the box is ticked.
- Soon: the line is shown, with no extra ack.
- No dates: neither.
- The cross-country form shows the line.

### Task 6: Recording toast

**Files:** `docs/app/gps.js` `startGpsRecording`. After the recording really starts, when `pilotFlagged` has an expired item, show `showToast(S.pilotInfoRecWarn(text), {warn:true})` once per recording.

Tests:
- Starting the simulated recording with an expired medical shows the toast.
- Nothing expired: no toast.

### Task 7: Wiki, review gates, PR

- The wiki-update skill: a Settings page section plus the flight-plan filing note, EN and HE.
- Screenshots of the 8 combinations.
- PR to dev, both markers.
