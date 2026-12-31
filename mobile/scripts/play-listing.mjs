#!/usr/bin/env node
// The Google Play store listing (title, short and full description), in each language.
//
//   PLAY_SERVICE_ACCOUNT_JSON='{...}' node mobile/scripts/play-listing.mjs read
//   PLAY_SERVICE_ACCOUNT_JSON='{...}' node mobile/scripts/play-listing.mjs upload [--resubmit] [--pictures DIR]
//
// read:   prints what Play holds now (public text) and changes nothing.
// upload: writes mobile/appstore/play-listing.json, the languages it names and no others. Only the
//         text: the video stays, and so do the pictures unless --pictures gives new ones
//         (store-pictures.mjs). A language that has none of its own pictures shows the
//         default language's.
// Google's default, when something is already in review, is to CANCEL that review and send everything
// again. Not here: the commit asks for an error instead, and the edit is dropped. Only --resubmit
// lets it cancel. That run also gives the production releases of release.json's version their What's
// New in every listing language. A leftover draft of the same version can sit beside the
// one that was sent: the two become one full release. A staged release stays staged.
// Run by .github/workflows/store-submit.yml ("listing"). No dependencies.
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { playCounts, playPictures, playUpload } from './store-pictures.mjs';
import { connectPlay, findRelease, nextReleases, rtlLines } from './play-promote.mjs';

export const MAX = { title: 30, shortDescription: 80, fullDescription: 4000 };

export async function readListing({ api }) {
  const edit = await api('POST', '/edits');
  try {
    const listings = (await api('GET', `/edits/${edit.id}/listings`)).listings || [];
    const production = [];
    for (const t of ['production', 'wear:production']) {
      for (const r of (await api('GET', `/edits/${edit.id}/tracks/${encodeURIComponent(t)}`)).releases || []) {
        production.push(`${t}: ${r.name} (${r.versionCodes}) ${r.status}, notes ${(r.releaseNotes || []).map((n) => n.language)}`);
        for (const n of r.releaseNotes || []) production.push(`${t}: What's New ${n.language}: ${n.text}`);
      }
    }
    const pictures = await playCounts({ api, E: `/edits/${edit.id}`, languages: listings.map((l) => l.language) });
    return { listings, pictures, production };
  }
  finally { await api('DELETE', `/edits/${edit.id}`).catch(() => {}); }
}

export async function uploadListing({ api, listing: raw, release = null, resubmit = false, pictures = null, log = console.log }) {
  // The title is one Latin word and one Hebrew: it reads right as it is.
  const listing = Object.fromEntries(Object.entries(raw).map(([k, l]) => [k, { ...l,
    shortDescription: rtlLines(l.shortDescription), fullDescription: rtlLines(l.fullDescription) }]));
  for (const [language, l] of Object.entries(listing)) {
    for (const [field, max] of Object.entries(MAX)) {
      const n = String(l[field] || '').length;
      if (!n || n > max) throw new Error(`${language} ${field} is ${n} characters; Play wants 1-${max}`);
    }
  }
  const review = `changesInReviewBehavior=${resubmit ? 'CANCEL_IN_REVIEW_AND_SUBMIT' : 'ERROR_IF_IN_REVIEW'}`;
  const edit = await api('POST', '/edits');
  const E = `/edits/${edit.id}`;
  try {
    const now = (await api('GET', `${E}/listings`)).listings || [];
    const changed = [];
    for (const [language, l] of Object.entries(listing)) {
      const had = now.find((x) => x.language === language);
      const want = Object.fromEntries(Object.keys(MAX).map((f) => [f, l[f]]));
      if (had && Object.keys(MAX).every((f) => had[f] === want[f])) { log(`${language}: already so.`); continue; }
      await api('PUT', `${E}/listings/${language}`, { language, ...(had && had.video ? { video: had.video } : {}), ...want });
      changed.push(language);
      log(`${language}: ${had ? 'updated' : 'added'}.`);
    }
    if (pictures) {
      await playUpload({ api, E, languages: Object.keys(listing), sets: pictures, log });
      changed.push('pictures');
    }
    if (resubmit && release) {
      const langs = new Set([...now.map((x) => x.language), ...Object.keys(listing)]);
      const releaseNotes = Object.entries(release.whatsNew).map(([l, text]) => ({ language: l === 'he' ? 'iw-IL' : l, text: rtlLines(text) }))
        .filter((n) => langs.has(n.language));
      for (const track of ['production', 'wear:production']) {
        const t = await api('GET', `${E}/tracks/${encodeURIComponent(track)}`);
        const mine = findRelease(t, release.version);
        if (!mine) throw new Error(`${track} has no ${release.version}: nothing was changed`);
        const next = { ...mine, releaseNotes, status: mine.status === 'draft' ? 'completed' : mine.status };
        const releases = next.status === 'completed' ? nextReleases(t, next) : t.releases.map((r) => (r === mine ? next : r));
        await api('PUT', `${E}/tracks/${encodeURIComponent(track)}`, { track, releases });
        changed.push(track);
        log(`${track}: ${release.version} (${mine.versionCodes}), was ${mine.status}, now ${next.status}, What's New in ${releaseNotes.map((n) => n.language).join(', ')}.`);
      }
    }
    if (!changed.length) { await api('DELETE', E).catch(() => {}); return { changed, sentForReview: false }; }
    let sentForReview = true;
    try {
      await api('POST', `${E}:commit?${review}`);
    } catch (e) {
      if (!(e.status === 400 && /changesNotSentForReview/.test(e.message))) throw e;
      await api('POST', `${E}:commit?changesNotSentForReview=true&${review}`);
      sentForReview = false;
      log('::warning::Saved, not sent for review: in Play Console, Publishing overview -> Send changes for review.');
    }
    return { changed, sentForReview };
  } catch (e) {
    await api('DELETE', E).catch(() => {});
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const mode = process.argv[2];
    if (mode !== 'read' && mode !== 'upload') throw new Error('usage: play-listing.mjs read|upload');
    const api = await connectPlay();
    if (mode === 'read') console.log(JSON.stringify(await readListing({ api }), null, 2));
    else {
      const at = process.argv.indexOf('--pictures');
      const pictures = at > 0 ? playPictures(process.argv[at + 1]) : null;
      const json = (f) => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'appstore', f), 'utf8'));
      console.log(JSON.stringify(await uploadListing({ api, listing: json('play-listing.json'), release: json('release.json'), pictures, resubmit: process.argv.includes('--resubmit') })));
    }
  } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
}
