// @ts-check
// "Store submit", the Play half (mobile/scripts/play-promote.mjs): the phone and watch builds a
// release put on internal testing go to production -- the same version codes, with What's New
// from mobile/appstore/release.json -- as a draft, or, only when asked, sent for Google's review
// (optionally a staged rollout). Run against a fake Play edits API that keeps state.
const { test, expect } = require('./_setup');
const path = require('path');

const SCRIPT = path.join(__dirname, '..', 'mobile', 'scripts', 'play-promote.mjs');
const RELEASE = { version: '1.50', whatsNew: { he: 'שדה הבית במבט', 'en-US': 'Home base at a glance' }, reviewNotes: 'x' };
const LIVE = { name: '1.48', versionCodes: ['48'], status: 'completed' };
const WLIVE = { name: '1.48', versionCodes: ['100048'], status: 'completed' };

function fakePlay(o = {}) {
  const tracks = {
    internal: { track: 'internal', releases: [{ name: '1.50', versionCodes: ['50'], status: 'completed' }] },
    'wear:internal': { track: 'wear:internal', releases: [{ name: '1.50', versionCodes: ['100050'], status: 'completed' }] },
    production: { track: 'production', releases: [LIVE, { name: '1.49', versionCodes: ['49'], status: 'draft' }] },
    'wear:production': { track: 'wear:production', releases: [WLIVE] },
    ...(o.tracks || {}),
  };
  const s = { tracks, committed: null, deleted: false, calls: [], listings: o.listings || ['iw-IL', 'en-US'], commitNeedsFlag: !!o.commitNeedsFlag };
  let open = null;
  s.api = async (method, url, body) => {
    s.calls.push(`${method} ${url}`);
    if (method === 'POST' && url === '/edits') { open = JSON.parse(JSON.stringify(s.tracks)); return { id: 'E1' }; }
    let m;
    if (method === 'GET' && url === '/edits/E1/listings') return { listings: s.listings.map(language => ({ language })) };
    if (method === 'GET' && (m = url.match(/^\/edits\/E1\/tracks\/(.+)$/))) {
      const t = open[decodeURIComponent(m[1])]; if (!t) { const e = new Error('404'); /** @type {any} */ (e).status = 404; throw e; } return t;
    }
    if (method === 'PUT' && (m = url.match(/^\/edits\/E1\/tracks\/(.+)$/))) { open[decodeURIComponent(m[1])] = body; return body; }
    if (method === 'POST' && url.startsWith('/edits/E1:commit')) {
      if (s.commitNeedsFlag && !url.includes('changesNotSentForReview=true')) {
        const e = new Error('HTTP 400 (Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true.)');
        /** @type {any} */ (e).status = 400; throw e;
      }
      s.tracks = open; s.committed = url; return { id: 'E1' };
    }
    if (method === 'DELETE' && url === '/edits/E1') { s.deleted = true; open = null; return null; }
    throw new Error(`fake Play: unexpected ${method} ${url}`);
  };
  return s;
}
const run = (p, extra = {}) => import(SCRIPT).then(({ promote }) =>
  promote({ api: p.api, release: RELEASE, version: '1.50', submit: false, rollout: 100, log: () => {}, ...extra }));

test('prepare: the internal codes go to production as a draft with What\'s New, the live release kept', async () => {
  const p = fakePlay();
  const r = await run(p);
  const notes = [{ language: 'iw-IL', text: '\u2067שדה הבית במבט\u2069' }, { language: 'en-US', text: 'Home base at a glance' }];
  // The old 1.49 draft is replaced; the live 1.48 stays live until this one is released.
  expect(p.tracks.production.releases).toEqual([LIVE, { name: '1.50', versionCodes: ['50'], status: 'draft', releaseNotes: notes }]);
  expect(p.tracks['wear:production'].releases).toEqual([WLIVE, { name: '1.50', versionCodes: ['100050'], status: 'draft', releaseNotes: notes }]);
  expect(p.committed).toBe('/edits/E1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW');
  expect(r).toMatchObject({ phone: ['50'], watch: ['100050'], status: 'draft' });
});

test('submit: completed replaces the live release; a staged rollout keeps it as the base', async () => {
  const full = fakePlay();
  await run(full, { submit: true });
  expect(full.tracks.production.releases.map(x => [x.name, x.status])).toEqual([['1.50', 'completed']]);
  expect(full.tracks['wear:production'].releases.map(x => [x.name, x.status])).toEqual([['1.50', 'completed']]);
  const staged = fakePlay();
  await run(staged, { submit: true, rollout: 20 });
  expect(staged.tracks.production.releases.map(x => [x.name, x.status, x.userFraction])).toEqual([['1.48', 'completed', undefined], ['1.50', 'inProgress', 0.2]]);
});

test('Hebrew is Play\'s iw-IL, and a language the listing lacks is skipped', async () => {
  const p = fakePlay({ listings: ['iw-IL'] });
  const r = await run(p);
  expect(p.tracks.production.releases[1].releaseNotes).toEqual([{ language: 'iw-IL', text: '\u2067שדה הבית במבט\u2069' }]);
  expect(r.skippedLanguages).toEqual(['en-US']);
});

test('managed publishing: the commit is retried without sending for review, and says so', async () => {
  const p = fakePlay({ commitNeedsFlag: true });
  const r = await run(p, { submit: true });
  expect(p.committed).toBe('/edits/E1:commit?changesNotSentForReview=true&changesInReviewBehavior=ERROR_IF_IN_REVIEW');
  expect(r.sentForReview).toBe(false);
});

test('refuses, changing nothing: stale release file, version not on internal testing, watch missing, notes too long', async () => {
  await expect(run(fakePlay(), { version: '1.51' })).rejects.toThrow(/written for 1\.50/);
  const noPhone = fakePlay({ tracks: { internal: { track: 'internal', releases: [{ name: '1.49', versionCodes: ['49'], status: 'completed' }] } } });
  await expect(run(noPhone)).rejects.toThrow(/1\.50 is not on internal testing/);
  expect(noPhone.committed).toBe(null);
  expect(noPhone.deleted).toBe(true);
  // Both apps together, always: no phone-only production release.
  const noWatch = fakePlay({ tracks: { 'wear:internal': { track: 'wear:internal', releases: [] } } });
  await expect(run(noWatch)).rejects.toThrow(/watch/i);
  expect(noWatch.committed).toBe(null);
  await expect(run(fakePlay(), { release: { ...RELEASE, whatsNew: { he: 'א'.repeat(501) } } })).rejects.toThrow(/500/);
  await expect(run(fakePlay(), { rollout: 0 })).rejects.toThrow(/rollout/i);
});

test('the release file\'s What\'s New fits Play\'s 500 characters', () => {
  const rel = require('../mobile/appstore/release.json');
  for (const t of Object.values(rel.whatsNew)) expect(String(t).length).toBeLessThanOrEqual(500);
});
