# Airfield cloud ceiling + VFR look — design

**Date:** 2026-12-08
**Status:** awaiting approval

## Intent / the why

A pilot deciding where to go — or where to divert — wants to know, per airfield,
**how low the cloud is and whether that still allows CVFR**. The app already draws
surface wind at every field; this adds the other number that bites: the ceiling, and
a plain-language read on whether the weather is good enough to operate VFR there.

This is a **weather-suitability** estimate, deliberately kept separate from a field's
**published hours and NOTAM closures** (the app already tracks both). "The weather is
below CVFR minima" and "the field is closed" are different claims and must not be
merged under one word.

## Goals

- Show, per airfield, an estimated/observed **cloud ceiling** and a **VFR look**
  (likely OK / marginal / below CVFR minima) judged against the CVFR rule.
- In the **airfield inspector**: ceiling value, its source (reported vs estimated),
  the CVFR rule quoted, and the VFR look.
- On the **map**: a small colour dot (green/amber/red) at each field, behind its own
  layer toggle, off by default — glanceable across the whole chart.
- Scrub the estimate by the existing **look-ahead slider**, exactly as the
  surface-wind layer does, so "+2 h" shows the ceiling at the hour you'd arrive.
- Every estimated figure is **labelled an estimate, every time**; the verdict is
  always an advisory *look*, never a bare "CLOSED".

## Non-goals / anti-goals

- **Not** an authority on whether a field is legally open — no hours, no NOTAM, in
  this verdict. (They stay where they are.)
- **Not** a per-field AIP minimum table. Israeli AIP VFR minima are the *general*
  CVFR rules, not 27 distinct ceilings; the same CVFR rule is quoted at each field.
  (If the user later supplies real per-field minima, they slot in as data.)
- **Not** a replacement for a METAR/TAF. Where a real report exists it is shown and
  labelled "reported"; the model estimate never impersonates an observation.
- **No** binary open/closed badge that a pilot could treat as dispatch authority.

## Constraints

- **Data honesty** (project ethos, see `routecheck.js`): a derived figure dressed as
  a report is "a wrong number wearing the shape of a right one." Reported vs estimated
  must be visibly distinct, always.
- Only **5 of 27** fields publish a METAR/TAF; the other 22 are model estimates
  (Open-Meteo cloud cover + field elevation), the same source the per-leg wind, wind
  field, density altitude and route-check cloud-base already use.
- **One batched request** for all fields (comma-joined coordinates), like
  `airfield-wind.js` — the layer costs a single call per switch-on.
- EN + HE string parity; RTL; both themes; 44px touch where it applies; colours that
  exist in both themes; dot colours accessible (not colour-alone — pair with the
  inspector text and a shape/label where needed).
- Thresholds are **tunables** (no hard-coded ceiling bands in draw code).

## Approaches considered

1. **Reuse the route-check ceiling engine + the surface-wind layer pattern**
   (chosen). `routecheck.js` already derives ceiling from METAR where present and an
   Open-Meteo forecast estimate (with API elevation) elsewhere, labelled as estimate.
   `airfield-wind.js` already batches one request for all 27 fields and scrubs by the
   look-ahead slider and draws a per-field glyph. This feature = a sibling layer that
   fetches cloud cover per field, derives ceiling + VFR look, draws a dot, and feeds
   the inspector. Lowest risk: the hard, safety-sensitive derivation and the honesty
   wording already exist and are trusted.

2. **A fresh ceiling pipeline independent of route-check.** Rejected: duplicates the
   derivation and the estimate-labelling, and risks the two disagreeing (the route
   says one ceiling, the field dot another).

3. **Official METAR/TAF only.** Rejected: leaves 22 of 27 fields — including the quiet
   divert fields a pilot most wants to judge — blank, which is the opposite of useful.

## The how — decided

- **New module** `docs/app/airfield-ceiling.js`, modelled on `airfield-wind.js`:
  one batched Open-Meteo call for all fields; per field, derive ceiling AGL using the
  same estimate logic route-check uses (extracted/shared, not copied); hold reported
  METAR ceiling where the field publishes one.
- **VFR look** from ceiling AGL vs CVFR 1,000 ft clearance, tunable bands:
  - `afCeilingOkFtAgl` (default ~1500): at/above → **likely OK**
  - `afCeilingMarginFtAgl` (default ~1000): between margin and ok → **marginal**
  - below margin → **below CVFR minima**
- **Map dot**: new layer toggle beside `surface-wx-cb` in the weather section and in
  Quick layers; off by default; a small disc at each field under the surface-wind barb,
  green/amber/red for the three looks; respects the look-ahead slider.
- **Inspector row(s)** in the airfield inspector: `"Ceiling ~2,500 ft AGL (estimated,
  +2 h) · CVFR: 1,000 ft below cloud · VFR look: likely OK"`; "reported" instead of
  "estimated" at METAR fields. Strings in EN + HE.
- **Flight plan**: for the route's airfields (departure, arrival, and any enroute
  waypoint that is a field), when the VFR look is **below CVFR minima** show a flag —
  `"<ICAO> may be below CVFR minima (est.)"` — in the flight plan, so a field that may
  be effectively closed to VFR shows up where the plan is read, not only on tap. Worded
  as an estimate; never a bare "CLOSED". Observed fields say so. This is the same VFR
  look as the dot/inspector, surfaced on the plan.
- **Tunables** registered in `core.js`; strings in `core.js` S and `he/strings.js`.

The estimate reuses the already-global `routeCheckCloudBaseAglFt(tempC, dewC)` and the
`ROUTE_CHECK_CEILING_COVER_PCT` cover threshold directly — no extraction needed, and the
field dot cannot disagree with the route check because both read the same helper.

## What's left to the builder

- Exact extraction boundary for the shared ceiling-estimate helper out of
  `routecheck.js` (keep route-check behaviour identical; cover with its existing tests).
- Dot radius/offset so it doesn't collide with the surface-wind barb (tunable).
- Precise band defaults and the dot palette (accessible in both themes).
- Whether the dot shows when the surface-wind layer is off (default: independent toggle).
- Tests: estimate vs reported labelling; the three VFR-look bands at their thresholds;
  slider scrub; toggle on/off; EN+HE parity; both themes; inspector text matches the
  derived figure.

## Review focus (inputs the tests must pin)

- A field with **no data back** from the API → the dot and row say "no data", not a
  false green.
- A field **at exactly** the band threshold → lands in the documented band.
- A **reported** field and an **estimated** field side by side → labels differ, never
  swapped.
- **Slider at +0 vs +N** → ceiling and look update; estimate wording stays.

## Update 2026-12-08: control-zone fields follow the AIP ceiling gate

Verified against the Israel AIP (ENR 1.2 §1.2, valid 02 OCT 2025): at an aerodrome **inside a
control zone**, a VFR flight may not take off, land, or enter the ATZ / traffic pattern when the
**ceiling is below 1,500 ft** or **ground visibility is below 5 km**. "Ceiling" there is the ICAO
term — the lowest BKN/OVC layer — so the BKN/OVC lid test already matches the rule; only the
threshold is stricter than the general CVFR 1,000 ft band.

Decision (user, 2026-12-08): the ~10 fields that have a CTR (from `data/ctr-boundaries.json`) use
the **1,500 ft** gate — below it the field reads **below**, with a thin marginal band to 1,700 ft
(`afCeilingCtrBelowFtAgl` / `afCeilingCtrMarginFtAgl`). Non-CTR fields keep the 1,000 ft band. A
clear sky (no BKN/OVC lid) stays OK everywhere. `look(res, af)` takes the field so it can read its
CTR status; the inspector shows `afCeilingRuleCtr` for CTR fields.

Not folded in (out of scope, matches the deferred SCVFR work): the "clear of cloud / in sight of
surface" regime, which is the Class-G-below-3,000-ft and Special-VFR rule, not standard CTR VFR —
the 5 km ground-visibility half of §1.2 is also not modelled (the layer reasons about cloud, not
visibility).
