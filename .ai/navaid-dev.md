# NavAid — HTML5 CVFR flight-route planner — developer guide

## What this is

A browser flight-route planner. Leaflet slippy map (live chart tiles from
`https://flight-maps.com`, export/download tiles from
`https://navaid-tiles.supino.org`, and NavAid-generated layers from
`https://msupino.github.io/NavigationApp-owned-tiles`) with a canvas overlay that draws the route,
free-text notes, and an
optional VFR-reporting-point reference layer. Plain HTML / CSS / JS, no
build step; pinned Leaflet plugins are listed in `docs/index.html`. The repository holds the
web app (`docs/`) and the store apps built from it (`mobile/`: Android with its Wear OS watch
app, iOS with its Apple Watch app).

- **Live (production):** https://navaid.supino.org/
- **Live (staging):** https://navaid-pr.supino.org/staging/
- **Hosting:** production (`main`) is a **Cloudflare Pages** site (job `deploy-cloudflare` in
  `deploy.yml`, main only; project `vars.CLOUDFLARE_PAGES_PROJECT`, secret
  `CLOUDFLARE_API_TOKEN`, `vars.CLOUDFLARE_ACCOUNT_ID`; see `cloudflare/README.md`).
  **GitHub Pages** publishes the whole artifact at `vars.PREVIEW_ORIGIN`
  (`https://navaid-pr.supino.org`): staging at `/staging/` and the PR previews at `/pr/<n>/`.
  Cloudflare takes main only because the Free plan allows 500 Pages deploys a month, and
  publishing every dev push as well came to ~360.
- **Pull-request previews:** every open same-repository PR is published at
  `<PREVIEW_ORIGIN>/pr/<n>/` (today `https://navaid-pr.supino.org/pr/<n>/`), linked from a bot
  comment and a `View deployment` record. Fork PRs are never published.
  **Trust model — read before opening one:** a preview is unreviewed branch code on the
  preview host — the same origin as staging and the other previews, never the production
  origin. It is given its own `localStorage`/`sessionStorage` namespace
  (`.github/preview/pr-store.js`, taken only from the base branch) and is refused a service
  worker, which keeps an ordinary preview from stepping on staging's data. That is
  **not** a security boundary: a same-origin iframe reaches the real store, which
  `tests/preview-store-isolation.spec.js` demonstrates on purpose. Treat opening a preview as
  running that branch's code against whatever that browser keeps for the preview host
  (staging routes, settings, Drive or BYOK credentials used there).
- **Repo:** https://github.com/msupino/NavigationApp (fork of liorbenhorin/NavigationApp)

## AI Docs

This file is the full developer guide. For fast orientation and task-specific
checklists, also use the rest of the repo-tracked `.ai/` handbook:

- `.ai/README.md` — index and non-negotiables.
- `.ai/agent.md` — compact agent brief.
- `.ai/workflow.md` — branches, issues, pushes, draft PRs, deploys.
- `.ai/architecture.md` — script order, state, rendering, persistence.
- `.ai/data.md` — JSON datasets and sources of truth.
- `.ai/ui-patterns.md` — inspectors, charts, RTL/LTR, satellite, VOR.
- `.ai/testing.md` — local checks, Playwright, deployed e2e behavior.
- `.ai/checklists.md` — pre-commit and change-type checklists.

## Branches

- `main` — production. The web app source.
- `dev` — staging. The same web app, work-in-progress. Each push to
  `dev` rebuilds the staging URL.

`main` is branch-protected — no direct pushes; production changes land via
a `dev` → `main` pull request. **Every change must go through a feature
branch and pull request — even one-line fixes.** Feature branches should
always target `dev` as the PR base branch.
A GitHub issue is optional; when one exists, reference it in the PR body (`Fixes #N`).

**Before creating any new branch, update `dev` from `main`:** fetch `origin`, check out
`dev`, fast-forward it to `origin/dev`, merge `origin/main` into it locally (never push
`dev`), then branch. Commands: `.ai/workflow.md`, "Branching".
Before each production promotion, automation uses the open `dev` → `main`
PR's Update branch operation to bring the previous promotion merge commit
back into `dev`; no separate sync PR is needed. If
`main` contains production-only file changes, stop and use a reviewed
maintenance PR.

**Before any `git commit`:** run `git branch --show-current` (and
`git status` when in doubt). If the branch is not the one the user
clearly intended for this work (or you are unsure), **stop and ask the
user** which branch to use — do not guess; another agent or session may
be using a different branch. If the branch is correct, proceed. Do not
commit on `main`, `dev`, or an unrelated feature branch by mistake.

## Files (`docs/`)

- `index.html` — page, toolbar, Leaflet + the ordered app scripts. Title
  is "NavAid"; `favicon.svg` is a small plane glyph and a Web App Manifest is
  embedded. Mutable analytics scripts are intentionally absent. Assets carry
  `?v=src` query strings; cache-bust is **rewritten automatically by
  `.github/workflows/deploy.yml`** to `?v=<short-sha>` at upload time,
  so the in-source value is a fixed placeholder that must NOT be bumped —
  changing it per pull request only makes every PR conflict with every other
  on that line. CI lint still
  enforces that every `?v=` in the file agrees so authors don't
  accidentally leave one stale.
- `app/` — the app source. Plain scripts load in order and share one global
  scope (no build step, no modules):
  the loader at the end of `index.html` inserts them **in two phases**. The first (ending with
  `app/world-offline.js`, the disclaimer and the phone layout `app/deck.js`) is what the first
  chart needs: `app/core.js` (migration, state, geo helpers, Leaflet, the overlay canvas, the
  English strings), `app/draw.js`, `app/interact.js`, `app/io.js`, `app/gdrive.js`, `app/gps.js`,
  `app/ui.js` and the rest. The second phase loads the features a first view does not need
  (traffic, Follow Me, NOTAM alerts, the tour, the OTA updater...). The loader's list is the
  source of truth for the order (about 55 files).
  Order matters because later files use globals from earlier ones.
  Default English UI strings live in
  `app/core.js` (`window.S`): **sentence case** (first word + proper nouns /
  acronyms such as BYOP, CVFR, JSON); spell *waypoint* in full in prose.
  Hebrew overrides: `i18n/he/strings.js`.
- `app/style.css` — dark UI + `@media print` rules.
- `data/` — shipped JSON datasets used by the app.
- `i18n/` — locale string bundles.
- `assets/` — icons and social preview images.
- `manifest.json`, `sw.js` — PWA manifest + offline app-shell service worker.
- `../mobile/` — the Capacitor store apps. Store builds embed this folder
  (`mobile/scripts/bundle-web.mjs --embed`); the committed config is the remote
  development shell that opens `https://navaid.supino.org`. It keeps its own tooling and
  must not introduce a build step for Pages. See *Native mobile packaging*.
- `data/<prefix>-route-graph.json` — the CVFR, LSA and Helicopters route graphs.
  Each graph owns canonical `nodes`, directional `edges`, and `commMeta`; the
  waypoint, altitude-pair and communication-change UI layers are projections.
  The CVFR point source is the IAA chart waypoint reference table (page 113,
  2025 edition). Airfield ARPs remain in `data/airfields.json`.
- `.gitattributes` — forces images out of LFS so Pages serves them.
- `legacy/map.jpg`, `legacy/build_map.py` — legacy from the pre-Leaflet
  static-chart version. **Unused**, safe to delete.

## Architecture

- **Base map:** Leaflet with six base layers in one `layers` object:
  CVFR / Nav / Low Alt / Heli (live from `https://flight-maps.com`,
  with `exportUrl` entries on `https://navaid-tiles.supino.org` for PNG
  download rendering) / Satellite (Esri) / OSM. The independently generated
  CVFR (AIP) layer loads and exports from
  `https://msupino.github.io/NavigationApp-owned-tiles/CVFR-AIP/` (z8-13, frame = the two
  sheets). Chart tile requests are clipped
  to the published pyramid bounds and failed cells render as transparent tiles,
  so the underlay remains visible at chart edges and during a tile failure.
  Selection persisted at `localStorage['navaid.layer']` and restored
  *before* `L.map()` runs (no CVFR flash on reload).
- **Automatic offline CVFR:** `app/offline-tiles.js` maintains the complete CVFR tile pyramid
  (default z7–13) in Cache Storage `navaid-tiles-v1` on the production app. It first audits exact
  expected URLs, downloads only missing tiles, turns known 404 outside-sheet cells into local
  transparent tiles, and reports an exact percentage / ready state from the cache itself. If a
  route exists, tiles in a one-tile corridor around its legs are downloaded before the remaining
  whole-chart tiles. One
  compact Charts-section button explicitly offers to download missing CVFR tiles and opens the
  progress/detail manager; at 100% it changes to a ready indicator. Navigation, Low Alt, Helicopters, ATS,
  Satellite, and OpenStreetMap are documented there as online-only. Automatic maintenance is on
  by default (`offlineAutoCvfr`) and pauses on Data Saver, slow connections, or an explicitly
  cellular connection when `offlineCvfrUnmeteredOnly` is true. It never auto-runs in local,
  staging, or PR-preview deployments; focused tests invoke its force seam.
- **Route overlay:** a `<canvas id="overlay">` over the map with
  `pointer-events: none`, redrawn on every Leaflet `move` / `zoom` /
  `resize`. `proj(wp)` = `map.latLngToContainerPoint`.
- **IMS weather overlays:** PWX wind/temperature and SIGWX share the union of
  their valid date/time options in `#wx-time`. An enabled overlay that lacks
  the selected option is removed and listed in the centered, non-interactive
  `#weather-unavailable-watermark`; selecting a time it publishes or switching
  it off clears that layer's line. Enabling either overlay never changes the
  selected date/time; a deliberate PWX level change may select a time published
  by that level.
- **State:**
  - `state.waypoints[i]` = `{lat, lng, name, hotspot?}` (name optional).
    A named route waypoint is highlighted as a hotspot by default when its waypoint-kind
    node in `cvfr-route-graph.json` connects to more than two distinct bidirectional route
    neighbours. One-way legs do not make either endpoint a hotspot. A dataset parity test
    prevents the generated defaults drifting from the graph. The route-waypoint inspector
    toggle stores an explicit `hotspot` boolean, so a pilot can enable any waypoint or
    disable a default hotspot. Explicit overrides persist in saved routes, route files,
    and share links. The Route info `Show hotspots` checkbox controls only graph-derived
    defaults without changing explicit waypoint choices: an explicit `hotspot: true` stays
    visible and an explicit `hotspot: false` stays hidden. Its `defaultShowHotspots` tune
    controls the initial value and defaults to on. The selected outbound/return direction also
    suppresses a graph hotspot
    when every matching route occurrence is hidden. Matching uses the canonical waypoint
    name as well as coordinates because imported routes can retain older chart positions.
    The same direction gate hides that point's frequency-change ring and hit target.
    Standalone reference waypoints remain read-only. An ordinary route waypoint whose next
    leg retraces an earlier leg shows the
    effective turning-point state in its inspector. A route waypoint that resolves to an
    airfield does not show the turning-point control.
  - `state.legs[i]` = `{inboundAltitude, outboundAltitude, flightSpeed,
    inLabel, outLabel, hideDrift?, showDrift?}`. `inLabel` / `outLabel` are `{a, p}` offsets
    (along-leg / perpendicular, screen px) so markers can be dragged
    apart from the leg midpoint. `hideDrift: 1` hides that leg even when
    route-wide drift lines are on; `showDrift: 1` shows it when route-wide
    drift lines are off. `hideDrift` wins if both legacy flags are present.
  - `state.notes[i]` holds free-text annotations and connector lines.
    Annotation boxes use `{lat, lng, text, color, shape}` with `shape` set to
    `'rect'`, `'oval'` or `'arrow'`. A connector is
    `{lat, lng, endLat, endLng, text:'', color:'', shape:'line'}`: it is a
    chart annotation, not a route leg, and its endpoints round-trip with the
    existing route document. Arrow notes share `traceArrowBox()` with
    cumulative-time markers; the pointer uses the cumulative arrow's
    height/triangle-length tunables and extends beyond the rectangular text
    body. Existing `rot`, `size`, colour, persistence and print/export drawing
    apply to annotation boxes. Hit-testing excludes the arrowhead's empty
    corners in the note's rotated frame; connector hit-testing follows its
    rendered segment.
    A frequency arrow the pilot placed is `{lat, lng, fa: 1, flen?, rot?}` plus either `fs` (a
    known station's catalog id) or `freqName` and `freq` (custom): the comm-change callout's
    lightning arrow without a waypoint. `lat/lng` is its point; `rot` is clockwise degrees on the
    chart from pointing left, so it turns with the chart. It is stored as a `'rect'` note whose
    `text` is written on saving from the name and frequency shown, so an app version that does not
    know `fa` shows an ordinary note instead of refusing the route.
  - `state.mode` = `'add' | 'note' | 'line' | 'freq' | null` (null = inspect);
    `state.selected` = `{type:'wp'|'leg'|'note', index}` or `null`.
  - Top-level globals: `showReturn`, `showMidLeg`, `showCumTime`,
    `highlightDiff`, `showNavWP`, `navWP`, `showHotspots` (stored under
    `navaid.showHotspots2`, see below), `showWpNames`,
    `wpNameAngle`, `showAirfields`, `showVorStations`, `vorRef`,
    `showReporting`, `showMsa`, `showWind`, `showSigmet`,
    `yellowAlpha`, `wpSize`, `legArrowSize`, `legLineWidth`,
    `driftLineWidth`, `limitLegKites`, `forceSnap`, `magVar`,
    `pageSize`, `pageOrient`, `simUrl`, `simOn`.
- **Interaction (mouse):** Leaflet `mousedown` → hit-test in priority
  order **waypoint > note > leg-label > leg**. On a hit,
  `map.dragging.disable()` and own the drag; otherwise let Leaflet pan.
  `map.on('click')` in `add` mode drops a waypoint (snapped to a nearby
  nav-waypoint within ~18 px — only while Show Nav Waypoints is on, see
  `applyNavSnap`), in `note` mode drops a note.
  In `line` mode, dragging connects the press and release positions; two
  separate taps provide the same interaction without dragging. This creates a
  connector annotation and never changes route legs.
  Double-clicking an existing leg splits it at the clicked map coordinate
  in both inspect mode and edit modes; the two click events are suppressed
  by the leg hit so add/note mode does not also create a free waypoint or
  note.
- **Interaction (touch):** single-finger touchstart / touchmove / touchend
  on `mapEl` mirror the mouse path. Multi-finger or empty-space falls
  through to Leaflet for pan / pinch-zoom. In line mode, a one-finger drag or
  two taps creates a connector annotation.
- **Toolbar:** on phones, tablets and touch screens (`(max-width: 680px), (pointer: coarse)`,
  `app/deck.js`) the app uses the **deck**: a bottom bar (Map, Menu, Plan, Record, Location)
  whose **Menu** opens a sheet that hosts the same `.tb-section` groups (`#toolbar.deck-hosted`
  inside `.deck-sheet`), with 44 px targets. On desktop (`min-width: 681px`, fine pointer) the
  sections render as a fixed top menubar with Windows-like dropdown panels; it offsets the
  map/overlay below the menu strip and closes dropdowns on outside click or Escape.
- **geo():** great-circle distance (NM) + bearing. Magnetic = true +
  `magVar` (signed offset; Israel ≈ −5, equiv. 5°E variation).

## Features

- **Modes:** Add / Note / Connect spots (no mode active = inspect). Connector
  lines are stored with route notes and can be selected, moved as a whole,
  recolored, or deleted from the inspector.
- **Inspector:** `#insp-title` is an `<input>` — for waypoints it's
  the editable name (placeholder `WP N`); for legs it's read-only
  `Leg N`; for notes it's read-only and a textarea + color picker
  below holds the body. There is one shared inspector element; changing the selection
  replaces its contents rather than stacking another inspector. On a fresh English/LTR
  desktop profile its default right-side position reserves the bottom-right map-control
  column, while Hebrew/RTL keeps the inspector on the left. A saved dragged position remains
  authoritative. Opening a multi-point chooser clears the previous selection and
  closes the previous inspector. Choosing an item closes the chooser and opens only that
  item's inspector or NOTAM details. The global
  `keydown` handler bails out when
  the target is an input / textarea / contenteditable so typing
  Backspace doesn't delete.
- **Waypoints:** circle auto-sized to fit name or sequence number
  (`waypointGeom(i)`). Selection bumps the radius +2 and swaps fill
  to gold. The `wpSize` slider scales font + circle. In the overlap chooser,
  a named route point and its coincident matching airfield/navigation reference
  collapse into one route-editable option with the reference kind in its detail
  line. Named points do not receive a route-position suffix there; unnamed
  points retain their generated sequence number.
- **Leg markers (informally "kite"):** aviation pennant — rectangle (altitude / time) +
  heading triangle. Yellow-fill inbound, pink-fill return; draggable
  via the `inLabel` / `outLabel` offsets. **Highlight diff** adds a
  7 px purple halo when a leg's altitude differs from the adjacent
  leg (inbound vs previous leg's inbound, outbound vs next leg's
  outbound).
  - **Offset invariant (`_m: 1`):** user-dragged `inLabel` / `outLabel`
    are stored in *size-independent* units. The on-screen position is
    `mid + nx * p * legZoomScale()` where
    `legZoomScale() = max(0.35, 2^(zoom-12)) * legArrowSize`.
    `_normalizeLegLabel()` in `io.js` migrates legacy raw-pixel offsets
    (no `_m` flag) by dividing by the file's `legArrowSize` and stamping
    `_m: 1`. Migration runs on `restoreRoute()` (localStorage),
    `load()` (file import), and is implicit for share-URL decoded
    routes (which only carry the default).
  - **Default sentinel (`_default: 1`, issue #394 + PR #395
    follow-up):** `_defaultLegLabels()` in `core.js` returns
    `{ a: 0, _default: 1, _m: 1 }` (no `p`). At render time, `drawLegs`
    (and the matching hit-test in `legLabelCenter`) computes the
    perpendicular as
    `legDefaultLabelPerp(legLenPx) = (max(1, legLenPx) / 2) * tan(10°)
    + 23 * legZoomScale() + 8`, placing the kite **body** clear of both
    the leg line and the 10° drift cone. The `23 * legZoomScale()` term
    is the kite's own half-width (it's `46 * legZoomScale()` px wide
    in `drawLegArrow`); without it the kite's *centre* sat at the cone
    edge but its body still overlapped the leg line at low zoom or
    `legArrowSize >= 2` (PR #395 follow-up). Dragging a
    default kite calls `_materialiseDefaultLegLabel()` (interact.js) to
    freeze the current rendered offset into the user-dragged
    `{ a, p, _m: 1 }` shape so subsequent drag deltas behave normally.
    `_normalizeLegLabel` preserves `_default` across reload / import.
    The validator (`validateRoute`) accepts either shape (`a` only when
    `_default: 1`, else `a` + `p`).
  - **Reset buttons:** inspector `↻ Reset marker position` (per leg)
    and toolbar `#tool-reset-all-markers` `↻ Reset all marker positions`
    (all legs, asks in the app with `appConfirm`). Both call `_defaultLegLabels()`.
- **Cumulative-time kites:** `cumLabel` (inbound, anchored at the leg's
  destination waypoint) and `cumLabelRet` (return, anchored at the leg's
  start waypoint) use the same `{a,p,_m:1}` storage as leg labels, but
  dragging is intentionally endpoint-relative: each pointer move recomputes
  the vector from the anchor waypoint to the pointer, so the kite orbits the
  waypoint and can move nearer/farther. The drawn cumulative-time kite rotates
  to point back at its anchor waypoint, so orbiting is visible instead of
  reading as a free-floating label.
- **Mid-leg distance badge:** global toggle (`showMidLeg`).
- **Magnifying glass:** toggle button 🔍 in the **View** section. Shows a
  circular **400 px** loupe (default; `magnifierSize`) of cloned base
  tiles plus the captured route overlay, centred on the cursor.
  Configurable via the magnifier settings panel (slider `magnifierZoom`,
  default 2×, mouse-wheel + slider; close button `#mag-settings-close`).
  The loupe follows the cursor with `pointer-events: none` so
  clicks/drags pass through. Click inside the loupe to **lock** it to a
  fixed map position (border turns green); click again to unlock. ESC
  closes the magnifier entirely.
  - **Adaptive hi-res tiles:** `rebuildMagnifier()` in `io.js` reads the
    active tile layer's `_tiles` cache (works for any URL template,
    including Satellite's `{z}/{y}/{x}`) and fetches sub-tiles at a
    deeper zoom so labels stay readable at wide base zooms. Formula:
    `desiredExp = max(ceil(log2(slider)), MAG_BASELINE_Z - refZ)`
    clamped to `MAG_MAX_EXP = 4` and `maxNativeZoom - refZ`, where
    `refZ` is the tile zoom of the reference cloned tile —
    `_tiles[k].coords.z` — which is usually the current Leaflet
    `map.getZoom()` but can lag during a zoom transition.
    `MAG_BASELINE_Z = 12` (Israeli VFR labels become legible there).
    Cursor-centred fetch window keeps tile-request count flat at
    ~16 per rebuild across all base zooms. Tile failures clean up via
    `tile.onerror = () => tile.remove()`.
  - **Slider invariant:** the CSS scale on `#mag-content` always equals
    the slider value — `sub` (tile zoom step) is an implementation
    detail, not a multiplier on visible magnification. Hi-res tiles
    are downsampled to the slider's scale rather than forcing the
    loupe to render at `max(slider, sub)`.
  - **"Perfecting…" indicator:** a `.mag-loading` pill appears inside
    the loupe while hi-res sub-tiles are in flight and hides once they
    all settle (`_magPendingTiles` counter + `_magBatch` id to discard
    stale callbacks). Never shown at max native zoom (no hi-res
    fetched). String key `magLoading`.
  - **Refresh triggers:** map `move`/`zoom`/`moveend`/`zoomend`/
    `rotate`/`layeradd` all dirty the loupe and queue a single rAF
    rebuild via `scheduleMagRebuild()`. Cursor moves past
    `max(8, magnifierSize / 2 / _magEffS)` client px trigger a
    refetch. Locked loupe keeps its screen position but its content
    still refreshes when the map below changes.
  - **Overlay capture:** before `overlay.toDataURL()` the magnifier
    calls `draw()` so the route, waypoint dots, leg markers, and notes
    are re-rendered against the current map state and stay anchored
    to terrain during pan (not just on `moveend`).
- **Drift lines** (10°), **minute markers** with even-minute numeric
  labels and a white halo.
- **Comm-change frequency callouts:** the "Show/Add Freq Changes" layer no
  longer draws a red ring on published comm-change reporting points -- the red
  circle means *hotspot* now, and two meanings for one mark is one too many.
  `commChangeRings` in the gist (default `false`) puts them back for anyone who
  wants the old reading. When a
  route waypoint sits on one of those points, `seedCommChangeNotes()`
  creates a real draggable note tagged `cc: <ICAO>`, with editable
  `freqName` / `freq` fields. Tagged notes render as chart-style lightning
  arrows: the arrow point stays on the waypoint, the stored note coordinate
  is the movable far tail, and the name/frequency are drawn above/below the
  arrow rather than inside a note box. Selecting the callout opens inspector
  fields for name + frequency. If the active route graph defines a root
  `callSigns` catalog and a node's `callSigns` array, the inspector also
  shows a call-sign dropdown; choosing an option copies its default primary
  frequency into the editable frequency field. Call-sign names use the
  catalog's `he` translation when the app is in Hebrew, falling back to
  `label`. Editing a call-sign frequency stores a local override in
  `navaid.commFreqOverrides` keyed by call-sign id; new and auto-generated
  callouts for that call sign use the override, and the inspector shows the
  catalog template frequency when the active value differs. Optional
  `routeHints` entries on a comm-change point are route-context call-sign
  hints: each entry stores optional adjacent route waypoint names
  (`before`, `after`) and the `callSign` ID to use for that context. Display
  labels and frequencies are derived from the call-sign catalog. Ambiguous or
  unmatched routes fall back to the normal route graph. Shipped route-template
  comm-change notes are used as regression evidence for these hints and keep
  only `cc` / `freqName` / optional `freqAuto`; `routeFromTemplate()` expands
  them into full saved-route notes with a concrete `freq`. `tests/comm-change.spec.js`
  verifies that every template `cc` call sign has a matching `{before, after,
  callSign}` route hint, with frequencies kept in the call-sign catalog instead
  of the hint.
  Defaults are
  route-aware: `commRouteCalloutDefaultsMap()` treats
  each comm-change waypoint's call-sign list as a boundary in an ATC graph,
  then picks the sector after crossing based on route order, neighboring
  comm-change boundaries, and the actual route points before/after each
  boundary. Route-context hints match call-sign labels, nearby airfields when
  one exists, and nearby comm-change boundary points that advertise the same
  call sign, so sectors without airfields still get useful suggestions.
  Example: LLHZ → DEROR → DAROM → LLHA suggests PLUTO_WEST at DEROR,
  then HAIFA at DAROM; the reverse route suggests PLUTO_WEST at DAROM, then
  HERZLIYA at DEROR. Auto-suggested
  notes carry `freqAuto: true` so route direction changes can refresh them;
  an inline Auto checkbox beside the call-sign dropdown stays checked while a callout is
  following that route default, and the call-sign dropdown selects the resolved
  call sign itself. Choosing a named call sign or editing the frequency clears that
  flag and preserves the user's manual choice. Turning the layer on seeds lightning
  arrows only for matching
  waypoints already present in the route, never for unrelated reference
  points. The default callout tail starts east/right of the waypoint via
  `commChangeNoteLngOffset`. Turning the layer off hides red rings, tagged
  callout notes, their hit-testing, and route-waypoint inspector
  comm-change badge/details without deleting the saved callout notes, so
  toggling back on restores the same editable callouts. These fields are saved in the
  existing `navaid.route` note payload (`cc`, `freqName`, `freq`, optional
  `freqAuto`), not in a separate storage key. Deleted callouts are tracked
  in the route's `commChangeSuppressions` (an array of canonical waypoint names, saved and
  validated with the route);
  the auto-seed pass skips suppressed names. "Add frequency change" in the
  waypoint inspector clears the suppression and re-creates the callout for
  known comm-change points; for other named route waypoints it creates a
  manual callout with editable call-sign text and frequency.
  Suppressions are cleared when the waypoint is removed, moves away from
  the comm-change point, the route is cleared, or a new file is loaded.
  The effective turning waypoint cannot carry a frequency-change callout:
  reconciliation removes both automatic and manual callouts there without
  creating a permanent suppression, and the inspector and `Z` shortcut do not
  offer to recreate one while that waypoint remains the turn.
- **Placed frequency arrows (Edit, Frequency arrow; mode `'freq'`; in the map's edit column both
  it and Connect spots open from the line button, `toggleDrawTools`):** one tap puts an arrow with
  its point at the tap, on open chart, a leg or a waypoint alike, selects it and leaves the mode.
  `freqArrowGeom()` returns the same shape as `commCalloutGeom()` (both from `commArrowShape()`),
  so drawing, hit-testing, print and the selection glow are the callout's; it must stay identical
  to it, stroke for stroke (`tests/freq-arrow.spec.js`).
  - **Known or custom is explicit** (`fs` or no `fs`), never worked out by comparing values. A
    known station's name and frequency are looked up on every draw (`freqArrowValues`: frequency
    table change, NOTAM in force, published catalog) and never copied into the arrow; the panel
    shows them read-only with their source. Custom is the pilot's own and nothing changes it. A
    station the catalog does not have falls back to the note's `text` and opens as custom.
  - `draw()` rebuilds the open panel when what it shows has changed (`refreshFreqArrowPanel`), and
    a known arrow loads the catalog itself, as the frequency-change layer may be off.
  - The name is always Hebrew in either app language, drawn with `octx.direction = 'rtl'` (the
    frequency with `'ltr'`), turned to its upright way round -- or, with "Turn names with the
    kites" on and a route loaded, the way nearer the kite figures of the closest leg, as the callouts.
  - **No sliders** (owner's request): dragging the arrow moves it, dragging its tail handle turns
    and stretches it (`setFreqArrowTail`, a `note` drag with `end: 'tail'`). The size is the
    callout's.
  - The length is on the ground (`flen`, degrees of latitude), so it grows with the chart like the
    callout's; a new arrow gets a new callout's length, at least `freqArrowMinLengthPx` and at most
    80% of the map's shorter side, its tail toward the roomier side (`freqArrowNewTail`).
  - The frequency-change layer switch does not hide these arrows. Like other free notes they
    travel in saved routes and JSON files, not in share links; Share says so.
- **Chart symbols:** follow the CAAI CVFR chart's own legend (the מקרא on the chart's east
  edge), which is also ICAO Annex 4 App. 2 for reporting points. Each has one painter in
  draw.js used by the map, the PNG export and the legend:
  - `drawAirfieldSymbol(ctx, s, r, af, angles?)` -- civil: each runway (`runwayBearingsDeg` from
    `airfields.json` `runways`, magnetic → true via `fromMagnetic`, projected by
    `runwayScreenAngles` so it holds on a rotated chart) as a **blue outline**, fixed size (no
    lengths in the data), with the **ARP ⊕**; no runway data → ⊕ alone; `type: "military"`
    (the eight air force bases in `airfields.json`) → **◎**. The label sits past the runways.
  - `drawReportingPointSymbol(ctx, x, y, r, compulsory, fill?)` -- **▲ filled = compulsory**
    (`report: 'mandatory'`), **△ open = on request** (and unclassified). Size
    `reportingPointRadiusPx`.
  - `drawVorSymbol(..., type)` -- `vorKind`: VOR = hexagon + dot, VOR/DME = hexagon in a square,
    DME only (LOT) = square + dot.
  Do not reintroduce the old blue airfield triangle (a triangle means a reporting point).
- **In-flight map buttons** (bottom right: voice, orientation, follow, follow me, edit lock):
  round dark-glass buttons with white line icons from one set, `MAP_ICONS` + `setMapIcon(btn,
  name)` in ui.js (currentColor strokes; the button records `data-icon`, which tests assert).
  State is the button's ground: blue `--navaid-mapbtn-on` (voice on, heading-up, following),
  green `--navaid-mapbtn-live` (sharing; `.follow-me-pending` ring while connecting), amber
  `--navaid-mapbtn-warn` (edit lock on, chart hand-rotated). No emoji or text glyphs --
  they render differently on every phone. `MAP_ICONS` must be declared above the first
  control that calls `setMapIcon` at load (a TDZ error there aborts ui.js).
- **Map legend:** a Leaflet control (bottom-left, floating over the map) with
  airfield, military airfield, compulsory and on-request reporting point, hotspot and VOR
  station rows. Every symbol swatch is a `<canvas>` painted by the **map's own painter**
  (`paintLegendVor` / `paintLegendPoints` in ui.js calling `drawVorSymbol`,
  `drawAirfieldSymbol`, `drawReportingPointSymbol`), repainted on a tune/gist change; never
  hand-draw a legend swatch in CSS. In dark mode each swatch sits on a light chip
  (`body.theme-dark .map-legend canvas.legend-symbol`) so black chart symbols stay visible.
  The markup lives in `index.html` so `applyI18n()` fills its text at boot;
  `ui.js` reparents the element into the control at startup. Not drawn by
  `draw()` or `exportPNG()`, so PNG exports stay chart-only. On phones, its
  dragged position is re-clamped after toolbar layout or viewport changes.
  When the expanded toolbar leaves no full-width gap, the legend narrows and
  wraps its labels so it remains visible beside the toolbar.
- **Boot screen:** inline markup and styles in `index.html` show the NavAid mark,
  a rotating aircraft, and a visible localized `Loading…` / `טוען…` status before
  external styles or application scripts finish loading. The language bootstrap
  sets `html[lang]` first, so CSS exposes only the selected language. Reduced-motion
  users keep the static mark and message without the orbit animation.
- **Hidden developer tuning panel:** open with `?tune=1`
  (`?lang=en&tune=1`, `/pr/NNN/?lang=en&tune=1`, etc.);
  `?tune=0` / `false` / `no` explicitly disables it. The registry
  lives in `NavAid.tuningDefaults` / `NavAid.tuningGroups` (`core.js`),
  values are read through `tune(key)` in drawing / hit-testing code, and
  `createTuningPanel()` (`ui.js`) renders controls into `#tuning-panel`.
  CSS-backed chrome values use `applyTuningCssVars()` (`ui.js`) to mirror
  Tune values into `:root` variables; the "Chrome layout" group owns the
  Zulu clock styling and the default inspector top / viewport gap.
  Canvas/map drawing colours live in the feature group that owns the
  shape (for example kite fills with "Leg kites", page scrim with "Page
  frame", and profile colours with "Vertical profile"), with shared
  draw palette values in "Global palette".
  Each slider group has a ↻ reset button that restores the HTML default
  via the slider's own input handler. Preview values are page-local
  only: no `localStorage` / `sessionStorage` writes, and reload restores
  source defaults. Any new visual, layout, label-position, dash-pattern,
  font-size, marker-size, page-frame, or hit-test constant should be
  added to `tuningDefaults` and a group so it is available in Tune;
  keep only non-preview domain invariants (for example Earth radius,
  storage keys, URLs) as hard-coded constants. Cover panel behavior in
  `tests/tuning-panel.spec.js`. A label must name the unit its key names
  (`...Px` → "(px)", `...Sec` → "(s)"; `tests/tuning-labels.spec.js`).
- **Tuning gist, in layers:** built-in `tuningDefaults` < the bundled snapshot
  `docs/data/gist-snapshot.js` (`window.__navaidGistSnapshot`, applied by
  `applyBundledGist`) < this device's cached gist (`navaid.gistCache`) < the live gist
  (`NavAid.configUrl`). The snapshot lets an app that has never been online (a fresh APK)
  start with the gist's settings. It is generated by `scripts/write-gist-snapshot.mjs`
  (`cleanConfig`) -- do not hand-edit it. `?nogist` runs on built-in defaults only (snapshot
  included); tests run with `window.__navaidNoGistSnapshot` unless they opt in with
  `useGistSnapshot`. Keys the build no longer knows are ignored, so **renaming** a tunable is
  how to give it a new default the gist cannot override; remove retired keys from the gist
  afterwards.
- **Opacity (Display):** `tintFill(hex, a)` builds `rgba(r,g,b, a)` where `a`
  defaults to `yellowAlpha` — the **Label opacity** slider for waypoint label
  backgrounds (`navaid.yellowAlpha`, default 0.5). Kite fills **and note
  backgrounds** pass `tune('kiteNoteAlpha')` instead — there is no Display
  slider for it; it is gist-only (default 0.5), adjustable in the hidden
  `?tune` panel under Global palette.
- **Magnetic variation:** hardcoded at `magVar = -5` in `core.js`
  (5°E variation for Israel). The user-facing Mag-var input was
  removed; the `navaid.magVar` localStorage key is no longer written
  or read.
- **Satellite inspector preview:** the small inspector snippet is static
  Esri imagery; expanding it opens a live Leaflet modal with zoom, layer
  picker, reset-to-centre, and rotation sync. Chart layers remain selectable
  there, but switching to CVFR / Navigation / Low Alt / Helicopters clamps the
  modal to a readable chart zoom near each layer's native tile level instead
  of overscaling into blur.
- **Altitude propagation:** editing a leg's altitude updates the
  adjacent legs that currently share the old value, stopping at the
  first different leg. Inbound walks forward, outbound walks backward.
- **Altitude pairs modal:** pair labels focus the corresponding chart leg.
  By default the modal closes after focus; the 📌 toggle beside the close
  button keeps the resizable table open while focusing additional legs,
  and keeps the blinking red leg highlight visible until another pair is
  focused or the modal is closed. The pair search is token-based, so
  endpoint names match in either order; an exact two-endpoint search
  auto-focuses the chart leg without clicking the result. The modal can
  be resized down to a compact few-row view for filtered results.
- **Route templates never carry altitudes.** `route-templates.json`
  entries define only waypoints (no speed: the chooser starts at the pilot's
  Settings Default speed); leg altitudes are
  resolved from the active `<prefix>-route-graph.json` edges.
  Do not add `inboundAltitude` / `outboundAltitude` to a template — they
  must come from the route graph so a route stays consistent with
  the chart. Templates are listed alphabetically by name.
- **Reverse:** flips waypoint order, swaps each leg's
  inbound/outbound altitude, swap+negates `inLabel` / `outLabel`.
- **Waypoint-name rotation:** the `⟳` button by "Show waypoint names"
  cycles `wpNameAngle` 0/90/180/270; all names draw at that angle.
- **Plan table:** `📋 Plan` opens a modal with a per-leg flight plan
  (`#`, From, To, Hdg, Dist, Speed, Alt, Time) plus totals; the per-leg
  distance column is hidden by default and can be re-enabled from Columns.
  From/To
  names and Speed/Alt are editable inputs; the rest is `textContent`
  only — user names / notes can't inject HTML. The Print button switches to
  a print stylesheet that hides modal chrome and controls, then prints the
  plan as plain white-page tables rather than a modal screenshot. The CSV
  button beside Print downloads the currently displayed forward/return plan
  tables as UTF-8 BOM-prefixed `flight-plan-*.csv`, excluding modal controls
  and delete buttons. The Nav log button opens a print-ready kneeboard
  document; its comm-change radio-frequency list is sorted by route waypoint
  order, not by note insertion order.
- **Filed-plan attribution:** the ICAO filing email ends with a localized
  `Created using NavAid` footer with `https://navaid.supino.org` and
  `navaid@supino.org`, after (never inside) the machine-readable `(FPL-...)`
  block. The printable cross-country authority form carries the same localized
  attribution below its official revision footer.
- **Vertical profile / TOC (there is no TOD):** `routeProfile()` in `core.js`
  draws per-leg altitude ramps in the flight-plan modal and emits map markers
  while the plan is open. The only ramp is the departure climb — that is where
  the aircraft demonstrably leaves a known elevation. Departure TOC uses the
  aircraft/profile climb performance (speed plus ft/min vertical speed), capped
  to the available leg distance, and is emitted only when the departure resolves
  to an airfield elevation. **No TOD:** no descent is invented onto the
  destination field, and a leg starting anywhere other than an airfield is drawn
  level at its own altitude with no synthesized mid-route ramp. `routeProfile()`
  returns `tocs` and no `tods`, which `tests/vertical-profile.spec.js` pins. The
  V/S input persists at `navaid.profileVS` and moves the climb ramp and its TOC
  marker.
- **Show Nav Waypoints** (default **on**): the active
  `<prefix>-route-graph.json` is fetched once at boot; CVFR currently has
  172 layer-member rows. The runtime renders the 170 active members as
  white-fill / black-stroke 3.5 px dots; the 5-letter ID label appears at zoom ≥ 10. Captured in PNG
  export. Source: IAA CVFR chart page 113 (2025 edition) — see the
  Notes / pending section.
- **Charts / frequency modals:** `📡 Freq table` opens
  `showFreqTableModal()` (`io.js`) with the comm-change call-sign
  frequencies referenced by `commChangeMap[*].callSigns` (not unused
  catalog rows). The search box filters by call sign, code, Hebrew
  label, and visible frequency values. Edits are local
  `navaid.commFreqOverrides` values and the row / all restore controls
  revert those entries back to the shipped template frequencies. `🗺️ Charts` opens
  `showChartsModal()`, which lists every airfield in
  `airfields.json` that carries a non-empty `plates[]` as a
  collapsible section (header `ICAO — English name`, plate chips
  grouped by `plateCategory()`). `🧭 Alt pairs` opens an editing table
  projected from the active route graph. Each direction, row, and full-page
  reset restores values from the loaded graph.
  **Airfields are listed alphabetically by ICAO** — `renderList()` sorts `withPlates` via
  `a.name.localeCompare(b.name)` before rendering, so JSON row order
  never leaks into the UI. Keep that sort when touching the list.
- **A3 / A4 page frame:** `pageFrameRect()` returns the rectangle in
  screen px sized so its contents are 1:250 000. Clicking the same
  size button again clears it. Orientation chosen via the
  `chooseOrientation()` modal. The toolbar Fit button and `F` fit the active
  page frame when one is selected; without a frame they fit the route.
  The frame stays centred on the viewport by default, so dragging its border
  pans the map underneath it. The gist boolean `pageFrameLocked` defaults to
  `true`; setting it to `false` restores the legacy movable-frame drag grip.
  The gist numbers `a3FitZoomOffset` and `a4FitZoomOffset` default to `0`, so
  an unset gist preserves the calculated page zoom. Negative values zoom out;
  A4×2 uses `a3FitZoomOffset` because its assembled frame is A3-sized.
  `Fit page to route` likewise pans map content into the locked frame, while
  `refreshPrintFit()` checks whether that action can help without moving the map.
  Print keeps both fit actions visible. `Fit page to route` is disabled/dimmed
  unless a supported page/orientation can contain all print ink. Locked mode
  centres the map on that ink; legacy unlocked mode centres the paper.
  Opening a waypoint or leg inspector while Print is open raises the shared
  inspector above the Print panel; closing the inspector reveals Print again.
  On desktop, the floating Print panel starts opposite the inspector: left in
  English/LTR and right in Hebrew/RTL. Both panels remain draggable, but
  collision avoidance prevents either one from covering the other. Opening an
  inspector moves an overlapping Print panel to the nearest free position. The
  gist number `floatingPanelGapPx` controls their separation and defaults to 12.
  Print is single-instance: activating it again focuses the existing panel
  instead of creating duplicate controls with stale plan or VOR labels.
- **Unnamed closed-loop labels:** repeating an earlier unnamed route waypoint
  reuses its sequence label. A route closed on its first point is displayed as
  `WP 1 → … → WP 1` on the map, in inspectors, and in the flight plan; the
  repeated visit does not acquire a new sequence identity or consume the next
  number. For example, a new point after `WP 1 → WP 2 → WP 3 → WP 1` is
  `WP 4`, not `WP 5`. A route can make one ordinary turn by flying
  `WP 1 → WP 2 → WP 3 → WP 4 → WP 3`; the final press appends the return leg.
  Pointer jitter below `originResnapArmPx` while in Add mode remains a
  visit/tap and cannot invoke the adjacent-point drag-delete gesture. An
  intentional drag beyond that threshold can still delete a point by dropping
  it on its neighbour.
- **Keyboard shortcuts cheat-sheet (issue #420):** modal listing every
  global shortcut, openable via the toolbar "Shortcuts" link (in
  `#footer-links`) or the `?` (Shift-`/`) key. Built by
  `showShortcutsHelp()` / `closeShortcutsHelp()` in `io.js` from the
  `SHORTCUTS_HELP_ROWS` array; each row's `descKey` resolves through
  `S.shortcut*` so Hebrew and English render idiomatically. Modal has
  `role="dialog"`, `aria-modal="true"`, `aria-labelledby` on the title,
  Tab/Shift-Tab focus trap, and closes via Esc / backdrop / ✕ button.
  `?` is suppressed inside inputs / textareas / contenteditable so users
  can still type a literal question mark in waypoint names or notes.
  Letter shortcuts are English-key shortcuts in every locale: the
  cheat-sheet keeps `A`, `N`, `C`, etc. as key labels, and the handlers
  match physical `KeyboardEvent.code` values so the same English keys work
  while the OS keyboard layout is Hebrew.
  Current global shortcuts surfaced:
  - **Navigation:** `F` — fit the selected A3/A4/A4×2 page frame to the view, or fit
    the route when no page is selected; `+`/`=` / numpad `+` — zoom
    map in (loupe zoom in when magnifier is on); `−`/`-` / numpad `−` —
    zoom map out (loupe zoom out when magnifier is on); `M` — toggle
    magnifying glass (skipped while any modal backdrop is open).
  - **Search:** `Ctrl/Cmd-F` — open search
  - **Editing:** `A` — toggle add-waypoint mode; `N` — toggle add-note
    mode; `C` — clear the map; `R` — reverse route direction;
    `B` — toggle show return path / both directions (the `ret-cb`
    checkbox); `Ctrl/Cmd-Z` — undo the last committed edit/move/delete; `Esc` —
    close modal / deselect / close magnifier; `D`/`Delete`/`Backspace` —
    delete selected waypoint or note (A/N/C skipped while any modal
    backdrop is open)
  - **Help:** `?` — open the cheat-sheet
  When you add a new global keyboard shortcut, append a row to
  `SHORTCUTS_HELP_ROWS` (and matching `shortcutXxx` keys in `app/core.js` +
  `i18n/he/strings.js`) so the cheat-sheet stays in sync.
- **Save PNG (`exportPNG`):** renders the framed region (or current
  view if no frame) at native tile zoom into an off-screen canvas.
  Tiles are fetched directly from each active layer URL. Then re-runs
  the canvas draws scaled into the export canvas and triggers a `.png` download
  named `navigation-A4.png` / `navigation-CVFR.png` etc.
  An "Include cumulative time" checkbox in the export modal (default on)
  includes the cumulative-time kite layer in the exported PNG; disabling
  it still renders leg markers but hides cumulative kites. Drift lines have
  no separate print override: export uses the route's current global and
  per-leg drift visibility. The outbound / return selector filters route-bound map
  visuals: track lines, waypoints, kites, drift, time and distance marks, wind and
  profile marks, and anchored notes. It also filters route totals, flight-plan rows
  and profile, the placed plan card, print ink bounds, and Route Fit. Global chart
  overlays and free map notes stay visible.
  A placed card starts in the visible part of an oversized, zoomed-in page frame. In
  the printed plan card, airfield procedure legs that omit leg time also omit direction
  (airfield to first reporting point and last reporting point to airfield).
  When the placed card uses a reference VOR, PNG/print rendering always includes the
  VOR station ident and frequency. Export ignores the normal on-screen VOR label zoom
  threshold for that forced VOR layer; ordinary map rendering still respects it.
- **X-Plane exports:** `FMS — X-Plane flight plan` writes the complete stored
  route in X-Plane's v11/1100 `.fms` format. X-Plane loads it as a route to fly.
  Recognized airfields use airport rows; other NavAid points use their exact
  coordinates. `FDR — X-Plane replay` remains a sampled recorded-flight file
  that X-Plane loads through **Load Flight**. Exact return reversals preserve the
  turning waypoint instead of collapsing the replay path before it.
- **GPS track recorder:** the `📍 Record GPS track` toggle in the View/Set
  toolbar section records the flown path from the device GPS (live own-ship
  dot + breadcrumb trail on the map). On Stop it auto-saves a timestamped
  `kind:'gps'` saved-route entry containing simplified waypoints plus the raw
  `track[]` breadcrumb, carried by the existing Drive sync. Requires HTTPS.
  The footer live readout shows magnetic heading, altitude, and speed for GPS
  recording, plain live location, and the simulator. It remains visible in the
  compact desktop/full-screen toolbar while one of those sources is active;
  when desktop live mode stops it hides again. Mobile keeps its existing text
  footer behavior. In dark mode, an active Record or Show location footer button
  uses a filled blue state with a light outline; `aria-pressed` remains the source
  of truth for both the visual state and assistive technology. At phone widths,
  the footer reserves a 44 px simulator-button
  column. It truncates the two GPS labels when Android large-text scaling needs
  the room, which keeps the simulator entry point visible and tappable. The footer
  plane button opens the Simulator panel. Its title
  is a drag handle; pointer dragging clamps the panel to the viewport so its
  close button and controls remain reachable.
  The simulator field accepts an HTTP or HTTPS bridge URL. On desktop,
  `http://localhost:2020` means a bridge running on that same computer. In an
  iPad browser, `localhost` means the iPad itself. An HTTPS NavAid page cannot
  poll an HTTP bridge on the simulator PC, so that case requires an HTTPS bridge
  or secure tunnel. An HTTP copy of NavAid opened from the Mac's LAN address may
  poll the bridge at the Mac's HTTP LAN address when the bridge allows CORS, but
  that insecure NavAid page loses GPS, service-worker/offline-PWA, and related
  secure-context features. The native shell still loads the HTTPS site, but it
  sends HTTP simulator polls through Capacitor's native HTTP client. Its iOS
  plist grants local-network access without disabling App Transport Security
  globally. The plist's `WKAppBoundDomains` entry and Capacitor's
  `ios.limitsNavigationsToAppBoundDomains: true` setting must remain paired;
  otherwise WebKit rejects the native bridge on the live remote page. In the
  native iOS or Android app, `localhost` means the phone or tablet itself; use
  the simulator computer's LAN address. Both native apps route HTTP simulator
  polling through CapacitorHttp; Android's manifest explicitly permits that
  cleartext transport. The panel detects invalid combinations
  before polling and shows platform-specific guidance.
  The **Speak alerts** toggle sits directly below **Default speed** in View/Set.
  TOP and the preceding approach call are edge-triggered by the waypoint capture
  circle: repeated fixes and cone changes while the aircraft remains inside one
  circle emit only one of each alert. Leaving the 0.3 NM circle re-arms them for
  a legitimate later return to that waypoint.
  Off-course alerts report the actual zero-padded magnetic heading to fly.
  Before the leg midpoint, they give an intercept heading. After the midpoint,
  they give a heading direct to the next waypoint. They never leave a relative
  correction for the pilot to apply.
  Recording **or** showing Location takes a **screen wake lock** while it runs
  (`gpsAcquireWakeLock()` / `gpsWakeLockWanted()` in `gps.js`), releases it only
  when neither is running, and re-acquires it when the page becomes
  visible again — browsers drop the sentinel while the tab is hidden, so a
  backgrounded browser tab can still leave gaps. The native iOS wrapper also
  disables its idle timer whenever NavAid is active. This native fallback keeps
  older iPads awake without the web API and restores Auto-Lock in the background.

## Persistence (`localStorage` + `sessionStorage`, all keyed `navaid.*`)

The enforceable inventory is `GDRIVE_SETTINGS_KEYS` plus the reasoned
`NOT_A_SYNCED_SETTING` registry in `tests/settings-sync-allowlist.spec.js`.
That test scans every app literal so a new key cannot silently escape the
sync/device-local decision. The list below documents the main keys and dynamic
families; when code and prose disagree, update both rather than treating prose
as a machine-readable registry.

`localStorage` (persisted across reloads):

- `navaid.route` — `{waypoints, legs, notes}` (debounced; route geometry
  only — the viewport is saved separately under `navaid.view`).
- `navaid.view` — `{lat, lng, zoom, bearing?}` of the map viewport at
  rest, written 300 ms-debounced on `moveend` / `zoomend` / `rotate`
  (issue #413). On boot the saved view wins over the historical
  fit-to-route auto-frame; the auto-fit only runs when no valid saved
  view exists (first-time users, cleared storage). Sanity-rejected if
  coords fall outside the Israel bbox (lat ∉ [28, 34] or lng ∉ [33, 36])
  or zoom outside `[map.options.minZoom, map.options.maxZoom]`.
  `bearing` is also written to legacy `navaid.bearing` for back-compat,
  but `navaid.view.bearing` wins on restore when present. Manual re-fit:
  the `⌖ Fit to screen` toolbar button (Build or Print section) or the `F`
  keyboard shortcut (when not focused in an input). With an A3, A4, or A4×2 frame
  selected, those controls fit the frame instead of the route.
- `navaid.layer` — selected base layer name.
- `navaid.navDataPrefix` — which chart the *navigation data* comes from,
  independently of the base layer's visuals: `''`/absent = **follow chart**
  (the default), or an explicit `'cvfr'` / `'lsa'` / `'heli'`. One value drives
  `layerDataPrefix()`, so it swaps nav waypoints, comm changes and leg altitudes
  together — they belong to one chart, and mixing them (heli waypoints against
  CVFR altitudes) would quietly produce a wrong plan. Changing it takes the same
  path as a base-layer switch, so a route pinned to another chart is not
  rewritten. Synced by Drive (`GDRIVE_SETTINGS_KEYS`), alongside
  `navaid.layer`. Note that these are two independent settings: the base chart
  decides what you see, this decides what the plan is computed from.
- `navaid.lang` — `'en'` / `'he'`; bootstrap script in `index.html`
  reads this before the app loads.
- `navaid.sec.<sectionId>` — `'0'` / `'1'` per accordion section
  (`build`, `view`, `display`, `charts`, `export`, `print`, `sim`, etc.).
- `navaid.inspPos.<lang>`, `navaid.clockPos.<lang>`,
  `navaid.legendPos.<lang>`, `navaid.searchPos.<lang>`,
  `navaid.tunePanelPos.<lang>`, and `navaid.fpPos.<lang>` —
  language-specific dragged panel/widget positions. On first read,
  `navLangPosRead()` adopts a legacy bare position key into the active
  language's key and leaves the bare key available for the other language.
  Position keys and other panel geometry are device-local.
- `navaid.clockPosReset` — `'1'` once this device has dropped its old dragged
  Zulu clock spot (the clock is fixed by default; gist `zuluClockMovable`).
  Device-local.
- `navaid.inspSize` — device-local desktop inspector width and height. The full
  panel is clamped to the viewport on opening and window resize. Phone layout
  ignores these dimensions without overwriting the saved desktop preference.
- `navaid.inspZoom` — device-local inspector reading zoom, bounded by the
  `inspZoomSmallest` and `inspZoomLargest` tunables.
- `navaid.bearing` — map bearing in degrees (rotated-map support).
- `navaid.theme` — `'dark'` / `'light'` for toolbar and panel chrome.
- `navaid.tabletLayout` — optional device-local tablet menu choice: `'desktop'` or
  `'mobile'`; absent means follow the gist's `featureTabletDesktop` default.
- `navaid.yellowAlpha` — Label-opacity slider value (waypoint labels).
  (Kite/note opacity is not persisted here — it's the gist tune key `kiteNoteAlpha`.)
- `navaid.mapOpacity.v2` — base-map opacity slider value.
- `navaid.wpSize` — Text-size slider value.
- `navaid.legArrowSize` — leg-arrow size slider value.
- `navaid.legLineWidth3` — route-line width scale (default 0.5, range 0.1–0.9).
  It was versioned as the allowed range changed. `adoptRangedNumber()` adopts a
  legacy value inside the current range; only an out-of-range value uses the default.
- `navaid.driftLineWidth2` — drift-line width scale (default 1, range 0.2–1.8).
  It was versioned when the range narrowed; valid legacy values are adopted.
- `navaid.wpLineWidth`, `navaid.rpLineWidth` — outline width scales of the route's waypoint circles
  and of the identification-point ovals (default 1; range 0.5–3 and 0.5–4, as a thicker circle
  covers part of the name in it), over `waypointStrokeWidthPx` and `noteStrokeWidthPx`. Read them through `waypointStrokePx()` / `reportStrokePx()` (draw.js).
- `navaid.showReturn` — `'0'` / `'1'` for the return-leg overlay.
- `navaid.showMidLeg` — `'0'` / `'1'` for the mid-leg distance badge.
- `navaid.showCumTime` — `'0'` / `'1'` for cumulative-time kites.
- `navaid.limitLegKites` — `'0'` / `'1'` for clamping dragged
  leg-marker kites between the two waypoints of their leg (default on).
- `navaid.showDrift` — `'0'` / `'1'` for drift lines.
- `navaid.highlightDiff` — `'0'` / `'1'` for altitude-diff halos.
- `navaid.showNavWP` — `'0'` / `'1'` for the nav-waypoints overlay.
- `navaid.showAirfields` — `'0'` / `'1'` for the airfield overlay.
- Airfield inspectors and airfield NOTAM count badges both open the regular
  NOTAM sheet with that ICAO preselected in its existing filter. The sheet keeps
  its default-off **Include not yet active** checkbox and access to the full
  feed, including when the selected airfield currently has no active entry. The
  choice is transient and adds no `localStorage` key.
- The airfield inspector's **Airfield layer** row offers only the plate layers that field
  publishes (circuit, training, CVFR, helicopter, comm-failure, aerodrome chart, and each
  placeable instrument sheet) as one choice, since plate layers are one at a time. It drives
  the same hidden `*-cb` switches as the toolbar picker and points the "Show plates for"
  filter at that field, so it adds no `localStorage` key of its own.
- The airfield inspector groups NOTAMs, Airport charts and Airfield layer under one divider
  (`.airfield-refs`), each a label with its control at the end; the charts entry is a link
  like the NOTAM one (`.insp-notam-link.insp-charts-btn`), not a separate button design.
- The NOTAM sheet orders its current result for flight planning: notices whose
  explicit map geometry intersects the planned route first, then departure and
  destination airfield notices, FIR-wide (`LLLL`) notices, and other airfields.
  Within each group, the next relevant start or end time comes first. Search,
  ICAO filtering, chart filtering, and the active/all choice do not change. A
  selector in every NOTAM sheet can instead order the current result by natural
  NOTAM number, start time, or end time; relevance is the default.
  A single-airfield sheet title and each aerodrome filter option show the ICAO
  code plus the localized name from `airfields.json` (for example,
  `LLRS — Rishon LeZion` / `LLRS — ראשון לציון`). Unknown codes remain
  ICAO-only, while `LLLL` keeps its FIR-wide label. Airfield names are also
  included in the sheet's text search.
- `navaid.notamModalSize` — device-local `{w,h}` dimensions for the resizable
  NOTAM sheet. The sheet gets explicit dimensions when opened, so its future
  toggle and filters change only the internally scrolling list. A saved size is
  restored on reopen and clamped to the current viewport; it is deliberately
  excluded from Drive settings sync as screen-local window geometry.
- `navaid.showReporting` — `'0'` / `'1'` for the compulsory-report badge: a small filled ▲
  beside each compulsory point that is otherwise hidden (a route waypoint on it, or the nav-WP
  layer off).
- `navaid.showMsa` — `'0'` / `'1'` for the leg-inspector MSA row.
- `navaid.showAirspace` — `'0'` / `'1'` for the AIP airspace layer (prohibited,
  restricted, TMA sectors and CTRs; Extra layers). Ships off, and the gist's
  `defaultShowAirspace` reconciles a device that has never chosen.
- `navaid.showTraffic` — `'0'` / `'1'` for live ADS-B traffic. The switch exists
  everywhere but only works in the APK (the feeds refuse browser requests), and
  `featureLiveTraffic` in the gist decides whether the control is offered at all.
  The selected aircraft inspector refreshes on each receiver/feed report while it
  is open; when that aircraft drops out of the current traffic picture, the selection
  and inspector are cleared. Its **Follow aircraft** inspector button temporarily
  centers the map on that aircraft as reports arrive. Closing the inspector, turning
  traffic off, or choosing **Stop following** clears this transient target; it does not
  change `navaid.gpsFollow`.
- **Frequencies a NOTAM states:** `airfieldFreqChanges(icao)` (draw.js) reads a
  new tower or clearance frequency out of the live NOTAM feed, but only from a
  narrow grammar -- each pattern must name its service AND its frequency in one
  match (`NEW FREQ INSTL FOR CLEARANCE ... 127.800MHZ`, `TWR FREQ ... CHG TO
  125.600MHZ`, `CLEARANCE (CPT) FREQ CHG TO 118.550MHZ`). Anything else yields
  nothing and keeps the older pointer badge, which names the NOTAM and opens it.
  A match is applied at the **call sign's template** (`commCallSignTemplateFreq`),
  not at one panel, so the waypoint inspector, the Freq column, the map callouts
  and the airfield row all follow one definition; `commCallSignPublishedFreq`
  keeps the catalog's own answer for the row titles. The row is the field's own
  editable row, ringed red (`.freq-notam-changed`), and reset returns to the
  NOTAM frequency rather than the superseded one. Nothing is stored: the value is
  computed per render, so it leaves when the NOTAM leaves the feed. It can also
  CREATE a row the dataset has none for -- Haifa publishes no clearance at all.
  `featureNotamFreqRows` in the gist (default `true`) withdraws the applied
  frequencies; the pointer badge is unaffected either way.
- `navaid.showIfr` — `'0'` / `'1'` for the instrument-chart layer;
  `navaid.ifrSheet` remembers the one selected `"<ICAO>|<png>"` sheet, and
  `navaid.ifrOpacity` remembers its independent opacity. All three are included
  in settings sync.
- `navaid.baseLayer` — which chart is drawn *under* a plate overlay, chosen in
  View/Set beside the layer picker; `defaultBaseLayer` seeds it.
- `navaid.showWind` — `'0'` / `'1'` for wind inputs, arrows, and readout.
- `navaid.windField`, `navaid.windFieldAlt`, `navaid.windFieldOpacity`, and
  `navaid.wxTime` — wind-field visibility and device-local forecast scrub state. The
  leaflet-velocity canvas is a direct child of the map container, not `mapPane`: its vectors
  are already calculated in screen coordinates, and keeping the animated canvas outside the
  transformed tile panes prevents pan/rotation offsets and blank composited tile columns.
- `navaid.showSigmet` — `'0'` / `'1'` for the SIGMET overlay.
- `navaid.showVorStations` — `'0'` / `'1'` for VOR/DME station markers.
- `navaid.showVor` — legacy VOR marker key, migrated once to
  `navaid.showVorStations` and removed.
- `navaid.vorRef` — selected global reference VOR ident for radial/DME
  readouts.
- `navaid.forceSnap` — `'0'` / `'1'` for forcing new waypoint clicks to
  snap to the nearest reference point.
- `navaid.showFreqChanges` — `'0'` / `'1'` for the Show/Add Freq Changes
  overlay and callouts (default on). Replaces the legacy
  `navaid.showCommChange` key, which is intentionally ignored so older
  stored-off users get the default-on behavior.
- `navaid.commFreqOverrides` — object keyed by comm call-sign id
  (`HERZLIYA`, `PLUTO_WEST`, etc.) containing locally edited frequency
  defaults. Empty / template-matching edits remove the key.
- `navaid.airfieldFreqOverrides` — object keyed by airfield frequency id
  for locally edited airport frequency defaults.
- `navaid.vorFreqOverrides` — object keyed by VOR ident for locally edited
  VOR frequency defaults.
- `navaid.showHotspots2` — `'0'` / `'1'` for graph-derived route-hotspot defaults. This does
  not clear or override the per-waypoint `hotspot` choice stored in `navaid.route`. The key
  is deliberately **not** `navaid.showHotspots`: the overlay was switched off for everyone,
  and a rename is how a stored `'1'` from before that stops resurrecting it. `ui.js` removes
  the old key on boot, so an upgrade forgets the old answer rather than inheriting it.
- `navaid.showWpNames` — `'0'` / `'1'` for waypoint-name display.
- `navaid.wpNameAngle` — waypoint-name rotation (`0`/`90`/`180`/`270`).
- `navaid.aircraft` — last-used aircraft profile JSON (fuel planner).
- `navaid.profileVS` — vertical-profile climb rate input, used for timing and
  the TOC ramp distance. (The profile draws a departure TOC only; there is no
  TOD — see the vertical-profile entry above.)
- `navaid.ai.provider` — reserved AI-assistant provider id. The assistant is
  disabled by default (`featureAssistant: false`), so this setting is dormant
  unless the feature is explicitly enabled by tuning.
- `navaid.ai.key.<provider>` — reserved BYOK credential for the disabled assistant.
  It is unused in the default app and excluded from Drive settings sync.
- `navaid.ai.model.<provider>` — reserved model id per provider (defaults:
  `gemini-2.5-flash` / `claude-sonnet-5` / `openai/gpt-4o-mini` /
  `deepseek-chat`).
- `navaid.ai.baseUrl` — reserved endpoint override for OpenAI-compatible providers.
- `navaid.routes` — saved-route library entries and tombstones. An entry
  may carry `kind: 'gps'` plus a raw `track[]` (the recorded GPS
  breadcrumb: `{lat,lng,t,alt?,acc?}`); loading applies the simplified
  waypoint route, the raw track is retained for fidelity. A route entry may
  also carry `navlog` beside `data`: the planning form as typed for that
  route (only typed fields, `NavAid.navLog.forRoute()`), so the met table and
  deviation card travel with the route through Drive. Opening the entry puts
  it back (`applyFromRoute`); `navaid.navlog` itself stays device-local.
  A form edit counts as an unsaved change to the route (`routeFileDirty`).
- `navaid.syncSettings` — `'1'` when the opt-in "Sync settings too" box (route
  library → Drive) is enabled. Device-local; itself never synced.
- `navaid.settingsSyncedAt` / `navaid.settingsSnapshot` — bookkeeping for the
  optional Drive **settings** sync. The synced blob lives in Drive app-data as
  `navaid-settings.json` (separate from `navaid-routes.json`); the allowlist is
  `GDRIVE_SETTINGS_KEYS` in `gdrive.js` and deliberately excludes API keys,
  panel geometry, and the working route. The flight-plan pilot, aircraft,
  licence and contact profile is included when the user enables settings sync.
  It also excludes, as a rule, **any key
  that decides where data is sent** — `navaid.ai.baseUrl`, and
  `navaid.fpl.aisEmail` (the address a flight plan is filed to: an override
  synced from a settings blob would redirect every device's plan).
  `tests/settings-sync-allowlist.spec.js`
  enforces this: every `navaid.*` literal must be synced or declared in
  `NOT_A_SYNCED_SETTING` with a reason. Protocol details that a second
  reader/writer of that file MUST honour:
  - **Changing the allowlist — in either direction — is a normal event, and the
    change detector must survive it.** `_settingsChangedLocally()` compares only
    the keys the snapshot has an *opinion* about: a key it holds that we no longer
    do is a deletion (a real edit), and a key we hold that it lacks is "no
    information", the same rule this protocol already states for absent keys.
    Comparing raw JSON strings read a *removal* as a local edit; comparing every
    current key read an *addition* the same way. Either one made the device stamp
    itself above the remote and push pre-upgrade values over a peer's newer ones,
    once, on every upgraded device. But "absent from the snapshot" has **two**
    causes that the values alone cannot distinguish — the allowlist gained the key,
    or the pilot set it for the first time (the normal state, since most keys are
    unset until used) — and skipping both dropped that first setting for good. So
    the snapshot records the allowlist it was written against, in
    `navaid.settingsSnapKeys` (written AFTER the snapshot, and tolerated if refused:
    the snapshot is what the detector cannot work without). A snapshot that predates
    that record is **adopted once** by `_adoptLegacySnapshot()` — every allowlisted
    key we hold but it lacks is taken into it, as if synced — so the ambiguous case
    exists for one call instead of forever. Do not try to resolve it by consulting
    the remote: a remote that already holds the key cannot say whether our value is
    a stale copy or a fresh first setting, and a remote *tombstone* reads as "the
    remote has it", so a peer's deletion silently erased a value the pilot had just
    typed. Getting any of this backwards is not "one lost round": the loser applies
    the winner's values, so either verdict destroys a real setting somewhere.
  - `values[key] === null` is a **tombstone** ("deleted on the authoring
    device"), not "no value". A reader that drops nulls when re-publishing
    erases the deletion for every device that has not synced yet. A key that is
    *absent* means "no information" (an older blob) and must be left alone.
    For a gist-controlled toggle a tombstone also means "following the gist",
    which is why clearing the key is the correct way to apply it.
  - `updatedAt` is **monotonic**, not wall-clock:
    `max(Date.now(), ourLast + 1, remote + 1)`. This is what stops a device with
    a skewed clock from outranking everyone until the skew passes, and stops a
    tie from freezing the stamp so two devices overwrite each other forever.
  - `navaid.settingsSnapshot` must be byte-identical to
    `JSON.stringify(collectSyncableSettings())` — i.e. canonical
    `GDRIVE_SETTINGS_KEYS` order, nulls omitted. A snapshot built with
    `Object.assign` has a different key order, which reads as a phantom local
    edit on every later sync and pushes over newer remotes.
  - Snapshot **absent but `settingsSyncedAt` present** = "synced before, could
    not store the snapshot" (quota). It is NOT a new device: treat local as
    unchanged and rank by the stored stamp.
  - Snapshot **and** stamp absent = never synced. That first sync against an
    existing file does a per-key **union** (never timestamp ranking), and keys
    set differently on both sides are a conflict the UI must resolve; a
    dismissed prompt aborts the sync rather than picking a side.
  - Applying is all-or-nothing: a rejected `localStorage` write rolls the
    already-written keys back and throws, because a half-applied device reads as
    a local edit and would push the mixture over the authoring device.
- `navaid.pageSize` — selected page frame size (`A3` / `A4` / `A4x2`) or cleared.
  (`A4x2` draws the A3-size frame; Save PNG slices it into two A4 tiles.)
- `navaid.plateAirfield` — "Show plates for" filter on the airfield-plate
  overlays: `''` = all airfields, `'auto'` = the route's first & last airfield
  (live via `syncLegs()`), or a single ICAO.
- `navaid.plateType` — the airfield-chart type selected in Extra layers. The one
  visible **Show airfield charts** checkbox drives the existing mutually exclusive
  circuit, training, CVFR, helicopter and communication-failure overlay settings;
  turning it off remembers this type for the next enable. Included in settings sync.
- `navaid.overlayBoundsOverrides` — per-plate overlay geometry overrides from
  the `?align=1` align editor, keyed by overlay PNG filename; axis-aligned
  (`sw`/`ne`) or rotated (`tl`/`tr`/`bl`). Wins over `airfields.json` bounds.
- `navaid.pageOrient` — `'portrait'` / `'landscape'` for page export.
- `navaid.fpPos.<lang>` — `{x, y}` of the dragged Flight Plan modal (included
  in the language-scoped position migration described above).
- `navaid.fpColumns` — JSON array of hidden Flight Plan table column keys
  (`seq`, `from`, `to`, `hdg`, `dist`, `speed`, `alt`, `time`, `fuel`,
  `cumTime`, `cumFuel`, `radial`, `dme`, optional `freq`). When the key is
  absent, `dist` is hidden by default; an explicit empty array means the user
  chose All columns. Missing keys are shown, so newly added columns default
  visible.
- `navaid.fpl.<field>` — flight-plan pilot/aircraft/contact form values. Settings
  sync includes the profile so it follows the user across connected devices;
  `aisEmail` remains device-local because it controls the filing destination.
- `navaid.imsPwx`, `navaid.sigwxOv`, `navaid.showNotam.<prefix>`, and the
  related opacity keys — current chart/overlay choices (per-chart families are
  enumerated from the active CVFR/LSA/heli prefixes by tests).
- `navaid.apkReloadedForBuild` — native-shell reload bookkeeping, device-local.
- Session keys: `navaid.selected`, `navaid.fpOpen`, and
  `navaid.openChartModal` restore transient UI state within a tab visit.
- `navaid.editLocked` — `'0'` / `'1'` for the map's edit lock: while on, nothing on the
  route can be dragged. The route also locks automatically whenever a fix is driving the
  map; one tap lifts that for the current session only (`window.editUnlockOverride`, never
  stored, cleared at every start of tracking), so the next flight begins locked again.
- `navaid.simUrl` — simulator bridge base URL.
- `navaid.simOn` — `'0'` / `'1'` for simulator auto-reconnect state.
- `navaid.gpsFollow` — `'0'` / `'1'` for the map's follow lock. One switch for both a
  real fix and the simulator: the sim panel used to carry its own copy
  (`navaid.simFollow`, since removed), and requiring both meant the lock could not
  resume following after a pan.
- `navaid.followMeCode` — the device-local aircraft label used by Follow Me.
- `navaid.followMeSession` — the device-local Follow Me bearer capability, which now also
  carries `sk` (the ECDSA P-256 private key, as JWK) and `v` (its public half). Every packet
  is signed with `sk`; the link carries `v` beside the AES key, so a follower can read the
  aeroplane and cannot publish one. Asymmetric ENCRYPTION would not have given that — the
  viewer must decrypt, so the link must carry the decryption key, and from any standard
  private key the encryption key falls out; unforgeability is a signature, not a cipher. The
  signature rides INSIDE the sealed object as `sig`, because AES-GCM decrypts everything
  after the IV and appended bytes would break the tag for every viewer holding an older link.
  A link without `v` predates signing and is read unverified unless
  `followMeRequireSignedLinks` says otherwise — except for an aeroplane this device has
  already seen a key for: `navaid.followVerified` remembers up to 32 of them, so handing
  someone the same link with `&v=` cut off cannot talk their app out of checking signatures.
  Downgrading needs the device, not the address. It is also:
  random topic id, AES key, aircraft label, last activity time, monotonic packet sequence,
  sharing consent, and pending-stop cleanup state. It is deliberately excluded from
  Drive sync. Normally Stop stores `pendingStop: true` and `on: false`, waits for the
  broker's QoS 1 acknowledgement, then removes the record; persistent-link mode instead
  keeps it inactive. If the pending-state write fails, Stop removes active consent
  immediately when possible. If storage is unreadable, Stop remains pending after PUBACK
  and retries durable revocation until the store can be verified. While offline, the pending
  record remains and a reconnect retries the delete; pending cleanup is never active sharing.
- `navaid.tracks.shown` — JSON array of shown recorded-track ids
  (`gps.js`). Only one track is shown at a time, so this holds 0 or 1 id;
  an older multi-id list is healed to a single id on load.
- `navaid.localTiles` — `'1'` when the localhost-only `?localTiles=1` dev
  mode (serve chart tiles from the local MBTiles server) is enabled
  (`core.js`). Never set off localhost; absent in production.

`sessionStorage` (cleared on tab close — used to survive a language
re-load that does a full page navigation):

- `navaid.selected` — `state.selected` round-trip.
- `navaid.fpOpen` — `'1'` if the Flight Plan modal was open pre-reload.
- `navaid.openChartModal` — chart/frequency modal kind to reopen after a
  language reload.

`magVar` is hardcoded at `-5` in `core.js`; the obsolete
`navaid.magVar` key is no longer written.

### Follow Me transport and trust boundary

**Public share** (`featureFollowMePublic`, on) is a second channel beside the private link.
With **Public** ticked (Share dialog, or the menu toggle mid-share; `navaid.followMePublic`)
`followMePublish` also sends a **signed, unencrypted**, retained packet
`{v:1,pk,reg,lat,lng,af,kt,mh,trk,t,sig}` to `navaid/public/v1/<id>` on the public broker
(`broker.emqx.io`), where `<id>` = base64url of the first 16 bytes of SHA-256 of the ECDSA
P-256 public key (`publicIdForKey`). A viewer accepts a packet only when its key hashes to the
topic id and the signature verifies, so nobody can move someone else's aircraft. Stop clears
the retained packet; a crashed share is aged out by viewers (dim after
`followMePublicDimSec`, dropped after `followMePublicDropSec`; live packets aged by arrival,
retained ones by their own stamp). `publicPilots` (followme.js) caps the layer at 200 aircraft
and 2 KB per packet, caches verify keys, and never draws this device's own ids
(`navaid.followMePublicId`, the last 8). The layer (**Extra layers → NavAid pilots**) is offered
only to someone sharing publicly, or after the secret viewing link `?pilots=<secret>` /
`#pilots=<secret>`: index.html moves the secret out of the address before analytics loads, into
`window.__navaidPilotsSecret` (memory only, never storage); `unlock` compares its SHA-256 with
`publicPilotsViewHash`. The secret itself is never committed. Labels show reg and
`kt · ft`, grow slightly with zoom (`followMePublicZoomGrow`); the icon's direction is the track,
so no heading text.

`docs/app/followme.js` publishes encrypted position envelopes over MQTT WebSocket.
The broker URL is Gist-tunable. Its default is a public third-party test relay.
The default is best-effort, so the UI must not promise availability or delivery.
The UI must not promise retention or history either. The same publisher handles real GPS
and simulator fixes in the browser, iOS app, and Android app. Simulator altitude is
converted from feet to metres before it enters the envelope.

The topic is random, and the AES key is in the URL fragment. The relay receives neither
readable flight data nor the key. The complete URL is still a bearer capability.
Every language URL rewrite in `docs/index.html` must preserve `location.hash`; dropping the
fragment removes the viewer's key and silently turns a valid follower link into an ordinary map.
Symmetric encryption lets any link holder read and create a valid-looking update.
This accepted limitation is disclosed before sharing and in `docs/privacy.html`.
Follow Me must not be described as authenticated or safety tracking.

On app startup, an active stored Follow Me session reconnects only when Location or
route recording is also active. The simulator never auto-opens an MQTT publisher; a
simulated position can be shared only after Follow Me is explicitly enabled. With no
real position source, the stored link stays available for reuse but no MQTT publisher is
opened and no "still sharing" message is shown. Pending retained-position cleanup is
still retried without a position source. A successful automatic resume keeps its
confirmation toast visible for 6 seconds so the full message can be read.

Current envelopes carry publisher time `t` and a persisted monotonic `seq`. Viewers use
`t` for displayed age and require increasing `seq`. During cached-client rollout, a
legacy packet without `seq` requires increasing `t`. Latitude must be from -90 through
90, and longitude from -180 through 180. `t` can be at most five minutes in the future.
These checks stop retained or reconnect replays from becoming fresh.

Deliberate Stop uses a QoS 1 retained delete and waits for PUBACK. A retained empty
Last Will removes the last broker value after an unexpected disconnect. Publisher UI
states are `idle`, `connecting`, `connected`, `reconnecting`, and `stopping`.
Only `connected` may be labelled as actively sharing.

The follower marker uses a north-pointing SVG rotated directly by `trk`. Its fixed-size icon is
anchored on the reported coordinate; the aircraft label is absolutely positioned beside it and
must not participate in Leaflet's icon width or move the aircraft away from that coordinate.
`followMePlanePx` and `followMePlaneColor` tune its size and fill from the Gist.
While viewing a Follow Me link, each received fix recentres the map on the aircraft.
The on-map orientation control remains available in follower mode and toggles North-up versus
the followed aircraft's track-up view. The follower also draws the standard dashed heading
predictor with labelled 2 NM, 5 NM, and 10 NM marks.
The always-visible follower status banner is parked below the toolbar and follows toolbar or
viewport size changes. If an expanded phone menu leaves no free vertical space, the banner is
clamped on-screen below the toolbar's stacking level so it cannot block menu controls.
Its mixed Hebrew/aviation content is rendered as direction-isolated segments: the segment order
follows the page direction, while aircraft code, altitude, speed, track and coordinates stay LTR.

For ground testing, `scripts/follow-me-simulator.py` publishes the bundled
`scripts/routes/LLHZ-to-LLHA.json` route template as aircraft `TEST`, or accepts any exported
route JSON. Like the navaid-sim-bridge fake (copied here as `scripts/fake-sim-bridge.py`, with the bridge's schema as `scripts/fake-sim-bridge-schema.json`), it flies the route's waypoint geometry with per-leg
`flightSpeed` and `inboundAltitude`, loops indefinitely, and offers `--speed-factor` plus
global speed/altitude overrides. It prints a new follower link, uses the production
AES-GCM/MQTT retained-message protocol, and clears the retained fix on normal exit. Use
`--once` for one flight. Its optional packages are listed in
`scripts/requirements-follow-me.txt`; `--dry-run` validates without importing them or contacting
the broker.

The shared predictor is used by real GPS/recording, simulator, and Follow Me fixes. Two fresh,
timed ground-track samples can bend it into a constant-rate turn. In a turn the **whole line is
one quarter-circle arc** (`livePredictorTurnLineDeg`, 90°) bending the way of the turn: as long as
the straight line (10 NM, or 5 min ahead if farther), with the 2/5/10 NM marks along it and **no
minute marks** (`drawHeadingLine`; `window.__headingLine.lengthNm` / `.lineDeg` / `.drawnMarks`).
The bend shows the turn's direction, not where its rate would put the aircraft: drawn at the real
rate, 90° is under a mile and hides behind the aircraft symbol. Asked for in Nov 2026 ("same
markers and length", then "like 1/4 of a circle", "hide the minutes when bent"), replacing the
one-minute trend vector and the 60 s / 60° arc caps (`livePredictorTurnMaxArcSec/Deg`, removed). One sample, compass-only direction, less than 10 kt, a turn below the floor
(`livePredictorTurnMinDegSec`, or the statistically-significant gentle-turn test down to
`livePredictorTurnGentleDegSec`), a turn above 4°/s, or a sample older than six seconds falls
back to the straight predictor. The thresholds, arc, trend time, hold time, and smoothing are
Gist tunables in the `Live aircraft` group. Calling `resetHeadingPredictor()` on a source change
clears both the frozen heading and turn history.

The own aircraft (`drawOwnShip`) is a smooth high-wing silhouette (`OWN_SHIP_PATH`, a Path2D
in draw.js), filled `ownShipColor` (blue) with an `ownShipHaloColor` outline and a soft shadow.
The Follow Me and public-pilot marks use the same outline scaled into a 24-unit SVG box
(`FOLLOW_ME_PLANE` in followme.js, nose at (12,1.85)); keep the two in step.

Same-origin tabs use separate Web Locks for session lifecycle and publication ordering. The
publish lock orders sequence allocation, encryption, and wire sends across tabs; the lifecycle
lock lets Stop revoke an encryption still in flight. Stop holds its lifecycle lock through
PUBACK, so only one tab can resume pending cleanup and a stale cleaner cannot erase a
replacement session. Each publish checks the shared session before and after encryption. A
`storage` event closes an in-memory publisher when another tab stops or replaces the session.
A delegated Stop result must not be labelled complete until the tab that owns cleanup receives
PUBACK and durable consent revocation succeeds. Stop also broadcasts revocation directly to
established tabs. A failed pending-state write falls back to verified removal; an unreadable
store keeps Stop pending and is retried after PUBACK. Starting requires the private session to
be stored successfully; otherwise the UI refuses to create a link that cannot send.

Opening a Follow Me viewer link suppresses the new-route onboarding hint and its primed map
click. Viewer mode starts with the same automatic route-edit lock used by a live own-ship;
the existing one-tap session override still permits an intentional edit. Opening the toolbar
menu also dismisses route onboarding so the next map click cannot unexpectedly add a waypoint.

When adding a new key, grep `localStorage.setItem` /
`sessionStorage.setItem` under `docs/` to stay in sync with this list.

`save()` / `load()` round-trip waypoints (with `name`), legs (with
`inLabel` / `outLabel`), and notes (with `color`, `shape`) as a
downloadable `route.json`.

## Build / test / deploy

- **Test locally:** `python3 -m http.server -d docs 8000` →
  `http://localhost:8000`. Inject a test route with a trailing
  `<script>` that sets `state.waypoints` and calls
  `syncLegs(); fitView(); draw();`.
- **Branch check** before every commit: run `git branch --show-current`.
  If it does not match the branch for this task (or you are unsure),
  **ask the user** before committing — other agents may be on another
  branch. See **Branches** above.
- **Lint** before every commit: `node --check` each changed `.js`.
- **Every enhancement, bug fix, or regression must include tests.** Add new
  test cases to the appropriate `tests/*.spec.js` file. If no file covers
  the area, create one. See `tests/README.md` for which tests run in CI
  vs. built-artifact e2e.
- **Keep `tests/README.md` in sync** when adding tests that don't run in
  e2e-deployed, or when changing the exclusion pattern in `deploy.yml`.
- **Deploy is a workflow** at `.github/workflows/deploy.yml`. It
  triggers on push to `main` *or* `dev` (or manual dispatch),
  checks out **both** branches, and assembles one Pages site:
  - `main/docs/` → `/`
  - `dev/docs/`  → `/staging/`
  - every open same-repository PR → `/pr/NNN/` (rebuilt on each deploy and on the PR's own
    pushes; forks never).
  - `actions/deploy-pages@v4` publishes the whole artifact to GitHub Pages, the preview host
    (`vars.PREVIEW_ORIGIN`, `https://navaid-pr.supino.org`).
  - `deploy-cloudflare` publishes the same artifact minus `/pr/` and `/staging/` to Cloudflare
    Pages — production, `navaid.supino.org` — on main deploys only, adding `_headers` (no-cache for `sw.js` and the OTA manifest)
    and a `404.html` so missing files are real 404s (Pages otherwise serves index.html).
- **Staging deploy** follows a feature-branch PR into `dev`; the merge
  push publishes staging. Direct protected-branch pushes are exceptional and
  require explicit maintainer authorization.
- **Production deploy** = merge a `dev` → `main` pull request (`main` is
  branch-protected; the merge triggers the same workflow).
  The promotion automation opens or reuses the direct `dev` → `main` PR.
  It uses that PR's Update branch operation to align `dev` with the previous
  production merge commit, without a preliminary `main` → `dev` sync PR.
  A newly bot-created promotion PR gets explicit required-check and auto-merge
  dispatches because its creation event may be suppressed. An existing PR uses
  normal synchronize checks and keeps its armed auto-merge request, avoiding
  duplicate cancelled checks on the same `dev` SHA.
  The watcher deletes a merged same-repository topic branch with an atomic SHA lease.
  It reports failures and never deletes `dev`, `main`, an advanced branch, or a fork ref.
  **Before merging**: delete `REVIEW.md` from repo root if it exists
  (`git rm REVIEW.md && git commit`). It must not land in production.
- **Cache-bust is automatic.** `.github/workflows/deploy.yml` rewrites
  each branch's `docs/index.html` `?v=src` markers, `NavAid.version`,
  every app/i18n `data/*.json?v=<source-value>` URL, and the service-worker
  cache name to that branch's short commit SHA after checkout. Only
  `docs/index.html` requires literal `?v=src`. Existing app/i18n data URL
  values may remain; do not bump them only for deployment cache invalidation.
  CI lint still enforces that every `?v=` value in the source HTML agrees.
  At runtime, `ui.js` registers `sw.js`, forces one update check on load,
  then re-checks on window focus, visible-tab restore, toolbar/menu
  activity, layer/input changes, and a visible-tab 10 minute interval.
  Those follow-up checks are throttled to once every 5 minutes; the
  existing "New NavAid build available" notice appears only when the
  service worker actually reports a newer installed build. One update can
  report installed, activated, and controller-change lifecycle events; they
  share one notification cycle, so dismissing the notice suppresses repeats
  for that worker while a distinct later worker can notify again.
- **Toolbar version SHA suffix is automatic.** The same Deploy step
  also rewrites `version: '1.0'` → `version: '1.0-<short-sha>'` in
  `docs/app/core.js`, so the toolbar identifies the exact deployed commit.
  Do not manually increase the source version number; the regex is
  idempotent (matches both `'x.y'` and `'x.y-anything'`).
- Every open same-repository PR has a preview at `https://navaid-pr.supino.org/pr/<n>/`,
  linked from the Deploy workflow's "Preview deployed" comment (read the trust note above).
- Watch run status: `gh run list --workflow=deploy.yml --limit 5`.
- **GitHub issues**: a review agent files bugs as GitHub issues on this
  repo. Check open issues at the start of a session:
  `gh issue list --repo msupino/NavigationApp --state open`
  Fix them on `dev` the same way as any other bug — one commit per issue,
  close with `Fixes #N` in the commit message.
- An issue is optional; a PR that fixes one says `Fixes #N`.

## CI / Deploy gotchas

- Both `CI` (`.github/workflows/ci.yml`) and `Deploy`
  (`.github/workflows/deploy.yml`) have `workflow_dispatch:`. Manual
  trigger: `gh workflow run CI --ref dev` /
  `gh workflow run Deploy --ref dev`.
- The chart freshness monitor first dispatches each unique stale producer workflow, then
  polls the published feed timestamps for up to 23 minutes. It opens or updates the stale-feed
  issue only when that recovery fails; a successful refresh closes an existing alert. The
  orchestration is implemented in `scripts/chart-monitor-recovery.mjs` and tested without
  dispatching real workflows.
- **Explicitly authorized admin-bypass pushes can silently swallow workflow events.** Pushing
  to `dev` / `main` as a repo admin while branch protection has required
  status checks pending records a "Bypassed rule violations" entry but
  the push event sometimes fails to fire `Deploy` or `CI`. If no run
  appears within ~30 s of a push (`gh run list --limit 5`), dispatch
  manually with the commands above.
- Land ordinary changes through a feature-branch PR to `dev`.
  Admin bypass is not routine recovery and requires explicit authorization.
- Deploy uses `concurrency: { group: pages, cancel-in-progress: false }`
  so a fast burst of pushes queues runs instead of cancelling them; do
  not flip `cancel-in-progress` back to `true` — staging deploys are
  consumed by humans and each commit must actually publish.
- Cache-bust check (also enforced by CI's `lint` job): every `?v=` in
  `docs/index.html` must agree (regex `\?v=[A-Za-z0-9]+`, so it
  matches both the literal `src` source placeholder and the alphanumeric SHA
  value that Deploy rewrites in). Deploy injects the short commit SHA as the
  user-visible cache-bust value. See AGENTS.md for the full rule.

## Notes / pending

- Flight Maps chart data is copyrighted. Realtime chart display uses
  `https://flight-maps.com`. PNG export/download rendering uses the
  mirrored CVFR, Navigation, Low Alt, and Helicopters tile pyramids in
  `msupino/NavigationApp-tiles`, served from
  `https://navaid-tiles.supino.org`, so canvas tile fetches remain
  readable without the old proxy path.
- NavAid-generated chart layers are kept out of the Flight Maps mirror repository (#2032).
  CVFR (AIP) is stored in `msupino/NavigationApp-owned-tiles` and served from
  `https://msupino.github.io/NavigationApp-owned-tiles/CVFR-AIP/`; built by
  `scripts/build-cvfr-tiles.py`. A layer that outgrows one repository (Pages serves up to
  1 GB a site) goes into a second owned repository, one per layer, never into the mirror.
- `cvfr-route-graph.json` — the Israeli CVFR reporting points and route edges.
  **Source:** IAA CVFR chart waypoint reference table (page 113, 2025
  edition), supplied upstream as `113_waypoints.csv`. The CSV is the source of
  truth for waypoint node identity and labels; graph edges and metadata use
  their chart-specific sources. The legacy KMZ dataset
  (`CVFR WAYPOINTS 0225.kmz`) was replaced in issue #406 because it
  carried ~91 stale codes (`AREA *`, `LLHA A/B/C`, `LLMG A/B
  Maarav/Mizrah`, etc.) and had several reporting points off the
  chart by hundreds of metres (notably `BEZRA` ~752 m, `KUVSH` ~648 m,
  causing ~1° heading drift on cross-country legs). `{name, en, he, lat,
  lng, report}`: `name` = 5-letter chart code, `he` = Hebrew place name from
  CSV `Name` column. CSV rows where `Reporting == ARP` are skipped
  here — airfield ARPs live in `airfields.json` with richer data
  (runways, plates, English label). To refresh, replace the source table with
  the latest chart edition. Regenerate the graph nodes while preserving canonical
  codes and edge references. Then diff the graph for sanity.
- `cvfr-route-graph.json` edges also carry candidate altitude pairs for detected green
  CVFR route segments. Coordinates are intentionally not duplicated in edges:
  endpoints resolve by graph node code or against `airfields.json`.
  `inboundAltitude` means `from -> to`;
  `outboundAltitude` means `to -> from`; `oneWay: true` rows use `null`
  for the disallowed direction. The extraction/review trail lives in
  `scripts/cvfr-altitude-extraction.md`, with a machine-readable review ledger
  in `scripts/cvfr-altitude-extraction-notes.json`. The app projects these edge
  values for freshly-created legs only; saved/imported route leg
  values stay authoritative, and manual altitude edits clear the auto-fill
  marker. Equal inbound/outbound values are allowed when the chart publishes
  the same altitude both directions, including double-ended yellow altitude
  tags. When refreshing from new PDFs, use the guide's same-route review rules
  before trusting OCR or nearest yellow signs, especially around Haifa / LLHA,
  Herzliya, Beer Sheba, the coastal strip, and Arad / Metzada.
- `cvfr-route-graph.json` communication metadata marks reporting points where pilots
  must change ATC frequency (the `מע.` / `מז.` Hebrew sector callouts
  on the IAA CVFR chart, indicating PLUTO West / PLUTO East / etc.).
  Call-sign definitions live in the graph's `callSigns` catalog; point-specific
  fields live on the corresponding node. Node codes match published reporting
  point identifiers; airfield
  endpoints may use 4-letter LLxx ICAO codes where the frequency point is
  the field itself. A point's `callSigns` array contains catalog IDs from
  the root `callSigns` object. Optional `routeHints` entries map adjacent
  route waypoint context to a `callSign` ID from that same point array, never
  display labels or frequencies. **Source:** maintainer visual inspection of the printed IAA
  CVFR chart's `נקודת מעבר קשר` symbology, enriched with frequency options
  from the maintainer-provided AirMapRadioFrequencies PDF.
  - **Loader:** `loadCommChange()` in `draw.js` lazy-fetches the file
    at boot (parallel with `loadNavWaypoints` / `loadAirfields` in
    `ui.js`), validates it with `validateCommChange()` in `io.js`, and
    builds the module-level `commChangeMap` keyed by `name` for O(1)
    lookup. A schema error degrades to `commChangeMap = {}` so invalid data
    never disables the rest of the nav-WP overlay. A fetch failure keeps the
    state unset and retryable on the next load.
  - **Render:** a frequency change announces itself with its lightning callout (which carries
    the frequency). The old red ring (`drawCommChangeRings`) is **off**: the gist boolean
    `commChangeRings` (default `false`) brings it back, because a ringed circle now means a
    hotspot. Gated by the global `showCommChange` boolean + the View-section `#commchange-cb`
    checkbox; persisted at `localStorage['navaid.showFreqChanges']` (default on; the legacy
    `navaid.showCommChange` key is ignored). `window.__commChangeRingsDrawn` is still rebuilt
    every frame for Playwright inspection.
  - **Inspector editor:** `interact.js` `showInspector()` appends a
    freq-change editor to the waypoint pane whenever the selected
    waypoint has a linked callout note (matched by canonical name).
    The editor (shared with the note inspector via `appendFreqEdit()`)
    includes an inline Auto checkbox and a call-sign dropdown. Auto selects the
    resolved route-default call sign. The editor also includes an editable frequency
    and `↻ Reset callout location` button. When no linked note exists (overlay off or not
    seeded), legacy datasets with `from` / `to` strings still show that
    read-only pair
    and optional note. Styled in `app/style.css`
    under `/* Comm-change inspector badge (issue #399) */`.
    Standalone map/nav waypoint inspectors are read-only: when the selected
    `navwp` is a comm-change point and the layer is visible, they show the
    point's call-sign options and effective catalog frequencies (for example
    DALIA lists RAMAT_DAVID and PLUTO_WEST) without creating or editing route
    callouts.
  - **i18n keys:** `tbShowCommChange`, `tbShowCommChangeTitle`,
    `commChangeBadge`, `commChangeCallSigns` (English defaults in
    `app/core.js`, Hebrew overrides in `i18n/he/strings.js`).
- `geo` distances are exact great-circle; verify against the chart's
  graticule if precision is questioned.
- The app does not load a third-party analytics runtime. The remote-URL
  Capacitor shell is detected through `window.Capacitor`; the production
  service worker still provides native offline behavior. Only the retired
  `app.navaid.local` shell skips the SW.

## Native mobile packaging

- The native app workspace lives in `mobile/` and uses Capacitor. `capacitor.config.json` as
  committed is the **remote development shell** (`webDir: shell`, the WebView loads the live
  production URL): `cd mobile && npm install && npm run sync`. The **released** Android APK and
  the App Store build are **embedded** instead (`npm run embed`, below): they carry the web app
  and start with no network.
- `mobile/capacitor.config.json` owns the native app metadata:
  `appId: org.supino.navaid`, `appName: NavAid`, `webDir: shell`, and
  `server.url: https://navaid.supino.org`. Its iOS app-bound navigation option
  allows Capacitor bridge injection on that production domain.
- iOS **Show location** and GPS track recording use the app's own BackgroundGeolocation
  plugin (CoreLocation, in `AppDelegate.swift`). Started in the foreground, it keeps running
  with the screen locked (`UIBackgroundModes: location`). `Info.plist` carries the when-in-use
  purpose and the Always purpose that App Store Connect requires for the background-runner
  plugin; NavAid asks only for when-in-use.
- The iOS delegate disables the idle timer while NavAid is active and restores
  it when the app resigns active. This supports iPadOS versions that predate the
  Web Screen Wake Lock API without enabling background GPS execution.
- Keep Capacitor packages in `mobile/package.json`; the root package remains
  only the Playwright/static-check tooling for the web app.
- `mobile/scripts/validate-capacitor.mjs` and
  `tests/capacitor-mobile.spec.js` guard the wrapper configuration in CI.
- The remote shell updates with web deploys. The embedded **Android** app updates its web app
  over the air (see *Embedded Android APK*). The **iOS** app has no over-the-air updater (App
  Review 2.5.2): it gets web changes only with a new App Store build. Native changes need a
  new build on both.
- The native Simulator panel has a **Find X-Plane** action. Android joins
  X-Plane's `239.255.1.1:49707` UDP multicast group, validates the `BECN\0`
  packet, and verifies simulator coordinates from the sender on fixed bridge
  port 2020 before using its URL.
  Manual URL entry remains available. Physical iOS devices cannot receive this
  arbitrary multicast without Apple's restricted multicast entitlement, so the
  iOS wrapper scans its actual Wi-Fi subnet with a `/22` safety limit instead.
  Do not add the entitlement unless Apple has approved it for the app's
  provisioning profile. Both native plugins accept discovery calls only from
  the exact production app root. Staging and PR pages cannot initiate LAN scans.

<!-- ci-flake-audit: no-op change to trigger a full CI run -->


### Embedded Android APK

`npm --prefix mobile run embed` (bundle-web `--embed`, `cap sync`, then `--android-hostname`)
builds the embedded Android app; `./gradlew assembleRelease` in `mobile/android` builds it.

- **Same origin as the web app.** After sync, `patchAndroidHostname` sets the Android
  `server.hostname` to `navaid.supino.org`, so the embedded app is served at
  `https://navaid.supino.org/` and keeps the localStorage/IndexedDB a user had in the remote
  shell. Build 1.9.0 served another origin and every saved route "disappeared" -- never change
  the hostname or scheme.
- **Built-in CVFR tiles.** `bundle-charts.mjs` puts CVFR zooms 7-12 in the APK (`NAVAID_CHARTS=0`
  skips them, as CI does). `native-tiles.js` seeds them once into the Filesystem store
  `navaid-tiles-v1` (`seedBundled`, gate `bundledSeeded`, failure `SEED_FAILED_KEY`) and
  `builtinTile`/`builtinZooms` answer them directly; **Clear offline CVFR** keeps zooms 7-12.
  `liveChartTilesAllowed` is false when embedded.
- **Over-the-air updates.** Every production deploy runs `build-ota.mjs`, publishing
  `/ota/navaid-1.0-<sha>.zip` and `/ota/manifest.json` on the site (`SOURCE_DATE_EPOCH` keeps
  the zip reproducible). `docs/app/ota.js` (`checkForUpdate`, `status`, `downloadNow`,
  `sameBuild`) fetches the manifest through `CapacitorHttp` and installs through
  `@capgo/capacitor-updater` on the next launch; the App version row in the menu shows the
  build and offers **Download now**, on mobile data too, with a progress bar. The updater's
  `resetWhenUpdate` drops a downloaded bundle when the APK's versionCode changes.
- **Versions.** The Release workflow (`.github/workflows/release.yml`) sets the store
  versions: `versionCode` = Play's highest + 1 (or typed in), `versionName` "1.<code>", and
  the iOS build follows it (1.43 / build 43.x). The numbers in `build.gradle` are only the
  local build's; `validate-capacitor.mjs` still requires them to agree ("1.N" with N ==
  `versionCode`).
- **Releases.** Store-only: one Release run uploads the phone and Wear OS apps to Google Play
  and the iOS and Apple Watch apps to TestFlight, together, as **drafts**. There are no
  public APKs (GitHub releases were removed); a test build goes in a private draft release.
- **R8.** The release build is minified. Anything native code or reflection finds by name
  needs a keep rule in `mobile/android/app/proguard-rules.pro` (the background-runner's JS
  engine crashed the store app at every start without one). The *Android release launch*
  check (`.github/workflows/android-launch.yml`) opens the minified release on an emulator for
  every PR that touches the Android app or its plugins.
- `window.__navaidEmbedded` is true. `confirm()`/`alert()`/`prompt()` do show here (Capacitor's
  native dialogs) but with English-only buttons and no theme -- use `appConfirm` / `askText` /
  `showCopyText` / toasts (ui-patterns.md, Dialogs).
- `MainActivity.applySystemFontScale` maps the system font size onto the WebView `textZoom`, so a
  larger phone font scales all text; layout uses `em` where text must grow with it.

### Embedded iOS App Store build

`mobile/scripts/bundle-web.mjs` packages `docs/` plus the wind layer (leaflet-velocity) from
`mobile/vendor/`. Leaflet and its plugins are part of the site (`docs/app/leaflet/`); map rotation is our own `docs/app/map-rotate.js`. It verifies SHA-384 hashes and rewrites
CDN URLs only in generated `mobile/www/index.html`. Pages retains its source URLs and
`?v=src` placeholders. The generated page sets `window.__navaidEmbedded = true` before
loading modules. `app/native-tiles.js` loads before `core.js`; normal web pages use the
existing Leaflet and Cache Storage paths.

`npm --prefix mobile run embed` configures and syncs both platforms (the Release workflow's iOS
job does the same on macOS). Use that embedded binary for both the App Store and its TestFlight
candidate. `npm run remote` restores the remote
development shell. Both modes retain app-bound bridge injection; the plist includes the
production host and `localhost`. Simulator discovery trusts only the production root or
`capacitor://localhost/` and `/index.html`; staging, preview, and other origins are denied.

A `capacitor:` page cannot rely on the production service worker. In embedded mode,
`offline-tiles.js` uses `NavAidNativeTiles.storage`, backed by the existing Filesystem
plugin's `LIBRARY_NO_CLOUD/navaid-tiles-v2/<shard>/` directories: 256 sub-folders picked by an
FNV-1a hash of the URL (`shardOf`). Each PNG filename is its encoded request URL. Pack audits
enumerate actual files one sub-folder at a time; failed writes do not count as downloaded. Never
list the whole store in one `readdir`: the plugin returns it as one JSON string built in the
256 MB Java heap, and the old single folder (`navaid-tiles-v1`) crashed Android with
OutOfMemoryError at ~37 MB. The old folder is moved once by name (`migrate`, flag
`navaid.tilesV2Migrated`), never listed; reads fall back to it until then, and a tile that will
not move keeps it for the next launch.
The CVFR Leaflet layer and magnifier read those PNGs directly and use the network on a
cache miss. Other layers remain online-only. `plateBase()` uses the absolute production
BYOP URL in embedded mode, covering the manifest, rendered pages, and PDF downloads.

`PrivacyInfo.xcprivacy` belongs to the app target's Copy Bundle Resources phase. CI builds
an embedded Release simulator app and runs `mobile/scripts/verify-ios-app.mjs` against
its actual resources, in addition to compiling the remote shell. Native URL-policy cases
run through Swift using the production helper. Browser coverage in `appstore-native.spec.js`
checks native file persistence across reloads, offline rendering, failed writes, plate URLs,
and the generated bundle with external requests blocked. Physical device, signed archive,
and App Store Connect checks remain in `mobile/appstore/README.md`.

The embedded iOS build has **no** over-the-air updater: `@capgo/capacitor-updater` is left out
of the iOS project (App Review 2.5.2), and `validate-capacitor.mjs` fails the build if it comes
back. `docs/app/ota.js` (Android) keeps the device-local `navaid.otaInstalling` marker —
excluded from settings sync, since it is about one device's install attempt — so a bundle that
cannot be applied is not a reload loop on the launch screen. The pending bundle is applied
through the plugin's `reload()` (the pending-aware path), never `set()` + `reload()`, which
reinstalls the same bundle on every launch.

The safety notice opens on EVERY launch: a pilot starting the
app is about to fly, and "you agreed to this in March" is not what a notice about not
navigating by it is for. Nothing is stored -- no acknowledgement, no wording version, no
per-language bookkeeping -- so a reload is a launch: a refresh, a language switch
(`lang-select` navigates), an APK picking up a new build, an embedded iOS bundle installed at
startup. It waits for `#boot-loading` to be removed rather than for the `load` event: the
boot screen is fixed, opaque and z-index 6000 -- above the notice -- and comes down only when
the first chart tiles paint, so showing on `load` put the notice behind it, invisible and
clickable through it once the splash dropped pointer events. The suite switches the notice
off with `window.__navaidNoDisclaimer` (set by the shared fixture); specs that are about it
opt back in with `test.use({ acknowledgeDisclaimer: false })`.
