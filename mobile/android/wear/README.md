# NavAid for Wear OS

A companion watch app (Pixel Watch and other Wear OS 3+ watches). The phone works out the route and
the position; the watch shows them at a glance, the way a phone navigation app mirrors to a watch.

## What it shows

Two pages, swiped sideways:

1. **Next waypoint**: an arrow toward it (relative to the track, so straight up = dead ahead), its
   name, the distance, ETE and bearing (magnetic, or true after a tap on it), then GS and altitude, and the destination with
   its distance and ETE.
2. **Map**: the chart (the phone's layer, or the watch's own choice from the layers button) under
   the route, around the aircraft, track-up by default (the arrow / "N" button switches to
   north-up), zoomed so the next waypoint sits at 70% of the radius; the crown zooms (or the range
   button: Auto / 5 / 10 / 20 NM), a drag moves the map (the centre button brings it back). The
   buttons fade 3 s after the last touch (a tap brings them back; they stay with TalkBack on).
   Layers: the app's four charts (fetched ahead along the route, for flights without reception),
   and Satellite / OpenStreetMap (only what is on screen -- they need a connection). Without a position from the phone: the watch's own
   GPS, else browsing the chart.

Plus "open NavAid on your phone", "no position" and "phone not updating" (nothing for 20 s).

## How it gets its data

```
docs/app/wear.js  --(Capacitor)-->  WearBridgePlugin.java  --(Wear Data Layer)-->  NavRepository.kt
   (the page)                        (phone app, :app)                              (watch, :wear)
```

- `docs/app/wear.js` builds two small JSON messages on each position fix (at most once a second):
  `nav` (position, track, GS, altitude, next waypoint, destination) and `route` (the points, only
  when they change). Every figure is the phone app's own: `geo`, `gpsAlertLegIndex`, `gpsLastGS`,
  `toMagnetic`. Gist switch: `featureWear` (on by default; a browser or an older APK sends nothing).
- `WearBridgePlugin.java` puts them on the Data Layer as `/navaid/nav` and `/navaid/route`.
- The watch reads both when opened (so mid-flight it shows the picture at once) and listens while on
  screen. Message version `v: 1`; a watch that sees a version it does not know shows nothing rather
  than a misread figure.

The Data Layer only connects a phone app and a watch app with **the same package and the same
signing key**. Both are `org.supino.navaid`, signed by the same keystore (`keystore.properties`); on
Play, both get Play's app-signing key.

## Build and test

```bash
cd mobile/android
./gradlew :wear:testDebugUnitTest   # parsing, formatting, map projection, screen states, screenshots
./gradlew :wear:assembleRelease     # wear/build/outputs/apk/release/wear-release.apk
```

Screenshot tests (`ScreenshotTest.kt`, Paparazzi) render every screen on a small round face in
English and Hebrew to `wear/build/reports/paparazzi/debug/`. Paparazzi is pinned to
2.0.0-alpha02: later versions need AGP 9.

Needs a full JDK (17+, with `javac`).

## Install on a watch (sideload)

1. On the watch: Settings > Developer options > Wireless debugging, then pair.
2. `adb -s <watch> install wear/build/outputs/apk/release/wear-release.apk`
3. The phone must run an APK signed with the same key (the sideloaded release APK, not the Play one).

## Shipping on Play

Not wired yet. The watch app goes on the same Play listing as a Wear OS artifact: enable the Wear OS
form factor in the Play Console, then upload the watch bundle (`:wear:bundleRelease`) to a Wear OS
track. Its versionCode is `100000 + n`, so it never collides with the phone's.
