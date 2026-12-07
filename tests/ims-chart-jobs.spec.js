// @ts-check
// The IMS chart job/manifest build (scripts/build-ims-chart-jobs.mjs), extracted from
// ims-charts.yml.
//
// The rule under test is that every manifest entry gets a download job the shell actually
// executes. When the list was piped to the shell on stdout without a trailing newline, the
// `while read` loop dropped its last line — always a SIGWX chart — so the SIGWX candidate
// was permanently one entry short, finalize-ims-manifests preserved last-good every run,
// and ims/sigwx.json froze (issue #1429). A scheduled workflow runs only from the default
// branch, so nothing could catch that before promotion; these tests can.
const { test, expect } = require('./_setup');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pwxFile = (lvl, valid) => `/PWX/PWX_202608050912_${lvl}_${valid}.pdf`;

const PWX_DATA = {
  '90': { '12:00': { file: pwxFile('90', '202608051200'), day: '05/08/2026' },
    '18:00': { file: pwxFile('90', '202608051800'), day: '05/08/2026' } },
  '50': { '12:00': { file: pwxFile('50', '202608051200'), day: '05/08/2026' } },
  '99': { '12:00': { file: '/PWX/PWX_202608050912_99_202608051200.pdf', day: '05/08/2026' } },
};
const SIGWX_DATA = {
  '18:00': { file: '/PGX/PGX_202608050043_202608051800.pdf', day: '05/08/2026' },
  '00:00': { file: '/PGX/PGX_202608050535_202608060000.pdf', day: '06/08/2026' },
  '06:00': { file: '/PGX/PGX_202608051130_202608060600.pdf', day: '06/08/2026' },
};

const fakeFetch = (pwx = PWX_DATA, sigwx = SIGWX_DATA) => async url => ({
  ok: true, status: 200,
  json: async () => ({ data: url.includes('wind_and_temperature') ? pwx : sigwx }),
});

async function build(plan) {
  const mod = await import('../scripts/build-ims-chart-jobs.mjs');
  const built = await mod.buildImsChartJobs({
    fetchJson: mod.makeFetchJson({ fetchImpl: plan || fakeFetch(), delay: async () => {} }),
    log: () => {},
  });
  return { mod, ...built };
}

const manifestPngs = ({ pwx, sigwx }) => [
  ...pwx.levels.flatMap(l => l.times.map(t => t.png)),
  ...sigwx.times.map(t => t.png),
];

test('every manifest entry gets exactly one download job', async () => {
  const built = await build();
  expect(built.jobs.map(j => j.out).sort())
    .toEqual(manifestPngs(built).map(png => 'ims/' + png).sort());
  expect(built.jobs.filter(j => j.mode === 'sigwx')).toHaveLength(3);
  expect(built.jobs.filter(j => j.mode === 'pwx')).toHaveLength(3);   // level 99 is skipped
  for (const job of built.jobs) expect(job.url).toMatch(/^https:\/\/ims\.gov\.il\//);
});

test("the job list a shell `while read` loop consumes yields every job, last one included", async () => {
  const { mod, jobs } = await build();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navaid-ims-jobs-'));
  const tsv = path.join(tmp, 'jobs.tsv');
  try {
    fs.writeFileSync(tsv, mod.formatJobsTsv(jobs));
    // The workflow's own loop header. Reading the file back through bash is the point:
    // a list that is not newline-terminated loses its final line here and nowhere else,
    // and the lost line is always SIGWX because SIGWX is emitted last.
    const seen = execFileSync('bash', ['-c',
      `while IFS=$'\\t' read -r url out mode; do [ -z "$url" ] && continue; echo "$out"; done < ${tsv}`,
    ], { encoding: 'utf8' }).trim().split('\n');
    expect(seen).toEqual(jobs.map(j => j.out));
    expect(seen).toContain('ims/' + jobs[jobs.length - 1].out.replace(/^ims\//, ''));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('manifests carry the sorted, labelled shape the app reads', async () => {
  const { pwx, sigwx } = await build();
  expect(pwx.levels.map(l => l.level)).toEqual(['50', '90']);
  expect(pwx.levels.map(l => l.label)).toEqual(['FL180', 'FL030']);
  expect(pwx.run).toBe('202608050912');
  expect(pwx.bounds).toEqual({ s: 28.849, n: 34.075, w: 32.903, e: 37.097 });
  // Chart PNGs keep their model/date-bearing source name, so a failed replacement cannot
  // masquerade as today's chart by reusing HHMM.
  expect(pwx.levels[1].times.map(t => t.png)).toEqual([
    'ims/pwx/90/PWX_202608050912_90_202608051200.png',
    'ims/pwx/90/PWX_202608050912_90_202608051800.png',
  ]);
  // SIGWX reads chronologically across the day boundary: 05/08 18:00 → 06/08 00:00 → 06:00.
  expect(sigwx.times.map(t => t.day + ' ' + t.valid))
    .toEqual(['05/08/2026 18:00', '06/08/2026 00:00', '06/08/2026 06:00']);
});

test('two source PDFs that sanitise to one name fail the build instead of overwriting', async () => {
  await expect(build(fakeFetch(PWX_DATA, {
    '00:00': { file: '/PGX/PGX@202608060000.pdf', day: '06/08/2026' },
    '06:00': { file: '/PGX/PGX+202608060000.pdf', day: '06/08/2026' },
  }))).rejects.toThrow(/chart name collision/);
});

test('a chart entry with no file is skipped, not turned into a broken job', async () => {
  const { sigwx, jobs } = await build(fakeFetch(PWX_DATA, {
    '18:00': { file: '/PGX/PGX_202608050043_202608051800.pdf', day: '05/08/2026' },
    '00:00': { day: '06/08/2026' },
  }));
  expect(sigwx.times).toHaveLength(1);
  expect(jobs.filter(j => j.mode === 'sigwx')).toHaveLength(1);
});

test('a persistently failing source fails the build so nothing is published', async () => {
  const mod = await import('../scripts/build-ims-chart-jobs.mjs');
  await expect(mod.buildImsChartJobs({
    log: () => {},
    fetchJson: mod.makeFetchJson({
      fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      delay: async () => {},
    }),
  })).rejects.toThrow(/503/);
});

// IMS lists only the newest PWX run, which starts at its next valid time; the hours in force
// it skips are taken from the run before (Dec 1: "cant get the 6am Z from ims ?").
test('PWX hours in force that the newest run skips come from the run before', async () => {
  const mod = await import('../scripts/build-ims-chart-jobs.mjs');
  const probed = [];
  const built = await mod.buildImsChartJobs({
    fetchJson: mod.makeFetchJson({ fetchImpl: fakeFetch(), delay: async () => {} }),
    // 07:10Z on 05/08: 03:00 and 06:00 are in force, 00:00 is over six hours old.
    now: () => new Date(Date.UTC(2026, 7, 5, 7, 10)),
    // Only the run twelve hours earlier (21:12 on the 4th) has them, and only for FL030.
    probePdf: async url => { probed.push(url); return /PWX_202608042112_90_/.test(url); },
    log: () => {},
  });
  const fl030 = built.pwx.levels.find(l => l.level === '90');
  expect(fl030.times.map(t => t.day + ' ' + t.valid + (t.run ? '@' + t.run : ''))).toEqual([
    '05/08/2026 03:00@202608042112', '05/08/2026 06:00@202608042112',
    '05/08/2026 12:00', '05/08/2026 18:00']);
  // FL180 found nothing to backfill and is unchanged.
  expect(built.pwx.levels.find(l => l.level === '50').times.map(t => t.valid)).toEqual(['12:00']);
  // Every backfilled entry has its download job, and nothing older than six hours was tried.
  for (const t of fl030.times.filter(t => t.run))
    expect(built.jobs.some(j => j.out === 'ims/' + t.png && /PWX_202608042112_90_/.test(j.url))).toBe(true);
  expect(probed.some(u => /_202608050000\.pdf$/.test(u))).toBe(false);
});

test('without a probe nothing is backfilled (tests never reach ims.gov.il)', async () => {
  const mod = await import('../scripts/build-ims-chart-jobs.mjs');
  const built = await mod.buildImsChartJobs({
    fetchJson: mod.makeFetchJson({ fetchImpl: fakeFetch(), delay: async () => {} }),
    now: () => new Date(Date.UTC(2026, 7, 5, 7, 10)),
    log: () => {},
  });
  expect(built.pwx.levels.flatMap(l => l.times).some(t => t.run)).toBe(false);
});
