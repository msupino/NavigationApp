// @ts-check
// Every Android build downloaded all its libraries from Maven Central, which now and then refused a
// runner (HTTP 429) and failed it -- once in the middle of release 1.68. They are kept now
// (.github/actions/gradle-cache). What matters: every build that runs Gradle restores them first,
// and only dev and main write them, so a pull request cannot put anything into a release's.
const { test, expect } = require('./_setup');
const { readFileSync, readdirSync } = require('fs');
const { join } = require('path');

const dir = join(__dirname, '../.github/workflows');
const USE = 'uses: ./.github/actions/gradle-cache';

test('every workflow that runs Gradle restores the libraries before it does', () => {
  const builds = readdirSync(dir).filter((f) => /\.\/gradlew/.test(readFileSync(join(dir, f), 'utf8')));
  expect(builds.length).toBeGreaterThanOrEqual(3);
  for (const f of builds) {
    const s = readFileSync(join(dir, f), 'utf8');
    expect(s.indexOf(USE), f).toBeGreaterThan(0);
    expect(s.indexOf(USE), f).toBeLessThan(s.search(/^\s+\.\/gradlew/m));
  }
});

test('only builds of dev and main write them', () => {
  const a = readFileSync(join(__dirname, '../.github/actions/gradle-cache/action.yml'), 'utf8');
  expect(a).not.toMatch(/uses: actions\/cache@/);                // that one writes from anywhere
  const save = a.slice(0, a.indexOf('actions/cache/save@')).split('\n    - if:').pop() || '';
  expect(save).toContain("github.ref == 'refs/heads/main' || github.ref == 'refs/heads/dev'");
});
