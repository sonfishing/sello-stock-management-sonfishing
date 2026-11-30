CREATE TABLE IF NOT EXISTS eflex_convert_history (
  db_number TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS eflex_convert_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  time TEXT,
  filename TEXT,
  unique_count INTEGER DEFAULT 0,
  invoices INTEGER DEFAULT 0,
  total INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS eflex_convert_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT
);
