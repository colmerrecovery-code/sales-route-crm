-- Beta program (decided by Troy, Dec 21 2026)
--  * Up to 20 Solo testers (BETA_SOLO_LIMIT). Each gets a free 30-day test.
--  * When the 20th tester signs up, the free beta closes for new people:
--    from then on a new account needs a paid plan ($29.99 a month).
--  * At the end of their 30 days, a tester is asked to (1) fill in the
--    feedback survey, including permission to quote them, and (2) subscribe.
--    Their first 3 months of the paid plan are free, as a thank you.
--  * Teams: nobody creates a team on their own during the beta. The owner or
--    manager asks first; Troy phones them, and approves the team from the
--    admin page. An approved team gets the same 30-day test and 3 free months.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS beta_tester              BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS beta_started_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS beta_ends_at             TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS beta_reminder_emailed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS beta_end_emailed_at      TIMESTAMPTZ;

ALTER TABLE teams
  ADD COLUMN IF NOT EXISTS beta_ends_at             TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS beta_reminder_emailed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS beta_end_emailed_at      TIMESTAMPTZ;

-- Small switches the app sets itself, e.g. beta_closed_at.
CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The end-of-test survey. One per person.
CREATE TABLE IF NOT EXISTS beta_feedback (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  team_id       UUID REFERENCES teams(id) ON DELETE SET NULL,
  rating        INT  NOT NULL CHECK (rating BETWEEN 1 AND 10),
  recommend     INT  NOT NULL CHECK (recommend BETWEEN 0 AND 10),
  used          TEXT[] NOT NULL DEFAULT '{}',
  liked         TEXT,
  confusing     TEXT,
  missing       TEXT,
  quote         TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  display_title TEXT,
  display_company TEXT,
  consent       BOOLEAN NOT NULL,
  consent_text  TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- "We'd like to test the Team plan": waits for Troy's call and approval.
CREATE TABLE IF NOT EXISTS team_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company      TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_role TEXT NOT NULL,
  phone        TEXT NOT NULL,
  team_size    INT  NOT NULL,
  currency     TEXT NOT NULL DEFAULT 'cad' CHECK (currency IN ('cad', 'usd')),
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  decided_at   TIMESTAMPTZ,
  team_id      UUID REFERENCES teams(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS team_requests_status ON team_requests (status, created_at);

-- People who already signed up during the beta (not free accounts, not paying,
-- not on a team, not Troy's own tcolmer6+ test addresses) become testers now,
-- with their 30 days starting today.
UPDATE users u SET beta_tester = true, beta_started_at = now(), beta_ends_at = now() + interval '30 days'
 WHERE NOT u.comped AND NOT u.beta_tester
   AND coalesce(u.subscription_status, '') NOT IN ('active', 'trialing', 'past_due')
   -- Troy's own, demo and test accounts don't take a tester spot.
   AND u.email NOT ILIKE 'tcolmer6%' AND u.email NOT ILIKE '%@colmercorp.com'
   AND u.email NOT ILIKE '%@gomichi.app' AND u.email NOT ILIKE '%example.com' AND u.email NOT ILIKE '%.example'
   AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.user_id = u.id);
