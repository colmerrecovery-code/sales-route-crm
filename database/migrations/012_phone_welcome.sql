-- "Add GoMichi to your phone": the welcome after subscribing.
--
-- welcome_email_sent_at: when the "Welcome, here's how to put GoMichi on your
--   phone" email went out. Stripe sends several events for one new
--   subscription (checkout completed, subscription created, updated), so the
--   email is claimed with a single UPDATE ... WHERE welcome_email_sent_at IS
--   NULL and goes out once, however many events arrive or retry.
-- phone_steps_sent_at: the last time the rep pressed "Email me these steps",
--   so the button can't be used to fill an inbox.
-- phone_tip_dismissed_at: the rep tapped "Not now" (or finished the steps) on
--   the "Put GoMichi on your phone" card on Today, so it stops showing.
ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_email_sent_at  TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_steps_sent_at    TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_tip_dismissed_at TIMESTAMPTZ;
