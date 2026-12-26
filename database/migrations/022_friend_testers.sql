-- Troy, Dec 25 2026: the people who signed up before launch were friends who
-- don't work in outside sales. They keep their free test and free months, but
-- don't use up one of the 20 tester spots. Safe to run twice.
ALTER TABLE users ADD COLUMN IF NOT EXISTS beta_uncounted BOOLEAN NOT NULL DEFAULT false;
UPDATE users SET beta_uncounted = true WHERE beta_tester AND created_at < '2026-12-25 23:00:00-05';
