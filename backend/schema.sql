-- KuchUnique database (Cloudflare D1 = simple SQL)
-- One table for now. Products / orders tables can be added later.

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT,
  interest TEXT NOT NULL,
  budget TEXT,
  social TEXT,
  occasion TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'New',
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
CREATE INDEX IF NOT EXISTS idx_applications_created ON applications(created_at);

-- Small settings, for example which Telegram chat gets the alert.
-- The Worker also creates this table itself if it is missing.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- Rate limits. ip_hash is a hash, never the raw IP address.
-- Form: 5 valid applications per IP per hour.
-- Admin: 10 wrong passwords lock that IP for 15 minutes.
-- The Worker also creates this table itself if it is missing.
CREATE TABLE IF NOT EXISTS security_limits (
  kind TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  count INTEGER NOT NULL,
  window_started INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, ip_hash)
);
