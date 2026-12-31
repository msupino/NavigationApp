// Delivery: FCM HTTP v1 (Android) and APNs (iOS), signed with WebCrypto -- no SDK.
//
//   send(device, {kind, title, body, notams}, ctx) -> 'ok' | 'gone' | 'error'
//     'gone'  the push service says the token is no longer valid: the caller drops the device;
//     'error' anything else (busy, network, missing credentials): tried again next publish.
//
// ctx = {env, fetch, now} is shared by every send of one publish, so the OAuth access token and
// the APNs JWT are made once per publish (both last an hour; a publish takes seconds).
//
// Secrets (wrangler secret put): FCM_SERVICE_ACCOUNT (the service-account JSON), APNS_KEY (.p8),
// APNS_KEY_ID, APNS_TEAM_ID. Vars: APNS_TOPIC, APNS_HOST.

const enc = new TextEncoder();
const b64url = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64urlJson = (o) => b64url(enc.encode(JSON.stringify(o)));
function pemToDer(pem) {
  const b = atob(String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
async function signJwt(header, claims, pem, alg) {
  const params = alg === 'RS256'
    ? [{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, { name: 'RSASSA-PKCS1-v1_5' }]
    : [{ name: 'ECDSA', namedCurve: 'P-256' }, { name: 'ECDSA', hash: 'SHA-256' }];
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(pem), params[0], false, ['sign']);
  const input = b64urlJson(header) + '.' + b64urlJson(claims);
  // ECDSA in WebCrypto signs as r||s, which is what a JWS wants.
  const sig = new Uint8Array(await crypto.subtle.sign(params[1], key, enc.encode(input)));
  return input + '.' + b64url(sig);
}

const COLLAPSE = { route: 'notam-route', home: 'notam-home', saved: 'notam-saved', fir: 'notam-fir', sigmet: 'sigmet', airmet: 'airmet' };
// A start reminder stands by itself: a later one, for another NOTAM, must not replace it unread.
const collapseOf = (kind) => (kind === 'start' ? '' : COLLAPSE[kind] || kind);

// What a tap on the notification opens (docs/app/push-alerts.js): its kind and NOTAM numbers. As one
// string: FCM's data takes nothing else. A message holds 4 KB, so a long list is cut.
const MAX_TAP_IDS = 100;
const tapData = (msg) => ({ kind: msg.kind, ...(msg.notams && msg.notams.length ? { notams: msg.notams.slice(0, MAX_TAP_IDS).join(',') } : {}) });

function serviceAccount(env) {
  try {
    const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT || '');
    return sa && sa.client_email && sa.private_key && sa.project_id ? sa : null;
  } catch (e) { return null; }
}

export async function fcmToken(ctx) {
  if (ctx.fcmToken) return ctx.fcmToken;
  ctx.fcmToken = (async () => {
    const sa = serviceAccount(ctx.env);
    const iat = Math.floor(ctx.now / 1000);
    const assertion = await signJwt({ alg: 'RS256', typ: 'JWT' }, {
      iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
    }, sa.private_key, 'RS256');
    const res = await ctx.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    });
    if (!res.ok) throw new Error('oauth HTTP ' + res.status);
    return (await res.json()).access_token;
  })();
  // A failed exchange is not kept: the next send of this publish tries again.
  ctx.fcmToken.catch(() => { ctx.fcmToken = null; });
  return ctx.fcmToken;
}

// Whether this Worker holds what it needs to push to a platform.
export function hasCredentials(platform, env) {
  if (platform === 'android') return !!serviceAccount(env || {});
  if (platform === 'ios') return !!(env && env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID);
  return false;
}

// Apple wants the same provider token reused -- a new one at most every 20 minutes, else 429
// TooManyProviderTokenUpdates -- and refuses one older than an hour. Kept in the isolate across
// publishes (NOTAM and SIGMET publishes can land minutes apart), renewed after 40 minutes.
const APNS_JWT_MAX_AGE_MS = 40 * 60e3;
let apnsCache = null;   // {jwt: Promise<string>, at, kid}
export async function apnsJwt(ctx) {
  const kid = ctx.env.APNS_KEY_ID;
  if (!apnsCache || apnsCache.kid !== kid || ctx.now - apnsCache.at >= APNS_JWT_MAX_AGE_MS || ctx.now < apnsCache.at) {
    const jwt = signJwt({ alg: 'ES256', kid }, { iss: ctx.env.APNS_TEAM_ID, iat: Math.floor(ctx.now / 1000) }, ctx.env.APNS_KEY, 'ES256');
    apnsCache = { jwt, at: ctx.now, kid };
    jwt.catch(() => { if (apnsCache && apnsCache.jwt === jwt) apnsCache = null; });
  }
  return apnsCache.jwt;
}

async function sendFcm(device, msg, ctx) {
  const sa = serviceAccount(ctx.env);
  if (!sa) return 'error';
  const collapse = collapseOf(msg.kind);
  const res = await ctx.fetch('https://fcm.googleapis.com/v1/projects/' + sa.project_id + '/messages:send', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + await fcmToken(ctx), 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        token: device.token,
        notification: { title: msg.title, body: msg.body },
        android: collapse ? { priority: 'HIGH', collapse_key: collapse, notification: { tag: collapse } } : { priority: 'HIGH' },
        data: tapData(msg),
      },
    }),
  });
  if (res.ok) return 'ok';
  const err = await res.json().catch(() => ({}));
  const e = err.error || {};
  const codes = (e.details || []).map(d => d.errorCode);
  if (res.status === 404 || codes.includes('UNREGISTERED')) return 'gone';
  if (res.status === 403 && (codes.includes('SENDER_ID_MISMATCH') || e.status === 'SENDER_ID_MISMATCH')) return 'gone';
  // 400 is also what a malformed message of ours gets: only a bad token drops the device.
  if (res.status === 400 && /registration token/i.test(String(e.message || ''))) return 'gone';
  return 'error';
}

async function sendApns(device, msg, ctx) {
  const env = ctx.env;
  if (!env.APNS_KEY || !env.APNS_KEY_ID || !env.APNS_TEAM_ID) return 'error';
  const res = await ctx.fetch('https://' + (env.APNS_HOST || 'api.push.apple.com') + '/3/device/' + encodeURIComponent(device.token), {
    method: 'POST',
    headers: {
      authorization: 'bearer ' + await apnsJwt(ctx),
      'apns-topic': env.APNS_TOPIC || 'org.supino.navaid',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      ...(collapseOf(msg.kind) ? { 'apns-collapse-id': collapseOf(msg.kind) } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ aps: { alert: { title: msg.title, body: msg.body }, sound: 'default' }, ...tapData(msg) }),
  });
  if (res.ok) return 'ok';
  const err = await res.json().catch(() => ({}));
  if (res.status === 410 || (res.status === 400 && (err.reason === 'BadDeviceToken' || err.reason === 'DeviceTokenNotForTopic'))) return 'gone';
  return 'error';
}

export async function send(device, msg, ctx) {
  try {
    if (device.platform === 'android') return await sendFcm(device, msg, ctx);
    if (device.platform === 'ios') return await sendApns(device, msg, ctx);
  } catch (e) { /* network, bad key: try again next publish */ }
  return 'error';
}
