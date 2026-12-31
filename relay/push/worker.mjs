// navaid-push -- instant NOTAM / SIGMET / AIRMET alerts for the installed app (spec:
// .ai/specs/2026-12-22-push-alerts-design.md).
//
//   POST   /v1/devices  the app, when the pilot turns on instant alerts and whenever the route,
//                       home base, departure, language or date format change: {token, platform,
//                       lang, dateFormat, home, ends, route, etd, saved, remind, known}. Upsert by
//                       token. saved: the saved routes marked for alerts, [{name, ends, route}].
//   DELETE /v1/devices  the app, when the pilot turns them off: {token}.
//   POST   /v1/publish  the data workflows, right after a changed feed: {kind: 'notam'|'sigmet'|
//                       'airmet'},
//                       signed (X-NavAid-Signature: sha256=<hex HMAC of the body, HOOK_SECRET>).
//                       The Worker fetches the feed itself, matches every device, pushes.
//   GET    /v1/status   anyone (the owner, by curl): the deployed version, which platforms can
//                       push (yes/no), whether publishes are signed, and device counts. Never a
//                       token, secret, route or home base.
//
// Stores no name, email, account or IP (the per-minute rate bucket aside). See README.md.

import { alerts } from './match.mjs';
import * as store from './store.mjs';
import { send, hasCredentials } from './send.mjs';

const RAW = 'https://raw.githubusercontent.com/msupino/NavigationApp/';
export const NOTAM_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/notam-data/notam.json';
export const SIGMET_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/sigmet-data/sigmet.json';
export const AIRMET_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/airmet-data/airmet.json';
export const MAX_BODY = 48 * 1024;    // 10 saved routes of 100 points, and 500 known ids
export const MAX_ROUTE = 100;
export const MAX_SAVED = 10;
const ORIGINS = ['https://navaid.supino.org', 'capacitor://localhost', 'https://localhost'];
// A field name as the app sends it: an ICAO code or an Israeli strip's 5-letter code. A named
// waypoint ("WP 3") or a free-text home base is dropped, not refused.
const ICAO_RE = /^[A-Z0-9]{4,5}$/;
export const MAX_KNOWN = 500;
export const SENDS_PER_CALL = 40;     // Workers Free: 50 subrequests per call, D1 queries included
const MAX_DEVICES = 2000;
const TOKEN_RE = /^[A-Za-z0-9:_\-.]{20,4096}$/;

export const cleanup = store.cleanup;

const json = (status, obj, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...headers } });

function cors(req) {
  const o = req.headers.get('Origin');
  if (!o || !ORIGINS.includes(o)) return {};
  return {
    'access-control-allow-origin': o,
    'access-control-allow-methods': 'POST, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

async function readBody(req) {
  const text = await req.text();
  if (text.length > MAX_BODY) return { error: 413 };
  try { return { value: JSON.parse(text || '{}'), text }; } catch (e) { return { error: 400 }; }
}

const round3 = (v) => Math.round(v * 1000) / 1000;
function cleanRoute(route) {
  if (route === undefined || route === null) return [];
  if (!Array.isArray(route)) return null;
  const pts = [];
  for (const p of route) {
    if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number' ||
        !isFinite(p[0]) || !isFinite(p[1]) || Math.abs(p[0]) > 90 || Math.abs(p[1]) > 180) return null;
    pts.push([round3(p[0]), round3(p[1])]);
  }
  if (pts.length <= MAX_ROUTE) return pts;
  // Evenly thinned, first and last kept.
  return Array.from({ length: MAX_ROUTE }, (_, i) => pts[Math.round(i * (pts.length - 1) / (MAX_ROUTE - 1))]);
}
const icao = (s) => String(s || '').trim().toUpperCase();
const cleanEnds = (ends) => (Array.isArray(ends) ? ends.map(icao) : []).filter(e => ICAO_RE.test(e)).slice(0, 4);
// A saved route that is unusable is dropped, not refused: the rest still counts.
function cleanSaved(saved) {
  const out = [];
  for (const r of (Array.isArray(saved) ? saved : []).slice(0, MAX_SAVED)) {
    const route = r && typeof r === 'object' ? cleanRoute(r.route) : null;
    if (!route || route.length < 2) continue;
    // Control and direction characters would break the notification's own.
    const name = String(r.name || '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 60);
    out.push({ name, ends: cleanEnds(r.ends), route });
  }
  return out;
}

// The registration as stored, or null when any field is unusable. Unknown fields are dropped.
export function cleanDevice(b) {
  if (!b || typeof b !== 'object') return null;
  const token = String(b.token || '');
  if (!TOKEN_RE.test(token)) return null;
  if (b.platform !== 'android' && b.platform !== 'ios') return null;
  const home = ICAO_RE.test(icao(b.home)) ? icao(b.home) : '';
  const ends = cleanEnds(b.ends);
  const route = cleanRoute(b.route);
  if (!route) return null;
  const etd = typeof b.etd === 'number' && isFinite(b.etd) ? Math.round(b.etd) : null;
  const known = Array.isArray(b.known) ? [...new Set(b.known.map(String).filter(s => s && s.length <= 200))].slice(0, MAX_KNOWN) : [];
  return { token, platform: b.platform, lang: b.lang === 'he' ? 'he' : 'en',
    dateFormat: b.dateFormat === 'mdy' || b.dateFormat === 'ymd' ? b.dateFormat : 'dmy', home, ends, route, etd, saved: cleanSaved(b.saved), remind: b.remind !== false, known };
}

async function getFeed(deps, url, key) {
  const res = await deps.fetch(url, { headers: { 'user-agent': 'navaid-push' } });
  if (!res || !res.ok) throw new Error('feed HTTP ' + (res && res.status));
  const data = await res.json();
  return Array.isArray(data && data[key]) ? data[key] : [];
}

async function register(req, deps) {
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const body = await readBody(req);
  if (body.error) return json(body.error, { error: body.error === 413 ? 'too large' : 'bad json' });
  const dev = cleanDevice(body.value);
  if (!dev) return json(400, { error: 'bad device' });
  const env = deps.env || {};
  if (!(await store.rateOk(deps.db, ip, deps.now, env.HOOK_SECRET))) return json(429, { error: 'slow down' });
  const prev = await store.getDevice(deps.db, dev.token);
  const isNew = !prev;
  if (isNew && (await store.countDevices(deps.db)) >= (Number(env.MAX_DEVICES) || MAX_DEVICES)) {
    return json(503, { error: 'full' });
  }
  await store.upsertDevice(deps.db, dev, deps.now);
  const seen = dev.known.slice();
  // First registration: what is in force and matching now was there before the pilot asked, so
  // it joins the announced list instead of arriving as a flood. A feed that is down is skipped.
  if (isNew) {
    const [notams, sigmets, airmets] = await Promise.all([
      getFeed(deps, NOTAM_URL, 'notams').catch(() => null),
      getFeed(deps, SIGMET_URL, 'sigmets').catch(() => null),
      getFeed(deps, AIRMET_URL, 'airmets').catch(() => null),
    ]);
    for (const a of alerts(dev, notams, sigmets, deps.now, new Set(), airmets)) seen.push(...a.ids);
  }
  // Only what is not announced yet is written: a re-registration (every route edit, daily)
  // costs no rows, and D1 Free allows 100k row writes a day.
  const already = isNew ? new Set() : await store.announcedSet(deps.db, dev.token);
  await store.markAnnounced(deps.db, dev.token, seen.filter(id => !already.has(String(id))), deps.now);
  // Can the server reach this phone? The app counts its alerts as delivered by push -- and
  // tells the phone's own check to stay quiet -- only when it can.
  const deliverable = hasCredentials(dev.platform, env) && (!prev || (prev.fails || 0) < store.FAILS_UNDELIVERABLE);
  return json(200, { ok: true, deliverable });
}

async function unregister(req, deps) {
  const body = await readBody(req);
  if (body.error) return json(body.error, { error: 'bad body' });
  const token = String((body.value && body.value.token) || '');
  if (!TOKEN_RE.test(token)) return json(400, { error: 'bad token' });
  await store.deleteDevice(deps.db, token);
  return json(200, { ok: true });
}

// HMAC-SHA256 of the raw body with HOOK_SECRET, hex, compared in constant time.
async function signatureOk(text, header, secret) {
  if (!secret || !header || !header.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
  const want = Array.from(mac, b => b.toString(16).padStart(2, '0')).join('');
  const got = header.slice(7).toLowerCase();
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

const FEEDS = { notam: [NOTAM_URL, 'notams'], sigmet: [SIGMET_URL, 'sigmets'], airmet: [AIRMET_URL, 'airmets'] };

async function status(deps) {
  const env = deps.env || {};
  const byPlatform = await store.countByPlatform(deps.db);
  const meta = env.CF_VERSION_METADATA || {};
  return json(200, {
    service: 'navaid-push',
    version: meta.id || null,
    deployedAt: meta.timestamp || null,
    push: { android: hasCredentials('android', env), ios: hasCredentials('ios', env) },
    publishSigned: !!env.HOOK_SECRET,
    devices: { total: (byPlatform.android || 0) + (byPlatform.ios || 0), android: byPlatform.android || 0, ios: byPlatform.ios || 0 },
  }, { 'cache-control': 'no-store' });
}

async function publish(req, deps) {
  const body = await readBody(req);
  if (body.error) return json(body.error, { error: 'bad body' });
  if (!(await signatureOk(body.text, req.headers.get('X-NavAid-Signature'), deps.env && deps.env.HOOK_SECRET))) {
    return json(401, { error: 'signature' });
  }
  const kind = body.value && body.value.kind;
  if (!FEEDS[kind]) return json(400, { error: 'kind' });
  // The workflow names the commit it just pushed: read the feed there, not at the branch URL,
  // which raw.githubusercontent.com caches for minutes.
  const sha = body.value.sha;
  if (sha !== undefined && !/^[0-9a-f]{40}$/.test(String(sha))) return json(400, { error: 'sha' });
  const url = sha ? RAW + sha + '/' + kind + '.json' : FEEDS[kind][0];
  let feed;
  try { feed = await getFeed(deps, url, FEEDS[kind][1]); } catch (e) {
    deps.log('[publish ' + kind + '] feed failed: ' + e.message);
    return json(502, { error: 'feed' });
  }
  // Clean-up first: a route past its departure must not match.
  await store.cleanup(deps.db, deps.now);
  const ctx = { env: deps.env, fetch: deps.fetch, now: deps.now };
  const tally = { devices: 0, sent: 0, gone: 0, errors: 0, more: false };
  const results = { announce: [], ok: [], failed: [], gone: [] };
  const announced = await store.allAnnounced(deps.db);
  for (const dev of await store.listDevices(deps.db)) {
    tally.devices++;
    const seen = announced.get(dev.token) || new Set();
    const of = (k) => (kind === k ? feed : null);
    const list = alerts(dev, of('notam'), of('sigmet'), deps.now, seen, of('airmet'));
    if (!list.length) continue;
    // A capped call: the rest is sent when the workflow calls again (it does while more).
    if (tally.sent + tally.errors + list.length > SENDS_PER_CALL) { tally.more = true; break; }
    let failed = false;
    for (const a of list) {
      const r = await deps.send(dev, { kind: a.kind, title: a.title, body: a.body, notams: a.notams }, ctx).catch(() => 'error');
      if (r === 'ok') { tally.sent++; for (const id of a.ids) results.announce.push([dev.token, id]); }
      else if (r === 'gone') { tally.gone++; results.gone.push(dev.token); failed = false; break; }
      else { tally.errors++; failed = true; }   // not announced: the next publish tries again
    }
    if (results.gone.includes(dev.token)) continue;
    (failed ? results.failed : results.ok).push(dev.token);
  }
  await store.writeResults(deps.db, results, deps.now);
  deps.log('[publish ' + kind + '] ' + JSON.stringify(tally));
  return json(200, tally);
}

export async function handle(req, deps) {
  const url = new URL(req.url);
  const h = cors(req);
  const withCors = (res) => { for (const [k, v] of Object.entries(h)) res.headers.set(k, v); return res; };
  if (url.pathname === '/v1/devices') {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (req.method === 'POST') return withCors(await register(req, deps));
    if (req.method === 'DELETE') return withCors(await unregister(req, deps));
    return withCors(json(405, { error: 'method' }));
  }
  if (url.pathname === '/v1/publish' && req.method === 'POST') return publish(req, deps);
  if (url.pathname === '/v1/status') return req.method === 'GET' ? status(deps) : json(405, { error: 'method' });
  return new Response('Not found', { status: 404 });
}

export default {
  async fetch(req, env) {
    return handle(req, { db: env.DB, env, fetch: (u, o) => fetch(u, o), now: Date.now(), send, log: (s) => console.log(s) });
  },
};
