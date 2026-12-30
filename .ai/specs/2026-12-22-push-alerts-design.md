# Push alerts for NOTAMs and SIGMETs (Cloudflare Worker)

Status: design, awaiting approval. PR stays **draft** until the user says otherwise.

## Intent

Today the app's NOTAM / SIGMET alerts (#3225, #3348) are local notifications posted by an
on-device background runner (`mobile/shell/runners/notam-alerts.js`). The OS decides when it
runs; on iOS that can be hours late or never once the app is swiped away. Pilots should hear
about a new NOTAM on their route or at their home base within minutes of it being published.

## Decided by the user

- Build a **push server on Cloudflare**.
- **Personal alerts (option 2):** the phone sends its home base and loaded route; the server
  matches and sends a visible notification ("2 new NOTAMs at LLHZ"). Chosen over a silent
  wake-up broadcast because iOS drops silent pushes.
- Keep the PR **draft** for now.

## Goals

- A new NOTAM (not ended; one that has not started is told at once, with its start time -- changed
  2026-12-30) that touches the route (crosses it, or is at its first / last field),
  or is at the home base, reaches the phone within a few minutes of `notam.yml` publishing it.
- A SIGMET in force over the route, likewise after `aviation-data.yml` publishes it.
- Same rules and same notification text (EN / HE) as the on-device runner, so the pilot cannot
  tell which path delivered it.
- Each NOTAM / SIGMET announced to a device **once**.

## Non-goals

- Web push for the browser app (the web app has no background presence today either).
- Watch push (the watch gets what the phone shows, as today).
- Changing which NOTAMs count; the matching is a port of the runner's, not a redesign.

## Anti-goals (a failure even if it works)

- Any secret (Firebase service account, APNs key, hook secret) in the repo — it is public.
- Storing anything that identifies the pilot: no name, email, licence, Google account, IP log.
- Sending data without the pilot opting in. The privacy page today says "There is no NavAid
  server" and that flight plans never leave the device; that must be updated **in the same PR**,
  and push must be its own opt-in, off by default.
- Duplicate notifications (server push plus the local runner for the same NOTAM).
- A flood on first registration (announcing every NOTAM already in force).

## Constraints found in the repo

- Cloudflare is already in use: `relay/feeds` (Worker on cron, deployed by hand with
  `npx wrangler deploy`, secrets via `wrangler secret put`). Workers Free allows 5 cron triggers
  per account and **4 are used** — the push Worker must not need its own cron.
- Feeds: `notam-data/notam.json` (hourly, `notam.yml`), `sigmet-data/sigmet.json` (every 20 min,
  `aviation-data.yml`), both on raw.githubusercontent.com.
- Endpoint URLs live in the tuning gist, not the repo (`notamWorkerUrl` pattern).
- Android build already applies `com.google.gms.google-services` when `google-services.json`
  exists; it does not exist. iOS has no `aps-environment` entitlement.
- Changes under `mobile/` need a store build (both platforms, one release run).

## Approaches considered

1. **Wake-up broadcast** — server stores anonymous tokens only, pushes "feeds changed", phone
   matches locally. Most private; unreliable on iOS. *Rejected by the user.*
2. **Personal alerts** — server stores tokens plus home base / route, matches, sends visible
   pushes. *Chosen.*
3. Poll the feeds from the Worker on cron — rejected: no free cron slot, and slower than having
   the publishing workflow call the Worker right after it publishes.

Delivery transport (my call): **FCM HTTP v1 for Android, APNs directly for iOS**, using
`@capacitor/push-notifications`, which returns an FCM token on Android and an APNs token on iOS.
Routing iOS through Firebase would need the Firebase iOS SDK in the app for no gain. The Worker
signs both JWTs with WebCrypto (RS256 for the Google service account, ES256 for the APNs key).

Storage (my call): **Cloudflare D1** (SQLite). The publish run reads every device and writes
"announced" rows; D1's free tier (5M reads, 100k writes / day) fits, KV's 1k writes / day may not.

## Design

### Pieces

```
notam.yml / aviation-data.yml ──POST /v1/publish (HMAC)──▶ navaid-push Worker ──▶ FCM / APNs ──▶ phone
                                                              │  ▲
phone (app open) ──POST /v1/devices (register / update)──────┘  │
                                         D1: devices, announced ┘
```

### Worker `relay/push/` (`navaid-push`)

- `POST /v1/devices` — body `{token, platform: 'android'|'ios', lang: 'en'|'he', home, ends,
  route, etd, known}`. Upsert by token. `route` is rounded to 3 decimals (~100 m) and capped at
  100 points; `home` / `ends` are field codes (`^[A-Z0-9]{4,5}$`: ICAO or an Israeli strip's
  5-letter code; anything else -- a named waypoint, a free-text home -- is dropped, not refused);
  `known` (at most 500) is the NOTAM ids the app already holds — new ones go into `announced`, so
  nothing already visible is pushed. The answer says `deliverable`: the Worker holds the
  platform's credentials and the device's sends have not failed 3 publishes in a row. The app
  stands its own check down only when it is (and the runner itself ignores a push confirmation
  older than 36 h). At most 2000 devices (503 beyond).
  On first registration the Worker also marks every NOTAM / SIGMET currently in force that
  matches as announced (no flood).
- `DELETE /v1/devices` — body `{token}`. Called when the pilot turns push off, or NOTAM alerts /
  the feature turn off; retried until the server has it.
- `POST /v1/publish` — body `{kind: 'notam'|'sigmet'}`, header `X-NavAid-Signature` =
  HMAC-SHA256 of the body with `HOOK_SECRET`. The Worker fetches that feed itself (never trusts
  feed data in the request), matches every device, sends at most one notification per kind per
  device (route, else home; SIGMETs separately), records announced ids. Workers Free allows 50
  subrequests a call (D1 included): announced ids are read in one query and results written in
  one batch, at most 40 sends a call, then `{more: true}` -- the workflow calls again (≤ 10
  rounds). The workflow calls after every data push, changed or not, so failed sends retry.
- Matching: `relay/push/match.mjs`, a port of the runner's `touchesRoute` / `ended` / `startStamp` /
  `sigmetInForce` / `sigmetKey`. A parity test runs both on the same fixtures.
- Text: the runner's EN / HE strings, same `id ICAO · id ICAO · and N more` body.
- Clean-up on every publish: delete devices whose token FCM / APNs reports invalid
  (404/410 `UNREGISTERED` / `BadDeviceToken`); clear `route`/`ends` once `etd` + 12 h has passed;
  delete devices not updated for 30 days; `announced` rows older than 30 days.
- Abuse limits: body ≤ 16 KB, 30 registrations / minute per address via a D1 counter keyed by
  a salted SHA-256 of the address (never the address; earlier minutes dropped on each
  registration), unknown fields dropped. Worker logs off.
- Secrets (`wrangler secret put`): `FCM_SERVICE_ACCOUNT` (JSON), `APNS_KEY` (.p8),
  `APNS_KEY_ID`, `APNS_TEAM_ID`, `HOOK_SECRET`. Vars: `APNS_TOPIC = org.supino.navaid`,
  `APNS_HOST` (production / sandbox).
- `README.md` like `relay/feeds`: what it stores, deploy steps, secrets, D1 creation.

### Workflows

`notam.yml` and `aviation-data.yml` gain a last step, run only when the published file changed:
`curl` `POST /v1/publish` with the HMAC. URL from the tuning gist key `pushWorkerUrl`; secret from
the repo secret `PUSH_HOOK_SECRET`. A failure warns, never fails the data job.

### App

- `@capacitor/push-notifications` added. Android: `google-services.json` written at build time
  from a repo secret (`GOOGLE_SERVICES_JSON`), never committed; CI skips it when absent. iOS:
  `aps-environment` in `App.entitlements` (production for Release, development for Debug).
- Settings → Alerts: a new toggle **"Instant alerts (via NavAid server)"** under the existing
  alerts row, off by default, with a one-line caption saying what is sent (home base, route,
  departure time; deleted after the flight or 30 days). EN + HE.
- `docs/app/notam-alerts.js`: when the toggle is on and native, request permission, get the
  token, register; re-register (debounced) when route / home / ETD / language change and once a
  day; `DELETE` when turned off.
- Duplicates: while push is registered (last success < 36 h), `setWatch` tells the runner
  `push: true` and the runner skips NOTAM / SIGMET checks. If registration lapses, the local
  runner takes over again.
- Tapping a push opens the app (and the NOTAM panel, as the local notification does).

### Privacy and stores

- `docs/privacy.html` (+ HE if present): describe the optional push service, exactly the fields
  above, retention, Cloudflare as processor. Remove "There is no NavAid server" wording only as
  far as it becomes untrue.
- Manual steps for the user (listed in the PR): Firebase project + `google-services.json` secret;
  Apple Push key + App ID push capability; Play Data safety and App Store privacy labels
  ("location: approximate, app functionality, not linked to identity" for the route).

### Tests

- Worker: matching parity with the runner; register validation and rounding; publish signature
  required; one notification per kind; announced-once; first-registration no flood; invalid
  token deletes the device; ETD / 30-day clean-up. Run in Node with fetch / D1 mocked (as
  `tests/feeds-worker.spec.js` does for its worker).
- App: toggle off by default; register payload; re-register on route change; runner gets
  `push: true`; EN / HE strings; privacy page mentions the service.
- Workflows: publish step present, guarded by "changed", never fails the job.

### Delivery

Worker: manual `wrangler deploy` (and D1 create) by the user. App: store build on both
platforms. Wiki patch: Toolbar alerts section EN / HE.

## Left to the builder

File layout inside `relay/push/`, JWT caching (≤ 55 min), batching of FCM / APNs calls, exact
D1 schema, the mocks' shape.
