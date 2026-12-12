-- Driving Mode (Dec 12 2026).
-- When the rep agreed to the driving safety terms: mount the phone, voice only
-- while moving, the driver obeys the law. Kept with a timestamp so there is a
-- record of the agreement; shown once, before Driving Mode is first used.
ALTER TABLE users ADD COLUMN IF NOT EXISTS drive_terms_accepted_at TIMESTAMPTZ;
