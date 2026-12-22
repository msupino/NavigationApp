// @ts-check
// Every PR into dev or main needs one approval (branch protection), and the owner wants to be
// that approval (asked 2026-12-22: "add me as required approval to any pr", collaborators
// keeping their role). GitHub never lets an author approve their own PR, and the owner's own
// PRs are the everyday case, so .github/workflows/owner-approval.yml approves those -- and
// ONLY those: the owner opened them, from this repository, and the owner made the push or
// marked it ready. Anyone else's PR, or anyone else's push, waits for the owner.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const WF = '.github/workflows/owner-approval.yml';

test('the approval workflow runs on pull_request, never pull_request_target', () => {
  const doc = YAML.parse(read(WF));
  expect(Object.keys(doc.on)).toEqual(['pull_request']);
  expect(doc.on.pull_request.types).toEqual(
    expect.arrayContaining(['opened', 'reopened', 'synchronize', 'ready_for_review']));
  expect(read(WF)).not.toContain('pull_request_target');
});

test('it approves only the owner\'s own same-repository PRs, on the owner\'s own action', () => {
  const doc = YAML.parse(read(WF));
  const job = doc.jobs.approve;
  const cond = String(job.if || '');
  expect(cond).toContain('github.event.pull_request.user.login == github.repository_owner');
  expect(cond).toContain('github.event.pull_request.head.repo.full_name == github.repository');
  expect(cond).toContain('github.actor == github.repository_owner');
  expect(cond).toContain('!github.event.pull_request.draft');
});

test('it holds only the scope it needs and runs none of the PR\'s code', () => {
  const doc = YAML.parse(read(WF));
  expect(doc.permissions).toEqual({});
  expect(doc.jobs.approve.permissions).toEqual({ 'pull-requests': 'write' });
  const steps = doc.jobs.approve.steps || [];
  expect(steps.some(s => String(s.uses || '').startsWith('actions/checkout'))).toBe(false);
  // The PR number reaches the shell through the environment, never spliced into the script.
  const run = steps.map(s => String(s.run || '')).join('\n');
  expect(run).toContain('gh pr review "$PR" --approve');
  expect(run).not.toMatch(/\$\{\{/);
});

test('the owner is asked to review every PR (CODEOWNERS)', () => {
  expect(read('.github/CODEOWNERS')).toMatch(/^\*\s+@msupino\s*$/m);
});
