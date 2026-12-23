// @ts-check
// One release button for the three apps (Android phone, Wear OS watch, iOS): the version is
// worked out once and every app is built with it. The name is the one in build.gradle (iOS must
// match it); the versionCode is Play's highest + 1 unless typed in -- a hand bump that was
// forgotten used to fail the upload as a duplicate. These cover the code arithmetic (not the
// network) and that the workflows pass the one version along.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const wf = (n) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', n), 'utf8');
const SCRIPT = path.join(ROOT, 'mobile', 'scripts', 'play-version-code.mjs');

test('the next code is above every phone code on Play, and never below the file', async () => {
  const { nextVersionCode } = await import(SCRIPT);
  // Nothing on Play above the file: the file's code.
  expect(nextVersionCode(32, [29, 30, 31])).toBe(32);
  // The file is behind Play (a release built with an override): one above Play.
  expect(nextVersionCode(32, [31, 32, 33])).toBe(34);
  // Watch codes are the phone's + 100000: a watch at 100040 means phone 40 was used.
  expect(nextVersionCode(32, [33, 100040])).toBe(41);
  expect(nextVersionCode(32, [])).toBe(32);
});

test('the Play answer is read from bundles, APKs and every track release', async () => {
  const { codesFrom } = await import(SCRIPT);
  const codes = codesFrom({
    bundles: { bundles: [{ versionCode: 31 }, { versionCode: 100032 }] },
    apks: { apks: [{ versionCode: 12 }] },
    tracks: { tracks: [{ track: 'internal', releases: [{ versionCodes: ['33'] }] }, { track: 'wear:internal', releases: [{}] }] },
  });
  expect(codes.sort((a, b) => a - b)).toEqual([12, 31, 33, 100032]);
  expect(codesFrom({ bundles: {}, apks: {}, tracks: {} })).toEqual([]);
});

test('the script never prints the service account', () => {
  const src = fs.readFileSync(SCRIPT, 'utf8');
  expect(src).not.toMatch(/console\.(log|error)\([^)]*(private_key|PLAY_SERVICE_ACCOUNT_JSON|credentials|sa\b)/);
});

test('one Release workflow: version once, then Android + watch and iOS with it', () => {
  const r = wf('release.yml');
  expect(r).toMatch(/workflow_dispatch:/);
  expect(r).toMatch(/version_code:/);
  // The version job, then the two release workflows, each given its outputs.
  expect(r).toMatch(/needs\.version\.outputs\.code/);
  expect(r).toMatch(/uses: \.\/\.github\/workflows\/play-release\.yml/);
  expect(r).toMatch(/uses: \.\/\.github\/workflows\/ios-testflight\.yml/);
  expect(r).toMatch(/secrets: inherit/);
  // Both callable, and still runnable on their own.
  for (const n of ['play-release.yml', 'ios-testflight.yml']) {
    expect(wf(n)).toMatch(/workflow_call:/);
    expect(wf(n)).toMatch(/workflow_dispatch:/);
  }
});

test('the code reaches Gradle and Xcode', () => {
  const play = wf('play-release.yml');
  expect(play).toMatch(/-PnavaidVersionCode=/);
  const ios = wf('ios-testflight.yml');
  expect(ios).toMatch(/CURRENT_PROJECT_VERSION="\$BUILD_NUMBER"/);
  const app = fs.readFileSync(path.join(ROOT, 'mobile/android/app/build.gradle'), 'utf8');
  expect(app).toMatch(/findProperty\('navaidVersionCode'\)/);
  const wear = fs.readFileSync(path.join(ROOT, 'mobile/android/wear/build.gradle'), 'utf8');
  expect(wear).toMatch(/findProperty\('navaidVersionCode'\)/);
});

// Play's own names for the Wear OS tracks, as its API listed them on the first Release run
// ("wear:qa" was refused: Track(s) "wear:qa" could not be found).
test('the watch tracks offered are ones Play has', () => {
  const PLAY_WEAR = ['wear:internal', 'wear:beta', 'wear:production'];
  for (const n of ['release.yml', 'play-release.yml']) {
    const offered = [...wf(n).matchAll(/'(wear:[a-z]+)'/g)].map(m => m[1]);
    expect(offered.length, n).toBeGreaterThan(0);
    for (const t of offered) expect(PLAY_WEAR, `${n}: ${t}`).toContain(t);
  }
  expect(wf('release.yml')).toMatch(/default: 'wear:internal'/);
});

// App Store Connect (ITMS-90725): from April 2027 uploads must be built with the iOS 27 SDK.
// GitHub's xcode-27 image carries it (macos-latest still defaults to Xcode 26.x).
test('the iOS build runs on the Xcode 27 image', () => {
  expect(wf('ios-testflight.yml')).toMatch(/runs-on: xcode-27\b/);
});

// Asked: "why is version name still 1.32?" -- only the code was automatic; the name was a hand
// edit in build.gradle that nobody made, so code 34 shipped as 1.32 again. The name now follows
// the code ("1.<code>": code 35 -> 1.35) unless one is typed in, and reaches all three apps.
test('the version name follows the code unless typed in, for all three apps', () => {
  const r = wf('release.yml');
  expect(r).toMatch(/version_name:/);
  expect(r).toMatch(/name="1\.\$code"/);
  expect(r).toMatch(/version_name: \$\{\{ needs\.version\.outputs\.name \}\}/);
  const play = wf('play-release.yml');
  expect(play).toMatch(/version_name:/);
  expect(play).toMatch(/:app:bundleRelease [^\n]*-PnavaidVersionName="\$APP_VERSION"/);
  expect(play).toMatch(/:wear:bundleRelease [^\n]*-PnavaidVersionName="\$APP_VERSION"/);
  const app = fs.readFileSync(path.join(ROOT, 'mobile/android/app/build.gradle'), 'utf8');
  expect(app).toMatch(/findProperty\('navaidVersionName'\)/);
  const wear = fs.readFileSync(path.join(ROOT, 'mobile/android/wear/build.gradle'), 'utf8');
  expect(wear).toMatch(/findProperty\('navaidVersionName'\)/);
  // iOS takes the name it is given; it no longer refuses one that differs from build.gradle.
  expect(wf('ios-testflight.yml')).not.toMatch(/differs from the Android app/);
});

// A Release on 2026-12-14 failed at the Play upload: "Changes cannot be sent for review
// automatically. Please set the query parameter changesNotSentForReview to true" (the app had a
// rejected update). Each upload now retries once with that flag, only after a refusal.
test('a Play upload Play will not send for review is committed for the Console instead', () => {
  const wf = fs.readFileSync(require('path').join(__dirname, '..', '.github/workflows/play-release.yml'), 'utf8');
  for (const id of ['play_phone', 'play_wear']) {
    const first = wf.match(new RegExp(`id: ${id}\\n[\\s\\S]*?status: [^\\n]*\\n`))[0];
    expect(first).toMatch(/continue-on-error: true/);
    expect(first).not.toMatch(/changesNotSentForReview/);
    expect(wf).toMatch(new RegExp(`steps\\.${id}\\.outcome == 'failure'[\\s\\S]*?changesNotSentForReview: true`));
  }
});

// Release 51259696730 (2026-12-23): Play answered "The service is currently unavailable" to the
// phone upload, and the flagged retry then failed with "changesNotSentForReview must not be set".
// A refusal is now first retried plainly, after a pause; the flag only once that fails too.
test('a Play upload is retried plainly before it is retried with the flag', () => {
  const wf = fs.readFileSync(require('path').join(__dirname, '..', '.github/workflows/play-release.yml'), 'utf8');
  const steps = wf.split(/\n      - name: /).slice(1);
  const byId = (id) => steps.find((st) => new RegExp(`\\n\\s+id: ${id}\\n`).test(st));
  for (const [id, pkg] of [['play_phone', 'org.supino.navaid'], ['play_wear', 'org.supino.navaid'], ['play_face', 'org.supino.navaid.watchface']]) {
    const retry = byId(`${id}_retry`);
    expect(retry, `${id}_retry`).toBeTruthy();
    expect(retry).toMatch(new RegExp(`if: \\$\\{\\{[^\\n]*steps\\.${id}\\.outcome == 'failure'`));
    expect(retry).toMatch(/continue-on-error: true/);
    expect(retry).toContain(`packageName: ${pkg}`);
    expect(retry).not.toMatch(/changesNotSentForReview|status: draft/);
    // A pause before it: a moment of Play being unavailable passes.
    const i = steps.indexOf(retry);
    expect(steps[i - 1]).toMatch(new RegExp(`steps\\.${id}\\.outcome == 'failure'[\\s\\S]*sleep \\d+`));
    // The last resort runs only when both failed.
    const last = steps[i + 1];
    expect(last).toMatch(new RegExp(`steps\\.${id}\\.outcome == 'failure' && steps\\.${id}_retry\\.outcome == 'failure'`));
  }
});

// By default ("auto") internal testing goes live to testers at once; any other track stays a draft.
test('internal testing is published at once by default, other tracks are drafts', () => {
  const path = require('path');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', '.github/workflows', f), 'utf8');
  const play = read('play-release.yml');
  const rel = read('release.yml');
  expect(rel).toMatch(/status:\n[^]*?options: \[auto, draft, completed\]\n\s*default: auto/);
  expect(play).toMatch(/status: \{ type: string, default: auto \}/);
  const ph = "${{ inputs.status != 'auto' && inputs.status || (inputs.track == 'internal' && 'completed' || 'draft') }}";
  const wr = "${{ inputs.status != 'auto' && inputs.status || (inputs.wear == 'wear:internal' && 'completed' || 'draft') }}";
  const fc = "${{ inputs.status != 'auto' && inputs.status || (inputs.face == 'internal' && 'completed' || 'draft') }}";
  const uploads = play.split('uses: r0adkll/upload-google-play@v1').slice(1);
  // Phone x3, watch app x3, watch face x3 (try, same again, last resort; the face's last is
  // always a draft: a draft Play app).
  expect(uploads).toHaveLength(9);
  uploads.forEach((u, i) => expect(u).toContain(`status: ${[ph, ph, ph, wr, wr, wr, fc, fc, 'draft'][i]}`));
  // The expression as GitHub evaluates it (a && b || c, non-empty strings).
  const ev = (status, track, internal) => (status !== 'auto' && status) || (track === internal ? 'completed' : 'draft');
  expect(ev('auto', 'internal', 'internal')).toBe('completed');
  expect(ev('auto', 'production', 'internal')).toBe('draft');
  expect(ev('auto', 'wear:internal', 'wear:internal')).toBe('completed');
  expect(ev('auto', 'wear:beta', 'wear:internal')).toBe('draft');
  expect(ev('draft', 'internal', 'internal')).toBe('draft');
  expect(ev('completed', 'production', 'internal')).toBe('completed');
});

// The upload action deprecated its single `track` input ("'track' is deprecated and will be
// removed in a future release. Please migrate to 'tracks'", seen on the 1.48 run): every upload
// names its track through `tracks`, so the release keeps working when the old input goes.
test('every Play upload names its track with tracks, not the deprecated track', () => {
  const play = fs.readFileSync(require('path').join(__dirname, '..', '.github/workflows/play-release.yml'), 'utf8');
  const uploads = play.split('uses: r0adkll/upload-google-play@v1').slice(1).map(u => u.split('\n      - ')[0]);
  expect(uploads).toHaveLength(9);
  uploads.forEach((u, i) => {
    expect(u).not.toMatch(/^\s+track:/m);
    // The face is a watch-only app: its tracks are the Wear form factor's (wear:internal), or
    // Play refuses it ("requires the Wear OS system feature ... remove this artifact", 1.51).
    expect(u).toContain(i < 6 ? `tracks: \${{ inputs.${i < 3 ? 'track' : 'wear'} }}` : 'tracks: wear:${{ inputs.face }}');
  });
});
