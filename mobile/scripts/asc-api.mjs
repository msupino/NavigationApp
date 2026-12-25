// The App Store Connect API, for the scripts beside this one. No dependencies; the key is read,
// never printed.
//   env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (the .p8 file)
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const BUNDLE_ID = 'org.supino.navaid';

function token({ keyId, issuer, key }) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const body = b64({ iss: issuer, iat: now, exp: now + 1100, aud: 'appstoreconnect-v1' });
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key, dsaEncoding: 'ieee-p1363' }, 'base64url');
  return `${head}.${body}.${sig}`;
}

// api(method, path, body) -> parsed JSON (null for an empty answer); throws with .status. A new
// token for each call: Apple's last 20 minutes, and waiting for a build can take longer.
export function connect(env = process.env) {
  const { ASC_KEY_ID: keyId, ASC_ISSUER_ID: issuer, ASC_KEY_PATH: keyPath } = env;
  if (!keyId || !issuer || !keyPath) throw new Error('ASC_KEY_ID / ASC_ISSUER_ID / ASC_KEY_PATH missing');
  const key = readFileSync(keyPath, 'utf8');
  return async (method, path, body) => {
    const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, { method,
      headers: { authorization: `Bearer ${token({ keyId, issuer, key })}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!res.ok) {
      // Apple's error titles and details; never the request (it may carry the review notes).
      let why = '';
      try { why = (JSON.parse(text).errors || []).map((e) => `${e.title}: ${e.detail}`).join('; '); } catch { /* not JSON */ }
      const e = new Error(`${method} ${path.split('?')[0]}: HTTP ${res.status}${why ? ` (${why})` : ''}`);
      /** @type {any} */ (e).status = res.status;
      throw e;
    }
    return text ? JSON.parse(text) : null;
  };
}
