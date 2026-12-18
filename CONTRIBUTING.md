# Contributing to NavAid

NavAid is a CVFR flight planner and in-flight moving map for Israel: a static web app
(plain HTML, CSS and JavaScript on Leaflet, no build step) at https://navaid.supino.org,
packaged for Android, Wear OS, iOS and Apple Watch with Capacitor.

Thank you for helping. This page is the short version for people. The full rules,
which AI coding agents also follow, are in [`AGENTS.md`](AGENTS.md) and the
[`.ai/` handbook](.ai/README.md).

## Reporting a problem or an idea

Open an issue. Say what you did, what you expected and what happened instead. Include
the version shown in the app's toolbar, the device or browser, and a screenshot or the
route (Save / Export JSON) if it helps reproduce it.

**NavAid is a planning aid, not a certified navigation source.** Problems with official
data (charts, AIP, NOTAMs) belong with their publisher; tell us too, so the app can show
it correctly.

## Changing the code

1. **Branch from an up-to-date `dev`**, never from `main`, and never push to `main` or `dev`
   directly. Before every new branch, update `dev` from `main` too:
   ```bash
   git fetch origin && git checkout dev && git pull --ff-only origin dev
   git merge --no-edit origin/main     # stays local; it reaches dev through your PR
   git checkout -b my-change
   ```
   `main` is production; `dev` deploys to staging at https://navaid-pr.supino.org/staging/.
2. **Run it locally:** `python3 -m http.server -d docs 8000`, then open
   http://127.0.0.1:8000/.
3. **Add a test** for every fix or feature (`tests/*.spec.js`, Playwright), and check
   that it fails without your change:
   ```bash
   npm ci
   npx playwright install chromium
   BASE_URL=http://127.0.0.1:8000 npx playwright test tests/<your-spec>.spec.js
   ```
   CI runs the whole suite on every push.
4. **Open a draft pull request against `dev`.** In it, say what changed and why, what the
   tests show, and end with a `## Delivery` section: is the web deploy enough, or does it
   need a new store build?
5. **Try it in the preview.** Every pull request gets its own copy of the app at
   `https://navaid-pr.supino.org/pr/<number>/`, linked from a bot comment on the PR and
   rebuilt on every push. It keeps its own saved data, apart from the live app.
6. A maintainer reviews it and marks it ready. It then merges when CI passes, and reaches
   production with the next promotion from `dev` to `main`.

## House rules (the short list)

- **English and Hebrew together.** Every label exists in both
  (`docs/app/core.js` and `docs/i18n/he/strings.js`), and Hebrew lays out right to left.
- **Dim, never hide.** A control that can't be used right now is dimmed, with the reason
  given.
- **Phone first.** Touch targets are at least 44 px; check light and dark themes, phone
  and desktop.
- **No new web libraries, and no new external servers, without review.** Tests never
  reach a third-party server: stub any new host in `tests/_setup.js`.
- **The wiki changes with the code.** If your change alters what the
  [wiki](https://github.com/msupino/NavigationApp/wiki) says, add a wiki patch to your pull
  request (see `AGENTS.md`, "Wiki").
- **Never commit secrets** (signing keys, passwords, tokens, service-account files).

## Using an AI coding agent?

Point it at [`AGENTS.md`](AGENTS.md); most agents read it on their own. It covers the
branch rules, the review markers a pull request needs before it can merge, the release
process and the project's UI rules.

### Tools the agent's machine needs

The commands in this guide use:

| Tool | For | Install |
|---|---|---|
| **git** | branches, commits, push | macOS: `xcode-select --install` · Debian/Ubuntu: `sudo apt install git` · Windows: [git-scm.com](https://git-scm.com/download/win) |
| **GitHub CLI** (`gh`) | sign in, open the PR, read CI | macOS: `brew install gh` · Debian/Ubuntu: `sudo apt install gh` · Windows: `winget install GitHub.cli` · others: [cli.github.com](https://cli.github.com/) |
| **Node.js 22** with npm | the Playwright tests (`npm ci`, `npx playwright ...`) | [nodejs.org](https://nodejs.org/) or a version manager (`nvm install 22`); CI uses 22 |
| **Python 3** | the local server (`python3 -m http.server`) | usually installed; otherwise [python.org](https://www.python.org/downloads/) |
| **Chromium for Playwright** | the browser the tests drive | `npx playwright install chromium` (after `npm ci`; on Linux add `--with-deps` for its system libraries) |

Check them with `git --version`, `gh --version`, `node --version`, `python3 --version`.
The store apps (`mobile/`) need more (JDK 21, Android SDK, Xcode); see
[`mobile/README.md`](mobile/README.md). A cloud agent brings its own machine and usually
has these already.

### Giving the agent GitHub access to open pull requests

The agent needs to push a branch and open a pull request. Give it the least access that
does that. Which way depends on who you are.

**You don't have write access (most contributors): work from a fork.**

1. Fork `msupino/NavigationApp` on GitHub.
2. Sign the agent's terminal in as **you**: `gh auth login` (GitHub CLI, browser login).
   Agents that run `git` and `gh` locally (Claude Code, Codex CLI, Cursor, ...) then act
   with your account.
   - Prefer a token? A **fine-grained** token can push to your fork but cannot open the
     pull request on this repository (it only reaches repositories you own). Use a
     **classic** token with only the `public_repo` scope, set it as `GH_TOKEN` in the
     agent's environment, and give it a short expiry.
3. The agent pushes its branch to your fork and opens the PR with
   `gh pr create --repo msupino/NavigationApp --base dev --head <you>:<branch> --draft`.
4. What to expect: on your **first** pull request, CI waits until a maintainer approves the
   run. A fork PR gets **no preview** (previews are built only for branches in this
   repository) and runs without the repository's secrets.

**Cloud agents** (an agent that runs on the vendor's servers, e.g. Claude Code on the web or
Codex): install the vendor's **GitHub App** on **your fork only** ("Only select
repositories"), not on all your repositories. Then open the pull request to this
repository from the fork as above.

**You maintain the repository: your own agent.**

- On your machine, `gh auth login` as yourself is enough.
- For an unattended agent, make a **fine-grained token** limited to *Only select
  repositories → msupino/NavigationApp*, with these repository permissions:

  | Permission | Access | Why |
  |---|---|---|
  | Contents | Read and write | push branches |
  | Pull requests | Read and write | open PRs, post the review markers |
  | Actions | Read | read CI runs and logs |
  | Commit statuses | Read | `gh pr checks` |
  | Workflows | Read and write | **only** if the agent edits `.github/workflows/` |
  | Metadata | Read | required, added automatically |

  Store it as `GH_TOKEN` in the agent's environment or with `gh auth login --with-token`.
  Set an expiry, and revoke it at *GitHub → Settings → Developer settings → Fine-grained
  tokens* when you stop using it.
- **This token can also merge.** Neither `dev` nor `main` requires an approving review,
  only passing checks, so anything with write access can merge its own green PR. The
  agent's rules forbid it (`AGENTS.md`); if you give write access to an agent or a second
  account you don't fully control, also turn on *Require a pull request before merging →
  Require approvals* for `dev` and `main`.
- Adding an agent as a **collaborator** (a separate bot account with the Write role) gives
  it previews and full CI like your own branches, with the same merge caveat.

**Never** paste a token into a chat, a prompt, an issue or a commit. Put it in the
environment or the `gh` credential store, and give it the shortest expiry that works.
