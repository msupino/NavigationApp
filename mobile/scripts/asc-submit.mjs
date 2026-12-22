#!/usr/bin/env node
// Prepare the App Store version of a release, and send it for review when asked.
//
//   node mobile/scripts/asc-submit.mjs <version> [--submit]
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
// Nothing is written until every check has passed. No dependencies; the key is read, never
// printed, and the notes already in App Store Connect are not logged.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const BUNDLE_ID = 'org.supino.navaid';
const EDITABLE = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
// Apple holds these until it is done with them; no new version can be opened meanwhile.
const WITH_APPLE = new Set(['WAITING_FOR_REVIEW', 'IN_REVIEW', 'READY_FOR_REVIEW', 'WAITING_FOR_EXPORT_COMPLIANCE',
  'PROCESSING_FOR_APP_STORE', 'PENDING_APPLE_RELEASE', 'PENDING_DEVELOPER_RELEASE', 'ACCEPTED']);
const NOTES_MAX = 4000;
const one = (r) => (r && r.data) || null;
const list = (r) => (r && Array.isArray(r.data) ? r.data : []);
const enc = encodeURIComponent;

// api(method, path, body) -> parsed JSON (null for an empty answer); throws with .status.
export async function prepare({ api, release, version, submit, log = console.log }) {
  if (!release || release.version !== version) {
    throw new Error(`mobile/appstore/release.json is written for ${release && release.version}, not ${version}: update it first`);
  }
  const app = list(await api('GET', `/v1/apps?filter[bundleId]=${enc(BUNDLE_ID)}&limit=1`))[0];
  if (!app) throw new Error(`No app with bundle id ${BUNDLE_ID} in App Store Connect`);

  // Every read and check first.
  let ver = list(await api('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${enc(version)}&limit=1`))[0];
  if (ver && !EDITABLE.has(ver.attributes.appStoreState)) {
    throw new Error(`Version ${version} is ${ver.attributes.appStoreState}: it can no longer be changed`);
  }
  const build = list(await api('GET', `/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${enc(version)}` +
    `&filter[processingState]=VALID&sort=-uploadedDate&limit=1`))[0];
  if (!build) throw new Error(`No processed build of ${version} yet: wait for Apple's processing after the upload, then run again`);

  // Apple keeps one open version at a time. One open under another number (App Store Connect's
  // first "1.0", or one started by hand) is renumbered and used; one still with Apple blocks.
  let other = null;
  if (!ver) {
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

  // Review notes: what is there stays; this release's paragraph is added once.
  let detail = null;
  try { detail = one(await api('GET', `/v1/appStoreVersions/${ver.id}/appStoreReviewDetail`)); }
  catch (e) { if (e.status !== 404) throw e; }  // none yet
  const had = (detail && detail.attributes && detail.attributes.notes) || '';
  const add = String(release.reviewNotes || '').trim();
  if (add && !had.includes(add)) {
    const notes = had.trim() ? `${had.trimEnd()}\n\n${add}` : add;
    if (notes.length > NOTES_MAX) throw new Error(`Review notes would be ${notes.length} characters; Apple allows ${NOTES_MAX}. Shorten them in App Store Connect or release.json`);
    if (detail) await api('PATCH', `/v1/appStoreReviewDetails/${detail.id}`, { data: { type: 'appStoreReviewDetails', id: detail.id, attributes: { notes } } });
    else await api('POST', '/v1/appStoreReviewDetails', { data: { type: 'appStoreReviewDetails', attributes: { notes },
      relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: ver.id } } } } });
    log('Added this release\'s review notes.');
  } else log('Review notes already carry this release\'s paragraph.');

  // What's New, for the languages the version has.
  const locs = list(await api('GET', `/v1/appStoreVersions/${ver.id}/appStoreVersionLocalizations?limit=50`));
  const skippedLocales = [];
  for (const [locale, text] of Object.entries(release.whatsNew || {})) {
    const l = locs.find((x) => x.attributes.locale === locale);
    if (!l) { skippedLocales.push(locale); log(`No ${locale} language on ${version}: its What's New is skipped.`); continue; }
    if (l.attributes.whatsNew !== text) {
      await api('PATCH', `/v1/appStoreVersionLocalizations/${l.id}`, { data: { type: 'appStoreVersionLocalizations', id: l.id, attributes: { whatsNew: text } } });
    }
    log(`What's New set (${locale}).`);
  }

  await api('PATCH', `/v1/appStoreVersions/${ver.id}/relationships/build`, { data: { type: 'builds', id: build.id } });
  log(`Attached build ${build.attributes.version || build.id}.`);

  if (!submit) {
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

function token({ keyId, issuer, key }) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const body = b64({ iss: issuer, iat: now, exp: now + 1100, aud: 'appstoreconnect-v1' });
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key, dsaEncoding: 'ieee-p1363' }, 'base64url');
  return `${head}.${body}.${sig}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const args = process.argv.slice(2);
    const version = args.find((a) => !a.startsWith('--'));
    if (!version || !/^\d+\.\d+(\.\d+)?$/.test(version)) throw new Error('usage: asc-submit.mjs <version like 1.50> [--submit]');
    const { ASC_KEY_ID: keyId, ASC_ISSUER_ID: issuer, ASC_KEY_PATH: keyPath } = process.env;
    if (!keyId || !issuer || !keyPath) throw new Error('ASC_KEY_ID / ASC_ISSUER_ID / ASC_KEY_PATH missing');
    const auth = `Bearer ${token({ keyId, issuer, key: readFileSync(keyPath, 'utf8') })}`;
    const api = async (method, path, body) => {
      const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, { method,
        headers: { authorization: auth, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      if (!res.ok) {
        // Apple's error titles and details; never the request (it may carry the notes).
        let why = '';
        try { why = (JSON.parse(text).errors || []).map((e) => `${e.title}: ${e.detail}`).join('; '); } catch { /* not JSON */ }
        const e = new Error(`${method} ${path.split('?')[0]}: HTTP ${res.status}${why ? ` (${why})` : ''}`);
        /** @type {any} */ (e).status = res.status;
        throw e;
      }
      return text ? JSON.parse(text) : null;
    };
    const here = dirname(fileURLToPath(import.meta.url));
    const release = JSON.parse(readFileSync(join(here, '..', 'appstore', 'release.json'), 'utf8'));
    const r = await prepare({ api, release, version, submit: args.includes('--submit') });
    console.log(JSON.stringify(r));
  } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
}
