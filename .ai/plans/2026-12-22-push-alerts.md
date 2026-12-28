# Push alerts (Cloudflare Worker) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Instant NOTAM / SIGMET push notifications to the installed app, matched per device by a Cloudflare Worker that the data workflows call right after publishing.

**Architecture:** New Worker `relay/push/` (D1 storage, FCM HTTP v1 for Android, APNs for iOS). `notam.yml` / `aviation-data.yml` POST a signed `/v1/publish` after a changed publish. The app registers its token + home base + route through `@capacitor/push-notifications` behind a new opt-in toggle; the on-device runner goes quiet while push is registered.

**Tech Stack:** Cloudflare Workers + D1, WebCrypto (RS256 / ES256 JWT), Capacitor 8 `@capacitor/push-notifications`, Playwright node-side specs.

**Spec:** `.ai/specs/2026-12-22-push-alerts-design.md`

## Global Constraints

- No secret in the repo: `FCM_SERVICE_ACCOUNT`, `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `HOOK_SECRET` are Worker secrets; `PUSH_HOOK_SECRET`, `GOOGLE_SERVICES_JSON` are GitHub secrets; `google-services.json` is never committed (add to `.gitignore`).
- Stored per device only: token, platform, lang, home, ends, route (3 decimals, ≤100 points), etd, updated_at. No IP beyond the per-minute rate bucket.
- Push is opt-in, **off by default**, per device: key `navaid.pushAlerts`, declared device-local in `docs/app/gdrive.js`.
- Worker URL from tunable `pushWorkerUrl` (type `text`, default `''`); empty → toggle dimmed with reason.
- Notification text and matching identical to `mobile/shell/runners/notam-alerts.js`.
- Retention: route/ends cleared at etd + 12 h; device deleted after 30 days without update; `announced` rows older than 30 days deleted.
- Request body ≤ 16 KB; 30 registrations / minute / IP.
- No new cron trigger (Workers Free: 4 of 5 used).
- EN + HE for every new string, app's own labels; HE Latin runs isolated.
- PR stays **draft**. Delivery: Worker manual deploy + store build (phone + Wear + iOS release run).

## Review Focus

1. Device registers with a route whose ETD is unset → route kept, cleared only by the 30-day rule (not deleted at "etd + 12 h" of NaN). Test in Task 2.
2. NOTAM feed fetch fails during publish → 502 response, nothing marked announced, no device deleted. Test in Task 3.
3. FCM access token / APNs JWT reused across devices in one publish (one signing per publish, not per device). Test in Task 4.
4. The pilot turns push off while offline → local runner resumes at once (`push:false` sent to runner before the DELETE resolves). Test in Task 6.
5. Hebrew device gets Hebrew text from the server push. Test in Task 3.

---

**Before Task 1:** refresh dev from main, branch `push-alerts` off dev; the spec and this plan are the branch's first commit.

### Task 1: Matching module (port of the runner) with parity test

**Files:**
- Create: `relay/push/match.mjs`
- Test: `tests/push-worker.spec.js`

**Interfaces:**
- Produces: `inForce(n, nowMs) -> bool`, `touchesRoute(n, route:[[lat,lng]]) -> bool`, `sigmetInForce(s, nowMs) -> bool`, `sigmetKey(s) -> string`, `TEXT` (`{en, he}` as the runner), `notamMatches(device, notams, nowMs) -> {route: Notam[], home: Notam[]}`, `sigmetMatches(device, sigmets, nowMs) -> Sigmet[]`, `body(lines:string[], t) -> string` (`a · b · c · and N more`).

- [ ] Step 1: Test `match: parity with the on-device runner` — load the runner source in a `vm` context with stub `addEventListener`/`CapacitorKV`/`CapacitorNotifications`, run both on a fixture set (circle near a leg, circle far, polygon holding a waypoint, polygon crossing a leg, line crossing, expired NOTAM, future NOTAM, home-base NOTAM, end-field NOTAM, SIGMET over route, SIGMET expired) and `expect(port).toEqual(runner)` per item. Test `match: body caps at three lines` → `'A · B · C · and 2 more'` / HE `'ועוד 2'`.
- [ ] Step 2: Run `npx playwright test tests/push-worker.spec.js` → FAIL (module missing).
- [ ] Step 3: Write `match.mjs` as ES module, same rules as runner (route-or-end first, else home; SIGMET only with route ≥ 2 points).
- [ ] Step 4: Re-run → PASS.
- [ ] Step 5: Commit `Push worker: NOTAM/SIGMET matching, ported from the on-device runner`.

### Task 2: Worker — device registration and D1 store

**Files:**
- Create: `relay/push/worker.mjs`, `relay/push/store.mjs`, `relay/push/schema.sql`, `relay/push/wrangler.toml`
- Test: `tests/push-worker.spec.js`

**Interfaces:**
- Consumes: Task 1 `notamMatches`, `sigmetMatches`, `sigmetKey`.
- Produces: `export default { fetch(req, env, ctx) }`; `handle(req, deps) -> Response` where `deps = {db, fetch, now, sign?, log}` (db is a D1-like `{prepare(sql).bind(...).run()/all()/first()}`; tests pass an in-memory `better-sqlite3`-free fake built on a JS Map — no new dependency). Store: `upsertDevice(db, dev)`, `deleteDevice(db, token)`, `listDevices(db)`, `markAnnounced(db, token, ids:string[], nowMs)`, `announcedSet(db, token) -> Set`, `cleanup(db, nowMs)`, `rateOk(db, ip, nowMs) -> bool`.
- Schema: `devices(token TEXT PRIMARY KEY, platform, lang, home, ends TEXT /*json*/, route TEXT /*json*/, etd INTEGER NULL, updated_at INTEGER)`, `announced(token, id, at, PRIMARY KEY(token,id))`, `rate(bucket TEXT PRIMARY KEY, n INTEGER)`.
- wrangler.toml: `name = "navaid-push"`, `main = "worker.mjs"`, `workers_dev = true`, `[[d1_databases]] binding = "DB"`, `database_name = "navaid-push"`, `database_id = "REPLACE_AFTER_d1_create"`, vars `APNS_TOPIC = "org.supino.navaid"`, `APNS_HOST = "api.push.apple.com"`, no `[triggers]`.

- [ ] Step 1: Tests: `register: stores rounded route, caps 100 points, uppercases ICAOs`; `register: rejects bad platform / token / ICAO with 400`; `register: body over 16 KB → 413`; `register: 31st in a minute from one IP → 429`; `register: known ids and currently matching NOTAMs are marked announced (no flood)` (feed stubbed via deps.fetch); `unregister: DELETE removes device and its announced rows`; `cleanup: route cleared at etd+12h, kept when etd null, device gone after 30 days, announced >30 days gone`; `GET / → 404` (nothing else answers).
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement routes `POST /v1/devices`, `DELETE /v1/devices`, CORS only for `https://navaid.supino.org`, `capacitor://localhost`, `https://localhost`.
- [ ] Step 4: Run → PASS.
- [ ] Step 5: Commit `Push worker: device registration in D1`.

### Task 3: Worker — signed publish, matching, announced-once

**Files:**
- Modify: `relay/push/worker.mjs`
- Create: `relay/push/send.mjs` (interface only here; Task 4 fills it)
- Test: `tests/push-worker.spec.js`

**Interfaces:**
- Produces: `POST /v1/publish` body `{kind:'notam'|'sigmet'}`, header `X-NavAid-Signature: sha256=<hex HMAC of raw body with env.HOOK_SECRET>`. Feed URLs as the runner's `NOTAM_URL`/`SIGMET_URL`. `send(device, {title, body, kind}, ctx) -> Promise<'ok'|'gone'|'error'>` from `send.mjs`; ctx holds cached auth.
- Notification ids per kind: route NOTAMs, home NOTAMs, SIGMETs → separate pushes with `collapseKey`/`apns-collapse-id` `notam-route` / `notam-home` / `sigmet`.

- [ ] Step 1: Tests: `publish: missing/wrong signature → 401, nothing sent`; `publish: one push per kind per device, route before home`; `publish: second publish of same feed sends nothing`; `publish: Hebrew device gets Hebrew title` (Review Focus 5); `publish: send 'gone' deletes the device`; `publish: feed fetch fails → 502, no announced rows, no device deleted` (Review Focus 2); `publish: runs cleanup`.
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement; compare signature with constant-time compare; mark announced only after `send` returns `ok`.
- [ ] Step 4: Run → PASS.
- [ ] Step 5: Commit `Push worker: signed publish matches devices and pushes once`.

### Task 4: Worker — FCM v1 and APNs senders

**Files:**
- Modify: `relay/push/send.mjs`
- Create: `relay/push/README.md`
- Test: `tests/push-worker.spec.js`

**Interfaces:**
- Consumes: env `FCM_SERVICE_ACCOUNT` (JSON with `client_email`, `private_key`, `project_id`), `APNS_KEY` (PEM p8), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC`, `APNS_HOST`.
- Produces: `fcmToken(env, deps) -> Promise<string>` (OAuth JWT-bearer to `https://oauth2.googleapis.com/token`, scope `https://www.googleapis.com/auth/firebase.messaging`), `apnsJwt(env, nowMs) -> Promise<string>` (ES256, `kid`, `iss`, `iat`); `send` posts to `https://fcm.googleapis.com/v1/projects/{project_id}/messages:send` or `https://{APNS_HOST}/3/device/{token}` (`apns-push-type: alert`, `apns-topic`, `apns-priority: 10`). Result mapping: 200 → ok; FCM 404 `UNREGISTERED` / APNs 410 or 400 `BadDeviceToken` → gone; else error.

- [ ] Step 1: Tests with a test-generated RSA and EC key pair (WebCrypto in Node): `send: FCM request shape and Bearer token`; `send: APNs request shape, JWT verifies with the public key`; `send: one OAuth exchange and one APNs JWT per publish for many devices` (Review Focus 3); `send: 404 UNREGISTERED and 410 map to gone`.
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement; tokens cached on ctx for ≤ 55 min.
- [ ] Step 4: Run → PASS. README: what is stored, retention, `npx wrangler d1 create navaid-push`, `npx wrangler d1 execute navaid-push --remote --file schema.sql`, the five `wrangler secret put`, deploy, then set gist `pushWorkerUrl`.
- [ ] Step 5: Commit `Push worker: FCM v1 and APNs delivery`.

### Task 5: Workflows call publish

**Files:**
- Modify: `.github/workflows/notam.yml`, `.github/workflows/aviation-data.yml`
- Test: `tests/push-worker.spec.js`

**Interfaces:**
- Consumes: Task 3 `/v1/publish` contract. Gist key `pushWorkerUrl` (read like `notamWorkerUrl` in `notam.yml`); secret `PUSH_HOOK_SECRET`.

- [ ] Step 1: Test `workflows: notam.yml and aviation-data.yml post a signed publish after a changed publish, continue-on-error` — parse YAML text: a step with `continue-on-error: true`, `if:` on the publish-changed output, `openssl dgst -sha256 -hmac`, header `X-NavAid-Signature`, kind `notam` / `sigmet`; skips when the URL or secret is empty.
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Add the step (expose a `changed` output from the publish step if none exists).
- [ ] Step 4: Run → PASS.
- [ ] Step 5: Commit `Data workflows: tell the push worker after a changed publish`.

### Task 6: App — opt-in toggle, registration, runner hand-off

**Files:**
- Create: `docs/app/push-alerts.js` (loaded in `docs/index.html` after `notam-alerts.js`)
- Modify: `docs/index.html` (toggle under `#notam-alerts-cb`), `docs/app/core.js` (tunable `pushWorkerUrl` in the alerts group; strings), `docs/i18n/he/strings.js`, `docs/app/notam-alerts.js` (payload `push`), `mobile/shell/runners/notam-alerts.js` (skip when `push`), `docs/app/gdrive.js` (device-local key)
- Test: `tests/push-alerts.spec.js`, `tests/notam-alerts.spec.js`

**Interfaces:**
- Consumes: Task 2 `/v1/devices`. `etdInstant()`, `pilotRead().homeBase`, `state.waypoints`.
- Produces: `NavAid.pushAlerts = { sync(force), registered() -> bool }`; `registered()` true when last successful register < 36 h (`navaid.pushAlertsAt`, device-local). `notam-alerts.js` payload gains `push: NavAid.pushAlerts.registered()`.
- Strings: `tbPushAlerts: 'Instant alerts (via NavAid server)'`; `tbPushAlertsTitle: 'Sends your home base, loaded route and departure time to the NavAid alert server, so a new NOTAM or SIGMET reaches you within minutes. Deleted 12 hours after departure, or after 30 days unused. Off by default. This device only.'`; `tbPushAlertsUnavailable: 'Not available yet: the alert server is not set up.'`; reuse `tbNotamAlertsAppOnly` in a browser. HE: `'התראות מיידיות (דרך שרת NavAid)'`, matching title in the app's wording, `'עדיין לא זמין: שרת ההתראות לא הוגדר.'`.
- Element id `push-alerts-cb`, class `navtoggle`, dimmed (`disabled` + title reason) when not native, when `pushWorkerUrl` is empty, or when the NOTAM alerts toggle is off.

- [ ] Step 1: Tests (Capacitor stubbed: `PushNotifications.requestPermissions/register/addListener('registration')`, `fetch` recorded): `push: off by default and dimmed in a browser with reason`; `push: dimmed with reason when pushWorkerUrl empty`; `push: on → registers token, platform, lang, home, ends, route, etd`; `push: route change re-registers once (debounced)`; `push: off → runner gets push:false before DELETE resolves, then DELETE sent` (Review Focus 4); `push: registered() false after 36 h`; `push: EN/HE strings present`. In `notam-alerts.spec.js`: `runner: push:true skips NOTAM and SIGMET checks`.
- [ ] Step 2: Run both specs → FAIL.
- [ ] Step 3: Implement; re-register on change (2 s debounce) and daily; ETD sent as epoch ms or null.
- [ ] Step 4: Run both specs plus `tests/i18n*.spec.js tests/smoke*.spec.js` → PASS.
- [ ] Step 5: Commit `App: opt-in instant alerts register with the push worker`.

### Task 7: Native wiring (Android, iOS) and privacy page

**Files:**
- Modify: `mobile/package.json` (`@capacitor/push-notifications` ^8), `mobile/ios/App/App/App.entitlements` (`aps-environment` = `production`), Debug entitlements variant if the project uses one, `.gitignore` (`mobile/android/app/google-services.json`), `.github/workflows/play-release.yml`, `ci.yml`, `android-launch.yml` (write `google-services.json` from `GOOGLE_SERVICES_JSON` when set), `docs/privacy.html` (+ HE if present), wiki patch `wiki-patches/2026-12-22-instant-alerts.patch`
- Test: `tests/push-alerts.spec.js`

- [ ] Step 1: Tests: `native: push plugin in mobile/package.json and cap sync config`; `native: aps-environment in App.entitlements`; `native: google-services.json ignored and written from secret only when set`; `privacy: describes the optional push service, fields, retention and Cloudflare; no longer says there is no NavAid server`.
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement; `npm install` in `mobile/` updates the lockfile; `npx cap sync` locally to confirm Android/iOS plugin registration.
- [ ] Step 4: Run spec → PASS; `cd mobile/android && ./gradlew -q :app:testDebugUnitTest :app:lintDebug` → PASS; `node mobile/scripts/validate-capacitor.mjs` → ok.
- [ ] Step 5: Commit `Native: push notifications plugin, APNs entitlement, privacy page`; wiki patch (Toolbar alerts EN/HE) in the same commit.

### Task 8: PR

- [ ] Open **draft** PR from `push-alerts` with `## Delivery` (Worker deploy steps, Firebase + Apple key steps, store build, Play Data safety / App Store labels), post code + UI review markers on head. Do not ready.
