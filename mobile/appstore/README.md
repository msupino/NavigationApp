# App Store submission

Build the App Store release and its TestFlight candidate in **embedded** mode. Android
and development installs may use the remote shell. Test the same build that will be submitted.

```sh
cd mobile
npm ci
npm run bundle:check
npm run embed                    # bundle docs + pinned vendor assets; sync iOS and Android
# Archive in Xcode, validate, and upload the archive to App Store Connect.
node scripts/verify-ios-app.mjs /path/to/NavAid.xcarchive/Products/Applications/App.app
npm run remote                   # restore the remote development configuration
```

`mobile/www/` is generated. `mobile/vendor/` contains the existing pinned Leaflet libraries,
the wind layer's CSS and upstream license notices; Leaflet's stylesheet is in `docs/app/leaflet/`. Bundling verifies their SHA-384 hashes against
the manifest and web dependency pins, then rewrites only the generated HTML to local URLs.
`docs/index.html` keeps its CDN URLs and `?v=src` placeholders for Pages.

The embedded app uses the Filesystem plugin to store downloaded CVFR tiles in
`LIBRARY_NO_CLOUD/navaid-tiles-v1`. The map and magnifier read those files directly;
they do not need a service worker. Downloaded tiles are audited on launch. Other chart
layers, airfield plates, and live aviation feeds require a connection. Plates resolve to
`https://navaid.supino.org/byop/` because the large plate collection is not bundled.
Online aviation data refreshes on its own. The app's own JavaScript is frozen in the binary
-- unless a web bundle is published, below.

## From GitHub (no Mac)

`.github/workflows/ios-testflight.yml` does all of the above on a macOS runner: embed,
archive with automatic signing, verify, and upload to App Store Connect. It normally runs
as part of Actions -> **Release (Android, watch, iOS)**, which sets the version for both
platforms ("1.<code>", build "<code>.<run>"). It needs four repository secrets, listed at the top of the workflow
(an App Store Connect API key with the App Manager role, and the team ID), and the app
record for `org.supino.navaid` created in App Store Connect first.

### Submitting for review (App Store and Play production)

Actions -> **Store submit** (`.github/workflows/store-submit.yml`), once the Release workflow's
builds are on TestFlight (processed) and Play internal testing. First edit `release.json` in this
folder for the release: its `version`, What's New (`he`, `en-US`; at most 500 characters, Play's
limit) and the App Review notes paragraph. Run with the version and **submit** off:

- App Store: creates or reuses the version, sets What's New for the languages it has, appends the
  paragraph to the notes already there (never replacing them), attaches the newest processed build.
- Play: the phone and watch codes on internal testing become drafts on `production` and
  `wear:production`, with What's New (Hebrew is Play's `iw-IL`).

Check both consoles, then run again with **submit** on: the App Store version goes to App Review
and the Play releases to Google's review (all users, or a staged **rollout** below 100%). Apple
will not open a new version while the previous one is still in review; with managed publishing
on, Play needs "Send changes for review" pressed in Play Console.

## Web updates: only with a new build

The iOS app has **no** over-the-air updater. App Review rejected a build that carried one
(guideline 2.5.2, Dec 2026), so `@capgo/capacitor-updater` is left out of the iOS project and
`scripts/validate-capacitor.mjs` fails the build if it comes back. A web change reaches iPhone
and iPad users only with a new App Store build. Release it together with Android (the
**Release** workflow), so the versions stay aligned.

The Android app keeps its over-the-air updates (`docs/app/ota.js`, `scripts/build-ota.mjs`);
see `../README.md`.

## Submission checks

- [ ] Archive with Xcode 26 or later and the iOS 26 SDK or later; verify Apple's current
      [minimum SDK requirements](https://developer.apple.com/news/upcoming-requirements/).
- [ ] Set the version/build number and distribution signing for this submission.
- [ ] Run `verify-ios-app.mjs` against the archive's app, including its privacy manifest.
- [ ] Test the embedded build on iPhone and iPad: fresh launch, location allowed/denied,
      route creation/save/import/export, plates, optional Drive connection, and simulator discovery.
- [ ] Download CVFR until the app reports ready, terminate it, enable airplane mode,
      relaunch, and verify the route, map, and magnifier. Repeat after a build upgrade.
- [ ] Screenshots, both stores and both watches: run Store submit with `pictures: make`, look at
      its `store-pictures` artifact, then run it again with that run's id in `pictures_run`.
- [ ] Audit App Privacy answers against actual app and SDK data flows, including optional
      Google Drive and Follow Me. Reconcile the manifest and privacy policy with those answers.
- [ ] Confirm privacy URL `https://navaid.supino.org/privacy.html` and support URL
      `https://navaid.supino.org/about.html` are live and accurate.
- [ ] Confirm export-compliance answers; `ITSAppUsesNonExemptEncryption` is currently false.
- [ ] Paste the review notes, complete the age-rating questionnaire, and select Navigation.
- [ ] Confirm rights to distribute bundled libraries and aviation content.
- [ ] After the release is live, publish the matching web bundle (above), so the first web
      fix after submission does not need a second one.

CI compiles both the remote shell and an unsigned embedded Release simulator app, exercises
the native discovery origin policy, and verifies the built resources. It does not replace
signed-archive validation, physical-device testing, or App Store Connect setup.

## Review guidelines

Bundling provides a self-contained app shell; it does **not** guarantee acceptance under
[guideline 4.2](https://developer.apple.com/app-store/review/guidelines/#minimum-functionality).
Review evaluates the app's usefulness and experience, including its interactive flight
planning, location, native export, and offline functionality. Guideline 2.5.2 also addresses
code that introduces or changes functionality. Describe and test the actual submitted build.
