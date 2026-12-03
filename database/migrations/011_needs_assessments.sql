-- Needs-assessment sheets.
--
-- A rep asks a customer a short set of questions about what they need, either
-- by sending a link the customer answers on their own (mode 'link'), or by
-- filling it in together at a visit (mode 'in_person'). The answers come back
-- to the rep with a short summary of the customer's needs.
--
-- users.assessment_questions is the rep's own question list. NULL means "use
-- GoMichi's ready-made questions", so every rep starts with a good set and
-- only a rep who edits them stores their own.
--
-- Each assessment keeps a copy of the questions as they were when it was
-- sent, so editing the list later never scrambles answers already given.
--
-- token is the secret part of the customer's link (/a/<token>). It is long
-- and random: the link is the only key the customer needs, so it must not be
-- guessable. Links stop working after expires_at.
--
-- Safe to run twice.

ALTER TABLE users ADD COLUMN IF NOT EXISTS assessment_questions JSONB;

CREATE TABLE IF NOT EXISTS assessments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id   UUID REFERENCES companies(id) ON DELETE SET NULL,
  client_id    UUID REFERENCES clients(id) ON DELETE SET NULL,
  company_name TEXT,
  client_name  TEXT,
  token        TEXT NOT NULL UNIQUE,
  mode         TEXT NOT NULL DEFAULT 'link' CHECK (mode IN ('link', 'in_person')),
  questions    JSONB NOT NULL,
  answers      JSONB,
  summary      TEXT,
  opened_at    TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  expires_at   TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '90 days',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assessments_owner_idx ON assessments (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assessments_company_idx ON assessments (company_id);
CREATE INDEX IF NOT EXISTS assessments_client_idx ON assessments (client_id);

DROP TRIGGER IF EXISTS assessments_touch ON assessments;
CREATE TRIGGER assessments_touch BEFORE UPDATE ON assessments
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
