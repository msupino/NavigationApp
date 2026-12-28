---
name: navaid-context
description: Standing context for NavAid work that the code doesn't say -- the companion X-Plane bridge repo, deferred ideas the user parked, the watch rules, and lines never to cross. Use at the start of NavAid work, and whenever the simulator bridge, SCVFR, the watches or a third-party asset comes up.
---

# NavAid context

The workflow skills: `pr-workflow`, `pr-review-gate`, `uiux-review-gate`, `wiki-update`,
`store-release`.

## Companion repo: the X-Plane bridge

"Connect to simulator" polls a plugin in **msupino/navaid-sim-bridge** (renamed from
cvfr-bridge on Dec 20): `navaid-sim-bridge.xpl`, `python/navaid-sim-bridge.py`,
`tools/navaid-sim-fake.py`. NavigationApp keeps a copy of the fake as
`scripts/fake-sim-bridge.py`; keep the two in step. Its control API (`GET/POST /control`) serves
the instructor station (`docs/app/simcontrol.js`), opt-in via the plugin's menu tick or
`--allow-control`. The plugin can't be built here (no X-Plane SDK): the user builds it on their
Mac with `c/build.sh`, and `c/test/run.sh` is the only local check. Treat real X-Plane behaviour
as untested until the user reports back.

## Parked by the user

- **SCVFR pilot check** (Dec 7, "skip for now"). It would need total hours (a flight-school page
  said PIC 150 h, Herzliya only, day only), not an expiry date. Don't build it unless the user
  brings it back, and confirm the rules against the Israeli AIP first.

## Watches (Pixel Watch / Apple Watch)

- Change both watches together (`mobile/android/wear`, `mobile/ios/NavAidWatchKit`) so they read
  the same; Wear has unit tests + Paparazzi locally
  (`JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 ./gradlew :wear:testDebugUnitTest`), Swift runs
  only on CI (apple-watch.yml).
- Labels on round faces stay on one line (`maxLines = 1`, no soft wrap; SwiftUI
  `lineLimit(1).fixedSize()`); map buttons fade together and come back on a tap.
- A watch change needs a store build (`store-release`).

## Never

- Enter the watch's PIN, or install anything on a device you weren't asked to.
- Commit third-party map tiles or other third-party assets.
- Name competitors in any repo artifact.
- Put the user's email, tokens, keystore passwords or service-account keys in a commit, a PR, a
  log line or any external request.
