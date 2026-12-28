# NavAid Mobile (Capacitor)

Native iOS and Android apps for NavAid, with their Wear OS (`android/wear/`) and Apple Watch
companions. The released apps are the **embedded** build (below): the web app is inside the
package, so NavAid starts with no network. On **Android** each web deploy reaches it as an
update bundle on the next launch; the **iOS** app has no over-the-air updater (App Review
2.5.2), so iOS gets web changes only with a new App Store build. Rebuild the native app only when the shell
itself changes: a Capacitor/plugin upgrade, manifest / permission changes, icons, or signing.
The committed `capacitor.config.json` is the **remote** development shell, which loads the
live site (`server.url = https://navaid.supino.org`).

Native bits baked into the shell:

- `@capacitor-community/background-geolocation` — Android foreground service
  so GPS track recording / live location keep running while the phone is
  locked (`docs/app/gps.js` falls back to plain `watchPosition` on the web).
  `capacitor.config.json` deliberately excludes it from `ios.includePlugins`:
  its Swift package targets Capacitor 7, while this shell and social login use
  Capacitor 8. iOS has its own plugin of the same name and contract in
  `ios/App/App/AppDelegate.swift` (CoreLocation, `UIBackgroundModes: location`), so the
  same `gps.js` keeps recording with the screen locked on both.
- iOS also carries Swift versions of the Android-only plugins: Barometer (CoreMotion),
  Gdl90 (UDP traffic), NavAidPrint (the system print sheet) and LocationQuality (speed /
  track accuracy, external receiver). iOS gives no satellite data, so GnssStatus has none.
- The iOS wrapper disables the idle timer while NavAid is active. This keeps the
  chart visible on older iPads that do not support the Web Screen Wake Lock API.
  Moving NavAid to the background restores the user's normal Auto-Lock behavior.
- Android manifest: fine/coarse location, `FOREGROUND_SERVICE(_LOCATION)`,
  `POST_NOTIFICATIONS`.
- `webDir` is the tiny `shell/` stub — packaged only so `cap sync` has a
  webDir; the real app always comes from the server URL.
- Offline: the production site's service worker gives the shell offline
  support after the first online launch, including the *Extra layers →
  Download charts for offline* tile packs.

## Two builds: remote and embedded

The **embedded** build is what ships: the APK and the App Store app. It packages the web app
and pinned Leaflet assets, so it starts with no network at all, and the APK also carries the
CVFR chart at z7-z12 (~1,500 tiles, ~32 MB, `scripts/bundle-charts.mjs`; fetched once into
the git-ignored `mobile/.chart-cache/`). On first launch those tiles are copied into the same
on-device store the offline download fills; z13 remains a Wi-Fi download. The **remote**
config above is the development shell and the one committed.

```sh
npm run bundle:check   # validate local assets and dependency integrity
npm run embed          # docs + vendor + CVFR tiles -> mobile/www, sync iOS and Android
npm run remote         # restore remote configuration and sync native projects
```

Building the APK (JDK 21):

```sh
npm run embed
cd android && JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 ./gradlew assembleRelease
cd .. && node scripts/bundle-web.mjs --remote   # back to the committed config
```

Store versions are set by the Release workflow (below), not by hand: the numbers in
`android/app/build.gradle` are only the local build's, and must agree ("1.N" with N ==
`versionCode`).

Embedded CVFR downloads use the existing Filesystem plugin and load directly into the map
and magnifier without a service worker. Plates remain online at the production BYOP URL.
**Android is served at `https://navaid.supino.org`** (`--android-hostname`, the last step of
`npm run embed`), not Capacitor's default `https://localhost`. The APK before 1.9 loaded the live
site, so a pilot's saved routes, recordings and settings live under that address, and a WebView
keeps each address's storage apart: 1.9.0, served at localhost, opened on an empty app. At that
address every WebView request is answered from the package, so the update manifest is read with
the native HTTP client and approach plates come from `raw.githubusercontent.com`. The embedded app
also unregisters the old APK's service worker. iOS stays at `capacitor://localhost` (its native
origin policy trusts only that), so shared route and follow-me links always name
`https://navaid.supino.org/`. After a bare `npx cap sync`, run
`node scripts/bundle-web.mjs --android-hostname` again.

**Updates without a new APK.** Every production deploy (`.github/workflows/deploy.yml`) runs
`scripts/build-ota.mjs` on the assembled site and publishes `/ota/navaid-1.0-<sha>.zip` and
`/ota/manifest.json`. `docs/app/ota.js` fetches the manifest on Wi-Fi, downloads and verifies
the zip, and installs it on the NEXT cold start -- never mid-flight -- rolling back if the new
bundle does not come up. Update zips carry the web app only, not the chart tiles. Native
changes (plugins, permissions) still need a new store build. Android only: the iOS project
leaves `@capgo/capacitor-updater` out, and `scripts/validate-capacitor.mjs` fails the build if
it comes back.

See [appstore/README.md](appstore/README.md) for archive validation and device checks.

## First setup

```sh
cd mobile
npm install
npm run sync       # validates the config, then cap sync
```

## Android build

Prereqs: Android SDK at `~/Library/Android/sdk`, **JDK 21** (Capacitor 8
fails on older with `invalid source release: 21`; Homebrew:
`/opt/homebrew/opt/openjdk@21`).

Releases go through the stores only (see *Release to the stores*); there are no public APKs.

```sh
cd mobile/android
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME="$HOME/Library/Android/sdk"

./gradlew assembleDebug     # -> app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleRelease   # -> app/build/outputs/apk/release/app-release.apk (signed, below)
```

If Gradle can't find the SDK, put `sdk.dir=/Users/<you>/Library/Android/sdk`
in `mobile/android/local.properties` (gitignored).

### Release signing

`app/build.gradle` reads `mobile/android/keystore.properties` (gitignored):

```properties
storeFile=/absolute/path/to/your/navaid-release.jks
storePassword=…
keyAlias=navaid
keyPassword=…
```

Keep the keystore and its passwords outside the repository, preferably in a password
manager or protected signing service. Do not document maintainer-specific secret paths.
**Back the keystore up**: updates must be signed with the same key; losing it
means every phone must uninstall/reinstall. Without `keystore.properties`,
`assembleRelease` still builds, just unsigned (CI-safe). Debug builds use the
machine's throwaway `~/.android/debug.keystore` — a phone can't switch
between debug- and release-signed installs without uninstalling first.

### Release to the stores

One workflow releases **both platforms together**, so their versions stay aligned:
Actions → **Release (Android, watch, iOS)** (`.github/workflows/release.yml`), run from `main`.

- **Android:** builds the phone app and the Wear OS app, signs them (repository secrets),
  and uploads them to Google Play, by default to internal testing and Wear internal.
- **iOS:** embeds, archives and uploads the iPhone app with its Apple Watch app to TestFlight
  (`ios-testflight.yml`).
  External testers get it only with the `external` box on, or later with **TestFlight external**
  (`testflight-external.yml`); Apple reviews the first build of every version for them.
- **Versions:** `versionCode` = Play's highest + 1 unless typed in; `versionName` and the iOS
  marketing version are "1.<code>".
- **Drafts:** Play uploads are drafts by default. A person reviews and rolls them out in
  Play Console, and submits the TestFlight build in App Store Connect.
- **Minified:** the Android release is shrunk by R8. Anything that native code or reflection
  finds by name needs a keep rule in `android/app/proguard-rules.pro`. The *Android release
  launch* check (`.github/workflows/android-launch.yml`) opens the minified release on an
  emulator for every PR that touches the Android app or its plugins.
- **No public APKs.** A test build for someone outside Play goes in a private draft GitHub
  release.

## iOS

The `ios/` project exists (bundle id `org.supino.navaid`). Building needs
Xcode + CocoaPods (`brew install cocoapods`) and an Apple ID in Xcode
(free = own-device installs that expire weekly; the $99/yr program adds
TestFlight/App Store). `Info.plist` lists `navaid.supino.org` under
`WKAppBoundDomains` so the site's service worker (offline + chart packs)
works inside WKWebView. The matching Capacitor
`ios.limitsNavigationsToAppBoundDomains` option must remain enabled; WebKit
otherwise rejects the native JavaScript bridge on the remote page. Foreground
**Show location** and GPS track recording use the native BackgroundGeolocation plugin and
the when-in-use permission declared in `Info.plist`; started in the foreground, iOS keeps it
running with the screen locked (`UIBackgroundModes: location`).

The native iOS and Android apps can poll an HTTP simulator bridge on the local
network. Those requests use Capacitor's native HTTP client instead of mixed-content
WebView fetch. iOS declares local-network access without disabling App Transport
Security globally; Android opts into cleartext transport in its manifest. Enter the
simulator computer's LAN address; `localhost` means the phone or tablet itself.

## Notes

- The web app detects the shell (`isNativeCapacitorShell()` in
  `docs/app/ui.js`) via the injected `window.Capacitor` bridge. No third-party
  analytics runtime is loaded. The service worker DOES register inside the
  remote-URL shell — offline depends on it; only the legacy local-origin
  (`app.navaid.local`) shell skips it.
- Contract tests: `tests/capacitor-mobile.spec.js` +
  `mobile/scripts/validate-capacitor.mjs` (run via `npm run sync`).
- Native checks: `cd android && ./gradlew testDebugUnitTest` validates Android
  discovery parsing. CI also compiles the iOS simulator app without code signing.
