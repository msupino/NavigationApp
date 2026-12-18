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
