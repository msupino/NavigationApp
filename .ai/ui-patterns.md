# UI Patterns

NavAid is a dense operational tool. Prefer compact, predictable controls over
marketing-style layouts.

## Toolbar

- Toolbar sections are accordions in the floating mobile column and top-level
  dropdown menus in the fixed desktop menubar.
- Desktop menubar changes must also be checked at phone width to confirm the
  existing collapsed/draggable mobile toolbar still behaves the same.
- Only one chart/modal-style panel should be open when the UI already follows
  that pattern.
- Hebrew layout moves the menu to the right; verify both `?lang=en` and
  `?lang=he` after layout changes.
- Global shortcuts must be discoverable in the `?` cheat sheet.

## Inspector

Keep inspectors consistent across equivalent object types:

- Route waypoint on a known nav point and standalone nav waypoint should show
  the same code/localized-name identity.
- Airfield selected as an airfield and airfield selected as a route waypoint
  should show the same frequency/weather/satellite ordering.
- Satellite snippets belong below frequency/weather details for airfields.
- Standalone inspector VOR selector is local to the inspector and should reset
  to the global VOR reference when closed.

When adding a row, use the existing row builders (`textRow`, `numberRow`,
`inputRow`, `selectRow`) unless the layout truly needs custom markup.

Desktop inspector resizing keeps the moving corner within the viewport while
preserving the opposite corner. Reopening a selection or resizing the window
clamps the whole panel, including its body and resize grip, onto the screen.
At phone width the inspector uses its bottom-sheet geometry; desktop inline
position and dimensions must not override it.

`navaid.inspSize` stores the desktop width and height, and `navaid.inspZoom`
stores the inspector reading zoom. Both are device-local. A temporary viewport
clamp does not replace the preferred saved size; a completed resize gesture does.

## Charts

The route-check source summary appears first below the checked time window,
before either the findings or the clear-plan message.

Charts are modal tools, not route inspectors.

Current chart-style tools include:

- BYOP airport charts
- frequency table
- altitude pairs table
- route templates

Patterns:

- Search inputs filter rows without resetting edits.
- Editable rows should show override/default state clearly.
- Undo/revert actions should exist per edited value when values are
  directional.
- Global reset is useful, but it should not replace per-direction reset.
- Altitude pairs has a 📌 toggle beside the modal close button. Unpinned
  pair clicks focus the leg and close the modal; pinned pair clicks focus
  the leg while keeping the resizable table and blinking red focus
  highlight open until the next focus or modal close.
- Altitude-pair search should match endpoint tokens in either order.
  An exact two-endpoint query should auto-focus the chart leg without
  requiring a row click.
- In Hebrew, direction labels must make `from -> to` and `to -> from` clear.

## Route And Leg UI

Free-text notes offer Rectangle, Oval and Arrow in their inspector. Arrow is the
cumulative-time marker's pointed box, with text centred in its rectangular
body. The existing Rotation and Size controls set its direction and scale;
colour and print/export follow the ordinary note path. Identification-point
notes remain fixed ovals and frequency-change callouts retain their own editor.

Creating a route from typed waypoint codes clears the search query and results.
The docked desktop search stays open and does not save a dismissal preference;
the summoned mobile search closes after successful route creation.
Escape clears the query, results, and examples without closing the search bar
on either layout, even when the query is already empty. The × button dismisses
it explicitly; only that dismissal updates the docked visibility preference.
If a search result opened an inspector while focus stayed in the search input,
Escape also reaches the inspector dismissal handler. Scrolling the inspector
does not transfer keyboard focus back from search.
When the inspector closes during a wheel gesture, trailing samples over the
newly exposed map are consumed until a 250 ms quiet gap. A deliberate pointer
move or press on the map starts a new interaction immediately; wheel zoom is
never disabled globally.

Route leg markers are called kites in code/comments. They store offsets in
leg-relative coordinates.

Rules:

- Keep dragged kites inside their leg when `limitLegKites` is enabled.
- Mouse drag must clamp the stored offset, not only the rendered position.
- If a leg is split, copy operational metadata to both halves and reset label
  offsets to defaults.
- Do not infer new CVFR waypoint names from split-leg clicks; blank/user route
  waypoints use sequence names like `WP #`.

## Satellite Preview

The inspector preview is a static tile snippet. Expanded satellite view is a
Leaflet modal map with zoom, layer picker, reset-to-center, and rotation sync.
All base layers remain selectable, but chart layers use a tighter readable
zoom range in this modal. Switching from high-zoom satellite imagery to CVFR /
Navigation / Low Alt / Helicopters snaps back near the chart's native tile
zoom instead of overscaling into blur.

Title rules:

- Put identity before coordinates.
- Keep code/name pieces isolated for bidi.
- Use the same title helper for route waypoint, standalone nav waypoint, and
  airfield flows where they represent the same point.

## VOR Readouts

The global VOR reference drives radial/DME readouts. The "Show VOR stations"
toggle controls map markers only.

On a route waypoint, the radial/DME arrowhead and its radial/DME information
text align to the specific flown leg into that waypoint; at the first waypoint
they use the outbound leg. The default tail is 180° behind the route direction,
and the map heading is not changed. Dragging a tail sets its offset relative to
the current leg; when route direction changes, the full arrow pivots around its
waypoint while preserving that offset. The text remains readable and aligned
with the flown leg rather than the manually shifted shaft.

Inspector-local VOR selection:

- Should display short three-letter identifiers.
- Should not overwrite the global VOR reference.
- Should reset to the global reference when the inspector closes.

## Dialogs

Never `alert()`, `confirm()` or `prompt()`. They do work in the APK -- Capacitor's
`BridgeWebChromeClient` shows them as native Android AlertDialogs -- but with hard-coded English
"OK / Cancel" in the Hebrew UI, none of the app's theme or RTL, and a browser may suppress them.
Ask in the app, and await it:

- `appConfirm(text, okLabel?, title?)` / `askYesNo(title, text, okLabel)` → Promise<boolean>
- `askText(title, label, value, okLabel?)` → Promise<string|null>
- `showCopyText(title, text)` when the clipboard refuses (instead of `prompt(label, text)`)
- `refuse(message)` / `showToast` for one-way messages (instead of `alert`)

`tests/no-browser-dialogs.spec.js` pins the only remaining calls (fallbacks for a build with
no modal factory). In tests, answer with `answerAppDialogs(page, true|false|'text'|[...])` and
read toasts with `captureToasts(page)` (`tests/_setup.js`); a click handler that asks is async,
so wait for its effect rather than reading state straight after `click()`.

Focusing a text field when a panel opens raises the phone keyboard over that panel. Use
`focusForTyping(el, { select?, typingIsThePoint? })` (ui.js), not `el.focus()`: on a touch-only
device (`(hover: none) and (pointer: coarse)`) it leaves the field for a tap, unless the dialog
exists to be typed into (rename, codes, search), which passes `typingIsThePoint: true`.
`tests/mobile-keyboard-focus.spec.js` covers Saved routes and the assistant.

## RTL / LTR Guardrails

Regression-prone text:

- inspector titles with code + Hebrew name + coordinates
- altitude-pair direction columns
- VOR radial/DME readouts
- flight-plan from/to names
- frequencies and MHz labels
- map coordinate readouts

Use `tests/bidi-regression.spec.js` for lasting coverage.

Route check includes a weather-report section below its findings. It uses the same
near-route airfield selection as the weather checks, showing decoded METAR/TAF
conditions and LTR raw reports even when they generate no warning. Missing reports
are explicitly marked; these reports do not add findings or imply flight clearance.
Source types with findings or missing data and the weather reports have an independent native details/summary
frame, collapsed initially. Frame headers show counts or missing-data status; the
source summary remains visible above the frames. Expansion is not persisted.
Expanded frame content scrolls independently within 40% of the viewport height,
leaving its summary header outside the inner scroller.
