-- navaid-push D1 schema. Apply once: npx wrangler d1 execute navaid-push --remote --file schema.sql
-- One row per device that turned on instant alerts. No name, email or account: the push token,
-- the platform, the language, the date format, the home base, the loaded route and the saved routes
-- marked for alerts (rounded to ~100 m).
CREATE TABLE IF NOT EXISTS devices (
  token      TEXT PRIMARY KEY,
  platform   TEXT NOT NULL,             -- 'android' (FCM) | 'ios' (APNs)
  lang       TEXT NOT NULL,             -- 'en' | 'he'
  home       TEXT NOT NULL DEFAULT '',  -- ICAO or ''
  ends       TEXT NOT NULL DEFAULT '[]',-- JSON: the route's first/last field names
  route      TEXT NOT NULL DEFAULT '[]',-- JSON: [[lat,lng]], 3 decimals, <= 100 points
  etd        INTEGER,                   -- departure, epoch ms; route cleared 12 h after
  updated_at INTEGER NOT NULL,          -- last registration; device dropped after 30 days
  fails      INTEGER NOT NULL DEFAULT 0,-- sends in a row that failed; 3+ = not deliverable
  date_format TEXT NOT NULL DEFAULT 'dmy', -- 'dmy' | 'mdy' | 'ymd': how a start time is written
  saved      TEXT NOT NULL DEFAULT '[]',-- JSON: [{name, ends, route}], <= 10; the saved routes marked for alerts
  remind     INTEGER NOT NULL DEFAULT 1 -- 0: no reminders before a NOTAM starts
);
-- What a device was already told about (NOTAM ids, their start reminders, SIGMET keys): announced once.
CREATE TABLE IF NOT EXISTS announced (
  token TEXT NOT NULL,
  id    TEXT NOT NULL,
  at    INTEGER NOT NULL,
  PRIMARY KEY (token, id)
);
-- Registrations per IP per minute (abuse limit). Keyed by a salted one-way hash of the
-- address, never the address; rows from earlier minutes are deleted on every registration.
CREATE TABLE IF NOT EXISTS rate (
  bucket TEXT PRIMARY KEY,              -- sha256(HOOK_SECRET|ip)|minute
  minute INTEGER NOT NULL,
  n      INTEGER NOT NULL
);
