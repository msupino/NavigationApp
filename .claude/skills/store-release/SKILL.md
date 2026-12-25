---
name: store-release
description: Releasing NavAid to the stores -- one "Release (Android, watch, iOS)" run for phone + Wear OS + iOS with aligned versions, internal testing live at once, Play upload gotchas, no public APKs, and the Google Sign-In signing-lineage trap. Use when the user asks for a release, a new build or version, a store/TestFlight/Play upload, or a test APK, or when Drive sign-in fails only on the Play build.
---

# Store releases (NavAid)

## 1. Always all platforms, one run

The user, Dec 18: release iOS and Android **together**, so versions stay aligned. One
`release.yml` run ("Release (Android, watch, iOS)"):

```bash
gh workflow run release.yml --ref main -f android=internal -f wear=wear:internal -f face=internal -f ios=true
```

The NavAid watch face (`org.supino.navaid.watchface`, its own Play app) goes with every release
at the phone's version code (`face`, default internal since Dec 22).

- One version name (from `mobile/android/app/build.gradle`); the Play version code is automatic
  (Play max + 1, `mobile/scripts/play-version-code.mjs`, override input `version_code`). Watch
  code = phone + 100000; iOS build = `<code>.<run>`.
- Release from **main**, after the changes are there; never an iOS-only or Android-only run.
- Ask the user's OK before a release unless they asked for it ("release new build").
- Report afterwards: the jobs' results, the version and codes, and that internal testers have it.

## 2. Status: internal testing goes live at once

`status` defaults to **auto** (since #3336, Dec 21): Play internal testing (`internal`,
`wear:internal`) is uploaded **completed**, live to testers at once like TestFlight; alpha, beta
and production stay **draft**. `draft` / `completed` force either. Never `completed` for
production without an explicit OK. The Wear draft lives under the Wear OS form factor in Play
Console, which is why drafts were easy to miss.

## 2b. Production: drafts only, sent by hand

The user, Dec 22: "only automatic to internal tests". "Store submit" (`store-submit.yml`) only
prepares: the App Store version with What's New, notes and build, and the Play production /
Wear production draft. It has no submit switch. Sending for App Review or Play review is done
by the user in the consoles. Never send a production release yourself.

**iPhone external testers** get nothing by themselves: Apple reviews the first build of every version
(TestFlight App Review), and ours changes with each release. `external` is **off** by default; turn it
on (`-f external=true`) only when the user asks. For a version already in TestFlight, without a new
release: `gh workflow run testflight-external.yml --ref main -f version=1.65`. With more than one
external group, name it (`-f group=...`).

## 3. Play upload gotchas (`play-release.yml`)

- Needs the androidpublisher API enabled in the Google Cloud project, and the release service
  account invited with release rights in Play Console (else "The caller does not have permission").
- "Version code N has already been used": the code must exceed the last upload.
- Run with `charts=false` if the bundled CVFR tile fetch hits HTTP 429.
- The upload action takes `tracks:` (its `track:` is deprecated).

## 4. No public APKs

Google Play is the Android channel; every GitHub release was deleted on Dec 11 (tags kept). Never
publish a GitHub release with an APK. A test build goes up as a **draft** release titled
"Private APK - ... (do not publish)". A sideloaded build is upload-key signed and cannot install
over the Play build.

## 5. Google Sign-In fails only on the Play build

`[16] Account reauth failed` on the Play build while a sideloaded APK works: Play App Signing was
rotated, so the Play APK carries a signing **lineage**, and Google Sign-In anchors to the
**original** certificate. Register an Android OAuth client (one SHA-1 each) for the original
cert, not only the current one. To list the lineage on a device:
`adb shell dumpsys package org.supino.navaid` (`signatures` + `past signatures`). Use Google's
platform-tools adb (Debian's 34.0.4 cannot pair wirelessly). The OAuth privacy-policy URL must
be a clean 200: `https://navaid.supino.org/privacy`, not `/privacy.html` (it redirects).
