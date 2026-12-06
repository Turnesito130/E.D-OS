-- Eden ID Google OIDC identity foundation
-- Safe additive migration: does not modify existing accounts or sessions.

CREATE TABLE IF NOT EXISTS external_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  email_at_link TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ,
  UNIQUE (issuer, subject)
);
CREATE INDEX IF NOT EXISTS external_identities_account_idx
  ON external_identities(account_id);

CREATE TABLE IF NOT EXISTS oidc_login_challenges (
  state_hash CHAR(64) PRIMARY KEY CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  nonce_hash CHAR(64) NOT NULL CHECK (nonce_hash ~ '^[a-f0-9]{64}$'),
  code_verifier_hash CHAR(64) NOT NULL CHECK (code_verifier_hash ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS oidc_login_challenges_expiry_idx
  ON oidc_login_challenges(expires_at);

CREATE TABLE IF NOT EXISTS eden_onboarding_tokens (
  token_hash CHAR(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS eden_onboarding_tokens_expiry_idx
  ON eden_onboarding_tokens(expires_at);

-- Do not auto-link by email equality. Linking requires a proof of control of
-- the existing Eden account or a new account creation after OIDC verification.


-- One-time PKCE verifier is retained only for the short OAuth transaction.
ALTER TABLE oidc_login_challenges
  ADD COLUMN IF NOT EXISTS code_verifier TEXT;

-- Password recovery links are opaque, hashed and single-use.
CREATE TABLE IF NOT EXISTS eden_password_reset_tokens (
  token_hash CHAR(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS eden_password_reset_tokens_expiry_idx
  ON eden_password_reset_tokens(expires_at);
