// @ts-check
// "Store submit", the App Store half (.github/workflows/store-submit.yml, mobile/scripts/asc-submit.mjs): the
// App Store version for a release gets its What's New and this release's review notes, the newest
// processed build, and -- only when asked -- is sent for review. Run against a fake App Store
// Connect API that keeps state, so each test checks what Apple would end up holding.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'mobile', 'scripts', 'asc-submit.mjs');

const RELEASE = {
  version: '1.50',
  whatsNew: { he: 'שדה הבית במבט', 'en-US': 'Home base at a glance' },
  reviewNotes: 'This version adds a Home Screen widget.',
};

// A tiny App Store Connect: one app, its versions, localizations, review detail, builds.
function fakeAsc(o = {}) {
  const s = {
    versions: o.versions || [],
    locs: o.locs || [{ id: 'L-he', version: 'V150', locale: 'he', whatsNew: null }],
    review: o.review === undefined ? { id: 'R1', version: 'V150', notes: 'Demo account: none.\nChart permission: attached.' } : o.review,
    builds: o.builds || [{ id: 'B7', version: '1.50', state: 'VALID', uploaded: '2026-12-22T10:00:00Z' },
      { id: 'B6', version: '1.50', state: 'VALID', uploaded: '2026-12-21T10:00:00Z' },
      { id: 'B8', version: '1.50', state: 'PROCESSING', uploaded: '2026-12-22T11:00:00Z' }],
    attached: null, submissions: [], items: [], submitted: [], calls: [],
    createConflict: o.createConflict || false,
  };
  const ok = (data) => ({ data });
  s.api = async (method, url, body) => {
    s.calls.push(`${method} ${url.split('?')[0]}`);
    const u = new URL(url, 'https://api.appstoreconnect.apple.com');
    const p = u.pathname, q = u.searchParams;
    if (method === 'GET' && p === '/v1/apps') return ok(q.get('filter[bundleId]') === 'org.supino.navaid' ? [{ id: 'APP' }] : []);
    if (method === 'GET' && p === '/v1/apps/APP/appStoreVersions') {
      const vs = q.get('filter[versionString]');
      return ok(s.versions.filter(v => !vs || v.versionString === vs)
        .map(v => ({ id: v.id, attributes: { versionString: v.versionString, appStoreState: v.state } })));
    }
    if (method === 'POST' && p === '/v1/appStoreVersions') {
      if (s.createConflict) { const e = new Error('HTTP 409'); /** @type {any} */ (e).status = 409; throw e; }
      const v = { id: 'V150', versionString: body.data.attributes.versionString, state: 'PREPARE_FOR_SUBMISSION' };
      s.versions.push(v);
      return ok({ id: v.id, attributes: { versionString: v.versionString, appStoreState: v.state } });
    }
    let m;
    if (method === 'PATCH' && (m = p.match(/^\/v1\/appStoreVersions\/(\w+)$/))) {
      const v = s.versions.find(x => x.id === m[1]); v.versionString = body.data.attributes.versionString;
      return ok({ id: v.id, attributes: { versionString: v.versionString, appStoreState: v.state } });
    }
    if (method === 'GET' && (m = p.match(/^\/v1\/appStoreVersions\/(\w+)\/appStoreVersionLocalizations$/))) {
      return ok(s.locs.filter(l => l.version === m[1]).map(l => ({ id: l.id, attributes: { locale: l.locale, whatsNew: l.whatsNew } })));
    }
    if (method === 'PATCH' && (m = p.match(/^\/v1\/appStoreVersionLocalizations\/([\w-]+)$/))) {
      const l = s.locs.find(x => x.id === m[1]); l.whatsNew = body.data.attributes.whatsNew; return ok({ id: l.id });
    }
    if (method === 'GET' && (m = p.match(/^\/v1\/appStoreVersions\/(\w+)\/appStoreReviewDetail$/))) {
      if (o.review404 && !(s.review && s.review.version === m[1])) { const e = new Error('HTTP 404'); /** @type {any} */ (e).status = 404; throw e; }
      return ok(s.review && s.review.version === m[1] ? { id: s.review.id, attributes: { notes: s.review.notes } } : null);
    }
    if (method === 'PATCH' && (m = p.match(/^\/v1\/appStoreReviewDetails\/(\w+)$/))) { s.review.notes = body.data.attributes.notes; return ok({ id: m[1] }); }
    if (method === 'POST' && p === '/v1/appStoreReviewDetails') {
      s.review = { id: 'R2', version: body.data.relationships.appStoreVersion.data.id, notes: body.data.attributes.notes };
      return ok({ id: 'R2' });
    }
    if (method === 'GET' && p === '/v1/builds') {
      expect(q.get('filter[app]')).toBe('APP');
      const b = s.builds.filter(x => x.version === q.get('filter[preReleaseVersion.version]') && x.state === q.get('filter[processingState]'))
        .sort((a, c) => c.uploaded.localeCompare(a.uploaded));
      return ok(b.map(x => ({ id: x.id, attributes: { version: x.id } })));
    }
    if (method === 'PATCH' && (m = p.match(/^\/v1\/appStoreVersions\/(\w+)\/relationships\/build$/))) { s.attached = body.data.id; return null; }
    if (method === 'GET' && p === '/v1/reviewSubmissions' && q.get('filter[state]') === 'WAITING_FOR_REVIEW') return ok((o.waiting || []).map(id => ({ id })));
    if (method === 'GET' && (m = p.match(/^\/v1\/appStoreVersions\/(\w+)$/))) {
      const v = s.versions.find(x => x.id === m[1]);
      if (s.opening && --s.opening === 0) v.state = 'DEVELOPER_REJECTED';
      return ok({ id: v.id, attributes: { versionString: v.versionString, appStoreState: v.state } });
    }
    if (method === 'PATCH' && p === '/v1/reviewSubmissions/OLD') { expect(body.data.attributes).toEqual({ canceled: true }); s.canceled = true; s.opening = 2; return ok({ id: 'OLD' }); }
    if (method === 'GET' && p === '/v1/reviewSubmissions') return ok(s.submissions.filter(x => !x.submitted).map(x => ({ id: x.id })));
    if (method === 'POST' && p === '/v1/reviewSubmissions') { const x = { id: 'S1', submitted: false }; s.submissions.push(x); return ok({ id: x.id }); }
    if (method === 'POST' && p === '/v1/reviewSubmissionItems') { s.items.push(body.data.relationships.appStoreVersion.data.id); return ok({ id: 'I1' }); }
    if (method === 'PATCH' && (m = p.match(/^\/v1\/reviewSubmissions\/(\w+)$/))) {
      s.submissions.find(x => x.id === m[1]).submitted = true; s.submitted.push(m[1]); return ok({ id: m[1] });
    }
    throw new Error(`fake ASC: unexpected ${method} ${p}`);
  };
  return s;
}

test('prepares the version: creates it, sets What\'s New, appends the notes, attaches the newest processed build', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc();
  const r = await prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} });
  expect(asc.versions).toEqual([{ id: 'V150', versionString: '1.50', state: 'PREPARE_FOR_SUBMISSION' }]);
  expect(asc.locs[0].whatsNew).toBe('שדה הבית במבט');
  // The existing notes (a demo account, the chart permission) are kept; this release's are added once.
  expect(asc.review.notes).toBe('Demo account: none.\nChart permission: attached.\n\n' + RELEASE.reviewNotes);
  expect(asc.attached).toBe('B7');
  expect(r).toMatchObject({ version: '1.50', build: 'B7', submitted: false, skippedLocales: ['en-US'] });
  // Not asked to submit: nothing goes to review.
  expect(asc.calls.filter(c => c.includes('reviewSubmission'))).toEqual([]);
});

test('running it again changes nothing twice (notes are not appended again, the version is reused)', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc();
  await prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} });
  const notes = asc.review.notes;
  await prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} });
  expect(asc.review.notes).toBe(notes);
  expect(asc.calls.filter(c => c === 'POST /v1/appStoreVersions').length).toBe(1);
});

test('no review detail yet: one is created with this release\'s notes', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc({ review: null });
  await prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} });
  expect(asc.review).toEqual({ id: 'R2', version: 'V150', notes: RELEASE.reviewNotes });
});

test('Apple answering 404 for a missing review detail is the same as none', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc({ review: null, review404: true });
  await prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} });
  expect(asc.review).toEqual({ id: 'R2', version: 'V150', notes: RELEASE.reviewNotes });
});

test('submits for review only when asked', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc();
  const r = await prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: true, log: () => {} });
  expect(asc.items).toEqual(['V150']);
  expect(asc.submitted).toEqual(['S1']);
  expect(r.submitted).toBe(true);
});

test('refuses: stale What\'s New, a version not editable, no processed build, another version in review', async () => {
  const { prepare } = await import(SCRIPT);
  const run = (asc, extra = {}) => prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: true, log: () => {}, ...extra });
  // The release file was written for another version: never send old text.
  await expect(run(fakeAsc(), { version: '1.51' })).rejects.toThrow(/written for 1\.50/);
  // Already in review or live: nothing is changed.
  const busy = fakeAsc({ versions: [{ id: 'V150', versionString: '1.50', state: 'WAITING_FOR_REVIEW' }] });
  await expect(run(busy)).rejects.toThrow(/WAITING_FOR_REVIEW/);
  expect(busy.calls.filter(c => !c.startsWith('GET'))).toEqual([]);
  // Apple has not finished processing the upload.
  const raw = fakeAsc({ builds: [{ id: 'B8', version: '1.50', state: 'PROCESSING', uploaded: '2026-12-22T11:00:00Z' }] });
  await expect(run(raw)).rejects.toThrow(/No processed build/);
  expect(raw.submitted).toEqual([]);
  // Apple will not open a new version while the previous one is in review.
  await expect(run(fakeAsc({ createConflict: true }))).rejects.toThrow(/previous version.*review/i);
});

test('resubmit: takes a waiting version back, changes the text, sends it again; one in review is left alone', async () => {
  const { prepare } = await import(SCRIPT);
  const go = (asc, release = RELEASE) => prepare({ api: asc.api, release, version: '1.50', submit: false, resubmit: true, wait: 1, log: () => {} });
  const at = (state) => [{ id: 'V150', versionString: '1.50', state }];
  const asc = fakeAsc({ versions: at('WAITING_FOR_REVIEW'), waiting: ['OLD'] });
  const r = await go(asc, { ...RELEASE, whatsNewAppStore: { he: 'לאפל בלבד' } });
  expect(asc.canceled).toBe(true);
  expect(asc.locs[0].whatsNew).toBe('לאפל בלבד');
  expect(asc.items).toEqual(['V150']);
  expect(asc.submitted).toEqual(['S1']);
  expect(r.submitted).toBe(true);
  for (const o of [{ versions: at('IN_REVIEW'), waiting: ['OLD'] }, { versions: at('WAITING_FOR_REVIEW'), waiting: [] },
    { versions: at('WAITING_FOR_REVIEW'), waiting: ['OLD'], builds: [] }]) {
    const no = fakeAsc(o);
    await expect(go(no)).rejects.toThrow();
    expect(no.calls.filter(c => !c.startsWith('GET'))).toEqual([]);
  }
});

test('an editable version under another number (App Store Connect\'s first "1.0") is renumbered and used, not a second one', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc({
    versions: [{ id: 'V149', versionString: '1.49', state: 'READY_FOR_SALE' }, { id: 'V10', versionString: '1.0', state: 'PREPARE_FOR_SUBMISSION' }],
    locs: [{ id: 'L-he', version: 'V10', locale: 'he', whatsNew: null }],
    review: { id: 'R1', version: 'V10', notes: 'Demo account: none.' },
  });
  await prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} });
  expect(asc.calls).not.toContain('POST /v1/appStoreVersions');
  expect(asc.versions.find(v => v.id === 'V10').versionString).toBe('1.50');
  // The version on sale is left alone.
  expect(asc.versions.find(v => v.id === 'V149').versionString).toBe('1.49');
  expect(asc.locs[0].whatsNew).toBe('שדה הבית במבט');
  expect(asc.attached).toBe('B7');
});

test('another version still with Apple is named, and nothing is changed', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc({ versions: [{ id: 'V149', versionString: '1.49', state: 'WAITING_FOR_REVIEW' }] });
  await expect(prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} }))
    .rejects.toThrow(/1\.49 is WAITING_FOR_REVIEW/);
  expect(asc.calls.filter(c => !c.startsWith('GET'))).toEqual([]);
});

test('resubmit with an older version waiting: that one is taken back and becomes this version', async () => {
  const { prepare } = await import(SCRIPT);
  const older = (state, o = {}) => fakeAsc({
    versions: [{ id: 'V149', versionString: '1.49', state }], waiting: ['OLD'],
    locs: [{ id: 'L-he', version: 'V149', locale: 'he', whatsNew: 'ישן' }],
    review: { id: 'R1', version: 'V149', notes: 'Demo account: none.' }, ...o,
  });
  const go = (asc) => prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, resubmit: true, wait: 1, log: () => {} });
  const asc = older('WAITING_FOR_REVIEW');
  const r = await go(asc);
  expect(asc.canceled).toBe(true);
  expect(asc.versions.map(v => [v.id, v.versionString])).toEqual([['V149', '1.50']]);
  expect(asc.locs[0].whatsNew).toBe('שדה הבית במבט');
  expect(asc.review.notes).toContain('Demo account: none.');
  expect(asc.attached).toBe('B7');
  expect(asc.items).toEqual(['V149']);
  expect(r.submitted).toBe(true);
  // One Apple has begun on, one with no build to put in its place, or notes that would not fit: left where it is.
  for (const no of [older('IN_REVIEW'), older('WAITING_FOR_REVIEW', { builds: [] }),
    older('WAITING_FOR_REVIEW', { review: { id: 'R1', version: 'V149', notes: 'x'.repeat(3990) } })]) {
    await expect(go(no)).rejects.toThrow();
    expect(no.calls.filter(c => !c.startsWith('GET'))).toEqual([]);
  }
});

test('notes over Apple\'s 4000-character limit are refused, not cut', async () => {
  const { prepare } = await import(SCRIPT);
  const asc = fakeAsc({ review: { id: 'R1', version: 'V150', notes: 'x'.repeat(3990) } });
  await expect(prepare({ api: asc.api, release: RELEASE, version: '1.50', submit: false, log: () => {} }))
    .rejects.toThrow(/4000/);
  expect(asc.review.notes).toBe('x'.repeat(3990));
});

test('the release file in the repo is valid for its version, both languages', async () => {
  const rel = JSON.parse(fs.readFileSync(path.join(ROOT, 'mobile/appstore/release.json'), 'utf8'));
  expect(rel.version).toMatch(/^\d+\.\d+(\.\d+)?$/);
  expect(rel.whatsNew.he.length).toBeGreaterThan(20);
  expect(rel.whatsNew['en-US'].length).toBeGreaterThan(20);
  for (const t of Object.values(rel.whatsNew)) expect(String(t).length).toBeLessThanOrEqual(4000);
  expect(rel.reviewNotes.length).toBeGreaterThan(20);
});

test('the workflow: by hand only, drafts unless "resubmit" is ticked -- nothing goes for review by itself', () => {
  // The user, Dec 22: "only automatic to internal tests". Store submit prepares the App Store
  // version and the Play production draft; sending either is done by hand in the consoles.
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/store-submit.yml'), 'utf8');
  expect(wf).toMatch(/on:\s*\n\s*workflow_dispatch:/);
  expect(wf).not.toMatch(/^\s*(push|pull_request|schedule|workflow_run|workflow_call):/m);
  expect(wf).not.toMatch(/^\s*(submit|rollout):/m);
  // Dec 28, the user: "can cancel submission and resubmit, both". Off unless ticked for that run.
  expect(wf).toMatch(/resubmit:[\s\S]{0,220}default: false/);
  expect(wf).not.toContain('--submit');
  expect(wf).not.toContain('--rollout');
  expect(wf).toContain('${{ secrets.ASC_KEY_P8 }}');
  expect(wf).toMatch(/if: always\(\)[\s\S]{0,80}rm -rf ~\/private_keys/);
  // Inputs reach the script through the environment, never pasted into the shell.
  expect(wf).not.toMatch(/run:[^\n]*\$\{\{\s*inputs\./);
  expect(wf).toContain('node mobile/scripts/asc-submit.mjs "$INPUT_VERSION"');
  expect(wf).toContain('node mobile/scripts/play-promote.mjs "$INPUT_VERSION"');
  expect(wf).toContain('${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}');
  expect(wf).toMatch(/ios:[\s\S]{0,120}default: true[\s\S]*android:[\s\S]{0,120}default: true/);
});
