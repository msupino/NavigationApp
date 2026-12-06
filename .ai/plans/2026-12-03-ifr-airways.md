# IFR Airways (data + map layer) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract every airway in AIP ENR 3.1 into `docs/data/ats-airways.json` and draw it as an "Airways" map layer with a tap-to-inspect segment readout.

**Architecture:** A Python script reads the ENR 3.1 PDF with `pdftotext -bbox-layout`, places words into columns from each page's header row, and writes routes + segments that name points by ATS waypoint code. The web app lazy-loads that file and draws it on the canvas overlay following the airspace layer's pattern (`showAirspace` / `drawAirspace` / `airspaceAtLatLng` / inspector branch).

**Tech Stack:** Python 3 stdlib + poppler `pdftotext`; plain global-scope JS (no build); Playwright tests; `unittest` for the script.

**Spec:** `.ai/specs/2026-12-03-ifr-airways-design.md`

## Global Constraints

- No build step, no modules; all app JS shares one global scope. Cache-busting is automatic (`?v=src` rewritten at deploy) — do not hand-edit version suffixes.
- Every user-visible string in English (`docs/app/core.js` default `S` table) AND Hebrew (`docs/i18n/he/strings.js`); `tests/i18n-completeness.spec.js` must pass.
- Dim, never hide: a layer toggle with nothing to show is dimmed with a reason, not removed.
- Layer off by default; persisted in `localStorage['navaid.showAirways']`; default from tune key `defaultShowAirways` (false).
- Correctness over coverage: an unparseable row is reported and skipped, never guessed. `mea: null` means "not printed", never 0.
- Coordinates: from the AIP's printed `DDMMSSN DDDMMSSE` digits only.
- Point coordinate disagreement with `ats-route-graph.json` > 0.1 NM → hard error (exit 2). Segment distance off great-circle by > 0.5 NM, or track off (true course − 5° E variation) by > 3° → flagged in report (kept).
- `pdfplumber` is not added; poppler via `subprocess` only, as `scripts/extract-ats-waypoints.py` does.
- PRs target `dev`.

## Review Focus

1. A route that continues across a page break (J10 does) must come out as one route with all its points, not two routes or a lost segment → test in Task 1.
2. A point printed in ENR 3.1 but absent from `ats-route-graph.json` (the NATANIA VOR `NAT` is the first one) must land in `extraPoints` and still draw and inspect → tests in Tasks 1 and 2.
3. A one-way airway (H11: "North-westbound traffic only") must have `oneWay: true`, `backward: null`, and an arrow on the map pointing NAT→DAFNA → tests in Tasks 1 and 2 (and Task 3's inspector says "One way").
4. A segment with no printed minimum en-route altitude must say "not published" in the inspector, not "0 ft" or blank → test in Task 3.
5. The airways file failing to load (offline first run) must leave the toggle usable and the map drawing everything else, with no exception → test in Task 2.

---

### Task 1: ENR 3.1 extractor + airways data

**Files:**
- Create: `docs/byop-enr/ENR-3.1_ATS-routes.pdf` (snapshot; source below)
- Modify: `docs/byop-enr/README.md` (add a table row: `ENR-3.1_ATS-routes.pdf` | ATS routes | AIRAC AMDT 001/2025)
- Create: `scripts/extract-ats-routes.py`
- Create: `scripts/test_extract_ats_routes.py`
- Create: `docs/data/ats-airways.json` (generated)
- Create: `tests/ats-airways-data.spec.js`
- Modify: `.github/workflows/ci.yml` (step "Validate georeference generator", ~line 211: add `python3 -m unittest scripts/test_extract_ats_routes.py` and `python3 scripts/extract-ats-routes.py --check`; add `sudo apt-get install -y poppler-utils` first if `pdftotext` is absent on the runner)

**Interfaces:**
- Produces: `docs/data/ats-airways.json` with exactly this top level: `version` (1), `source`, `edition`, `extraPoints` `{CODE: {lat, lng, kind}}`, `routes` `{DESIG: {rnp, usage: [str], remarks: str, points: [CODE]}}`, `segments` `[{route, from, to, distanceNm, trackMag, reverseTrackMag, upper, lower, mea, lateralNm, forward: {fl: 'odd'|'even', when: str}|null, backward: {fl, when}|null, oneWay: bool, unit: str, freq: [str], class: str, remarks: str}]`. `upper`/`lower`/`mea`: number (feet) or `"FLnnn"` string or null.
- Produces (Python, importable for tests): `parse_enr31(pdf_path: str) -> dict` (the file's content minus `extraPoints` resolution), `build(pdf_path: str, graph_path: str) -> tuple[dict, list[str]]` (data, report lines; raises `CoordMismatch` on > 0.1 NM disagreement), CLI `extract-ats-routes.py [pdf] [--graph PATH] [--out PATH] [--check]` (exit 0 ok; 1 `--check` would change file; 2 coordinate mismatch).

- [ ] **Step 1: Snapshot the PDF.** Download the AIP index `https://apiaip.azurewebsites.net/getJson`; in `aip-files.en` find `TITLE` starting `ENR 3.1 Conventional and area navigation routes`; fetch its `PATH` from the bundle `url` (`filesPdf.zip`) and save as `docs/byop-enr/ENR-3.1_ATS-routes.pdf`. Add the README row. Verify: `pdfinfo docs/byop-enr/ENR-3.1_ATS-routes.pdf` → `Pages: 40`.

- [ ] **Step 2: Write the failing tests** in `scripts/test_extract_ats_routes.py` (`unittest`, loading the script via `importlib` since the filename has dashes):

```python
PDF = 'docs/byop-enr/ENR-3.1_ATS-routes.pdf'
class ParseEnr31(unittest.TestCase):
    @classmethod
    def setUpClass(cls): cls.d = mod.parse_enr31(PDF)
    def seg(self, route, a, b):
        return next(s for s in self.d['segments'] if s['route'] == route and s['from'] == a and s['to'] == b)
    def test_route_count(self):
        self.assertGreaterEqual(len(self.d['routes']), 40)
        for r in ['H11', 'J10', 'L53', 'N134', 'P42', 'W13', 'Z91']: self.assertIn(r, self.d['routes'])
    def test_h11_one_way(self):
        s = self.seg('H11', 'NAT', 'DAFNA')
        self.assertEqual((s['trackMag'], s['distanceNm'], s['upper'], s['lower'], s['lateralNm']), (284, 39.6, 'FL600', 5000, 10))
        self.assertTrue(s['oneWay']); self.assertIsNone(s['backward'])
        self.assertEqual(s['forward']['fl'], 'even'); self.assertIn('ATC', s['forward']['when'])
    def test_j10_two_way(self):
        s = self.seg('J10', 'NAT', 'ADLOD')
        self.assertEqual((s['trackMag'], s['reverseTrackMag'], s['distanceNm'], s['upper'], s['lower']), (138, 318, 24.2, 'FL370', 6000))
        self.assertEqual((s['forward']['fl'], s['backward']['fl']), ('odd', 'even'))
        self.assertFalse(s['oneWay'])
    def test_j10_spans_page_break(self):
        pts = self.d['routes']['J10']['points']
        self.assertEqual(pts[:2], ['NAT', 'ADLOD']); self.assertGreater(len(pts), 2)
        self.assertEqual(len([s for s in self.d['segments'] if s['route'] == 'J10']), len(pts) - 1)
    def test_mea_never_zero(self):
        self.assertFalse([s for s in self.d['segments'] if s['mea'] == 0])
class Build(unittest.TestCase):
    def test_nat_is_extra_point(self):
        data, report = mod.build(PDF, 'docs/data/ats-route-graph.json')
        self.assertAlmostEqual(data['extraPoints']['NAT']['lat'], 32.33389, places=4)
        self.assertAlmostEqual(data['extraPoints']['NAT']['lng'], 34.96889, places=4)
    def test_coord_mismatch_is_fatal(self):
        # copy the graph to a temp file with ABIMI moved 0.01° north, then:
        with self.assertRaises(mod.CoordMismatch): mod.build(PDF, tmp_graph)
```

- [ ] **Step 3: Run:** `python3 -m unittest scripts/test_extract_ats_routes.py -v` → FAIL (module missing).

- [ ] **Step 4: Implement `scripts/extract-ats-routes.py`.** `pdftotext -bbox-layout` → per page, find the header row (words `Track`, `Dist`, `Upper`, `Minimum`, `Lateral`, `FL`, `Remarks`) and derive column x-ranges from it; skip the page's running header/footer (`AIP`, `ISRAEL`, `CAA`, `AIRAC AMDT`). State machine: designator line (`^[A-Z]{1,2}\d{1,3}$` in the leftmost column) starts a route; `C|●|▲ NAME … DDMMSSN DDDMMSSE` is a point (code = the parenthesised ident if present, else the name); rows between two points form that segment; `Route Remarks:` closes the route; a route carries over a page break until the next designator. Two `FL series` sub-columns: F (forward = printed order) and B (backward); an empty B column plus a "…bound traffic only" remark → `oneWay`. Footnote markers `(n)` resolve against the route's usage notes into `when`. Anything the machine cannot place → report line `SKIP <route> <page>: <text>` and move on. `build()` resolves codes against the graph's `nodes`, puts unknown ones in `extraPoints`, raises `CoordMismatch` past 0.1 NM, and adds `FLAG` report lines for the 0.5 NM / 3° checks. CLI prints the report to stdout.

- [ ] **Step 5: Run unit tests:** same command → PASS.

- [ ] **Step 6: Generate:** `python3 scripts/extract-ats-routes.py` → writes `docs/data/ats-airways.json`; read the report: zero `SKIP` lines expected; every `FLAG` line inspected by eye against the PDF and either fixed in the parser or accepted (note accepted ones in the PR description).

- [ ] **Step 7: Write `tests/ats-airways-data.spec.js`** (Node-only Playwright tests, like `tests/ats-waypoints-data.spec.js`): every segment's `from`/`to` exists in `ats-route-graph.json` nodes or `extraPoints`; no segment with both `forward` and `backward` null; `oneWay` ⇔ `backward === null`; each route's consecutive `points` pairs equal its segments in order; every `distanceNm` within 0.5 NM of great-circle from the coordinates. Run: `npx playwright test tests/ats-airways-data.spec.js` → PASS.

- [ ] **Step 8: Check mode:** `python3 scripts/extract-ats-routes.py --check; echo $?` → `0`. Add the two CI lines.

- [ ] **Step 9: Commit**

```bash
git add docs/byop-enr/ENR-3.1_ATS-routes.pdf docs/byop-enr/README.md scripts/extract-ats-routes.py scripts/test_extract_ats_routes.py docs/data/ats-airways.json tests/ats-airways-data.spec.js .github/workflows/ci.yml
git commit -m "data(ifr): extract AIP ENR 3.1 airways into ats-airways.json"
```

---

### Task 2: Airways layer — load, draw, toggle

**Files:**
- Modify: `docs/app/core.js` (globals near `var showAirspace` ~line 4292: `var showAirways = false; var airways = null;`; tune keys near `airspaceFillAlpha` ~line 1279 and the airspace key list ~line 1370; default `S` strings near `tbShowAirspace` ~line 3604)
- Modify: `docs/app/draw.js` (`loadAirways`, `drawAirways`; call `drawAirways()` right after `drawAirspace()` at ~line 1605)
- Modify: `docs/index.html` (checkbox `#airways-cb` in the same `.tb-group-box` as `#ifr-cb`, ~line 841)
- Modify: `docs/app/ui.js` (toggle block modelled on the airspace one ~line 10624; add `'airways-cb'` to `QUICK_LAYERS` ~line 1685; add `['airways-cb', 'navaid.showAirways', 'defaultShowAirways']` to `NavAid.defaultVisibilityMap` ~line 16118)
- Modify: `docs/app/gdrive.js` (add `'navaid.showAirways'` beside `'navaid.showAirspace'` ~line 392)
- Modify: `docs/i18n/he/strings.js`
- Create: `tests/airways-layer.spec.js`

**Interfaces:**
- Consumes: `docs/data/ats-airways.json` (Task 1 shape); `routeGraphData('ats')` for node coordinates.
- Produces: globals `showAirways: boolean`, `airways: {routes, segments, points} | null` where `points` = merged `{CODE: {lat, lng}}` from graph nodes + `extraPoints`; `loadAirways(): Promise<object>` (memoised like `loadAirspace`, resolves to `{routes: {}, segments: [], points: {}}` on fetch failure and logs a warning — never throws); `drawAirways(): void`.
- Tune keys: `defaultShowAirways` (false), `airwayColor` ('#3a6fd8'), `airwayLineWidthPx` (1.5), `airwayLabelMinZoom` (8), `airwayLimitsMinZoom` (10), `airwayHitPx` (10, used in Task 3).
- Strings: `tbShowAirways` "Airways (IFR)", `tbShowAirwaysTitle` "ATS routes from the AIP (ENR 3.1): each airway segment with its designator, and at closer zoom its lower–upper limits and minimum en-route altitude. Dashed segments are conditional — only by ATC or at published times." Hebrew equivalents.

- [ ] **Step 1: Write failing tests** in `tests/airways-layer.spec.js` (boot `?lang=en&nogist`, as `tests/airspace-layer.spec.js` does):
  - `off by default`: `#airways-cb` not checked, `window.showAirways === false`.
  - `turning it on loads and draws`: check the box → `await loadAirways()`; `airways.segments.length > 30`; `airways.points.NAT` defined; `localStorage['navaid.showAirways'] === '1'`.
  - `J10 label at zoom 9`: spy on `octx.fillText` (wrap it, collect strings), `map.setView([32.1, 35.1], 9); draw()` → collected texts include `'J10'`.
  - `limits at zoom 10`: same at zoom 10 → a text containing `'6000'` and `'FL370'`.
  - `one-way arrow on H11`: expose `window._airwayArrows = []` filled by `drawAirways` with `{route, from, to}` when it draws an arrow → contains `{route: 'H11', from: 'NAT', to: 'DAFNA'}`.
  - `load failure leaves the map working`: `page.route('**/ats-airways.json', r => r.abort())` → toggle on → no page error; `airways.segments.length === 0`; `draw()` runs.
  - `in the Layers popover`: open `#edit-col-layers` → a `.ql-switch[data-for="airways-cb"]` row exists.

- [ ] **Step 2: Run:** `npx playwright test tests/airways-layer.spec.js` (with the docs server on :8000) → FAIL.

- [ ] **Step 3: Implement.** `drawAirways`: return unless `showAirways`; lazy-load like `drawAirspace`; one line per segment in `airwayColor`; `setLineDash([6, 4])` when `forward`/`backward` `when` is not `'H24'` (conditional), solid otherwise; arrowhead at the segment midpoint toward `to` when `oneWay`; from `airwayLabelMinZoom` the designator at the midpoint, from `airwayLimitsMinZoom` a second line `"<lower>–<upper>"` plus `" MEA <mea>"` when `mea` is not null. Labels follow the airspace layer's text styling.

- [ ] **Step 4: Run tests** → PASS; also `npx playwright test tests/i18n-completeness.spec.js tests/airspace-layer.spec.js tests/ats-routes-layer.spec.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/app/core.js docs/app/draw.js docs/index.html docs/app/ui.js docs/app/gdrive.js docs/i18n/he/strings.js tests/airways-layer.spec.js
git commit -m "feat(ifr): Airways map layer from AIP ENR 3.1"
```

---

### Task 3: Tap a segment → inspector

**Files:**
- Modify: `docs/app/draw.js` (`airwaysAtLatLng`, next to `airspaceAtLatLng` ~line 3158)
- Modify: `docs/app/interact.js` (hit lists at ~lines 6035 and 6782; `inspectorSelectionDataReady` ~line 120; selection restore ~line 179; `pointChoiceText` ~line 564; inspector branch beside `state.selected.type === 'airspace'` ~line 4627)
- Modify: `docs/app/core.js` (default `S` strings), `docs/i18n/he/strings.js`
- Create: `tests/airways-inspector.spec.js`

**Interfaces:**
- Consumes: `airways`, `showAirways`, `tune('airwayHitPx')` from Task 2.
- Produces: `airwaysAtLatLng(latlng): number[]` (indices into `airways.segments`, nearest first, only segments within `airwayHitPx` screen pixels; `[]` when the layer is off); selection type `'airway'` with `{type: 'airway', index}`.
- Strings: `airwayTrack` "Track", `airwayDistance` "Distance", `airwayLimits` "Limits", `airwayMea` "Minimum en-route altitude", `airwayMeaNone` "not published", `airwayLateral` "Lateral limits", `airwayFlSeries` "Flight levels", `airwayOdd` "odd", `airwayEven` "even", `airwayOneWay` "One way", `airwayUnit` "Controlling unit", `airwayRemarks` "Remarks", `airwaySource` "Source"; Hebrew equivalents.

- [ ] **Step 1: Write failing tests** in `tests/airways-inspector.spec.js`:
  - `tap on J10 NAT–ADLOD opens it`: layer on, view the segment midpoint at zoom 10, click the map at the projected midpoint → inspector title `J10 NAT–ADLOD`; body contains `138°`, `318°`, `24.2`, `6000`, `FL370`, `odd`, `even`.
  - `H11 says one way`: same on H11 → body contains `One way` and `284°`, not `104°`.
  - `MEA not printed reads "not published"`: pick the first segment with `mea === null` → body contains `not published`; no `0 ft`.
  - `off layer is not tappable`: layer off → `airwaysAtLatLng(midpoint)` returns `[]`.
  - `Hebrew keeps numbers LTR`: `?lang=he`, open J10 segment → limits text contains `⁨` isolates around each number (as `notamModalTitle` does).

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** the hit test (point-to-segment pixel distance on projected endpoints) and the inspector branch: read-only title `<route> <from>–<to>`, rows for each string above, both directions when `backward` is set (track, FL series, `when`), `airwayOneWay` when `oneWay`, `airwayMeaNone` when `mea` is null, unit/frequencies/class, remarks, and `airwaySource` = `airways` file `edition`.

- [ ] **Step 4: Run** `npx playwright test tests/airways-inspector.spec.js tests/airways-layer.spec.js tests/i18n-completeness.spec.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/app/draw.js docs/app/interact.js docs/app/core.js docs/i18n/he/strings.js tests/airways-inspector.spec.js
git commit -m "feat(ifr): tap an airway segment to inspect its limits"
```

---

### Task 4: Ship

- [ ] **Step 1:** Full suite: `npm test` (docs server on :8000) → all pass.
- [ ] **Step 2:** Manual check: ATS base map + Airways on, zoom over Ben-Gurion and Eilat; every drawn airway lies on the chart's printed airway; note any that do not in the PR.
- [ ] **Step 3:** Branch off fresh `dev` (after confirming `dev` contains `main`), push, `gh pr create --base dev`, then merge `origin/dev` into the branch. Finish all commits before opening the PR (dev PRs auto-merge fast).
