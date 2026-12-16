import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const app = process.argv[2];
assert(app, 'Usage: node scripts/verify-ios-app.mjs /path/to/App.app');
const config = JSON.parse(fs.readFileSync(path.join(app, 'capacitor.config.json'), 'utf8'));
assert.equal(config.webDir, 'www', 'App Store binary must use the embedded bundle');
assert.equal(config.server?.url, undefined, 'App Store binary must not load a remote app');
const privacy = fs.readFileSync(path.join(app, 'PrivacyInfo.xcprivacy'), 'utf8');
assert(privacy.includes('NSPrivacyAccessedAPITypes'), 'App privacy manifest is missing required-reason declarations');
const publicDir = path.join(app, 'public');
const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
assert(html.includes('window.__navaidEmbedded = true'), 'Missing embedded runtime marker');
assert(!['https://unpkg.com/', 'https://cdn.jsdelivr.net/'].some(url => html.includes(url)),
  'App still needs CDN dependencies');
for (const match of html.matchAll(/'(app\/[\w-]+\.js)'\s*\+\s*v/g)) {
  assert(fs.existsSync(path.join(publicDir, match[1])), 'Missing app module: ' + match[1]);
}
const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'vendor/manifest.json'), 'utf8'));
for (const asset of manifest) {
  const data = fs.readFileSync(path.join(publicDir, 'vendor', asset.path));
  assert.equal('sha384-' + createHash('sha384').update(data).digest('base64'), asset.integrity, asset.path);
}
// The app runs on iOS 15 (an iPad Air 2 among the testers), so a system framework that iOS 15
// does not have must be linked WEAK, or dyld kills the app before any code runs: 1.38 (38.9)
// crashed at launch with "Library not loaded: SwiftUICore" once the Live Activity code (ActivityKit
// -> SwiftUI -> SwiftUICore, iOS 16.1 / 18) went into the app target. -weak_framework in the
// App target's OTHER_LDFLAGS fixes it; this keeps it fixed. otool -l lists each linked library
// under LC_LOAD_DYLIB (required) or LC_LOAD_WEAK_DYLIB (optional).
const NEWER_THAN_IOS15 = ['ActivityKit', 'SwiftUICore', 'WidgetKit', 'AppIntents'];
const loads = execFileSync('otool', ['-l', path.join(app, 'App')], { encoding: 'utf8' });
const required = [];
let cmd = '';
for (const line of loads.split('\n')) {
  const c = /^\s*cmd (\S+)/.exec(line);
  if (c) { cmd = c[1]; continue; }
  const n = /^\s*name (\S+)/.exec(line);
  if (n && cmd === 'LC_LOAD_DYLIB') required.push(n[1]);
}
const hard = required.filter(lib => NEWER_THAN_IOS15.some(f => lib.includes('/' + f + '.framework/')));
assert.deepEqual(hard, [], 'Linked as required but missing on iOS 15 (add -weak_framework): ' + hard.join(', '));
console.log('Embedded iOS app verified: privacy manifest, local scripts, pinned vendor assets, iOS 15 links.');
