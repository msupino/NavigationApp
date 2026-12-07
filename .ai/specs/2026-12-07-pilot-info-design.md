# Pilot info: licence, ratings, medical, with expiry checks

## Intent

The pilot asked for "pilot info settings, license number, expiration date, medical certificate
date etc", checked "when filing a plan", with a warning "before flight" and "when opening app,
notify of near expirations or expired already". The point is not to fly or file on a lapsed
document without knowing it.

## Goals

- A **Pilot** window in Settings, next to **Aircraft** (the Route group of the menubar and the
  deck's Menu sheet). It works without a route.
- Four checks against the same dates (the fourth, a toast when GPS recording starts, is in the table below):
  1. **On opening the app:** a notice when something has expired or expires soon.
  2. **In the nav log:** a **Pilot** go/no-go button beside **Fuel check**.
  3. **On filing a plan** (ICAO and cross-country): a warning before sending.

## Non-goals

- No logbook and no recency count (three landings in 90 days). NavAid has no record of landings.
- No validity computed from age or medical class. The pilot types each "valid until" date. A wrong
  rule would be worse than a blank.

## Anti-goals

- **Never block** a filing or a flight. The data may be wrong, and the decision belongs to the
  pilot. Show a warning and let them file anyway.
- **Never nag** a pilot who filled nothing in. An empty date means no check.
- The opening notice must not repeat on every reload.

## Fields

Name and licence number are the **existing** flight-plan fields, `navaid.fpl.pic` and
`navaid.fpl.license`. They are shown and edited in both places, from one source.

New keys, `navaid.pilot.*`. Each is Drive-synced through the settings-sync allowlist (gdrive.js),
the same as the `navaid.fpl.*` profile:

| key | input |
|---|---|
| `licenceType` | select: Student / PPL / CPL / ATPL |
| `ratingNight`, `ratingIr`, `ratingMe` | checkboxes |
| `ratingUntil` | date: class / type rating valid until |
| `medicalClass` | select: 1 / 2 |
| `medicalUntil` | date |
| `elpLevel` | select: 4 / 5 / 6 |
| `elpUntil` | date (blank for level 6) |
| `licenceUntil` | date, optional |

Every dated item has a label, for example "Medical (class 2)" or "Rating".

## The check

`pilotDocStatus(onDate)` returns a list of `{item, until, state}`, where `state` is one of:

- `expired`: `until < onDate`;
- `soon`: within `pilotExpiryWarnDays` (a tunable, default 30);
- `ok`.

Blank dates are skipped. A date is valid through the end of its day.

| place | what it compares against | expired | soon |
|---|---|---|---|
| App open | today | toast (warning style) naming the items; a tap opens Pilot | same, info style |
| Nav log button | the plan's departure date (ETD); today if there is none | red ⚠ "Pilot", popover lists the items | amber |
| Filing | the plan's ETD | a confirm in the existing pre-send checks: "Medical expired on … File anyway?" | an info line in the dialog |
| GPS recording starts (`startGpsRecording`) | today | one toast naming the items | nothing |

The app-open notice shows at most once per local day per set of items. It keeps a device-local key,
`navaid.pilot.notifiedOn`, holding the date plus a hash of the items. A newly expired item shows the
notice again the same day.

When every item is `ok`, the nav log button is a quiet "Pilot ✓". With no dates filled in at all,
it does not appear.

## Constraints

- Every label in EN and HE, using the app's own words.
- Dates are shown in `navaid.dateFormat`.
- Dim, never hide. Icons come from `NAV_ICONS`.
- 44 px targets in the deck.
- Specs never load third parties.
- A wiki patch for Settings / Flight-plan filing, EN and HE.

## Approaches considered

1. **Badge in the nav log, a notice on opening the app, and the filing check** (chosen). The badge
   shows the state while planning, the notice catches it on the flying day, and the filing check is
   the last gate.
2. A toast when GPS recording starts. Kept as well (the pilot asked for "1 2 and 3"): it is the last
   reminder at the moment of flight. It shows only for expired items, once per recording.
3. Blocking the filing on an expired item. Rejected: a typo would stop a legitimate flight.

## Left to the builder

- The window layout. Reuse the Aircraft window's shell.
- Wording of the toasts and the confirm.
- Where the Pilot popover sits in the nav-log tools row.
