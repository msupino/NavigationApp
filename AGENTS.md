# AGENTS.md

NavAid is a static web app deployed via GitHub Pages from a workflow.

## Layout

- `docs/` — the deployed app, with browser-root files at the top level
 and source/data grouped below (`app/`, `data/`, `i18n/`, `assets/`,
 `legacy/`; `byop/` remains a stable public chart-PDF URL).
- `mobile/` — Capacitor workspace for the store apps: Android (phone + Wear OS watch,
  `mobile/android/`) and iOS (iPhone + Apple Watch, `mobile/ios/`). Store builds **embed**
  the web app from `docs/` (`node scripts/bundle-web.mjs --embed`, run by the Release
  workflow); the committed `capacitor.config.json` is the `--remote` form that loads
  `https://navaid.supino.org`, for development. Android updates the embedded web app over
  the air (`@capgo/capacitor-updater`); **iOS has no over-the-air updater** (App Review
  2.5.2), so an iOS user gets web changes only with a new store build. Native tooling
  stays out of the static app.
- `the nav-waypoints projection of docs/data/cvfr-route-graph.json` — 172 CVFR-layer
 members, of which 170 active Israeli CVFR reporting points are shipped and lazily
 fetched by the "Show/pin navigation waypoints" toggle. Sourced from the IAA CVFR chart waypoint
 reference table (page 113, 2025 edition) — see `.ai/navaid-dev.md` for refresh
 procedure.
- `.github/workflows/deploy.yml` — Pages build + deploy.
- `.ai/` — repo-tracked AI handbook: workflow, architecture, data,
  UI patterns, testing, and checklists.
- `.ai/navaid-dev.md` — full developer guide.
  **Read this first** for any change to the app.

## Branches

- `main` — production (https://navaid.supino.org/).
- `dev` — staging (https://navaid-pr.supino.org/staging/).
- **Every open same-repository PR gets a live preview** at
  `https://navaid-pr.supino.org/pr/<n>/` (the host is `vars.PREVIEW_ORIGIN`), linked from a
  "Preview deployed" bot comment and rebuilt on every push. Previews and staging share that
  host, never the production origin; a preview keeps its own storage namespace
  (`.github/preview/pr-store.js`). Fork PRs are never published. Read the trust note in
  `.ai/navaid-dev.md` before opening one: it runs unreviewed branch code.

Each push to `main` or `dev` re-runs the workflow, which checks out
both branches and assembles a single Pages site:
`main/docs/` → production, `dev/docs/` → `/staging/` and each open PR → `/pr/<n>/` on the
preview host.

## Working rules for AI agents

- Treat `.ai/navaid-dev.md` as the source of truth
  for architecture, state shape, persistence keys, and deploy
  mechanics.
- Use `.ai/README.md` as the quick index for AI-specific workflow,
  architecture, data, UI, testing, and checklist docs. Keep `.ai/`
  updated when behavior, storage, workflow, or test expectations change.
- **Cache-bust is automatic at deploy time. Do NOT bump it.** Every `?v=` in
  `docs/index.html` is the literal placeholder `?v=src` and must stay that way
  (CI lint enforces that they all agree; `tests/workflow-hardening.spec.js`
  enforces the placeholder itself). The deploy workflow rewrites them to the
  short commit SHA at upload time, along with `NavAid.version` and the
  service-worker cache name, so the real cache-bust is per commit and automatic.
  Bumping a number here buys nothing and makes every pull request conflict with
  every other one on this single line — each merge then invalidating the rest.
- **Toolbar version SHA suffix is automatic at deploy time.** The
  same Deploy step rewrites `NavAid.version` in `docs/app/core.js` from
  `'1.0'` to `'1.0-<short-sha>'`, so the toolbar identifies the exact
  deployed commit without manually increasing the source version number.
- **Before creating any new branch, update `dev` from `main`.** Fetch `origin`, check
  out `dev`, fast-forward it to `origin/dev`, then `git merge --no-edit origin/main`
  (locally; never push `dev`) and branch from the result. A branch cut from `dev` alone can
  start behind production. If that merge conflicts, stop and ask. Exact commands:
  `.ai/workflow.md`, "Branching".
  Before each production promotion, automation uses the
  open `dev` → `main` PR's Update branch operation to bring the previous
  promotion merge commit back into `dev`; no separate sync PR is needed.
  If `main` contains production-only file changes, stop and use a reviewed
  maintenance PR. Never rebase shared `dev` or directly push protected branches
  as routine recovery.
- **Before `git commit`, verify the current branch** (`git branch
  --show-current`, and `git status` if needed). If it is not the branch
  the user intended for this work, or you are unsure, **ask the user**
  which branch to use before committing (other agents may be using a
  different branch). Do not commit on `main`, `dev`, or unrelated work
  by mistake.
- **Always run `node --check` on every changed `.js` file** before
  committing. App code is every `docs/app/*.js`, plus `docs/sw.js` and
  `docs/i18n/**/*.js`; CI enumerates these paths mechanically.
- **Every enhancement, bug fix, or regression must include tests.** Add new
  test cases to the appropriate `tests/*.spec.js` file. If no file covers
  the area, create one.
- **Before pushing to a PR branch, check the PR is still open** (`gh pr view
  <n> --json state`). A PR merged while work is in flight is squashed from the
  snapshot GitHub took, so a commit pushed afterwards is silently left out: the
  branch and the PR body describe work that is not in `dev`. It has happened
  twice. If the PR has merged, branch fresh from `dev` and cherry-pick. After
  any merge, verify the merged code contains what the PR claimed — grep `dev`
  for a symbol the change introduced, not the PR page.
- **Run only the new feature's own tests locally; let CI find regressions.**
  CI runs the whole suite on every push, sharded across six runners, so a
  local full run buys a twenty-minute wait for an answer GitHub is already
  computing. Prove the new spec fails without the change and passes with it,
  push, and read the shards. Run the suite locally only when CI cannot answer
  the question: a change to the fixture or config every spec loads, a bisect,
  or an investigation where CI turnaround is the bottleneck.
- **Keep `tests/README.md` in sync** when adding tests that don't run in
  e2e-deployed, or when changing the exclusion pattern in `deploy.yml`.
- If a push to `dev` / `main` doesn't trigger `Deploy` / `CI` within
  ~30 s (admin bypass can swallow the event), dispatch manually:
  `gh workflow run Deploy --ref dev` or `gh workflow run CI --ref dev`.
  See `.ai/navaid-dev.md` "CI / Deploy gotchas" for
  details.
- Default deploy target during development is `dev` (staging). Only
  push to `main` when the change is reviewed and ready for
  production.
- **Never push directly to `main`.** Every change must go through a
  feature branch and pull request targeting `dev` — even one-line fixes.
- A GitHub issue is optional. When one exists, reference it in the PR (`Fixes #N`).
- Persist UI state to `localStorage` only via existing `navaid.*`
  keys. The mechanically enforced registry/policy lives in
  `tests/settings-sync-allowlist.spec.js`; `.ai/navaid-dev.md` summarizes
  the key families. Grep storage calls in `docs/` and update both the sync
  allowlist or device-local reason and the docs when adding a key.
  Notable keys:
  - `navaid.route` — route geometry (waypoints / legs / notes).
  - `navaid.view` — map center / zoom / bearing, persisted across
    reloads. `F` (no modifier) and the `⌖ Fit to screen` toolbar button fit
    the selected A3/A4/A4×2 page frame, or fit the route when no page is selected.
    `+`/`=`/numpad `+` and
    `−`/numpad `−` zoom the map (or loupe zoom when the magnifier is on);
    `M` toggles the magnifying glass. All are listed in the `?` cheat-sheet
    (`SHORTCUTS_HELP_ROWS` in `docs/app/io.js`).
- **Keyboard shortcuts must be discoverable.** Every global keyboard
  shortcut in `docs/` is listed in the `?` cheat-sheet modal
  (`SHORTCUTS_HELP_ROWS` in `docs/app/io.js`). When you add a new global
  shortcut, append a row to that array and add the matching
  `S.shortcutXxx` strings in `docs/app/core.js` (English defaults) +
  `docs/i18n/he/strings.js` (Hebrew). See `.ai/navaid-dev.md` "Keyboard shortcuts
  cheat-sheet" for the rendering pipeline.
- No new web-app JavaScript dependencies without explicit review. The live
  inventory in `docs/index.html` is Leaflet,
  `leaflet-imageoverlay-rotated@0.2.1`, and `leaflet-velocity@1.7.0`. Map
  rotation is our own (`docs/app/map-rotate.js`), replacing a GPL plugin: do
  not copy code from `leaflet-rotate` into it.
  Chart tiles are served from
  `https://navaid-tiles.supino.org`. No build step, no bundler, no
  transpiler — keep `docs/` plain HTML / CSS / JS. Capacitor dependencies
  live only under `mobile/`.
- **Tests never load a third party's server.** Any change that makes the app fetch
  from a new external host (a map layer, tile server, API, feed) stubs that host in
  `tests/_setup.js` in the same PR. The suite boots the app thousands of times per
  CI run, twice per push (local and against the deployed preview), so an unstubbed
  host gets hundreds of thousands of requests from GitHub runners. It has happened
  twice: flight-maps.com (its owner complained), and OpenFlightMaps
  (`newaydata.com`) after it became the default base map, fixed in #2592.
  `tests/no-third-party-load.spec.js` fails if a booted page reaches any host
  outside the allowlist; `NAVAID_EXTERNAL_LOG=<file>` records every request that
  leaves the machine for an audit. Same-origin and the wind layer's CDN
  (jsdelivr) are the only exceptions. Symptom to recognise: unrelated
  goto/reload timeouts on every PR at once, the day the third party is slow.

## Pull requests: from branch to production

GitHub access for an agent (fork + `gh auth login`, or a fine-grained token's exact
permissions) is in [`CONTRIBUTING.md`](CONTRIBUTING.md#giving-the-agent-github-access-to-open-pull-requests).
Never read, print or commit the token; it lives in `GH_TOKEN` or the `gh` credential store.

1. **Branch from a fresh `dev`** (see above) and open the PR as a **draft** targeting
   `dev`, with the body written to a file (`--body-file`).
2. **Review the PR's current head before it leaves draft.** Marking a PR ready arms
   auto-merge (`.github/workflows/draft-auto-merge.yml`): it merges into `dev` as soon as
   CI passes, so "ready" is the gate. Review the whole diff (`git diff origin/dev...HEAD`),
   fix what you find in the same PR, then leave the marker as a PR comment with the full
   SHA of the head:
   - `Code review: clean at <sha>` on every PR;
   - `UI review: passed at <sha>` as well, on a PR that changes what a pilot sees or
     touches (`docs/index.html`, `docs/app/style.css`, `docs/i18n/`, UI strings, DOM built
     in JS).

   A later push makes the markers stale: review again and post new ones. The UI review
   checks the changed element in every combination — light and dark × phone (390×844)
   and desktop (1280×800) × English and Hebrew — plus the project rules below.
3. **The PR body** says what changed and why (quote the request it answers), what the tests
   prove (and that the new test failed before the change), the wiki patch if any, and
   always ends with a **`## Delivery`** section: whether the web deploy (and Android's
   over-the-air update) is enough, or which store build is needed (Play, App Store, or
   both — see Releases).
4. **Merges into `dev` deploy staging.** An automatic "Dev to main" PR carries `dev` to
   `main`; if GitHub reports it BEHIND, update its branch (`gh api -X PUT
   repos/<owner>/<repo>/pulls/<n>/update-branch`). Merging it deploys production. Never
   mark a PR ready, merge, or promote without the maintainer's go-ahead for that PR.
5. **Late commits:** check the PR is still open before every push (above). Side fixes found
   along the way go on the open working PR rather than a new one.

## UI and product rules

- **Dim, never hide.** A control the platform can't use is shown dimmed, with the reason on
  tap or in its title. Only the gist (remote config, `feature*` tunables) removes one.
- **Never remove the only way out** of a panel, sheet or dialog.
- **Touch targets are 44 px** in the phone/tablet layout (`body.deck-on`) and on touch
  screens; the desktop menubar may be compact.
- **Every label in English and Hebrew**: English in `S` in `docs/app/core.js`, Hebrew in
  `docs/i18n/he/strings.js`, using the app's own existing terms. Hebrew mirrors; Latin runs
  (codes, units) are isolated with `dir="ltr"`.
- **No hard-coded drawing values**: sizes, colours and opacities are tunables
  (`TUNING_DEFAULTS` in `docs/app/core.js`), so the gist and the tuning panel can change
  them.
- **Icons** come from `NAV_ICONS` (`navIconSvg`), never emoji. The toolbar's selected state
  is its blue (`#1d6fe0`).
- **New `navaid.*` storage key** → declare it in `docs/app/gdrive.js` (synced to the
  pilot's Google Drive) or as device-local with a reason; `tests/settings-sync-allowlist.spec.js`
  fails the PR otherwise.
- **No competitor product names** in code, strings, docs or commits.
- **The first-view download has a budget** (`tests/speed-budget.spec.js`). A feature that
  must grow it raises the number with a comment saying what it bought.

## Wiki

The GitHub wiki (English page + `-he` Hebrew page for every topic) describes the live app,
and it is never pushed to directly. A change that alters what the wiki says carries a
`git format-patch` file under `wiki-patches/` (`YYYY-MM-DD-<topic>.patch`, made from a fresh
clone of the wiki, both languages edited, a unique commit subject) in the same PR. The
"Apply wiki patches" workflow applies it when the code reaches `main`.

## Releases (stores)

- One **Release** workflow (`.github/workflows/release.yml`) builds and uploads **both
  platforms together** — Android phone + Wear OS watch to Google Play, iOS + Apple Watch to
  TestFlight — so the versions stay aligned (`1.<code>`). Do not release one platform
  alone.
- Uploads are **drafts**; a person rolls them out in Play Console / App Store Connect.
- **No public APKs.** Distribution is through the stores only; a test build goes in a
  private draft GitHub release.
- **The Android release build is minified (R8).** Anything that native code or reflection
  finds by name needs a keep rule in `mobile/android/app/proguard-rules.pro`. The
  **Android release launch** check (`.github/workflows/android-launch.yml`) opens the
  minified release on an emulator for every PR that touches the Android app or its
  plugins; a missing keep rule once crashed the store app at every start.
- Never commit or print signing keys, keystore passwords, service-account files or API
  tokens. They live in repository secrets.

## Live + repo

- App (production): https://navaid.supino.org/
- App (staging):    https://navaid-pr.supino.org/staging/
- PR previews:      https://navaid-pr.supino.org/pr/<n>/
- Repo: https://github.com/msupino/NavigationApp
