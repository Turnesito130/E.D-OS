-- Shared, privacy-preserving cooldown for password recovery requests.
-- The normalized email is never stored; only its SHA-256 digest is retained.
CREATE TABLE IF NOT EXISTS eden_password_reset_throttles (
  email_hash CHAR(64) PRIMARY KEY CHECK (email_hash ~ '^[a-f0-9]{64}$'),
  last_requested_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS eden_password_reset_throttles_cleanup_idx
  ON eden_password_reset_throttles(last_requested_at);
