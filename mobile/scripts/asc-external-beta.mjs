#!/usr/bin/env node
// Give a TestFlight build to the external testers.
//
//   node mobile/scripts/asc-external-beta.mjs <version> [--build 65.120] [--group "Name"]
//        [--notes "What to test"] [--wait-min 45]
//   env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (the App Store Connect API key, .p8)
//
// Run by .github/workflows/testflight-external.yml. Internal testers get every upload; external ones
// get only a build added to their group and approved by TestFlight App Review, which Apple does in
// full for the first build of each version. So, for the build (the version's newest without --build):
//   1. finds the external group: the only one there is, or the one named;
//   2. waits until Apple has finished processing the build;
//   3. sets What to Test, when given, or when the build has none;
//   4. has testers told by themselves once it is approved;
//   5. sends it to TestFlight App Review, unless it is there or past it already;
//   6. adds it to the group.
// Running it again is safe. It never touches the App Store version.
import { pathToFileURL } from 'node:url';
import { BUNDLE_ID, connect } from './asc-api.mjs';

const list = (r) => (r && Array.isArray(r.data) ? r.data : []);
const enc = encodeURIComponent;
// externalBuildState, as Apple names them: with Apple or past the review already...
const SENT = new Set(['WAITING_FOR_BETA_REVIEW', 'IN_BETA_REVIEW', 'BETA_APPROVED', 'READY_FOR_BETA_TESTING', 'IN_BETA_TESTING']);
// ...and the only one a build can be sent from.
const SENDABLE = 'READY_FOR_BETA_SUBMISSION';

export async function sendExternal({ api, version, build, group, notes, waitMin = 45, log = console.log,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const app = list(await api('GET', `/v1/apps?filter[bundleId]=${enc(BUNDLE_ID)}&limit=1`))[0];
  if (!app) throw new Error(`No app with bundle id ${BUNDLE_ID} in App Store Connect`);

  // The group first: a wrong name should not wait half an hour to be found.
  const groups = list(await api('GET', `/v1/betaGroups?filter[app]=${app.id}&filter[isInternalGroup]=false&limit=50`));
  const names = groups.map((g) => `"${g.attributes.name}"`).join(', ');
  if (!groups.length) throw new Error('No external group in TestFlight: make one in App Store Connect first');
  const to = group ? groups.find((g) => g.attributes.name === group) : (groups.length === 1 ? groups[0] : null);
  if (!to) throw new Error(group ? `No external group "${group}"; there is ${names}` : `Several external groups: name one of ${names}`);

  let b = null;
  for (let left = waitMin; ; left--) {
    b = list(await api('GET', `/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${enc(version)}` +
      `${build ? `&filter[version]=${enc(build)}` : ''}&sort=-uploadedDate&limit=1`))[0] || null;
    const st = b && b.attributes.processingState;
    if (st === 'VALID') break;
    if (st && st !== 'PROCESSING') throw new Error(`Apple marked the build ${st}`);
    if (left <= 0) throw new Error(`${version}${build ? ` (${build})` : ''} is ${b ? 'still being processed' : 'not in App Store Connect'} after ${waitMin} minutes: run "TestFlight external" for it later`);
    if (left === waitMin) log(b ? 'Waiting for Apple to process the build...' : 'Waiting for the build to appear in App Store Connect...');
    await sleep(60e3);
  }
  const label = `${version} (${b.attributes.version})`;
  if (b.attributes.expired) throw new Error(`${label} has expired in TestFlight`);

  const detail = await api('GET', `/v1/builds/${b.id}/buildBetaDetail`);
  const state = detail.data.attributes.externalBuildState;
  if (state !== SENDABLE && !SENT.has(state)) throw new Error(`${label} cannot go to external testers: it is ${state}`);

  const locs = list(await api('GET', `/v1/builds/${b.id}/betaBuildLocalizations?limit=50`));
  const text = notes || (locs.some((l) => l.attributes.whatsNew) ? '' : `NavAid ${version}: fixes and improvements.`);
  if (text && locs.length) {
    for (const l of locs) await api('PATCH', `/v1/betaBuildLocalizations/${l.id}`, { data: { type: 'betaBuildLocalizations', id: l.id, attributes: { whatsNew: text } } });
  } else if (text) {
    await api('POST', '/v1/betaBuildLocalizations', { data: { type: 'betaBuildLocalizations', attributes: { locale: 'en-US', whatsNew: text },
      relationships: { build: { data: { type: 'builds', id: b.id } } } } });
  }
  if (!detail.data.attributes.autoNotifyEnabled) {
    await api('PATCH', `/v1/buildBetaDetails/${detail.data.id}`, { data: { type: 'buildBetaDetails', id: detail.data.id, attributes: { autoNotifyEnabled: true } } });
  }
  if (state === SENDABLE) {
    await api('POST', '/v1/betaAppReviewSubmissions', { data: { type: 'betaAppReviewSubmissions',
      relationships: { build: { data: { type: 'builds', id: b.id } } } } });
    log(`Sent ${label} to TestFlight App Review.`);
  } else log(`${label} is ${state} already.`);
  await api('POST', `/v1/betaGroups/${to.id}/relationships/builds`, { data: [{ type: 'builds', id: b.id }] });
  log(`Added ${label} to "${to.attributes.name}". Its testers get it once Apple approves it.`);
  return { version, build: b.attributes.version, group: to.attributes.name, submitted: state === SENDABLE };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const args = process.argv.slice(2);
    const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? String(args[i + 1] || '') : ''; };
    const version = args[0] || '', build = opt('--build');
    if (!/^\d+\.\d+(\.\d+)?$/.test(version)) throw new Error('usage: asc-external-beta.mjs <version like 1.65> [--build n] [--group name] [--notes text]');
    if (build && !/^\d+(\.\d+){0,2}$/.test(build)) throw new Error('--build must look like 65.120');
    const r = await sendExternal({ api: connect(), version, build, group: opt('--group').trim(), notes: opt('--notes').trim(),
      waitMin: Number(opt('--wait-min')) || 45 });
    console.log(JSON.stringify(r));
  } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
}
