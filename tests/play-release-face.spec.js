// @ts-check
// The NavAid watch face (mobile/android/watchface, org.supino.navaid.watchface) is its own Play
// app. The release run uploads it beside the phone and the watch app when asked (`face`), with
// the phone's version, and -- while the Play app is still a draft, which accepts only draft
// releases -- retries as a draft instead of failing the run.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const root = path.join(__dirname, '..');
const wf = n => YAML.parse(fs.readFileSync(path.join(root, '.github/workflows', n), 'utf8'));
const steps = () => wf('play-release.yml').jobs['play-release'].steps;

test('release.yml offers the face and passes it to play-release.yml', () => {
  const rel = wf('release.yml');
  const opt = rel.on.workflow_dispatch.inputs.face;
  expect(opt.options).toEqual(expect.arrayContaining(['none', 'internal']));
  // Every release: phone, Wear app and watch face to internal testing at one version, live at
  // once (status auto) -- asked "match versions, automatic internal testing" (Dec 22).
  expect(opt.default).toBe('internal');
  expect(rel.on.workflow_dispatch.inputs.android.default).toBe('internal');
  expect(rel.on.workflow_dispatch.inputs.wear.default).toBe('wear:internal');
  expect(rel.on.workflow_dispatch.inputs.status.default).toBe('auto');
  expect(rel.jobs.android.with.face).toBe('${{ inputs.face }}');
  expect(String(rel.jobs.android.if)).toContain("inputs.face != 'none'");
  const pr = wf('play-release.yml').on;
  expect(pr.workflow_call.inputs.face.default).toBe('none');
  expect(pr.workflow_dispatch.inputs.face.options).toEqual(expect.arrayContaining(['none', 'internal']));
});

test('the face is built with the phone version and uploaded to its own package', () => {
  const s = steps();
  const build = s.find(x => /:watchface:bundleRelease/.test(String(x.run || '')));
  expect(build, 'face build step').toBeTruthy();
  expect(build.run).toMatch(/-PnavaidVersionCode="\$VERSION_CODE" -PnavaidVersionName="\$APP_VERSION"/);
  expect(String(build.if)).toContain("inputs.face != 'none'");
  const ups = s.filter(x => x.with && x.with.packageName === 'org.supino.navaid.watchface');
  expect(ups.length).toBe(3);
  for (const u of ups) {
    expect(u.with.releaseFiles).toBe('mobile/android/watchface/build/outputs/bundle/release/watchface-release.aab');
    expect(u.with.tracks).toBe('wear:${{ inputs.face }}');
  }
  // First try: the usual status; then the same again (Play briefly unavailable); last, after
  // two refusals, a draft (a draft Play app takes nothing else) not sent for review.
  expect(ups[0]['continue-on-error']).toBe(true);
  expect(String(ups[1].if)).toContain("steps.play_face.outcome == 'failure'");
  expect(ups[1].with.status).toBe(ups[0].with.status);
  expect(String(ups[2].if)).toContain("steps.play_face_retry.outcome == 'failure'");
  expect(ups[2].with.status).toBe('draft');
});

// Seen on 1.51: Play sends this app's changes for review by itself, and refuses an upload that
// asks it not to ("changesNotSentForReview must not be set"), so the draft retry never sets it.
test('the face\'s draft retry does not ask Play to hold back review', () => {
  const s = steps();
  const ups = s.filter(x => x.with && x.with.packageName === 'org.supino.navaid.watchface');
  for (const u of ups) expect(u.with.changesNotSentForReview).toBeUndefined();
});
