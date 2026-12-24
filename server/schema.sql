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

CREATE INDEX IF NOT EXISTS oauth_attempts_expiry ON oauth_attempts (expires_at);
CREATE INDEX IF NOT EXISTS user_sessions_expiry ON user_sessions (expires_at);
