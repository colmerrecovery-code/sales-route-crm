-- Making GoMichi safe to sell: agreeing to the terms, and resetting a password.
--
-- terms_accepted_at / terms_version record when a person ticked "I agree" at
-- sign-up and which version of the terms they saw. Accounts made before this
-- (Troy's own, the demo) stay NULL; they are asked at their next sign-up flow.
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version TEXT;

-- When the password was last changed, shown to support if someone asks.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

-- One row per "Forgot password?" request. Only a hash of the emailed token is
-- kept, so someone reading the database cannot use a reset link. A link works
-- once, for one hour.
CREATE TABLE IF NOT EXISTS password_resets (
  id          SERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets (user_id, created_at DESC);
