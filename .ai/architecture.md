# Architecture Notes

NavAid is a static Leaflet application with one canvas overlay. All app scripts
share a browser global scope and are loaded in a fixed order by the loader at the
end of `docs/index.html`.

## Ordered Scripts

The order matters, and the loader's list in `docs/index.html` is the source of truth (about 55
files, in two phases). The first phase is what the first chart needs:

- `docs/app/core.js` - constants, global state, migrations, geometry helpers, map/layer setup,
  default English strings (after `map-rotate.js`, `native-tiles.js` and `wmm.js`).
- `docs/app/draw.js` - canvas rendering, overlays, dataset lookups.
- `docs/app/interact.js` - hit testing, gestures, inspector, modals.
- `docs/app/io.js` - route save/load, flight plan, exports, chart modals.
- `docs/app/gdrive.js` - Google Drive route library and settings sync.
- `docs/app/gps.js` - device GPS, simulator state and flight alerts.
- `docs/app/ui.js` - toolbar wiring, persistence toggles, boot.
- `docs/app/deck.js` - the phone/tablet layout (bottom bar and Menu sheet).

The second phase adds what a first view does not need: traffic, Follow Me, airfield weather,
NOTAM tools, airways, the pilot profile, the editor, the assistant, offline tiles, the nav log,
the watch bridge (`wear.js`), the tour, the ATC radio and the OTA updater (`ota.js`).

Do not introduce modules, bundlers, transpilers, or new runtime dependencies
without explicit approval.

## Core State

`state` is the route document:

- `state.waypoints[]` - `{ lat, lng, name }`.
- `state.legs[]` - per-leg speeds, altitudes, label offsets, wind overrides,
  VOR metadata, and blocked/one-way flags.
- `state.notes[]` - free text notes, frequency-change callout notes, and
  connector annotations. A connector uses `shape: 'line'` with `lat` / `lng`
  and `endLat` / `endLng`; it remains separate from `state.legs[]` and is
  persisted as part of the existing route document.
- `state.selected` - selected item, such as `{ type: 'wp', index: 0 }`.
- `state.mode` - add waypoint, note, connector-line, frequency-arrow, or inspect mode.

Invariant:

```text
state.legs.length === max(0, state.waypoints.length - 1)
```

Use `syncLegs()` after changing waypoint count unless the helper you are using
already preserves the invariant.

## Rendering

Leaflet owns the base map. The app draws route geometry, labels, kites, notes,
reference points, callouts, and overlays on `#overlay`, a canvas above the map.
CVFR, Navigation, Low Alt, and Helicopters chart tiles load live from
`https://flight-maps.com`. Their `exportUrl` layer options point at
`https://navaid-tiles.supino.org` so PNG export/download can fetch readable
mirror tiles for canvas composition. NavAid-generated layers are kept separate (#2032):
CVFR (AIP) loads and exports from
`https://msupino.github.io/NavigationApp-owned-tiles/CVFR-AIP/`. Chart layers are clipped to the published
tile-pyramid bounds and use an explicit transparent error tile; missing edge or
network tiles therefore reveal the selected underlay instead of WebKit's broken-image box.

Only CVFR is maintained for in-flight offline use. `offline-tiles.js` audits the expected
z7–13 CVFR pyramid against `navaid-tiles-v1`, removes legacy tiles from other chart layers,
and fetches only missing CVFR tiles on suitable production connections. Known 404 cells outside
the irregular chart sheet are stored as transparent tiles, so 100% means every expected request
has a deterministic offline response. When a route has at least two waypoints, its one-tile
corridor is queued before the rest of the country at every zoom. Other base layers are explicitly
online-only. A route added or edited during an active download immediately reprioritizes only the
remaining queue; completed and in-flight requests are not restarted.

Rendering flow:

- Convert lat/lng to screen coordinates with `proj(wp)`.
- Draw in `draw()` and related helpers in `draw.js`.
- Redraw on map move, zoom, rotate, resize, state edits, and dataset toggles.

Canvas hit testing mirrors rendering math in `interact.js`; when changing
geometry, update both the draw helper and the matching hit-test helper.

## Interaction Priority

Pointer selection generally resolves in this order:

1. route waypoint
2. note / comm-change arrow
3. leg label/kite
4. route leg
5. reference point or other overlay candidate

Close or overlapping objects should use the multiple-point chooser instead of
forcing the user to zoom in.

## Inspector

`showInspector()` in `interact.js` renders the selected item.

Common patterns:

- Read-only titles for legs, airfields, VORs, and standalone nav waypoints.
- Route waypoint title resolves snapped references when possible.
- Shared title helpers should be reused for route and standalone reference
  points so Hebrew/English behavior stays aligned.
- Satellite snippets should appear below frequency/weather details for
  airfields and below coordinates for points.

When modifying inspector content, consider refresh, language change, and chart
modal behavior. Stored open state uses `sessionStorage` for reloads.

## Persistence

Use existing `navaid.*` keys. Important keys:

- `navaid.route` - current route document.
- `navaid.routes` - saved route library.
- `navaid.view` - map center, zoom, bearing.
- `navaid.layer` - current base layer.
- `navaid.lang` - UI language.
- `navaid.selected` - selected item for reload/language-change restore.
- `navaid.openChartModal` - chart modal restore across language change.
- `navaid.showNavWP`, `navaid.showAirfields`, `navaid.showFreqChanges`,
  `navaid.showVorStations`, `navaid.vorRef` - overlay/readout toggles.
- `navaid.limitLegKites` - clamp leg kites between endpoints.

Before adding a key:

```bash
rg "localStorage\\.setItem|sessionStorage\\.setItem" docs
```

Then update `.ai/navaid-dev.md` and relevant `.ai` docs.

## I18n And Bidi

Default strings live in `window.S` in `core.js`; Hebrew overrides live in
`docs/i18n/he/strings.js`.

Mixed Hebrew/Latin text is fragile. Use existing helpers and CSS patterns:

- `dir="auto"` and `unicode-bidi: plaintext` for plain input titles.
- Isolated spans for modal titles that mix codes, Hebrew names, and
  coordinates.
- Explicit LTR for coordinates, frequencies, VOR radials, and numeric units
  where the map/readout expects aviation formatting.

When touching mixed-direction UI, add or update `tests/bidi-regression.spec.js`.
