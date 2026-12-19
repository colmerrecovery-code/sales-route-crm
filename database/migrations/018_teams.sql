-- Team plan (Dec 19 2026): one company account shared by its reps, managers
-- and owner. $49.99 a person a month (3 minimum), paid on one card by the
-- company. Decisions (Troy, Dec 19 2026):
--  * The company owns the customers a rep adds while on the team. When a rep
--    leaves, those customers and their history move to a teammate the owner
--    or manager picks. Customers the rep had before joining stay the rep's.
--  * Managers and the owner see everything work-related. A rep's personal
--    kilometres are shown as a total only.
--  * The company pays for every seat; the owner adds and removes people.
CREATE TABLE IF NOT EXISTS teams (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                   TEXT NOT NULL,
  created_by             UUID REFERENCES users(id) ON DELETE SET NULL,
  currency               TEXT NOT NULL DEFAULT 'cad' CHECK (currency IN ('cad', 'usd')),
  stripe_customer_id     TEXT UNIQUE,
  stripe_subscription_id TEXT,
  subscription_status    TEXT,
  current_period_end     TIMESTAMPTZ,
  cancel_at_period_end   BOOLEAN NOT NULL DEFAULT false,
  seats                  INT NOT NULL DEFAULT 3,
  comped                 BOOLEAN NOT NULL DEFAULT false,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One team per person. Removing someone deletes their row here (their own
-- account stays, as a Solo account).
CREATE TABLE IF NOT EXISTS team_members (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  team_id    UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'rep')),
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS team_members_team_idx ON team_members (team_id);

-- Email invitations. Only a SHA-256 of the link's secret is kept.
CREATE TABLE IF NOT EXISTS team_invites (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id     UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  email       CITEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('manager', 'rep')),
  token_hash  TEXT NOT NULL UNIQUE,
  invited_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '14 days',
  accepted_at TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS team_invites_team_idx ON team_invites (team_id);

-- Which plan a person's own subscription is for, and in which currency.
ALTER TABLE users ADD COLUMN IF NOT EXISTS currency TEXT;

-- Manager approval of expenses and mileage.
ALTER TABLE expenses     ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE expenses     ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE mileage_logs ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE mileage_logs ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users(id) ON DELETE SET NULL;
