-- Follow-up reminders, and a count of AI-written emails.
--
-- A follow-up is a promise to get back to someone on a given day: "send Dave
-- the bin sizes on Thursday", "call Priya after her budget meeting". It can be
-- about a customer, a person in the contact book, or both, and it has a note
-- in the rep's own words. The Today page lists the ones that are due.
--
-- Deleting the customer or the person keeps the reminder (the link is
-- cleared, and company_name / client_name keep what it was about), for the
-- same reason deleting a customer keeps its people: a promise to call someone
-- back should not silently disappear.
--
-- ai_usage counts AI-written email drafts per rep per day, so one account
-- can't run through the month's AI credit by itself.
--
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS follow_ups (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id   UUID REFERENCES companies(id) ON DELETE SET NULL,
  client_id    UUID REFERENCES clients(id) ON DELETE SET NULL,
  -- What it was about, kept as text in case the customer or person is deleted.
  company_name TEXT,
  client_name  TEXT,
  due_on       DATE NOT NULL,
  note         TEXT,
  done_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS follow_ups_open_idx ON follow_ups (owner_id, due_on) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS follow_ups_company_idx ON follow_ups (company_id);
CREATE INDEX IF NOT EXISTS follow_ups_client_idx ON follow_ups (client_id);

DROP TRIGGER IF EXISTS follow_ups_touch ON follow_ups;
CREATE TRIGGER follow_ups_touch BEFORE UPDATE ON follow_ups
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS ai_usage (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     DATE NOT NULL,
  drafts  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
