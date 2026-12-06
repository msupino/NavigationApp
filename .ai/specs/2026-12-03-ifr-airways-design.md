# IFR airways: data + map layer (phase 1 of IFR planning)

Status: draft for approval, 2026-12-03

## Intent

Marco plans to fly IFR later and wants NavAid to grow into an IFR planner. Almost every IFR
feature depends on the airway network: building a route along airways, minimum altitudes per
leg, pinning IFR NOTAMs to segments, and field 15 of an ICAO flight plan. NavAid has the 81
ATS waypoints (`docs/data/ats-route-graph.json`, `"edges": {}`) and the ENR 6.1 chart as a
georeferenced image (`ats-chart.json`), but no airway segments at all.

Phase 1 builds that foundation: the airways as data, read from the AIP, and drawn on the map so
they can be checked by eye against the chart. It is useful on its own (see what airway you are
under, its limits) and it is what phases 2 and 3 stand on.

This will eventually be flown in cloud, so correctness beats coverage: a segment we are not sure
of is left out and reported, never guessed.

## Phases (only phase 1 is designed here)

1. **Airway data + map layer** (this doc).
2. Airway routing in the route builder: pick airways/waypoints, MEA and FL-series per leg.
3. IFR NOTAMs: keep `I`-traffic NOTAMs in an IFR view, pinned to airway segments/waypoints by
   the designators and point names in item E.

Later, unscheduled: SID/STAR/approach as data, IFR fuel + alternates, ICAO FPL from the route.

## Goals

- Every route in AIP ENR 3.1 (about 43: H11, H14, J10, J11, J14, J15, L53, L609, N131, N134,
  P42, P68, Q1, Q2, Q17, Q28, Q30–Q32, Q163, T80, T84, T85, T94, T99, T232, W13, Y-series,
  Z17, Z85, Z91) extracted into structured data, segment by segment.
- Per segment, both directions where the AIP gives them: magnetic track, distance, upper/lower
  limit, minimum en-route altitude where printed, lateral limits, FL series (odd/even) with its
  condition (H24 / only by ATC / time band), direction of use (both / one-way), RNP type,
  controlling unit + frequency + airspace class, and remarks.
- A map layer "Airways" that draws the segments with designator and limits, sitting cleanly on
  top of the existing ENR 6.1 chart image so a mismatch is visible.
- A re-runnable script, so each AIRAC amendment is a re-run plus a diff, not hand-editing.

## Non-goals (phase 1)

- Routing, NOTAM linking, flight plans (phases 2–3).
- ENR 3.2/3.3/3.6 (RNAV-only, other routes, holdings). ENR 3.1 already carries the RNAV 5
  routes Israel publishes; 3.2/3.3 are checked during the build and added only if they hold
  routes 3.1 does not.
- Airways outside the Tel-Aviv FIR.
- Any change to VFR behaviour: the layer is off by default and touches no CVFR data.

## Anti-goals

- Plausible but wrong data: a segment with a guessed MEA, a reversed one-way, or a coordinate
  from the picture instead of the printed digits. Unparseable rows are reported and skipped.
- A second copy of waypoint coordinates that drifts from the first.
- Hiding an airway's conditions: "Only by ATC" or a time band must show wherever the segment does.

## Constraints

- No build step, global scripts, `?v=N` bump on JS/CSS change, i18n strings in
  `docs/i18n/*/strings.js` (EN + HE), dim-never-hide for layer toggles, PR to `dev`.
- Source of truth: the AIP bundle from `apiaip.azurewebsites.net/getJson` (as
  `scripts/aip-drift.py` uses). ENR 3.1 is a text PDF (Acrobat Distiller, 40 pages, pages of
  mixed editions, latest AIRAC AMDT 001/2025). Snapshot it to `docs/byop-enr/ENR-3.1_ATS-routes.pdf`
  with a README row, like the other ENR sections.
- Python tooling already in use: poppler (`pdftotext`) via subprocess; `pdfplumber` is not
  installed and is not added.

## Approaches

- **A. Script extracting AIP ENR 3.1** (chosen, Claude's call when asked). Authoritative,
  carries MEA/limits/direction, re-runnable per amendment. Cost: the table layout is irregular
  (routes span page breaks, two-direction rows, multi-line conditions).
- **B. Trace the ENR 6.1 chart image** like the CVFR graph. Reuses tooling but reads lines and
  labels off a picture: not good enough for cloud flying.
- **C. Hand-entered JSON**, checked against the AIP. Fast for ~43 routes but every amendment is
  manual and error-prone.

A was picked; the map layer gives C's human check without C's upkeep.

## Design

### Script: `scripts/extract-ats-routes.py`

- Input: the ENR 3.1 PDF (path argument, default the `docs/byop-enr/` snapshot).
- Reads words with positions via `pdftotext -bbox-layout` and assigns them to columns by x
  ranges taken from each page's own header row (headers repeat on every page), not hard-coded
  offsets.
- State machine over rows: route designator (+ usage notes, RNP type) → significant point
  (name, kind e.g. VOR/DME, printed coordinates `DDMMSSN DDDMMSSE`) → segment rows between two
  points → next point … → route remarks. A route continues across a page break until a new
  designator appears.
- Each point is matched to `ats-route-graph.json` nodes by code. A point not in the graph
  (e.g. a VOR) goes into the airways file's `extraPoints` from its printed coordinates and is
  listed in the report; the ENR 6.1 graph keeps its single writer. A point whose printed
  coordinates differ from the graph's by more than 0.1 NM is a hard error (two sources
  disagree; a human decides).
- Distance and track are cross-checked against the great-circle distance and true course
  (minus local magnetic variation) between the two points; beyond 0.5 NM or 3°, the segment is
  flagged in the report, not silently kept.
- Output: `docs/data/ats-airways.json` (new file), plus a run report to
  stdout listing routes, segments, flags, skipped rows. `--check` exits non-zero if the output
  would change (for CI drift, like `aip-drift.py`).

### Data shape (`docs/data/ats-airways.json`)

Not the `edges` of `ats-route-graph.json`: `draw.js` (graph-legs pass, ~line 7745) and the FPL
corridor code read every route graph's edges with CVFR meaning (inbound/outbound altitude,
`blocked`), so airway edges there would be drawn and routed as CVFR legs whenever the ATS
waypoint set is active. A separate file keeps the two meanings apart; it names points by code,
so coordinates still live only in `ats-route-graph.json` (plus `extraPoints`).

```json
"version": 1, "source": "CAAI AIP ENR 3.1", "edition": "AIRAC AMDT 001/2025",
"extraPoints": { "NAT": { "lat": 32.33389, "lng": 34.96889, "kind": "VOR/DME" } },
"routes": {
  "J10": { "rnp": "RNAV 5", "usage": ["Only by ATC", "H24 by ATC"], "remarks": "…",
           "points": ["NAT", "ADLOD", "…"] }
},
"segments": [
  { "route": "J10", "from": "NAT", "to": "ADLOD", "distanceNm": 24.2,
            "trackMag": 138, "reverseTrackMag": 318,
            "upper": "FL370", "lower": 6000, "mea": null, "lateralNm": 10,
            "forward": { "fl": "odd", "when": "H24" },
            "backward": { "fl": "even", "when": "only by ATC" },
            "oneWay": false,
            "unit": "Ben-Gurion TMA / Tel-Aviv ACC", "freq": ["119.500", "121.400"],
            "class": "C 6000–10000; A 11000–FL370", "remarks": "…" }
]
```

Altitudes in feet (numbers) or `"FLnnn"` strings, as printed. `mea: null` means "not printed",
never 0. Every segment is stored once, in route order; the reverse direction is read from
`backward`. `oneWay` true sets `backward` to null.

### Map layer

- New toggle "Airways" in the same group box as the IFR charts toggle (`#ifr-cb`), off by default,
  persisted like the other layers, in the Layers popover too.
- Draws each segment as a thin line on the canvas overlay (same pass as other route layers),
  one colour, dashed when the segment is conditional (only by ATC / time-limited).
- Label at mid-segment: designator, and at higher zoom lower–upper limit and MEA where printed.
  One-way segments get an arrow.
- Tapping a segment opens the inspector with all of its fields, both directions, remarks and
  the AIP edition it came from.
- Waypoints come from the existing ATS node rendering; no new waypoint drawing.

### Tests

- Script: a fixture PDF page set (H11, J10 spanning a page break, a one-way route) parsed to an
  expected JSON; coordinate-mismatch and distance-mismatch cases flagged.
- Data: every edge's endpoints exist; no edge with both directions null; distances within
  tolerance of great-circle.
- Layer: Playwright toggle on/off, label text for J10, tap opens inspector with limits,
  layer off by default, i18n completeness.

## Left to the builder

- Exact column x-range detection, and how to handle any row the state machine cannot place
  (report and skip; never guess).
- Line colour/dash/label styling within the existing ui-patterns.
- Whether ENR 3.2/3.3 add routes beyond 3.1 (check; add only if so, as the same edge shape).

## Calls made by Claude (please check)

- Approach A, and airways before procedures.
- Spec lives in `.ai/specs/` because `docs/` is the published site.
- Data in a new `ats-airways.json`, not in `ats-route-graph.json` edges (those are read as
  CVFR legs by existing code); points referenced by code so coordinates are not duplicated.
- Layer off by default; conditional segments dashed.
- Tolerances: 0.1 NM coordinate disagreement is an error; 0.5 NM / 3° distance/track mismatch
  is a flag.
