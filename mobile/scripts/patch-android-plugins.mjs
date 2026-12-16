#!/usr/bin/env node
// Three Capacitor plugins still name `proguard-android.txt` in their own release block, which
// Android Gradle Plugin 9 refuses at configuration time ("no longer supported since it includes
// -dontoptimize"). All have minifyEnabled false, so the file is never applied: naming the
// optimize variant instead changes nothing in what gets built. Runs on every npm install
// (postinstall) until the plugins ship the change; a plugin that already has it is left alone.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGINS = [
  '@capacitor-community/background-geolocation',
  '@capacitor-community/screen-brightness',
  // NOTAM alerts with the app closed (#3225); 3.0.0 still names the old file.
  '@capacitor/background-runner',
];
const OLD = "getDefaultProguardFile('proguard-android.txt')";
const NEW = "getDefaultProguardFile('proguard-android-optimize.txt')";

export function patchSource(src) { return src.split(OLD).join(NEW); }

export function patchAll(base = root) {
  const done = [];
  for (const p of PLUGINS) {
    const f = join(base, 'node_modules', p, 'android', 'build.gradle');
    // Read without a separate exists-check (no check-then-use race): a plugin not installed is skipped.
    let src;
    try { src = readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    const out = patchSource(src);
    if (out !== src) { writeFileSync(f, out); done.push(p); }
  }
  return done;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const done = patchAll();
  if (done.length) console.log('AGP 9: proguard-android.txt -> proguard-android-optimize.txt in ' + done.join(', '));
}
