const { test, expect } = require('./_setup');
const fs = require('fs');
const os = require('os');
const path = require('path');

const put = (file, value = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};

test('partial IMS conversion preserves its whole last-good category and prunes orphans', async () => {
  const { finalizeImsManifests } = await import('../scripts/finalize-ims-manifests.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navaid-ims-'));
  const root = path.join(tmp, 'ims-root');
  const pwxCandidate = path.join(tmp, 'pwx.json');
  const sigCandidate = path.join(tmp, 'sig.json');
  try {
    put(path.join(root, 'ims/pwx/old.png'));
    put(path.join(root, 'ims/pwx/orphan.png'));
    put(path.join(root, 'ims/sigwx/new.png'));
    put(path.join(root, 'ims/pwx/new-a.png')); // new-b intentionally failed
    put(path.join(root, 'ims/pwx.json'), { generatedAt: 'old-pwx', levels: [
      { level: '50', times: [{ valid: '12:00', png: 'ims/pwx/old.png' }] },
    ] });
    put(path.join(root, 'ims/sigwx.json'), { generatedAt: 'old-sig', times: [] });
    put(pwxCandidate, { generatedAt: 'new-pwx', levels: [
      { level: '50', times: [
        { valid: '12:00', png: 'ims/pwx/new-a.png' },
        { valid: '15:00', png: 'ims/pwx/new-b.png' },
      ] },
    ] });
    put(sigCandidate, { generatedAt: 'new-sig', times: [
      { valid: '12:00', png: 'ims/sigwx/new.png' },
    ] });

    const result = finalizeImsManifests(root, pwxCandidate, sigCandidate);
    expect(result.pwx.status).toBe('preserved');
    expect(result.sigwx.status).toBe('updated');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'ims/pwx.json'))).generatedAt)
      .toBe('old-pwx');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'ims/sigwx.json'))).generatedAt)
      .toBe('new-sig');
    expect(fs.existsSync(path.join(root, 'ims/pwx/old.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'ims/pwx/new-a.png'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'ims/pwx/orphan.png'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'ims/sigwx/new.png'))).toBe(true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('complete IMS candidate replaces last-good and removes its old PNG', async () => {
  const { finalizeImsManifests } = await import('../scripts/finalize-ims-manifests.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navaid-ims-'));
  const root = path.join(tmp, 'ims-root');
  const pwxCandidate = path.join(tmp, 'pwx.json');
  const sigCandidate = path.join(tmp, 'sig.json');
  try {
    put(path.join(root, 'ims/pwx/old.png'));
    put(path.join(root, 'ims/pwx/new.png'));
    put(path.join(root, 'ims/sigwx/new.png'));
    put(path.join(root, 'ims/pwx.json'), { generatedAt: 'old', levels: [
      { level: '50', times: [{ png: 'ims/pwx/old.png' }] },
    ] });
    put(path.join(root, 'ims/sigwx.json'), { generatedAt: 'old', times: [] });
    put(pwxCandidate, { generatedAt: 'new', levels: [
      { level: '50', times: [{ png: 'ims/pwx/new.png' }] },
    ] });
    put(sigCandidate, { generatedAt: 'new', times: [
      { png: 'ims/sigwx/new.png' },
    ] });

    const result = finalizeImsManifests(root, pwxCandidate, sigCandidate);
    expect(result.pwx.status).toBe('updated');
    expect(fs.existsSync(path.join(root, 'ims/pwx/old.png'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'ims/pwx/new.png'))).toBe(true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('failed PWX and partial SIGWX candidates preserve both last-good manifests', async () => {
  const { finalizeImsManifests } = await import('../scripts/finalize-ims-manifests.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navaid-ims-'));
  const root = path.join(tmp, 'ims-root');
  const pwxCandidate = path.join(tmp, 'pwx.json');
  const sigCandidate = path.join(tmp, 'sig.json');
  try {
    put(path.join(root, 'ims/pwx/old.png'));
    put(path.join(root, 'ims/sigwx/old.png'));
    put(path.join(root, 'ims/sigwx/partial.png'));
    put(path.join(root, 'ims/pwx.json'), { generatedAt: 'old-pwx', levels: [
      { level: '50', times: [{ png: 'ims/pwx/old.png' }] },
    ] });
    put(path.join(root, 'ims/sigwx.json'), { generatedAt: 'old-sig', times: [
      { png: 'ims/sigwx/old.png' },
    ] });
    put(pwxCandidate, { generatedAt: 'new-pwx', levels: [
      { level: '50', times: [{ png: 'ims/pwx/missing.png' }] },
    ] });
    put(sigCandidate, { generatedAt: 'new-sig', times: [
      { png: 'ims/sigwx/partial.png' },
      { png: 'ims/sigwx/missing.png' },
    ] });

    const result = finalizeImsManifests(root, pwxCandidate, sigCandidate);
    expect(result.pwx.status).toBe('preserved');
    expect(result.sigwx.status).toBe('preserved');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'ims/pwx.json'))).generatedAt)
      .toBe('old-pwx');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'ims/sigwx.json'))).generatedAt)
      .toBe('old-sig');
    expect(fs.existsSync(path.join(root, 'ims/pwx/old.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'ims/sigwx/old.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'ims/sigwx/partial.png'))).toBe(false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a last-good manifest whose PNGs are gone is refused, not preserved', async () => {
  const { finalizeImsManifests } = await import('../scripts/finalize-ims-manifests.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navaid-ims-'));
  const root = path.join(tmp, 'ims-root');
  const pwxCandidate = path.join(tmp, 'pwx.json');
  const sigCandidate = path.join(tmp, 'sig.json');
  try {
    // The candidate is incomplete, so PWX falls to its last-good -- but that manifest points
    // at a PNG nothing has on disk. Preserving it would publish a manifest of 404s and call
    // the run a success; the guarantee that the fresh download cannot clobber the previous
    // run's files belongs to the naming scheme, not to this function, so it is checked here.
    put(path.join(root, 'ims/pwx/present.png'));
    put(path.join(root, 'ims/pwx.json'), { generatedAt: 'old-pwx', levels: [
      { level: '50', times: [
        { valid: '12:00', png: 'ims/pwx/present.png' },
        { valid: '15:00', png: 'ims/pwx/deleted.png' },
      ] },
    ] });
    put(path.join(root, 'ims/sigwx.json'), { generatedAt: 'old-sig', times: [] });
    put(pwxCandidate, { generatedAt: 'new-pwx', levels: [
      { level: '50', times: [{ valid: '12:00', png: 'ims/pwx/never-converted.png' }] },
    ] });
    put(sigCandidate, { generatedAt: 'new-sig', times: [] });

    expect(() => finalizeImsManifests(root, pwxCandidate, sigCandidate))
      .toThrow(/missing PNG/i);
    // ...and it failed before deleting anything.
    expect(fs.existsSync(path.join(root, 'ims/pwx/present.png'))).toBe(true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// IMS starts each run at its next valid time: the 08:11-local run lists 12:00Z onward, and the
// 06:00Z chart in force went with the run before it (Dec 1: "why old wx charts are gone?").
test('a chart still in force that the new run no longer lists is kept, with its own run', async () => {
  const { finalizeImsManifests } = await import('../scripts/finalize-ims-manifests.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navaid-ims-'));
  const root = path.join(tmp, 'ims-root');
  const pwxCandidate = path.join(tmp, 'pwx.json');
  const sigCandidate = path.join(tmp, 'sig.json');
  const now = Date.UTC(2026, 11, 1, 6, 30);
  try {
    for (const f of ['old-0000', 'old-0600', 'old-1500', 'new-1200', 'new-1800'])
      put(path.join(root, 'ims/pwx/' + f + '.png'));
    put(path.join(root, 'ims/sigwx/new.png'));
    put(path.join(root, 'ims/pwx.json'), { generatedAt: 'old', run: '202612010211', levels: [
      { level: '90', times: [
        { day: '30/11/2026', valid: '23:00', png: 'ims/pwx/old-0000.png' },  // 7.5 h ago: gone
        { day: '01/12/2026', valid: '06:00', png: 'ims/pwx/old-0600.png' },  // in force: kept
        { day: '01/12/2026', valid: '15:00', png: 'ims/pwx/old-1500.png' },  // future, dropped: gone
      ] },
    ] });
    put(path.join(root, 'ims/sigwx.json'), { generatedAt: 'old', times: [] });
    put(pwxCandidate, { generatedAt: 'new', run: '202612010811', levels: [
      { level: '90', times: [
        { day: '01/12/2026', valid: '18:00', png: 'ims/pwx/new-1800.png' },
        { day: '01/12/2026', valid: '12:00', png: 'ims/pwx/new-1200.png' },
      ] },
    ] });
    put(sigCandidate, { generatedAt: 'new', times: [{ day: '01/12/2026', valid: '12:00', png: 'ims/sigwx/new.png' }] });

    const result = finalizeImsManifests(root, pwxCandidate, sigCandidate, now);
    expect(result.pwx).toMatchObject({ status: 'updated', carried: 1 });
    const pwx = JSON.parse(fs.readFileSync(path.join(root, 'ims/pwx.json'), 'utf8'));
    expect(pwx.run).toBe('202612010811');
    expect(pwx.levels[0].times.map(t => t.valid + (t.run ? '@' + t.run : '')))
      .toEqual(['06:00@202612010211', '12:00', '18:00']);
    expect(fs.existsSync(path.join(root, 'ims/pwx/old-0600.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'ims/pwx/old-0000.png'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'ims/pwx/old-1500.png'))).toBe(false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
