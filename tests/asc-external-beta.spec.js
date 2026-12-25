// @ts-check
// Giving a TestFlight build to the external testers (mobile/scripts/asc-external-beta.mjs, the
// "external" box of Release and the TestFlight external workflow). Run against a fake App Store
// Connect that keeps state, so each test checks what Apple would end up holding.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'mobile', 'scripts', 'asc-external-beta.mjs');
const wf = (n) => YAML.parse(fs.readFileSync(path.join(ROOT, '.github/workflows', n), 'utf8'));

function fakeAsc(o = {}) {
  const s = {
    groups: o.groups || [{ id: 'G1', name: 'Pilots' }],
    builds: o.builds || [{ id: 'B1', version: '1.65', n: '65.120', state: 'VALID' }],
    ext: o.ext || 'READY_FOR_BETA_SUBMISSION', notify: false, locs: o.locs || [{ id: 'L1', whatsNew: null }],
    reviewed: [], added: [], writes: [], waits: 0,
  };
  s.api = async (method, url, body) => {
    const u = new URL(url, 'https://api.appstoreconnect.apple.com'), p = u.pathname, q = u.searchParams;
    if (method !== 'GET') s.writes.push(`${method} ${p}`);
    if (p === '/v1/apps') return { data: [{ id: 'APP' }] };
    if (p === '/v1/betaGroups' && method === 'GET') {
      expect(q.get('filter[isInternalGroup]')).toBe('false');
      return { data: s.groups.map(g => ({ id: g.id, attributes: { name: g.name } })) };
    }
    if (p === '/v1/builds') {
      const b = s.builds.filter(x => x.version === q.get('filter[preReleaseVersion.version]') && (!q.get('filter[version]') || x.n === q.get('filter[version]')));
      return { data: b.slice(0, 1).map(x => ({ id: x.id, attributes: { version: x.n, processingState: x.state, expired: !!x.expired } })) };
    }
    if (p === '/v1/builds/B1/buildBetaDetail') return { data: { id: 'D1', attributes: { externalBuildState: s.ext, autoNotifyEnabled: s.notify } } };
    if (p === '/v1/builds/B1/betaBuildLocalizations') return { data: s.locs.map(l => ({ id: l.id, attributes: { whatsNew: l.whatsNew } })) };
    if (p === '/v1/betaBuildLocalizations/L1') { s.locs[0].whatsNew = body.data.attributes.whatsNew; return {}; }
    if (p === '/v1/betaBuildLocalizations') { s.locs.push({ id: 'L9', whatsNew: body.data.attributes.whatsNew }); return {}; }
    if (p === '/v1/buildBetaDetails/D1') { s.notify = body.data.attributes.autoNotifyEnabled; return {}; }
    if (p === '/v1/betaAppReviewSubmissions') { s.reviewed.push(body.data.relationships.build.data.id); s.ext = 'WAITING_FOR_BETA_REVIEW'; return {}; }
    const m = p.match(/^\/v1\/betaGroups\/(\w+)\/relationships\/builds$/);
    if (m) { s.added.push([m[1], body.data[0].id]); return null; }
    throw new Error(`fake ASC: unexpected ${method} ${p}`);
  };
  s.run = async (more = {}) => (await import(SCRIPT)).sendExternal(Object.assign({ api: s.api, version: '1.65', log: () => {},
    sleep: async () => { s.waits++; if (o.onWait) o.onWait(s); } }, more));
  return s;
}

test('sends the build to review, adds it to the only external group and has testers told', async () => {
  const asc = fakeAsc();
  expect(await asc.run({ build: '65.120' })).toEqual({ version: '1.65', build: '65.120', group: 'Pilots', submitted: true });
  expect(asc.reviewed).toEqual(['B1']);
  expect(asc.added).toEqual([['G1', 'B1']]);
  expect(asc.notify).toBe(true);
  expect(asc.locs[0].whatsNew).toContain('1.65');
});

test('running it again sends nothing twice and keeps What to Test', async () => {
  const asc = fakeAsc();
  await asc.run({ notes: 'The landing card' });
  expect((await asc.run()).submitted).toBe(false);
  expect(asc.reviewed).toEqual(['B1']);
  expect(asc.locs[0].whatsNew).toBe('The landing card');
});

test('waits for the upload to appear and for Apple to process it', async () => {
  const asc = fakeAsc({ builds: [], onWait: (s) => {
    if (s.waits === 1) s.builds = [{ id: 'B1', version: '1.65', n: '65.120', state: 'PROCESSING' }];
    if (s.waits === 3) s.builds[0].state = 'VALID';
  } });
  await asc.run({ build: '65.120' });
  expect(asc.waits).toBe(3);
  expect(asc.reviewed).toEqual(['B1']);
});

test('gives up after the wait, with nothing written', async () => {
  const asc = fakeAsc({ builds: [{ id: 'B1', version: '1.65', n: '65.120', state: 'PROCESSING' }] });
  await expect(asc.run({ waitMin: 2 })).rejects.toThrow(/still being processed after 2 minutes/);
  expect(asc.writes).toEqual([]);
});

test('says what is wrong before writing anything', async () => {
  const two = [{ id: 'G1', name: 'Pilots' }, { id: 'G2', name: 'Friends' }];
  const cases = /** @type {Array<[any, any, RegExp]>} */ ([
    [{ groups: [] }, {}, /No external group/],
    [{ groups: two }, {}, /Several external groups: name one of "Pilots", "Friends"/],
    [{ groups: two }, { group: 'Nobody' }, /No external group "Nobody"/],
    [{ builds: [{ id: 'B1', version: '1.65', n: '1', state: 'INVALID' }] }, {}, /INVALID/],
    [{ builds: [{ id: 'B1', version: '1.65', n: '1', state: 'VALID', expired: true }] }, {}, /expired/],
    [{ ext: 'MISSING_EXPORT_COMPLIANCE' }, {}, /MISSING_EXPORT_COMPLIANCE/],
    [{ ext: 'BETA_REJECTED' }, {}, /BETA_REJECTED/],
  ]);
  for (const [o, more, why] of cases) {
    const asc = fakeAsc(o);
    await expect(asc.run(more)).rejects.toThrow(why);
    expect(asc.writes).toEqual([]);
  }
  const asc = fakeAsc({ groups: two });
  await asc.run({ group: 'Friends' });
  expect(asc.added).toEqual([['G2', 'B1']]);
});

test('Release: off by default, after the upload, for the very build it uploaded', () => {
  const rel = wf('release.yml'), input = rel.on.workflow_dispatch.inputs.external;
  expect(input).toMatchObject({ type: 'boolean', default: false });
  const job = rel.jobs.external;
  expect(job.if).toBe('${{ inputs.ios && inputs.external }}');
  expect(job.needs).toEqual(['version', 'ios']);
  expect(job.uses).toBe('./.github/workflows/testflight-external.yml');
  expect(job.with.build).toBe(rel.jobs.ios.with.build);
  expect(job.with.version).toBe(rel.jobs.ios.with.version);
});

test('the workflow takes its inputs through the environment and leaves no key behind', () => {
  const x = wf('testflight-external.yml'), run = x.jobs.external.steps.at(-1).run;
  expect(run).not.toContain('${{');
  expect(run).toContain('trap \'rm -f "$ASC_KEY_PATH"\' EXIT');
  expect(x.permissions).toEqual({ contents: 'read' });
});
