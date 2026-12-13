/**
 * Схема БД. Все цены — в копейках (INTEGER), время — ISO-8601 UTC (TEXT).
 * Оператор идемпотентный: выполняется при каждом старте.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS accounts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  login          TEXT    NOT NULL,
  password_enc   TEXT,
  session_state  TEXT    NOT NULL DEFAULT 'unknown',
  last_login_at  TEXT,
  last_check_at  TEXT,
  last_error     TEXT,
  created_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS snipes (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id          INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  url                 TEXT    NOT NULL,
  item_id             TEXT    NOT NULL,
  title               TEXT,
  max_price_cents     INTEGER NOT NULL,
  seconds_before      INTEGER NOT NULL DEFAULT 30,
  status              TEXT    NOT NULL DEFAULT 'scheduled',
  end_time            TEXT,
  current_price_cents INTEGER,
  bids_count          INTEGER,
  antisniper          INTEGER,
  strike_price_cents  INTEGER,
  next_fire_time      TEXT,
  fired_at            TEXT,
  last_error          TEXT,
  last_checked_at     TEXT,
  created_at          TEXT    NOT NULL,
  updated_at          TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS bids (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  snipe_id        INTEGER NOT NULL REFERENCES snipes(id) ON DELETE CASCADE,
  amount_cents    INTEGER NOT NULL,
  status          TEXT    NOT NULL,
  message         TEXT,
  screenshot_path TEXT,
  requested_at    TEXT    NOT NULL,
  completed_at    TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  level      TEXT    NOT NULL DEFAULT 'info',
  type       TEXT    NOT NULL,
  snipe_id   INTEGER,
  amount_cents INTEGER,
  message    TEXT    NOT NULL,
  created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_snipes_status ON snipes(status);
CREATE INDEX IF NOT EXISTS idx_snipes_fire ON snipes(next_fire_time);
CREATE INDEX IF NOT EXISTS idx_bids_snipe ON bids(snipe_id);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at DESC);
`;
