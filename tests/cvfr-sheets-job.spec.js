// @ts-check
// The CVFR North and South sheets are not in the AIP index that aip-updates.py compares, so a
// new edition went unnoticed: the South data and the CVFR (AIP) tiles were made from update
// 1/23 (May 2023) while the CAA had posted 2/25. scripts/cvfr-sheets.py watches the sheets by
// URL, and the cvfr-sheets job in aip-updates.yml turns its exit code into one issue.
// No network here: the script's own selftest stubs every probe.
const { test, expect } = require('./_setup');
const { readFileSync, writeFileSync, mkdtempSync } = require('fs');
const { join } = require('path');
const { tmpdir } = require('os');
const { execFileSync } = require('child_process');

const root = join(__dirname, '..');

test('cvfr-sheets.py: its selftest passes (gone, replaced, newer, HTML 200, unreachable)', () => {
  const out = execFileSync('python3', [join(root, 'scripts/cvfr-sheets.py'), '--selftest'], { encoding: 'utf8' });
  expect(out.trim()).toBe('ok');
});

test('cvfr-sheets.json: both sheets name the copy our data was made from', () => {
  const cfg = JSON.parse(readFileSync(join(root, 'scripts/cvfr-sheets.json'), 'utf8'));
  expect(Object.keys(cfg.sheets).sort()).toEqual(['north', 'south']);
  for (const s of Object.values(cfg.sheets)) {
    expect(s.used.url).toMatch(/^https:\/\/www\.gov\.il\/BlobFolder\/.+\.pdf$/);
    expect(s.used.size).toBeGreaterThan(1e6);
    expect(s.used.modified).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(s.used.edition).toBeTruthy();
    for (const w of s.watch) expect(w).toMatch(/^https:\/\/www\.gov\.il\/BlobFolder\/.+\.pdf$/);
  }
});

// Run the job's probe step against a stub script exiting `code`; return what it wrote to
// GITHUB_OUTPUT. The issue steps key off it, so a pipe that swallowed the exit code (tee's
// status is always 0) would leave the job silent forever.
function runProbeStep(code) {
  const wf = readFileSync(join(root, '.github/workflows/aip-updates.yml'), 'utf8');
  const marker = 'python3 scripts/cvfr-sheets.py --md /tmp/cvfr.md | tee';
  const at = wf.indexOf(marker);
  expect(at, 'the cvfr-sheets job still runs the script through tee').toBeGreaterThan(0);
  const outAt = wf.indexOf('>> "$GITHUB_OUTPUT"', at);
  const block = wf.slice(at, wf.indexOf('\n', outAt)).split('\n').map(l => l.trim()).join('\n');
  const dir = mkdtempSync(join(tmpdir(), 'cvfrstep-'));
  const out = join(dir, 'gh_output');
  writeFileSync(out, '');
  execFileSync('bash', ['-c', [
    'set +e', 'mkdir -p scripts',
    `printf '#!/bin/sh\\necho probed\\nexit ${code}\\n' > scripts/cvfr-sheets.py`,
    'python3() { sh "$@"; }', block,
  ].join('\n')], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: out } });
  return readFileSync(out, 'utf8').trim();
}

for (const code of [0, 1, 2]) {
  test(`aip-updates.yml cvfr-sheets: script exit ${code} reaches the issue steps`, () => {
    expect(runProbeStep(code)).toBe('changed=' + code);
  });
}
