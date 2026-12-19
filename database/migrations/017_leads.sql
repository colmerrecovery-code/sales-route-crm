-- Leads from the public sales page at gomichi.app (Dec 19 2026).
-- kind: 'savings' = someone who used the hours-saved calculator and asked for
-- their results; 'teams' = a manager or owner on the team-accounts waiting list.
-- Nothing here is a GoMichi account. Email is the only required contact detail.
CREATE TABLE IF NOT EXISTS leads (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('savings', 'teams')),
  name        TEXT,
  email       TEXT NOT NULL,
  company     TEXT,
  role        TEXT,
  team_size   INT,
  updates_ok  BOOLEAN NOT NULL DEFAULT FALSE,
  answers     JSONB NOT NULL DEFAULT '{}'::jsonb,
  results     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leads_created_idx ON leads (created_at DESC);
