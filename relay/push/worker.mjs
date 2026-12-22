// navaid-push -- instant NOTAM / SIGMET alerts for the installed app (spec:
// .ai/specs/2026-12-22-push-alerts-design.md).
//
//   POST   /v1/devices  the app, when the pilot turns on instant alerts and whenever the route,
//                       home base, departure or language change: {token, platform, lang, home,
//                       ends, route, etd, known}. Upsert by token.
//   DELETE /v1/devices  the app, when the pilot turns them off: {token}.
//   POST   /v1/publish  the data workflows, right after a changed feed: {kind: 'notam'|'sigmet'},
//                       signed (X-NavAid-Signature: sha256=<hex HMAC of the body, HOOK_SECRET>).
//                       The Worker fetches the feed itself, matches every device, pushes.
//
// Stores no name, email, account or IP (the per-minute rate bucket aside). See README.md.

import { alerts } from './match.mjs';
import * as store from './store.mjs';

export const NOTAM_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/notam-data/notam.json';
export const SIGMET_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/sigmet-data/sigmet.json';
export const MAX_BODY = 16 * 1024;
export const MAX_ROUTE = 100;
const ORIGINS = ['https://navaid.supino.org', 'capacitor://localhost', 'https://localhost'];
const ICAO_RE = /^[A-Z0-9]{3,4}$/;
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

// The registration as stored, or null when any field is unusable. Unknown fields are dropped.
export function cleanDevice(b) {
  if (!b || typeof b !== 'object') return null;
  const token = String(b.token || '');
  if (!TOKEN_RE.test(token)) return null;
  if (b.platform !== 'android' && b.platform !== 'ios') return null;
  const home = icao(b.home);
  if (home && !ICAO_RE.test(home)) return null;
  const ends = Array.isArray(b.ends) ? b.ends.map(icao).filter(Boolean) : [];
  if (ends.length > 4 || ends.some(e => !ICAO_RE.test(e))) return null;
  const route = cleanRoute(b.route);
  if (!route) return null;
  const etd = typeof b.etd === 'number' && isFinite(b.etd) ? Math.round(b.etd) : null;
  const known = Array.isArray(b.known) ? b.known.map(String).filter(s => s && s.length <= 200).slice(0, 3000) : [];
  return { token, platform: b.platform, lang: b.lang === 'he' ? 'he' : 'en', home, ends, route, etd, known };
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
  if (!(await store.rateOk(deps.db, ip, deps.now))) return json(429, { error: 'slow down' });
  const isNew = !(await store.getDevice(deps.db, dev.token));
  await store.upsertDevice(deps.db, dev, deps.now);
  const seen = dev.known.slice();
  // First registration: what is in force and matching now was there before the pilot asked, so
  // it joins the announced list instead of arriving as a flood. A feed that is down is skipped.
  if (isNew) {
    const [notams, sigmets] = await Promise.all([
      getFeed(deps, NOTAM_URL, 'notams').catch(() => null),
      getFeed(deps, SIGMET_URL, 'sigmets').catch(() => null),
    ]);
    for (const a of alerts(dev, notams, sigmets, deps.now)) seen.push(...a.ids);
  }
  await store.markAnnounced(deps.db, dev.token, seen, deps.now);
  return json(200, { ok: true });
}

async function unregister(req, deps) {
  const body = await readBody(req);
  if (body.error) return json(body.error, { error: 'bad body' });
  const token = String((body.value && body.value.token) || '');
  if (!TOKEN_RE.test(token)) return json(400, { error: 'bad token' });
  await store.deleteDevice(deps.db, token);
  return json(200, { ok: true });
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
  return new Response('Not found', { status: 404 });
}

export default {
  async fetch(req, env) {
    return handle(req, { db: env.DB, env, fetch: (u, o) => fetch(u, o), now: Date.now(), log: (s) => console.log(s) });
  },
};
