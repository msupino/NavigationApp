// D1 access for the push Worker. `db` is the D1 binding (env.DB).

const DAY = 24 * 3600e3;
export const ROUTE_KEEP_MS = 12 * 3600e3;  // after the departure time
export const IDLE_MS = 30 * DAY;           // device without a registration
export const ANNOUNCED_KEEP_MS = 30 * DAY;
export const RATE_PER_MINUTE = 30;

const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const toDevice = (r) => r && { ...r, ends: parse(r.ends, []), route: parse(r.route, []) };

export async function getDevice(db, token) {
  return toDevice(await db.prepare('SELECT * FROM devices WHERE token = ?').bind(token).first());
}

export async function upsertDevice(db, d, now) {
  await db.prepare(
    `INSERT INTO devices (token, platform, lang, home, ends, route, etd, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET platform = excluded.platform, lang = excluded.lang,
       home = excluded.home, ends = excluded.ends, route = excluded.route, etd = excluded.etd,
       updated_at = excluded.updated_at`
  ).bind(d.token, d.platform, d.lang, d.home, JSON.stringify(d.ends), JSON.stringify(d.route), d.etd, now).run();
}

export async function deleteDevice(db, token) {
  await db.batch([
    db.prepare('DELETE FROM devices WHERE token = ?').bind(token),
    db.prepare('DELETE FROM announced WHERE token = ?').bind(token),
  ]);
}

export async function listDevices(db) {
  const { results } = await db.prepare('SELECT * FROM devices').all();
  return (results || []).map(toDevice);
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

// True while this IP is under RATE_PER_MINUTE registrations this minute (and counts this one).
export async function rateOk(db, ip, now) {
  const minute = Math.floor(now / 60000);
  const bucket = ip + '|' + minute;
  await db.prepare(
    'INSERT INTO rate (bucket, minute, n) VALUES (?, ?, 1) ON CONFLICT(bucket) DO UPDATE SET n = n + 1'
  ).bind(bucket, minute).run();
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
