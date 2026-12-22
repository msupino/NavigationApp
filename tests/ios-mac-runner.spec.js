// @ts-check
// iOS builds on the owner's own Mac (a self-hosted runner labelled navaid-mac) when it is online,
// on GitHub's Mac pool (xcode-27) otherwise -- GitHub's pool queued for 19 min and cancelled
// twice on Dec 22. The picker is mobile/scripts/pick-mac-runner.mjs, run by a small Linux job.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const yaml = require('yaml');

const ROOT = path.join(__dirname, '..');
const wf = n => yaml.parse(fs.readFileSync(path.join(ROOT, '.github/workflows', n), 'utf8'));
const pick = async () => (await import(path.join(ROOT, 'mobile/scripts/pick-mac-runner.mjs'))).pickMacRunner;

const GITHUB = 'xcode-27';
const SELF = ['self-hosted', 'navaid-mac'];
const mac = (status, extra = {}) => ({ name: 'mac', status, busy: false, labels: [{ name: 'self-hosted' }, { name: 'macOS' }, { name: 'navaid-mac' }], ...extra });

test('auto: the own Mac when it is online, busy or not', async () => {
  const p = await pick();
  expect(p({ runners: [mac('online')], mode: 'auto' })).toEqual(SELF);
  // Busy: the build waits for it rather than for GitHub's pool.
  expect(p({ runners: [mac('online', { busy: true })], mode: 'auto' })).toEqual(SELF);
});

test('auto: GitHub\'s pool when the Mac is offline, missing, or the runner list is unknown', async () => {
  const p = await pick();
  expect(p({ runners: [mac('offline')], mode: 'auto' })).toBe(GITHUB);
  expect(p({ runners: [], mode: 'auto' })).toBe(GITHUB);
  expect(p({ runners: null, mode: 'auto' })).toBe(GITHUB);   // no token, or the API failed
  // A runner without the label is not ours to use.
  expect(p({ runners: [{ name: 'x', status: 'online', labels: [{ name: 'self-hosted' }] }], mode: 'auto' })).toBe(GITHUB);
});

test('a forced choice wins', async () => {
  const p = await pick();
  expect(p({ runners: [mac('offline')], mode: 'self-hosted' })).toEqual(SELF);
  expect(p({ runners: [mac('online')], mode: 'github' })).toBe(GITHUB);
  expect(p({ runners: [mac('online')], mode: '' })).toEqual(SELF);   // empty = auto
});

test('the TestFlight job runs where the picker says; the picker runs on Linux', () => {
  const j = wf('ios-testflight.yml').jobs;
  expect(j.mac['runs-on']).toBe('ubuntu-latest');
  expect(j.testflight.needs).toBe('mac');
  expect(j.testflight['runs-on']).toBe('${{ fromJSON(needs.mac.outputs.runner) }}');
  const run = j.mac.steps.map(s => String(s.run || '')).join('\n');
  expect(run).toContain('pick-mac-runner.mjs');
  // The runner list needs a token that can read the repo's administration settings: an optional
  // secret. Without it the build stays on GitHub's pool, as before.
  expect(JSON.stringify(j.mac)).toContain('secrets.RUNNER_STATUS_TOKEN');
  const on = wf('ios-testflight.yml').on;
  expect(on.workflow_dispatch.inputs.mac.options).toEqual(['auto', 'self-hosted', 'github']);
  expect(on.workflow_call.inputs.mac.default).toBe('auto');
});

// A public repo: code from a pull request must never run on the owner's Mac. Only the TestFlight
// workflow (started by hand or by the Release run) may name it.
test('no other workflow can land on the own Mac', () => {
  const dir = path.join(ROOT, '.github/workflows');
  for (const f of fs.readdirSync(dir).filter(n => /\.ya?ml$/.test(n))) {
    if (f === 'ios-testflight.yml') continue;
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    expect(s, f).not.toMatch(/navaid-mac|self-hosted/);
  }
  const on = wf('ios-testflight.yml').on;
  expect(Object.keys(on).sort()).toEqual(['workflow_call', 'workflow_dispatch']);
});
