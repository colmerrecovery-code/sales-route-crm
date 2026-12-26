-- "Get set up" checklist on the Today page (Dec 25 2026). Most steps are worked
-- out from the rep's own data; these two can't be. Safe to run twice.
ALTER TABLE users ADD COLUMN IF NOT EXISTS app_installed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS setup_hidden_at TIMESTAMPTZ;
