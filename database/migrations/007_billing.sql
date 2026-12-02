-- GoMichi subscriptions through Stripe ($29.99 CAD a month).
--
-- Stripe is the record of who has paid; these columns are a copy kept up to
-- date by Stripe's webhook, so the app can decide quickly whether an account
-- may use GoMichi without asking Stripe on every request.
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id     TEXT UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
-- Stripe's own words: active, trialing, past_due, canceled, unpaid, incomplete...
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status    TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS current_period_end     TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS cancel_at_period_end   BOOLEAN NOT NULL DEFAULT false;

-- A "comped" account uses GoMichi free: Troy's own, the demo, beta testers.
-- Every account that exists today is comped, so turning billing on later can
-- never lock anyone out who was already using the app.
ALTER TABLE users ADD COLUMN IF NOT EXISTS comped BOOLEAN NOT NULL DEFAULT false;
UPDATE users SET comped = true WHERE created_at < now();
