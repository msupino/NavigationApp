// @ts-check
// The data-feed trigger (relay/feeds/worker.mjs, a Cloudflare Worker on Cron Triggers): it starts
// the data workflows through workflow_dispatch because GitHub drops scheduled runs when the
// Actions queue is busy. Run here with a stubbed fetch -- nothing goes to the network.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const load = () => import(path.join(ROOT, 'relay', 'feeds', 'worker.mjs'));

// A fake GitHub: `runs` is what the runs list answers, `dispatch` the status codes the
// dispatch endpoint answers in turn.
function github({ runs = [], runsStatus = 200, dispatch = [204] } = {}) {
  const calls = [], logs = [], sleeps = [];
  let n = 0;
  return {
    calls, logs, sleeps,
    deps: {
      token: 'tok',
      fetch: async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', headers: opts.headers, body: opts.body });
        if (url.includes('/runs?')) return new Response(JSON.stringify({ workflow_runs: runs }), { status: runsStatus });
        const s = dispatch[Math.min(n++, dispatch.length - 1)];
        if (s === 'throw') throw new Error('network down');
        return new Response(s === 204 ? null : 'nope', { status: s });
      },
      sleep: async (ms) => { sleeps.push(ms); },
      log: (s) => { logs.push(s); },
    },
  };
}

test('dispatches the workflow on main with a scoped, identified API call', async () => {
  const { runFeed } = await load();
  const g = github();
  expect(await runFeed('aviation-data', g.deps)).toBe('dispatched (ref main)');
  const post = g.calls.find(c => c.method === 'POST');
  expect(post.url).toBe('https://api.github.com/repos/msupino/NavigationApp/actions/workflows/aviation-data.yml/dispatches');
  expect(JSON.parse(post.body)).toEqual({ ref: 'main' });
  expect(post.headers.Authorization).toBe('Bearer tok');
  expect(post.headers['User-Agent']).toBeTruthy();
});

test('skips while a run is queued or in progress (a new dispatch would cancel it)', async () => {
  const { runFeed } = await load();
  for (const status of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) {
    const g = github({ runs: [{ status: 'completed' }, { status }] });
    expect(await runFeed('notam', g.deps)).toMatch(/^skip/);
    expect(g.calls.some(c => c.method === 'POST')).toBe(false);
  }
  const done = github({ runs: [{ status: 'completed' }] });
  expect(await runFeed('notam', done.deps)).toMatch(/^dispatched/);
});

test('if the runs list cannot be read, it still dispatches (a missed refresh is worse)', async () => {
  const { runFeed } = await load();
  const g = github({ runsStatus: 502 });
  expect(await runFeed('ims-charts', g.deps)).toMatch(/^dispatched/);
});

test('retries a failing dispatch 3 times, 15 s then 30 s apart', async () => {
  const { runFeed } = await load();
  const ok = github({ dispatch: [502, 'throw', 204] });
  expect(await runFeed('notam', ok.deps)).toMatch(/^dispatched/);
  expect(ok.sleeps).toEqual([15000, 30000]);
  const bad = github({ dispatch: [500] });
  const r = await runFeed('notam', bad.deps);
  expect(r).toMatch(/^failed: HTTP 500/);
  expect(bad.calls.filter(c => c.method === 'POST')).toHaveLength(3);
});

test('a refused token or unknown workflow is not retried', async () => {
  const { runFeed } = await load();
  for (const s of [401, 403, 404, 422]) {
    const g = github({ dispatch: [s] });
    expect(await runFeed('notam', g.deps)).toMatch(new RegExp('^failed: HTTP ' + s));
    expect(g.calls.filter(c => c.method === 'POST')).toHaveLength(1);
    expect(g.sleeps).toEqual([]);
  }
});

test('without the GH_TOKEN secret it says so and calls nothing', async () => {
  const { runFeed } = await load();
  const g = github();
  g.deps.token = '';
  expect(await runFeed('notam', g.deps)).toBe('failed: no GH_TOKEN secret');
  expect(g.calls).toHaveLength(0);
});

test('a cron firing starts its workflows and logs one line each; an unknown cron is logged', async () => {
  const { onSchedule } = await load();
  const g = github();
  expect(await onSchedule('*/20 * * * *', g.deps)).toEqual([['aviation-data', 'dispatched (ref main)']]);
  expect(g.logs).toEqual(['[aviation-data] dispatched (ref main)']);
  const u = github();
  expect(await onSchedule('5 5 * * *', u.deps)).toEqual([]);
  expect(u.logs[0]).toMatch(/no workflow for cron/);
  expect(u.calls).toHaveLength(0);
});

test('the scheduled handler hands the work to waitUntil with the secret from env', async () => {
  const mod = await load();
  const realFetch = globalThis.fetch, realLog = console.log;
  const seen = [], logged = [];
  console.log = (s) => { logged.push(s); };
  globalThis.fetch = async (url, opts = {}) => {
    seen.push({ url, auth: opts.headers && opts.headers.Authorization });
    return url.includes('/runs?') ? new Response('{"workflow_runs":[]}') : new Response(null, { status: 204 });
  };
  try {
    let p;
    await mod.default.scheduled({ cron: '23 * * * *' }, { GH_TOKEN: 'secret' }, { waitUntil: (x) => { p = x; } });
    await p;
  } finally { globalThis.fetch = realFetch; console.log = realLog; }
  expect(logged).toEqual(['[notam] dispatched (ref main)']);
  expect(seen.map(s => s.url)).toEqual([
    'https://api.github.com/repos/msupino/NavigationApp/actions/workflows/notam.yml/runs?per_page=10',
    'https://api.github.com/repos/msupino/NavigationApp/actions/workflows/notam.yml/dispatches',
  ]);
  expect(seen.every(s => s.auth === 'Bearer secret')).toBe(true);
  expect((await mod.default.fetch()).status).toBe(404);
});

// The three places a schedule lives must agree: wrangler.toml (what Cloudflare fires), SCHEDULE
// (what the Worker starts for it) and the workflow's own `schedule:` (GitHub's fallback).
test('wrangler crons, the Worker\'s SCHEDULE and each workflow\'s own cron agree', async () => {
  const { SCHEDULE } = await load();
  const toml = fs.readFileSync(path.join(ROOT, 'relay', 'feeds', 'wrangler.toml'), 'utf8');
  const crons = JSON.parse(/crons\s*=\s*(\[[^\]]*\])/.exec(toml)[1]);
  expect(crons.sort()).toEqual(Object.keys(SCHEDULE).sort());
  expect(crons.length).toBeLessThanOrEqual(5);                       // Workers Free: 5 per account
  expect(toml).toMatch(/^workers_dev\s*=\s*false/m);                 // no public address
  for (const [cron, wfs] of Object.entries(SCHEDULE)) {
    for (const wf of wfs) {
      const y = fs.readFileSync(path.join(ROOT, '.github', 'workflows', wf + '.yml'), 'utf8');
      expect(y, wf + ' can be dispatched').toMatch(/^\s*workflow_dispatch:/m);
      const m = /schedule:\s*\n\s*-\s*cron:\s*'([^']+)'/.exec(y);
      expect(m && m[1], wf + ' schedule').toBe(cron);
    }
  }
});
