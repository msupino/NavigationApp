#!/usr/bin/env node
// Put a release's phone and watch builds on Google Play production, as a draft or sent for review.
//
//   PLAY_SERVICE_ACCOUNT_JSON='{...}' node mobile/scripts/play-promote.mjs <version> [--submit] [--rollout=N]
//
// Run by .github/workflows/store-submit.yml, the Play half of "Store submit". The Release
// workflow already put the version on internal testing (phone `internal`, watch `wear:internal`);
// this takes those same version codes -- nothing is rebuilt -- to `production` and
// `wear:production`, with What's New from mobile/appstore/release.json (which must name the
// version; Hebrew is Play's iw-IL, and a language the listing lacks is skipped).
//   without --submit: a draft on each track (the live release stays live);
//   with --submit:    completed (replaces the live release), or with --rollout=N below 100 a
//                     staged rollout to N% (the live release stays the base for the rest).
// Phone and watch always go together. Every check runs before the edit is committed; on any
// failure the edit is deleted and nothing on Play changes. If the app uses managed publishing,
// Google refuses to send changes for review automatically: the commit is retried without it and
// the run says to press "Send for review" in Play Console. While something is already in review the
// commit fails instead of cancelling it, which is Google's default. No dependencies.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const PACKAGE = 'org.supino.navaid';
const PLAY_LANG = { he: 'iw-IL', 'en-US': 'en-US' };
const NOTES_MAX = 500;

// Hebrew with VFR, NOTAM or GPS in it is shown with its words out of order wherever the page around
// it runs left to right (an English Play Console or store page). Each line with Hebrew is wrapped in
// invisible right-to-left isolate marks, so it reads the same on any page.
export const rtlLines = (text) => String(text).split('\n')
  .map((l) => (/[\u0590-\u05ff]/.test(l) && !l.startsWith('\u2067') ? `\u2067${l}\u2069` : l)).join('\n');

export function findRelease(track, version) {
  const rels = (track && track.releases) || [];
  const byName = rels.find((r) => r.name === version);
  if (byName) return byName;
  // Release names default to the version; a name Play made up still carries the code (1.<code>).
  const code = /^1\.(\d+)$/.exec(version);
  return code ? rels.find((r) => (r.versionCodes || []).some((c) => String(c) === code[1] || String(c) === String(100000 + Number(code[1])))) : undefined;
}

// The track's releases after adding `mine`: drafts go (one draft per track); a completed release
// replaces everything; a staged one keeps the completed base.
export function nextReleases(track, mine) {
  const rels = ((track && track.releases) || []).filter((r) => r.status !== 'draft' && r.name !== mine.name);
  if (mine.status === 'completed') return [mine];
  if (mine.status === 'inProgress') return [...rels.filter((r) => r.status === 'completed'), mine];
  return [...rels, mine];
}

// api(method, path under /applications/<pkg>, body) -> parsed JSON; throws with .status.
export async function promote({ api, release, version, submit, rollout = 100, log = console.log }) {
  if (!release || release.version !== version) {
    throw new Error(`mobile/appstore/release.json is written for ${release && release.version}, not ${version}: update it first`);
  }
  if (!(rollout > 0 && rollout <= 100)) throw new Error(`rollout must be 1-100 (got ${rollout})`);
  for (const [k, t] of Object.entries(release.whatsNew || {})) {
    if (rtlLines(t).length > NOTES_MAX) throw new Error(`What's New (${k}) is ${rtlLines(t).length} characters; Play allows ${NOTES_MAX}`);
  }
  const edit = await api('POST', '/edits');
  const E = `/edits/${edit.id}`;
  try {
    const phone = findRelease(await api('GET', `${E}/tracks/internal`), version);
    if (!phone) throw new Error(`${version} is not on internal testing (phone): run the Release workflow first`);
    let wearTrack = null;
    try { wearTrack = await api('GET', `${E}/tracks/${encodeURIComponent('wear:internal')}`); } catch (e) { if (e.status !== 404) throw e; }
    const watch = findRelease(wearTrack, version);
    if (!watch) throw new Error(`${version} of the watch app is not on wear:internal: phone and watch go to production together`);

    const have = new Set(((await api('GET', `${E}/listings`)).listings || []).map((l) => l.language));
    const releaseNotes = [];
    const skippedLanguages = [];
    for (const [k, text] of Object.entries(release.whatsNew || {})) {
      const language = PLAY_LANG[k] || k;
      if (have.has(language)) releaseNotes.push({ language, text: rtlLines(text) });
      else skippedLanguages.push(language);
    }
    const status = !submit ? 'draft' : rollout < 100 ? 'inProgress' : 'completed';
    const mine = (codes) => ({ name: version, versionCodes: codes.map(String), status,
      ...(status === 'inProgress' ? { userFraction: rollout / 100 } : {}), releaseNotes });
    for (const [track, rel] of [['production', phone], ['wear:production', watch]]) {
      let cur = null;
      try { cur = await api('GET', `${E}/tracks/${encodeURIComponent(track)}`); } catch (e) { if (e.status !== 404) throw e; }
      await api('PUT', `${E}/tracks/${encodeURIComponent(track)}`, { track, releases: nextReleases(cur, mine(rel.versionCodes)) });
      log(`${track}: ${version} (${rel.versionCodes.join(', ')}) as ${status}${status === 'inProgress' ? ` to ${rollout}%` : ''}.`);
    }
    let sentForReview = submit;
    try {
      await api('POST', `${E}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`);
    } catch (e) {
      if (!(e.status === 400 && /changesNotSentForReview/.test(e.message))) throw e;
      await api('POST', `${E}:commit?changesNotSentForReview=true&changesInReviewBehavior=ERROR_IF_IN_REVIEW`);
      sentForReview = false;
      log('::warning::Play would not send this for review automatically (managed publishing): in Play Console, Publishing overview -> Send changes for review.');
    }
    if (skippedLanguages.length) log(`No store listing in ${skippedLanguages.join(', ')}: its What's New was skipped.`);
    log(submit ? (sentForReview ? `Sent ${version} to Google for review.` : `Saved ${version}; send it for review in Play Console.`)
      : `Saved ${version} as a production draft (nothing goes live). Run again with "submit" on to send it for review.`);
    return { version, phone: phone.versionCodes.map(String), watch: watch.versionCodes.map(String), status, sentForReview: submit && sentForReview, skippedLanguages };
  } catch (e) {
    await api('DELETE', E).catch(() => {});
    throw e;
  }
}

async function accessToken(sa) {
  const b64url = (s) => Buffer.from(s).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600,
  }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa.private_key, 'base64url');
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }),
  });
  if (!res.ok) throw new Error(`Google token request failed: HTTP ${res.status}`);
  return (await res.json()).access_token;
}

// api(method, path under /applications/<pkg>, body), signed in with PLAY_SERVICE_ACCOUNT_JSON.
export async function connectPlay() {
  const sa = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON || 'null');
  if (!sa || !sa.private_key) throw new Error('PLAY_SERVICE_ACCOUNT_JSON missing');
  const token = await accessToken(sa);
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(PACKAGE)}`;
  return async (method, p, body) => {
    // A picture's bytes go to the upload address, everything else as JSON.
    const png = Buffer.isBuffer(body);
    const res = await fetch(png ? `${base.replace('/androidpublisher/', '/upload/androidpublisher/')}${p}?uploadType=media` : base + p, { method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': png ? 'image/png' : 'application/json' } : {}) },
      body: png ? body : body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!res.ok) {
      let why = '';
      try { why = JSON.parse(text).error.message; } catch { /* not JSON */ }
      const e = new Error(`Play API ${method} ${p.split('?')[0]}: HTTP ${res.status}${why ? ` (${why})` : ''}`);
      /** @type {any} */ (e).status = res.status;
      throw e;
    }
    return text ? JSON.parse(text) : null;
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const args = process.argv.slice(2);
    const version = args.find((a) => !a.startsWith('--'));
    if (!version || !/^\d+\.\d+(\.\d+)?$/.test(version)) throw new Error('usage: play-promote.mjs <version like 1.50> [--submit] [--rollout=N]');
    const ro = args.find((a) => a.startsWith('--rollout='));
    const rollout = ro ? Number(ro.slice(10)) : 100;
    const api = await connectPlay();
    const here = dirname(fileURLToPath(import.meta.url));
    const release = JSON.parse(readFileSync(join(here, '..', 'appstore', 'release.json'), 'utf8'));
    console.log(JSON.stringify(await promote({ api, release, version, submit: args.includes('--submit'), rollout })));
  } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
}
