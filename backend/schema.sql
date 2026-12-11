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
