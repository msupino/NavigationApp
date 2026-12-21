---
name: pr-workflow
description: How NavAid work moves from a branch to production -- branching off a fresh dev, one working PR, the Delivery note, keeping the branch current, "to main" (ready + auto-merge), the dev-to-main promotion, and what to report after a push. Use whenever you branch, push, open or update a PR, or the user says "to main", "merge", "push", "new pr" or "unite".
---

# PR workflow (NavAid)

The review gates are separate skills (`pr-review-gate`, `uiux-review-gate`); this is everything
around them. The rules below are the user's standing instructions, with the date each was given.

## 1. Before a new branch

- `git fetch origin`; make sure `origin/dev` contains `origin/main`
  (`git rev-list --count origin/dev..origin/main` is 0). If not, merge main into dev first, then
  branch **off dev**. main moves on its own (promotions, hotfixes); a branch cut from a stale dev
  starts behind production.
- **One working PR.** If a PR is already open, a side fix or even an unrelated small request goes
  **on that PR**, which is retitled to cover both ("unite PR's, they all reach dev anyway",
  Dec 11; "use changes in same branch", Dec 18). Open a new PR only when none is open or the user
  asks ("new pr"). Folding one PR into another: merge its branch in, then close it with a comment
  naming the PR that carries it.

## 2. Opening the PR

- Always `--base dev`, never main; open as **draft**. Write the body to a file and use
  `--body-file`.
- Every body has a **`## Delivery`** section (Dec 14): **OTA is enough** (web/JS only, works on
  the store apps out there) or **store build needed** (App Store / Play / both / the watches), and
  whether the JS is safe over OTA on older store apps meanwhile. Native code, a new Capacitor
  plugin, Gradle/Xcode changes: store build. Check the shipped Capacitor version
  (`git show origin/main:mobile/package.json`) before claiming a core API exists in the store apps.
  A workflow-only change: "takes effect on the next run".
- Right after creating it, bring it up to date with dev:
  `git fetch origin dev && git merge origin/dev --no-edit && git push`. A bot may already have
  pushed a `Merge branch 'dev' into <branch>` commit: if the push is rejected, merge the remote
  branch (`git pull --no-rebase`) and push. Never force-push.
- Then, in the same turn: the code review and, for UI, the UI review, with both markers posted by
  you on the head (`pr-review-gate`, `uiux-review-gate`).
- `gh pr edit` fails on this repo (classic projects GraphQL error). Change the title or body with
  `gh api -X PATCH repos/msupino/NavigationApp/pulls/N -f title=... -F body=@file`.

## 3. Pushing to an existing PR

- **Check it is OPEN first**, every time, even if it was open a minute ago (Dec 5): dev PRs
  auto-merge fast. `gh pr view N --json state -q .state`. MERGED or CLOSED: a fresh branch off
  updated dev, cherry-pick, new PR.
- A commit pushed after the squash-merge is captured is **orphaned** (it happened with #722).
  After it merges, `git log origin/dev..origin/<branch>` must be empty; if not, re-land the
  stragglers on a new branch.
- Every push is a new head: post both markers again (UI only if the push touched UI).

## 4. "To main" = out of draft AND auto-merge, every time

The user, Dec 21: "when i say to main, ALWAYS move to auto merge, and out of draft".

```bash
gh pr ready $N
gh pr view $N --json isDraft,autoMergeRequest -q '"draft=\(.isDraft) auto=\(.autoMergeRequest != null)"'
gh pr merge $N --auto --squash    # only if auto=false
```

Expect `draft=false auto=true`. The markers must already name the head. If CI is red, push the
fix, post the markers again, then ready + auto-merge in the same step. Never `gh pr ready`,
merge or promote **without** the user's OK for that PR; a "don't merge N" stands until lifted.

## 5. Dev to main

- When dev advances, a bot opens the **"Dev to main"** PR and it auto-merges once its checks are
  green. Don't run `gh pr merge` on it. Its runs on dev can sit in `action_required`; approve
  them:
  ```bash
  for id in $(gh api "repos/msupino/NavigationApp/actions/runs?branch=dev&status=action_required" -q '.workflow_runs[].id'); do
    gh api -X POST repos/msupino/NavigationApp/actions/runs/$id/approve; done
  ```
- Give it a real title and body (what each carried PR does, the Delivery note) via the PATCH above.
- Get every fix onto dev **before** it merges, or it ships the unfixed snapshot and needs a second
  promotion.
- After it merges: Deploy publishes the site and "Apply wiki patches" runs (`wiki-update`).

## 6. Report after every push

- The version to expect live: the site stamps `?v=<short sha>` at deploy:
  `curl -s https://navaid.supino.org/ | grep -o "v=[0-9a-f]\{7,\}" | head -1`.
  main deploys production; dev deploys staging.
- For any visible change, **send** screenshots (SendUserFile), not just "checked" (Dec 4):
  before (origin/dev) and after, phone (390x844) and desktop (1280x800), light and dark, Hebrew
  where the change has text. Watch UI: Paparazzi before/after from `:wear:testDebugUnitTest`.

## 7. Repo rules that red PRs

- A new `navaid.*` localStorage key must be declared: synced (the allowlist in
  `docs/app/gdrive.js`, beside the layer toggles) or device-local. Otherwise
  `tests/settings-sync-allowlist.spec.js` fails in the CI smoke set.
- No colour or size literals in drawing code: a gist tunable in `docs/app/core.js`
  (`vor-ring-tunables.spec.js` checks this).
- A boot-path size increase: bump `CRITICAL_PATH_BUDGET_KB` in `tests/speed-budget.spec.js` with
  a dated note.
- The push banner "N vulnerabilities" has been build-only `tar` via `@capacitor/cli` (never
  shipped). Check `gh api repos/msupino/NavigationApp/dependabot/alerts` before alarming; the fix
  was `overrides.tar >= 8.0.2` in `mobile/package.json`.
