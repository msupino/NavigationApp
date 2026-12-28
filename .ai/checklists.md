# Change Checklists

Use these as quick pre-commit reminders.

## Any Change

- Read `AGENTS.md`.
- Confirm the branch is a feature branch based on current `dev`.
- Keep unrelated local/untracked files out of the commit.
- Run `git diff --check`.
- Update docs if behavior, storage, workflow, or test expectations change.

## JavaScript Change

- Run `node --check` on each changed `.js`.
- Add or update focused Playwright tests.
- If adding storage, document the `navaid.*` key.
- If adding a shortcut, update the cheat sheet and both locales.
- If touching strings, update English defaults and Hebrew overrides.

## UI / Layout Change

- Verify `?lang=en` and `?lang=he`.
- Check desktop and a narrow/mobile viewport.
- Look for clipped labels, overlapping controls, and bidi reorder.
- Add/update `tests/bidi-regression.spec.js` for mixed-direction text.
- Prefer existing row builders and modal patterns.
- Check light and dark theme too (`navaid.theme`), not only LTR/RTL.
- No `alert()` / `confirm()` / `prompt()`: in the APK they are native dialogs with English-only
  buttons and no theme (and a browser may suppress them). Use
  `appConfirm` / `askText` / `showCopyText` / `refuse` (see ui-patterns.md, Dialogs).
- Map symbols: change the shared painter (`drawAirfieldSymbol`, `drawReportingPointSymbol`,
  `drawVorSymbol`, `OWN_SHIP_PATH`); the legend swatches repaint from it.
- In-flight map buttons: icons come from `MAP_ICONS` via `setMapIcon`, never emoji.

## Mobile / APK Change

- `versionName` "1.N" must match `versionCode` N (`validate-capacitor.mjs`).
- Never change the Android `server.hostname` (`navaid.supino.org`): another origin hides every
  saved route.
- Web-only changes reach the **Android** app over the air on the next deploy. The **iOS** app
  has no over-the-air updater: it gets them only with a new App Store build, except the data files
  listed in `docs/data/refresh.json`, which it fetches itself (`mobile/shell/data-refresh.js`).
  Changing the form of one of those means raising its number there. Native changes
  or the built-in chart need a new store build on both (release both together).

## Docs

- Update the GitHub wiki (EN and HE pages) for user-visible changes.
- Screenshots: run the **Update wiki screenshots** workflow
  (`gh workflow run wiki-screenshots.yml --ref main`) after the change reaches main; it also
  runs nightly.

## Data Change

- Validate JSON.
- Run focused dataset tests.
- Update source-of-truth notes in `.ai/data.md` or `.ai/navaid-dev.md` if the source
  changed.
- Keep route templates free of leg altitude values that belong on the
  matching edge in the active `<prefix>-route-graph.json`.

## Branch / PR

- Update `dev` from `main` (`.ai/workflow.md`, "Branching"), then branch from it.
- Verify active GitHub user is `msupino` before push.
- Commit on the intended feature branch.
- Push the branch.
- Open a draft PR to `dev`, with a `## Delivery` section.
- Review the head and post `Code review: clean at <sha>` (and `UI review: passed at <sha>`
  for UI changes) before it is marked ready.
- Restore the previously active local GitHub user after push/PR work.
