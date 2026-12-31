# navaid-push — instant NOTAM / SIGMET / AIRMET alerts

A Cloudflare Worker with a D1 database. It sends a push notification to the installed app when
a new NOTAM touches the pilot's route, home base or a saved route marked *Notify me*, or a SIGMET
or AIRMET covers the loaded route, within minutes
of the feed being published. Spec: `.ai/specs/2026-12-22-push-alerts-design.md`.

| Who | Calls | When |
|---|---|---|
| The app | `POST /v1/devices` | the pilot turns on *Instant alerts*; route, home base, departure, marked saved routes, language or date format change; once a day |
| The app | `DELETE /v1/devices` | the pilot turns them off |
| `notam.yml`, `aviation-data.yml` | `POST /v1/publish` (HMAC-signed) | right after `notam.json` / `sigmet.json` / `airmet.json` |
| Anyone (the owner) | `GET /v1/status` | to check the setup: `curl https://navaid-push.marco-956.workers.dev/v1/status` |

`/v1/status` answers the deployed version and time, whether Android and iOS can push (yes/no:
their secrets are set), whether publishes are signed, and how many devices are registered per
platform. Never a token, secret, route or home base.

On a publish the Worker fetches the feed itself (it never trusts feed data in the request),
matches every device with the same rules as the app's on-device check (`match.mjs`, a port of
`mobile/shell/runners/notam-alerts.js`), sends at most one notification per kind per device
(route NOTAMs, home-base NOTAMs, saved-route NOTAMs, country-wide NOTAMs that give no area, SIGMETs, AIRMETs), and remembers what it announced. A NOTAM published
before it starts is announced at once, with its start time (UTC); an ended one never. An AIRMET is
announced once a day per hazard: the IMS reissues them every few hours under a new id.

A line of an alert says what the NOTAM is about (its own text, cut at a word), then its number and
start. The message also carries the NOTAM numbers (`notams`, comma-separated) and the alert's kind;
the app opens those on a tap (`docs/app/push-alerts.js`).

Android goes through Firebase Cloud Messaging (HTTP v1); iOS goes straight to APNs.

## What it stores

Per device that turned instant alerts on, and nothing else:

- the push token and platform (`android` / `ios`), the language (`en` / `he`) and the date
  format (`dmy` / `mdy` / `ymd`);
- the home base ICAO, the route's first and last field names, the route points rounded to
  3 decimals (~100 m, at most 100 points), the departure time;
- the saved routes marked *Notify me* (at most 10): name, first and last field names, points
  rounded as above;
- whether it wants reminders before a NOTAM starts;
- the ids of NOTAMs / SIGMETs / AIRMETs already announced to it, and of the reminders sent.

Reminders: every NOTAM publish (hourly) also looks for NOTAMs the device was already told about that
start within 24 hours, then within 12, and sends one notification for all that are due.

No name, email, account or IP address. Registrations are counted per address per minute (abuse
limit, 30 / minute) under a salted SHA-256 of the address (salt: `HOOK_SECRET`), never the address
itself; earlier minutes' counters are deleted on every registration. Worker logs
(`[observability]`) are off; `wrangler tail` still shows live requests while you watch.

**Retention:** the loaded route and its fields are cleared 12 hours after the departure time; a saved route when the phone next registers with its *Notify me* off; a device that
has not registered for 30 days is deleted; announced ids are kept 30 days. A token the push
service reports as invalid is deleted at once.

## Deploy

Same Cloudflare login as `relay/feeds`.

1. **Database.**

   ```bash
   cd relay/push
   npx wrangler d1 create navaid-push        # copy the database_id into wrangler.toml
   npx wrangler d1 execute navaid-push --remote --file schema.sql
   ```

   An older database needs the columns added since **before** the Worker that writes them is
   deployed (the older Worker ignores them): `date_format` (2026-12-30), `saved` (2026-12-30), then `remind` (2026-12-30):

   ```bash
   npx wrangler d1 execute navaid-push --remote --command "ALTER TABLE devices ADD COLUMN date_format TEXT NOT NULL DEFAULT 'dmy'"
   npx wrangler d1 execute navaid-push --remote --command "ALTER TABLE devices ADD COLUMN saved TEXT NOT NULL DEFAULT '[]'"
   npx wrangler d1 execute navaid-push --remote --command "ALTER TABLE devices ADD COLUMN remind INTEGER NOT NULL DEFAULT 1"
   ```

2. **Firebase (Android).** console.firebase.google.com → new project → add an Android app with
   package `org.supino.navaid` → download `google-services.json` and save it as the repo secret
   `GOOGLE_SERVICES_JSON` (the build writes it; never commit it). Project settings → Service
   accounts → *Generate new private key* → that JSON is `FCM_SERVICE_ACCOUNT` below.
3. **Apple (iOS).** developer.apple.com → Certificates, IDs & Profiles → Keys → new key with
   *Apple Push Notifications service (APNs)* → download the `.p8` (once only). Note the Key ID and
   the Team ID. Identifiers → `org.supino.navaid` → enable *Push Notifications*.
4. **Secrets.**

   ```bash
   npx wrangler secret put FCM_SERVICE_ACCOUNT   # paste the service-account JSON
   npx wrangler secret put APNS_KEY              # paste the .p8 contents
   npx wrangler secret put APNS_KEY_ID
   npx wrangler secret put APNS_TEAM_ID
   npx wrangler secret put HOOK_SECRET           # a long random string, e.g. openssl rand -hex 32
   ```

   Save the same `HOOK_SECRET` as the repo secret `PUSH_HOOK_SECRET`.
5. **Deploy:** `npx wrangler deploy`. It prints the `https://navaid-push.<account>.workers.dev`
   address.
6. **Turn it on:** set `pushWorkerUrl` in the tuning gist to that address. Until then the app's
   *Instant alerts* switch is dimmed and the workflows skip the call.

## Check

`npx wrangler tail navaid-push` while a workflow publishes shows one line per publish, e.g.
`[publish notam] {"devices":3,"sent":1,"gone":0,"errors":0}`.

## Limits

Workers Free: 100k requests / day, 10 ms CPU per request (waits on D1 and the push services are
not CPU). D1 Free: 5M row reads and 100k row writes / day. No cron trigger is used.
