CREATE TABLE IF NOT EXISTS planner_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  date TEXT,
  start_time TEXT,
  end_time TEXT,
  notes TEXT,
  source TEXT NOT NULL,
  external_id TEXT,
  priority TEXT,
  category TEXT,
  status TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  merged_at TEXT
);

CREATE TABLE IF NOT EXISTS coach_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS inbox_source_external
  ON inbox_items (source, external_id)
  WHERE external_id IS NOT NULL AND external_id != '';

CREATE INDEX IF NOT EXISTS inbox_pending
  ON inbox_items (merged_at, updated_at);
