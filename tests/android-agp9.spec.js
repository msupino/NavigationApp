// @ts-check
// AGP 9 (#3193): the build tools and the plugin patch that lets them configure.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('two plugins naming proguard-android.txt are patched to the optimize file, once', async () => {
  const m = await import(path.join(__dirname, '..', 'mobile/scripts/patch-android-plugins.mjs'));
  const src = "release {\n  minifyEnabled false\n  proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'\n}";
  const out = m.patchSource(src);
  expect(out).toContain("getDefaultProguardFile('proguard-android-optimize.txt')");
  expect(out).not.toContain("'proguard-android.txt'");
  expect(m.patchSource(out)).toBe(out);
  expect(m.PLUGINS).toEqual(['@capacitor-community/background-geolocation', '@capacitor-community/screen-brightness', '@capacitor/background-runner']);
  // Runs on every install, so CI and the Release builds get it too.
  expect(JSON.parse(read('mobile/package.json')).scripts.postinstall).toBe('node scripts/patch-android-plugins.mjs');
});

test('the Android build is on AGP 9 with Gradle 9, and CI builds the release bundles', () => {
  expect(read('mobile/android/build.gradle')).toMatch(/com\.android\.tools\.build:gradle:9\./);
  expect(read('mobile/android/gradle/wrapper/gradle-wrapper.properties')).toMatch(/gradle-9\.[0-9.]+-all\.zip/);
  expect(read('.github/workflows/ci.yml')).toMatch(/:app:bundleRelease :wear:bundleRelease/);
});
