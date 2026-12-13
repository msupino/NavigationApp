// @ts-check
// Every TestFlight run on a fresh macOS runner made a new Apple Development certificate (its
// private key dies with the runner) until Apple refused: "Your account has reached the maximum
// number of certificates". Each run now revokes the ones it created -- matched by fingerprint
// against the runner's keychain before and after, never by name -- and nothing else.
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'mobile', 'scripts', 'asc-cert-cleanup.mjs');

const der = (s) => Buffer.from('fake certificate ' + s);
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex').toUpperCase();

test('only certificates whose fingerprint this run added are picked', async () => {
  const { certsToRevoke, newFingerprints } = await import(SCRIPT);
  const before = `SHA-1 hash: ${sha1(der('old'))}\n`;
  const after = `SHA-1 hash: ${sha1(der('old'))}\nSHA-1 hash: ${sha1(der('mine'))}\n`;
  const fresh = newFingerprints(before, after);
  expect(fresh).toEqual([sha1(der('mine'))]);
  const asc = { data: [
    { id: 'A', attributes: { certificateContent: der('old').toString('base64'), certificateType: 'DEVELOPMENT' } },
    { id: 'B', attributes: { certificateContent: der('mine').toString('base64'), certificateType: 'DEVELOPMENT' } },
    { id: 'C', attributes: { certificateContent: der('someone').toString('base64'), certificateType: 'DEVELOPMENT' } },
  ] };
  expect(certsToRevoke(asc, fresh)).toEqual(['B']);
  // Nothing new on the runner: nothing revoked, whatever Apple lists.
  expect(certsToRevoke(asc, newFingerprints(after, after))).toEqual([]);
});

test('only development certificates, never distribution', async () => {
  const { certsToRevoke } = await import(SCRIPT);
  const asc = { data: [{ id: 'D', attributes: { certificateContent: der('d').toString('base64'), certificateType: 'DISTRIBUTION' } }] };
  expect(certsToRevoke(asc, [sha1(der('d'))])).toEqual([]);
});

test('the TestFlight job snapshots the keychain, and cleans up even when the build fails', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/ios-testflight.yml'), 'utf8');
  const before = wf.indexOf('certs-before');
  const archive = wf.indexOf('- name: Archive');
  expect(before).toBeGreaterThan(0);
  expect(before).toBeLessThan(archive);
  expect(wf).toMatch(/- name: Revoke the certificate this run created\n\s+if: always\(\)/);
  expect(wf).toMatch(/node mobile\/scripts\/asc-cert-cleanup\.mjs/);
});
