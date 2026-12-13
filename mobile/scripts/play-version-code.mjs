#!/usr/bin/env node
// The next Android versionCode: one above every phone code already on Google Play, and never
// below the one in app/build.gradle. Prints only the number.
//
//   PLAY_SERVICE_ACCOUNT_JSON='{...}' node mobile/scripts/play-version-code.mjs org.supino.navaid 32
//
// The Wear OS watch app is built at the phone's code + 100000 (wear/build.gradle), so a watch
// code on Play also marks its phone code as used. Read through a throwaway edit (opened, read,
// deleted): nothing on Play changes. No dependencies -- Node's fetch and crypto.
import { createSign } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const WATCH_OFFSET = 100000;

export function nextVersionCode(fileCode, codes) {
  let used = 0;
  for (const c of codes) used = Math.max(used, c >= WATCH_OFFSET ? c - WATCH_OFFSET : c);
  return Math.max(fileCode, used + 1);
}

// Every versionCode Play knows for the app: uploaded bundles and APKs, and each track's releases
// (the phone's tracks and the Wear OS ones).
export function codesFrom({ bundles, apks, tracks }) {
  const out = [];
  for (const b of (bundles && bundles.bundles) || []) if (b.versionCode) out.push(Number(b.versionCode));
  for (const a of (apks && apks.apks) || []) if (a.versionCode) out.push(Number(a.versionCode));
  for (const t of (tracks && tracks.tracks) || []) {
    for (const r of t.releases || []) for (const c of r.versionCodes || []) out.push(Number(c));
  }
  return out.filter(Number.isFinite);
}

const b64url = (s) => Buffer.from(s).toString('base64url');

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600,
  }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa.private_key, 'base64url');
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }),
  });
  if (!res.ok) throw new Error(`Google token request failed: HTTP ${res.status}`);
  return (await res.json()).access_token;
}

async function playCodes(pkg, sa) {
  const token = await accessToken(sa);
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/edits`;
  const call = async (method, url) => {
    const res = await fetch(url, { method, headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Play API ${method} ${url.replace(base, 'edits')}: HTTP ${res.status}`);
    return method === 'DELETE' ? null : res.json();
  };
  const edit = await call('POST', base);
  try {
    const [bundles, apks, tracks] = await Promise.all([
      call('GET', `${base}/${edit.id}/bundles`),
      call('GET', `${base}/${edit.id}/apks`),
      call('GET', `${base}/${edit.id}/tracks`),
    ]);
    return codesFrom({ bundles, apks, tracks });
  } finally {
    await call('DELETE', `${base}/${edit.id}`).catch(() => {});
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [pkg, fileCode] = process.argv.slice(2);
  try {
    if (!pkg || !/^\d+$/.test(fileCode || '')) throw new Error('usage: play-version-code.mjs <package> <file versionCode>');
    // The key stays in memory: never echoed, never written to disk.
    const sa = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON || 'null');
    if (!sa || !sa.client_email || !sa.private_key) throw new Error('PLAY_SERVICE_ACCOUNT_JSON is missing or not a service-account key');
    console.log(nextVersionCode(Number(fileCode), await playCodes(pkg, sa)));
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
