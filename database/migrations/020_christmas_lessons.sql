-- Christmas Special (Troy, Dec 23 2026): an opt-in for tips and check-ins,
-- five lesson emails in the first week, and the testers' answers.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS tips_ok          BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tips_ok_at       TIMESTAMPTZ,            -- proof of consent (CASL)
  ADD COLUMN IF NOT EXISTS tips_consent     TEXT,                   -- the words they ticked
  ADD COLUMN IF NOT EXISTS tips_stopped_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tips_token       TEXT,                   -- secret in their email links
  ADD COLUMN IF NOT EXISTS lessons_sent     INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lesson_sent_on   DATE;

CREATE TABLE IF NOT EXISTS lesson_answers (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson     INT  NOT NULL CHECK (lesson >= 1),
  tried      TEXT NOT NULL,
  result     TEXT,
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson)
);
