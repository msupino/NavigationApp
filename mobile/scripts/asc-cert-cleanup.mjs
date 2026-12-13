#!/usr/bin/env node
// Revoke the Apple Development certificates this CI run created, and only those.
//
//   node mobile/scripts/asc-cert-cleanup.mjs <keychain listing before> <keychain listing after>
//   env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (the App Store Connect API key, .p8)
//
// Automatic signing on a fresh macOS runner makes a new development certificate every archive
// (the private key dies with the runner), until Apple refuses: "Your account has reached the
// maximum number of certificates". The listings are `security find-certificate -a -Z` output from
// before and after the build; a fingerprint only in the second is one this run made. Apple's
// certificates are matched to it by the SHA-256 of their content -- never by name -- and only
// development ones are touched (distribution certificates sign what reaches the App Store).
// No dependencies; the key is read, never printed.
import { createHash, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEV_TYPES = new Set(['DEVELOPMENT', 'IOS_DEVELOPMENT', 'MAC_APP_DEVELOPMENT']);

const fingerprints = (listing) =>
  [...String(listing).matchAll(/SHA-256 hash:\s*([0-9A-Fa-f]{64})/g)].map((m) => m[1].toUpperCase());

export function newFingerprints(before, after) {
  const had = new Set(fingerprints(before));
  return [...new Set(fingerprints(after))].filter((f) => !had.has(f));
}

// Apple's certificate ids among `list` (GET /v1/certificates) whose content is one of `fresh`.
export function certsToRevoke(list, fresh) {
  const want = new Set(fresh);
  const out = [];
  for (const c of (list && list.data) || []) {
    const a = c.attributes || {};
    if (!DEV_TYPES.has(a.certificateType) || !a.certificateContent) continue;
    const fp = createHash('sha256').update(Buffer.from(a.certificateContent, 'base64')).digest('hex').toUpperCase();
    if (want.has(fp)) out.push(c.id);
  }
  return out;
}

function token({ keyId, issuer, key }) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const body = b64({ iss: issuer, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' });
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key, dsaEncoding: 'ieee-p1363' }, 'base64url');
  return `${head}.${body}.${sig}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const [beforeFile, afterFile] = process.argv.slice(2);
    if (!beforeFile || !afterFile) throw new Error('usage: asc-cert-cleanup.mjs <before> <after>');
    const fresh = newFingerprints(readFileSync(beforeFile, 'utf8'), readFileSync(afterFile, 'utf8'));
    if (!fresh.length) {
      console.log('No new signing certificate on this runner: nothing to revoke.');
      process.exit(0);
    }
    const { ASC_KEY_ID: keyId, ASC_ISSUER_ID: issuer, ASC_KEY_PATH: keyPath } = process.env;
    if (!keyId || !issuer || !keyPath) throw new Error('ASC_KEY_ID / ASC_ISSUER_ID / ASC_KEY_PATH missing');
    const auth = { authorization: `Bearer ${token({ keyId, issuer, key: readFileSync(keyPath, 'utf8') })}` };
    const api = 'https://api.appstoreconnect.apple.com/v1/certificates';
    const res = await fetch(`${api}?limit=200&fields[certificates]=certificateContent,certificateType`, { headers: auth });
    if (!res.ok) throw new Error(`listing certificates: HTTP ${res.status}`);
    const ids = certsToRevoke(await res.json(), fresh);
    for (const id of ids) {
      const del = await fetch(`${api}/${encodeURIComponent(id)}`, { method: 'DELETE', headers: auth });
      if (!del.ok && del.status !== 404) throw new Error(`revoking ${id}: HTTP ${del.status}`);
      console.log(`Revoked the development certificate this run created (${id}).`);
    }
    if (!ids.length) console.log('The new keychain certificate is not on the account (nothing revoked).');
  } catch (e) {
    // A failed clean-up must not fail a release that uploaded; it leaves one certificate behind.
    console.log(`::warning::Certificate clean-up: ${e.message}`);
  }
}
