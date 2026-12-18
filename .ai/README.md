# NavAid AI Handbook

This directory is the repo-tracked handbook for AI agents working on NavAid. It
gives every agent the same map of where to look, how to branch, what to test,
and which local conventions matter.

## Start Here

1. Read `AGENTS.md` at the repository root.
2. Read `.ai/navaid-dev.md` when touching app behavior.
3. Use this `.ai/` handbook for fast task orientation:
   - `.ai/agent.md` - compact agent brief.
   - `.ai/navaid-dev.md` - full developer guide.
   - `.ai/workflow.md` - branches, issues, commits, pushes, PRs, deploys.
   - `.ai/architecture.md` - app layout, globals, state, render pipeline.
   - `.ai/data.md` - shipped JSON datasets, sources of truth, update rules.
   - `.ai/route-templates.md` - how to update a template; what it keeps vs
     drops (and how that differs from "Save route").
   - `.ai/ui-patterns.md` - inspector, charts, RTL/LTR, modals, map gestures.
   - `.ai/testing.md` - local checks, Playwright suites, CI/e2e behavior.
   - `.ai/checklists.md` - change-specific checklists before commit/PR.
   - `.claude/skills/ui-ux-pro-max/` - vendored UI/UX review skill (guideline search
     with `--domain ux`); see its `VENDORED.md` for how it applies to NavAid.

## Project Snapshot

NavAid is a static browser app for Israeli CVFR route planning. It is plain
HTML, CSS, and JavaScript on Leaflet. There is no bundler, no transpiler, and no
runtime server beyond static file hosting.

Important paths:

- `docs/index.html` - web root HTML and ordered script tags.
- `docs/app/` - app JavaScript and CSS.
- `docs/data/` - shipped JSON aviation datasets.
- `docs/i18n/` - locale string bundles.
- `docs/byop/` - stable public chart/plate PDF URL space.
- `mobile/` - Capacitor. Committed config is the remote development shell (`webDir: shell`);
  the released Android APK and the App Store build are embedded (`npm run embed`, `webDir: www`,
  generated from docs and pinned vendor assets, plus CVFR z7-12 tiles on Android) and update
  over the air from the deploy's `/ota/` bundle.
- `tests/` - Playwright and dataset regression coverage.
- `.github/workflows/` - CI, deploy, review, data refresh, and PR automation.

## Non-Negotiables

- Before every new branch, update `dev` from `main` (`.ai/workflow.md`, "Branching");
  PRs target `dev`.
- Never push directly to `main` or `dev`.
- An issue is optional; reference it (`Fixes #N`) when one exists.
- PRs open as drafts and are reviewed at their head before they go ready (`AGENTS.md`,
  "Pull requests").
- Prefer squash merges into `dev`, but the CI history job reports merge
  commits as warnings instead of blocking staging or production promotion.
- Before committing, verify the current branch with `git branch --show-current`
  and `git status --short --branch`.
- Run `node --check` on every changed JavaScript file.
- User-visible behavior changes need tests in `tests/*.spec.js`.
- Keep all `?v=` placeholders in `docs/index.html` identical; deploy rewrites
  them to the short SHA.
- Source `NavAid.version` remains `1.0`; deploy appends the short SHA.
- Use existing `navaid.*` storage keys unless a new key is explicitly needed and
  documented.

## Local Maintainer Preferences

These preferences come from the active maintainer workflow for this repository:

- Before pushing, verify the active GitHub user is `msupino`.
- After pushing/PR work, restore the previously active local GitHub user.
- Open PRs as drafts by default.
- Push completed changes; do not leave finished work only local.

## Editing Style

- Keep app code plain JavaScript in the existing global-script style.
- Keep Capacitor and native mobile tooling isolated in `mobile/`; do not move
  the web app away from static files under `docs/`.
- Prefer small helpers that match nearby code over broad refactors.
- Keep UI text localized in `window.S` defaults plus `docs/i18n/he/strings.js`.
- Be careful with Hebrew/English mixed text. Use the existing bidi isolation
  helpers and regression tests when touching labels, inspector titles, charts,
  flight-plan rows, VOR readouts, or coordinates.
- Avoid changing data and UI behavior in the same commit unless the feature
  requires both.
