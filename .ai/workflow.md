# Workflow For AI Agents

## Branching

Default base branch is `dev`.

**Before creating any new branch, update `dev` from `main`.** Fast-forward local `dev` to
`origin/dev`, then merge `origin/main` into it, locally, and branch from the result. A
promotion leaves its merge commit on `main` only until the next "Dev to main" PR brings it
back, so a branch cut from `dev` alone can start behind production and conflict with it.
Merge, never rebase, and never push `dev` itself: the refreshed `dev` exists only in your
checkout, and the merge reaches `origin/dev` through your PR.

```bash
git fetch origin --prune
git checkout dev
git branch --set-upstream-to=origin/dev dev
git pull --ff-only origin dev
git merge --no-edit origin/main      # local only; never `git push origin dev`
git checkout -b <short-descriptive-name>
```

If the merge conflicts, stop and ask: `main` has changes that never went through `dev`, and
they need a reviewed maintenance PR into `dev`.

Before each production promotion, automation uses the open `dev` → `main`
PR's Update branch operation to bring the previous promotion merge commit
back into `dev`; no separate sync PR is needed. If `origin/main`
contains production-only file changes, stop and use a reviewed maintenance PR;
never push directly to `dev` or `main` as routine recovery.

Name a branch for its change (`note-frame-toggle`, `android-release-launch`), unless the user
asks for a specific name.

## Issues And PRs

Before pushing another commit to a branch with an open PR, confirm the PR is
still open:

```bash
gh pr view <n> --json state -q .state      # OPEN, or start a new branch
```

A merge squashes the snapshot GitHub holds at merge time. A commit that lands
after that snapshot is dropped without a word, and both the branch and the PR
description then claim work that never reached `dev`. When it has already
merged, cut a fresh branch from `dev` and cherry-pick the orphaned commits.

After a merge, verify the result rather than the PR page — grep `dev` for a
symbol the change introduced:

```bash
git show origin/dev:docs/app/gps.js | grep -c gpsCompassTrue
```


A GitHub issue is optional; reference one when it exists.

1. Implement and test.
2. Commit on the feature branch.
3. Push the feature branch.
4. Open a draft PR targeting `dev`.
5. Review its head and post the markers, as `AGENTS.md` "Pull requests" describes;
   only then may it be marked ready (which arms auto-merge).

When creating issue or PR bodies with multiple sections, provide actual Markdown
line breaks (for example, write the body to a file and pass `--body-file`). Do
not put literal `\n` sequences in a quoted one-line body. After creating or
editing the item, read it back with `gh issue view` or `gh pr view` and confirm
the headings and paragraphs are separated as intended.

PR body should include:

- `Fixes #N` when an issue exists.
- A `## Delivery` section: web/OTA enough, or which store build is needed.
- Summary bullets.
- Tests run.
- A link check of the PR's preview, `https://navaid-pr.supino.org/pr/<n>/`
  (posted by the Deploy workflow's "Preview deployed" comment), when the change is
  visible.

## Commit Safety

Before every commit:

```bash
git branch --show-current
git status --short --branch
```

Stop and ask if the branch is `main`, `dev`, or not clearly the intended
feature branch.

Stage only intended files. Untracked local helper directories may exist in this
workspace; do not stage them unless the task explicitly asks for them.

## GitHub User Safety

Before pushing:

```bash
gh api user --jq .login
```

The active user must be `msupino`. If not:

```bash
gh auth switch -h github.com -u msupino
```

After push/PR creation, restore the previously active local account:

```bash
gh auth switch -h github.com -u <previous-user>
```

## Local Verification

Docs-only changes usually need no app test run, but still inspect diffs.

For JavaScript changes:

```bash
node --check docs/app/<file>.js
node --check docs/i18n/he/strings.js
npm test
```

For targeted UI changes:

```bash
python3 -m http.server -d docs 8000 --bind 127.0.0.1
BASE_URL=http://127.0.0.1:8000 npx playwright test tests/<suite>.spec.js
```

Stop any local server you start before finishing.

## Deploy And Checks

CI runs on PR branches and on pushes to `dev` / `main`.

Deploy builds on trusted `main`/`dev` pushes:

- `main/docs/` to production root.
- `dev/docs/` to `/staging/`.
- Pull requests assemble `/pr/NNN/` only inside the CI artifact, serve it from
  localhost for E2E, and do not invoke the Pages deploy job.

If an explicitly authorized maintainer push or merged PR does not create
CI/Deploy runs within about 30 seconds, dispatch manually:

```bash
gh workflow run CI --ref dev
gh workflow run Deploy --ref dev
```

Ordinary changes always use an issue and feature-branch PR targeting `dev`.
Direct protected-branch pushes require explicit maintainer authorization.

After a change merges into `dev`, `Auto PR dev to main` opens or reuses the
direct promotion PR. It invokes that PR's Update branch operation when the
previous promotion left a merge commit only on `main`, then waits for `dev` to
advance. A newly bot-created promotion PR gets explicit CI, Deploy, Review, and
auto-merge-watcher dispatches because its creation event may be suppressed.
An existing promotion PR uses its normal synchronize checks and keeps its
already-armed auto-merge request, avoiding duplicate cancelled checks on one
SHA. No preliminary `main` to `dev` sync PR or first-time-contributor approval
is needed.
After the watcher observes a merged same-repository topic PR, it reads the final PR head.
It deletes the topic branch with an atomic SHA lease only while that ref is unchanged.
The watcher reports probe or deletion failures.
The long-lived `dev` and `main` branches and fork-owned refs are never deleted.

## Squash Policy

Changes entering `dev` should still prefer squash merges for readable history.
The CI history job reports merge commits on `dev` as warnings instead of
failing, so production promotion is not blocked when GitHub lands a PR with a
merge commit.
