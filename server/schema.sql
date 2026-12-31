CREATE TABLE IF NOT EXISTS google_connections (
  google_subject TEXT PRIMARY KEY,
  encrypted_refresh_token JSONB NOT NULL,
  spreadsheet_id TEXT,
  provisioning_status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (provisioning_status IN ('not_started', 'in_progress', 'ready', 'needs_review')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS write_status TEXT NOT NULL DEFAULT 'ready'
  CHECK (write_status IN ('ready', 'in_progress', 'needs_review'));
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS privacy_version TEXT;
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ;
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS login_count BIGINT NOT NULL DEFAULT 0
  CHECK (login_count >= 0);
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS import_write_id TEXT;
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS import_write_ids JSONB;
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS import_write_phase TEXT;
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS import_write_started_at TIMESTAMPTZ;
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS statement_upload_attempts TIMESTAMPTZ[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS oauth_attempts (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
  session_hash TEXT PRIMARY KEY,
  google_subject TEXT NOT NULL REFERENCES google_connections(google_subject) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS encrypted_verified_email JSONB;

CREATE INDEX IF NOT EXISTS oauth_attempts_expiry ON oauth_attempts (expires_at);
CREATE INDEX IF NOT EXISTS user_sessions_expiry ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS trip_budget_settings (
  trip_id TEXT PRIMARY KEY,
  trip_name TEXT NOT NULL,
  start_date DATE NOT NULL,
  flight_date DATE NOT NULL,
  flight_time TEXT NOT NULL,
  cruise_name TEXT NOT NULL,
  cruise_start DATE NOT NULL,
  cruise_end DATE NOT NULL,
  traveler_count INTEGER NOT NULL CHECK (traveler_count BETWEEN 1 AND 25),
  exchange_rate NUMERIC(12, 4) NOT NULL CHECK (exchange_rate > 0),
  contingency_percent NUMERIC(5, 2) NOT NULL DEFAULT 10 CHECK (contingency_percent BETWEEN 0 AND 50),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE trip_budget_settings ADD COLUMN IF NOT EXISTS flight_airline TEXT NOT NULL DEFAULT 'American Airlines';
ALTER TABLE trip_budget_settings ADD COLUMN IF NOT EXISTS flight_origin TEXT NOT NULL DEFAULT 'Port of Spain';
ALTER TABLE trip_budget_settings ADD COLUMN IF NOT EXISTS flight_destination TEXT NOT NULL DEFAULT 'Miami';

CREATE TABLE IF NOT EXISTS trip_budget_items (
  item_id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trip_budget_settings(trip_id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  item_name TEXT NOT NULL,
  date_label TEXT NOT NULL DEFAULT '',
  amount_cents BIGINT NOT NULL DEFAULT 0 CHECK (amount_cents BETWEEN 0 AND 999999999),
  amount_basis TEXT NOT NULL CHECK (amount_basis IN ('group', 'per_person')),
  cost_scope TEXT NOT NULL DEFAULT 'shared' CHECK (cost_scope IN ('shared', 'individual')),
  included BOOLEAN NOT NULL DEFAULT TRUE,
  note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE trip_budget_items ADD COLUMN IF NOT EXISTS cost_scope TEXT NOT NULL DEFAULT 'shared'
  CHECK (cost_scope IN ('shared', 'individual'));

CREATE TABLE IF NOT EXISTS trip_budget_travelers (
  email TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trip_budget_seed_state (
  seed_key TEXT PRIMARY KEY,
  seeded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
