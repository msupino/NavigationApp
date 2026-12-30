// D1 access for the push Worker. `db` is the D1 binding (env.DB).

const DAY = 24 * 3600e3;
export const ROUTE_KEEP_MS = 12 * 3600e3;  // after the departure time
export const IDLE_MS = 30 * DAY;           // device without a registration
export const ANNOUNCED_KEEP_MS = 30 * DAY;
export const RATE_PER_MINUTE = 30;
export const FAILS_UNDELIVERABLE = 3;   // sends in a row that failed

const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const toDevice = (r) => r && { ...r, dateFormat: r.date_format, remind: r.remind !== 0, ends: parse(r.ends, []), route: parse(r.route, []), saved: parse(r.saved, []) };

export async function getDevice(db, token) {
  return toDevice(await db.prepare('SELECT * FROM devices WHERE token = ?').bind(token).first());
}

export async function upsertDevice(db, d, now) {
  await db.prepare(
    `INSERT INTO devices (token, platform, lang, home, ends, route, etd, updated_at, date_format, saved, remind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET platform = excluded.platform, lang = excluded.lang,
       home = excluded.home, ends = excluded.ends, route = excluded.route, etd = excluded.etd,
       updated_at = excluded.updated_at, date_format = excluded.date_format, saved = excluded.saved, remind = excluded.remind`
  ).bind(d.token, d.platform, d.lang, d.home, JSON.stringify(d.ends), JSON.stringify(d.route), d.etd, now, d.dateFormat || 'dmy', JSON.stringify(d.saved || []), d.remind === false ? 0 : 1).run();
}

export async function deleteDevice(db, token) {
  await db.batch([
    db.prepare('DELETE FROM devices WHERE token = ?').bind(token),
    db.prepare('DELETE FROM announced WHERE token = ?').bind(token),
  ]);
}

// Registered devices per platform, for /v1/status: { android: n, ios: n }.
export async function countByPlatform(db) {
  const { results } = await db.prepare('SELECT platform, COUNT(*) AS n FROM devices GROUP BY platform').all();
  const out = {};
  for (const r of results || []) out[r.platform] = Number(r.n);
  return out;
}

export async function countDevices(db) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM devices').first();
  return row ? Number(row.n) : 0;
}

// Devices that keep failing go last, so they cannot crowd out the rest of a capped publish.
export async function listDevices(db) {
  const { results } = await db.prepare('SELECT * FROM devices ORDER BY fails, token').all();
  return (results || []).map(toDevice);
}

// Every device's announced ids in one query (a publish must stay under the subrequest limit).
export async function allAnnounced(db) {
  const { results } = await db.prepare('SELECT token, id FROM announced').all();
  const out = new Map();
  for (const r of results || []) {
    if (!out.has(r.token)) out.set(r.token, new Set());
    out.get(r.token).add(r.id);
  }
  return out;
}

// What one publish learned, written as one batch: ids announced, devices that got through
// (fails reset), devices that failed (fails + 1), tokens the push service called gone.
export async function writeResults(db, { announce = [], ok = [], failed = [], gone = [] }, now) {
  const st = [];
  for (const [token, id] of announce) {
    st.push(db.prepare('INSERT INTO announced (token, id, at) VALUES (?, ?, ?) ON CONFLICT(token, id) DO UPDATE SET at = excluded.at').bind(token, String(id), now));
  }
  for (const t of new Set(ok)) st.push(db.prepare('UPDATE devices SET fails = 0 WHERE token = ?').bind(t));
  for (const t of new Set(failed)) st.push(db.prepare('UPDATE devices SET fails = fails + 1 WHERE token = ?').bind(t));
  for (const t of new Set(gone)) {
    st.push(db.prepare('DELETE FROM devices WHERE token = ?').bind(t));
    st.push(db.prepare('DELETE FROM announced WHERE token = ?').bind(t));
  }
  if (st.length) await db.batch(st);
}

export async function markAnnounced(db, token, ids, now) {
  const uniq = [...new Set(ids.map(String))];
  if (!uniq.length) return;
  await db.batch(uniq.map(id => db.prepare(
    'INSERT INTO announced (token, id, at) VALUES (?, ?, ?) ON CONFLICT(token, id) DO UPDATE SET at = excluded.at'
  ).bind(token, id, now)));
}

export async function announcedSet(db, token) {
  const { results } = await db.prepare('SELECT id FROM announced WHERE token = ?').bind(token).all();
  return new Set((results || []).map(r => r.id));
}

// True while this address is under RATE_PER_MINUTE registrations this minute (and counts this
// one). The address is kept only as a salted SHA-256, and earlier minutes are dropped here.
export async function rateOk(db, ip, now, salt) {
  const minute = Math.floor(now / 60000);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(salt || '') + '|' + ip));
  const bucket = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') + '|' + minute;
  await db.batch([
    db.prepare('DELETE FROM rate WHERE minute < ?').bind(minute),
    db.prepare('INSERT INTO rate (bucket, minute, n) VALUES (?, ?, 1) ON CONFLICT(bucket) DO UPDATE SET n = n + 1').bind(bucket, minute),
  ]);
  const row = await db.prepare('SELECT n FROM rate WHERE bucket = ?').bind(bucket).first();
  return !row || row.n <= RATE_PER_MINUTE;
}

export async function cleanup(db, now) {
  await db.batch([
    db.prepare(`UPDATE devices SET route = '[]', ends = '[]', etd = NULL WHERE etd IS NOT NULL AND etd + ? <= ?`).bind(ROUTE_KEEP_MS, now),
    db.prepare('DELETE FROM announced WHERE token IN (SELECT token FROM devices WHERE updated_at < ?)').bind(now - IDLE_MS),
    db.prepare('DELETE FROM devices WHERE updated_at < ?').bind(now - IDLE_MS),
    db.prepare('DELETE FROM announced WHERE at < ?').bind(now - ANNOUNCED_KEEP_MS),
    db.prepare('DELETE FROM rate WHERE minute < ?').bind(Math.floor(now / 60000)),
  ]);
}
