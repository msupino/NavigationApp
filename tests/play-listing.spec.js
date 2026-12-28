// @ts-check
// The Google Play store listing text (mobile/scripts/play-listing.mjs), against a fake edits API.
const { test, expect } = require('./_setup');
const path = require('path');
const SCRIPT = path.join(__dirname, '..', 'mobile', 'scripts', 'play-listing.mjs');
const LISTING = require('../mobile/appstore/play-listing.json');
const RELEASE = { version: '1.50', whatsNew: { he: 'חדש', 'en-US': 'New' } };
const OLD = { language: 'en-US', title: 'NavAid', shortDescription: 's', fullDescription: 'f', video: 'v' };

function fake(o = {}) {
  const rel = (code) => ({ releases: [{ name: '1.50', versionCodes: [code], status: 'completed', releaseNotes: [{ language: 'en-US', text: 'New' }] }] });
  const s = { puts: {}, commits: [], deleted: 0, tracks: o.tracks || { production: rel('50'), 'wear:production': rel('100050') } };
  s.api = async (method, url, body) => {
    if (method === 'POST' && url === '/edits') return { id: 'E' };
    if (method === 'DELETE') { s.deleted++; return null; }
    if (/Screenshots$/.test(url)) { s.pics = s.pics || []; s.pics.push([method, url.replace('/edits/E/listings/', ''), body]); return { images: [{}] }; }
    if (method === 'GET' && url === '/edits/E/listings') return { listings: o.listings || [OLD] };
    if (method === 'GET') return s.tracks[decodeURIComponent(url.split('/tracks/')[1])];
    if (method === 'PUT') { s.puts[decodeURIComponent(url.replace('/edits/E/', ''))] = body; return body; }
    if (url.startsWith('/edits/E:commit?')) {
      s.commits.push(url.split('?')[1]);
      const fail = o.commit && o.commit(url);
      if (fail) throw Object.assign(new Error(fail), { status: 400 });
      return {};
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return s;
}
const up = async (s, extra = {}) => (await import(SCRIPT)).uploadListing({ api: s.api, listing: LISTING, release: RELEASE, log: () => {}, ...extra });

test('upload adds Hebrew, keeps the video, and never cancels a running review', async () => {
  const s = fake();
  await up(s);
  expect(Object.keys(s.puts).sort()).toEqual(['listings/en-US', 'listings/iw-IL']);
  expect(s.puts['listings/en-US'].video).toBe('v');
  // Every Hebrew line carries its own direction; English is untouched.
  for (const l of s.puts['listings/iw-IL'].fullDescription.split('\n')) if (/[א-ת]/.test(l)) expect(l).toMatch(/^\u2067[^\u2067\u2069]*\u2069$/);
  expect(s.puts['listings/en-US'].fullDescription).toBe(LISTING['en-US'].fullDescription);
  expect(s.commits).toEqual(['changesInReviewBehavior=ERROR_IF_IN_REVIEW']);
  const busy = fake({ commit: () => 'There are changes in review' });
  await expect(up(busy)).rejects.toThrow(/in review/);
  expect(busy.deleted).toBe(1);
  expect(busy.commits.length).toBe(1);
});

test('resubmit cancels the review, and only What\'s New changes on the releases', async () => {
  const s = fake();
  await up(s, { resubmit: true });
  expect(s.commits).toEqual(['changesInReviewBehavior=CANCEL_IN_REVIEW_AND_SUBMIT']);
  const notes = [{ language: 'iw-IL', text: '\u2067חדש\u2069' }, { language: 'en-US', text: 'New' }];
  expect(s.puts['tracks/production'].releases).toEqual([{ name: '1.50', versionCodes: ['50'], status: 'completed', releaseNotes: notes }]);
  expect(s.puts['tracks/wear:production'].releases).toEqual([{ name: '1.50', versionCodes: ['100050'], status: 'completed', releaseNotes: notes }]);
  // A leftover draft beside the release that was sent (seen Dec 28): one full release comes out.
  const d = (c) => ({ releases: [{ name: '1.50', versionCodes: [c], status: 'draft' }, { name: '1.50', versionCodes: [c], status: 'completed' }] });
  const draft = fake({ tracks: { production: d('50'), 'wear:production': d('100050') } });
  await up(draft, { resubmit: true });
  expect(draft.puts['tracks/production'].releases).toEqual([{ name: '1.50', versionCodes: ['50'], status: 'completed', releaseNotes: notes }]);
  expect(draft.puts['tracks/wear:production'].releases[0].status).toBe('completed');
  const none = fake({ tracks: { production: { releases: [] }, 'wear:production': { releases: [] } } });
  await expect(up(none, { resubmit: true })).rejects.toThrow(/no 1\.50/);
  expect(none.commits).toEqual([]);
});

test('when Google wants the review sent by hand, it is saved and says so; unchanged text commits nothing', async () => {
  const s = fake({ commit: (u) => (u.includes('NotSent') ? '' : 'Please set changesNotSentForReview to true') });
  expect((await up(s)).sentForReview).toBe(false);
  const { rtlLines } = await import(path.join(path.dirname(SCRIPT), 'play-promote.mjs'));
  const same = fake({ listings: Object.entries(LISTING).map(([language, l]) => ({ language, ...l,
    ...(language === 'iw-IL' ? { shortDescription: rtlLines(l.shortDescription), fullDescription: rtlLines(l.fullDescription) } : {}) })) });
  expect((await up(same)).changed).toEqual([]);
  expect(same.commits).toEqual([]);
});

test('the listing fits Play\'s limits and keeps the sources and the independence statement', async () => {
  const { MAX } = await import(SCRIPT);
  for (const l of Object.values(LISTING)) {
    for (const [f, max] of Object.entries(MAX)) { expect(l[f].length).toBeGreaterThan(0); expect(l[f].length).toBeLessThanOrEqual(max); }
    for (const u of ['gov.il/en/departments/guides/aip-israel', 'iaa.gov.il/en/about/aeronautical-information', 'ims.gov.il']) expect(l.fullDescription).toContain(u);
  }
  expect(LISTING['en-US'].fullDescription).toContain('not affiliated with, endorsed by, or operated by');
  expect(LISTING['iw-IL'].fullDescription).toContain('אינו מסונף');
});
