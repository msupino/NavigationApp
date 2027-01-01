#!/usr/bin/env node
// Prepare the App Store version of a release, and send it for review when asked.
//
//   node mobile/scripts/asc-submit.mjs <version> [--submit] [--resubmit] [--pictures DIR]
//   node mobile/scripts/asc-submit.mjs <version> --read     # its state, languages and pictures; changes nothing
//   env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (the App Store Connect API key, .p8)
//
// Run by .github/workflows/appstore-submit.yml. For the version (e.g. 1.50) it:
//   1. reuses the App Store version, or creates it (Apple refuses while another is in review);
//   2. sets What's New for each language the version has, from mobile/appstore/release.json,
//      which must name this version (old text is never sent);
//   3. appends this release's review notes to the notes already there, once -- what is there
//      (a demo account, the chart-permission statement) is never replaced;
//   4. attaches the newest build of this version that Apple has finished processing;
//   5. only with --submit, adds the version to a review submission and submits it.
//   --resubmit: the version is waiting for review: take it back, change it, and submit it again. It
//      loses its place in Apple's queue. An older version waiting there is taken back the same way
//      and becomes this one: Apple holds one at a time. One Apple has begun to review is left alone.
//   --pictures DIR: DIR's screenshots replace the version's (store-pictures.mjs).
// Nothing is written until every check has passed. No dependencies; the key is read, never
// printed, and the notes already in App Store Connect are not logged.
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BUNDLE_ID, connect } from './asc-api.mjs';
import { appleCounts, applePictures, appleUpload } from './store-pictures.mjs';

const EDITABLE = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
// Apple holds these until it is done with them; no new version can be opened meanwhile.
const WITH_APPLE = new Set(['WAITING_FOR_REVIEW', 'IN_REVIEW', 'READY_FOR_REVIEW', 'WAITING_FOR_EXPORT_COMPLIANCE',
  'PROCESSING_FOR_APP_STORE', 'PENDING_APPLE_RELEASE', 'PENDING_DEVELOPER_RELEASE', 'ACCEPTED']);
const NOTES_MAX = 4000;
const one = (r) => (r && r.data) || null;
const list = (r) => (r && Array.isArray(r.data) ? r.data : []);
const enc = encodeURIComponent;

export async function readVersion({ api, version }) {
  const app = list(await api('GET', `/v1/apps?filter[bundleId]=${enc(BUNDLE_ID)}&limit=1`))[0];
  const ver = app && list(await api('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${enc(version)}&limit=1`))[0];
  if (!ver) return { version, state: null };
  const locs = list(await api('GET', `/v1/appStoreVersions/${ver.id}/appStoreVersionLocalizations?limit=50`));
  return { version, state: ver.attributes.appStoreState, pictures: await appleCounts({ api, locs }) };
}

// api(method, path, body) -> parsed JSON (null for an empty answer); throws with .status.
export async function prepare({ api, release, version, submit, resubmit = false, pictures = null, put = undefined, wait = 5000, log = console.log }) {
  if (!release || release.version !== version) {
    throw new Error(`mobile/appstore/release.json is written for ${release && release.version}, not ${version}: update it first`);
  }
  const app = list(await api('GET', `/v1/apps?filter[bundleId]=${enc(BUNDLE_ID)}&limit=1`))[0];
  if (!app) throw new Error(`No app with bundle id ${BUNDLE_ID} in App Store Connect`);

  // Every read and check first.
  let ver = list(await api('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${enc(version)}&limit=1`))[0];
  // An older version still waiting is taken back too, and becomes this one (renumbered below).
  const mine = !!ver;
  if (!ver && resubmit) {
    const all = list(await api('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=20`));
    const withApple = all.filter((v) => WITH_APPLE.has(v.attributes.appStoreState));
    if (withApple.length === 1 && withApple[0].attributes.appStoreState === 'WAITING_FOR_REVIEW') ver = withApple[0];
  }
  const takeBack = !!(resubmit && ver && ver.attributes.appStoreState === 'WAITING_FOR_REVIEW');
  if (ver && !takeBack && !EDITABLE.has(ver.attributes.appStoreState)) {
    throw new Error(`Version ${version} is ${ver.attributes.appStoreState}: it can no longer be changed`);
  }
  const build = list(await api('GET', `/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${enc(version)}` +
    `&filter[processingState]=VALID&sort=-uploadedDate&limit=1`))[0];
  if (!build) throw new Error(`No processed build of ${version} yet: wait for Apple's processing after the upload, then run again`);

  // Review notes: what is there stays; this release's paragraph is added once.
  const add = String(release.reviewNotes || '').trim();
  const readNotes = async (id) => {
    let detail = null;
    try { detail = one(await api('GET', `/v1/appStoreVersions/${id}/appStoreReviewDetail`)); }
    catch (e) { if (e.status !== 404) throw e; }  // none yet
    const had = (detail && detail.attributes && detail.attributes.notes) || '';
    const notes = !add || had.includes(add) ? null : had.trim() ? `${had.trimEnd()}\n\n${add}` : add;
    if (notes && notes.length > NOTES_MAX) throw new Error(`Review notes would be ${notes.length} characters; Apple allows ${NOTES_MAX}. Shorten them in App Store Connect or release.json`);
    return { detail, notes };
  };

  if (takeBack) {
    await readNotes(ver.id);  // too long: said before anything is taken back
    const waiting = list(await api('GET', `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=WAITING_FOR_REVIEW&limit=2`));
    if (waiting.length !== 1) throw new Error(`Expected one submission waiting for review, found ${waiting.length}: nothing was changed`);
    await api('PATCH', `/v1/reviewSubmissions/${waiting[0].id}`, { data: { type: 'reviewSubmissions', id: waiting[0].id, attributes: { canceled: true } } });
    const was = ver.attributes.versionString;
    log(`Took ${was} back from review.`);
    for (let i = 0; ; i++) {  // Apple opens the version for changes a little later
      ver = one(await api('GET', `/v1/appStoreVersions/${ver.id}`));
      if (EDITABLE.has(ver.attributes.appStoreState)) break;
      if (i >= 40) throw new Error(`${was} was taken back from review but is still ${ver.attributes.appStoreState}: run again in a few minutes`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  // Apple keeps one open version at a time. One open under another number (App Store Connect's
  // first "1.0", or one started by hand) is renumbered and used; one still with Apple blocks.
  let other = null;
  if (!mine && ver) { other = ver; ver = null; }
  else if (!ver) {
    const all = list(await api('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=20`));
    const busy = all.find(v => WITH_APPLE.has(v.attributes.appStoreState));
    if (busy) {
      throw new Error(`Version ${busy.attributes.versionString} is ${busy.attributes.appStoreState}: Apple opens ${version} once it is done with it (release or withdraw it in App Store Connect), then run again`);
    }
    other = all.find(v => EDITABLE.has(v.attributes.appStoreState)) || null;
  }

  if (!ver && other) {
    const was = other.attributes.versionString;
    ver = one(await api('PATCH', `/v1/appStoreVersions/${other.id}`, { data: { type: 'appStoreVersions', id: other.id,
      attributes: { versionString: version } } })) || other;
    log(`Renumbered the open App Store version ${was} to ${version}.`);
  } else if (!ver) {
    try {
      ver = one(await api('POST', '/v1/appStoreVersions', { data: { type: 'appStoreVersions',
        attributes: { platform: 'IOS', versionString: version },
        relationships: { app: { data: { type: 'apps', id: app.id } } } } }));
    } catch (e) {
      if (e.status === 409) throw new Error(`Apple would not create ${version}; usually the previous version is still in review: run again once it is approved (${e.message})`);
      throw e;
    }
    log(`Created App Store version ${version}.`);
  } else log(`Using App Store version ${version} (${ver.attributes.appStoreState}).`);

  const { detail, notes } = await readNotes(ver.id);
  if (notes) {
    if (detail) await api('PATCH', `/v1/appStoreReviewDetails/${detail.id}`, { data: { type: 'appStoreReviewDetails', id: detail.id, attributes: { notes } } });
    else await api('POST', '/v1/appStoreReviewDetails', { data: { type: 'appStoreReviewDetails', attributes: { notes },
      relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: ver.id } } } } });
    log('Added this release\'s review notes.');
  } else log('Review notes already carry this release\'s paragraph.');

  // What's New, for the languages the version has.
  const locs = list(await api('GET', `/v1/appStoreVersions/${ver.id}/appStoreVersionLocalizations?limit=50`));
  const skippedLocales = [];
  for (const [locale, text] of Object.entries(release.whatsNewAppStore || release.whatsNew || {})) {
    const l = locs.find((x) => x.attributes.locale === locale);
    if (!l) { skippedLocales.push(locale); log(`No ${locale} language on ${version}: its What's New is skipped.`); continue; }
    if (l.attributes.whatsNew !== text) {
      await api('PATCH', `/v1/appStoreVersionLocalizations/${l.id}`, { data: { type: 'appStoreVersionLocalizations', id: l.id, attributes: { whatsNew: text } } });
    }
    log(`What's New set (${locale}).`);
  }

  if (pictures) await appleUpload({ api, locs, sets: pictures, put, wait, log });

  await api('PATCH', `/v1/appStoreVersions/${ver.id}/relationships/build`, { data: { type: 'builds', id: build.id } });
  log(`Attached build ${build.attributes.version || build.id}.`);

  if (!submit && !resubmit) {
    log('Not submitted (the "submit" box was off). Check the version in App Store Connect, then run again with it on.');
    return { version, build: build.id, submitted: false, skippedLocales };
  }
  let sub = list(await api('GET', `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW&limit=1`))[0];
  if (!sub) sub = one(await api('POST', '/v1/reviewSubmissions', { data: { type: 'reviewSubmissions',
    attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: app.id } } } } }));
  await api('POST', '/v1/reviewSubmissionItems', { data: { type: 'reviewSubmissionItems', relationships: {
    reviewSubmission: { data: { type: 'reviewSubmissions', id: sub.id } },
    appStoreVersion: { data: { type: 'appStoreVersions', id: ver.id } } } } });
  await api('PATCH', `/v1/reviewSubmissions/${sub.id}`, { data: { type: 'reviewSubmissions', id: sub.id, attributes: { submitted: true } } });
  log(`Submitted ${version} for App Review.`);
  return { version, build: build.id, submitted: true, skippedLocales };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const args = process.argv.slice(2);
    const at = args.indexOf('--pictures');
    const pictures = at >= 0 ? applePictures(args.splice(at, 2)[1]) : null;
    const version = args.find((a) => !a.startsWith('--'));
    if (!version || !/^\d+\.\d+(\.\d+)?$/.test(version)) throw new Error('usage: asc-submit.mjs <version like 1.50> [--submit]');
    const api = connect();
    const here = dirname(fileURLToPath(import.meta.url));
    const release = JSON.parse(readFileSync(join(here, '..', 'appstore', 'release.json'), 'utf8'));
    const r = args.includes('--read') ? await readVersion({ api, version })
      : await prepare({ api, release, version, pictures, submit: args.includes('--submit'), resubmit: args.includes('--resubmit') });
    console.log(JSON.stringify(r));
  } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
}
