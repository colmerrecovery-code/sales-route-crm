-- Three route-planning fixes (Dec 2026).
--
-- 1. The drive home was never counted. leg_distance_m on a stop is the drive
--    INTO it, so home -> A -> B -> C -> home kept three legs and lost the
--    drive home, and every day under-reported by its biggest leg on a day that
--    ends far out. The closing drive now lives on the last timed stop of each
--    day, and the trip total is always worked out the same way: every leg plus
--    every closing drive (Build route used to take the router's total, and
--    Recalculate summed legs only, so the number changed meaning after a
--    re-plan).
ALTER TABLE trip_stops ADD COLUMN IF NOT EXISTS return_distance_m INTEGER;
ALTER TABLE trip_stops ADD COLUMN IF NOT EXISTS return_duration_s INTEGER;

-- 2. Ticking a trip stop "Visited" now logs a visit on that customer, so
--    driving to nine customers moves all nine onto their visit cycle. The
--    stop remembers the visit it logged, so "Undo" removes that same visit
--    and nothing is logged twice.
ALTER TABLE trip_stops ADD COLUMN IF NOT EXISTS interaction_id UUID REFERENCES interactions(id) ON DELETE SET NULL;

-- 3. Only current customers (tier 1, every 90 days) ever came due. Leads,
--    Inactive and Cold had no cycle, so they never showed as due at all.
--    New accounts now start with Leads every 30 days, Inactive every 180 and
--    Cold every 180. Existing accounts that never set any of the three get the
--    same; an account that set even one keeps exactly what it chose. Reps can
--    change all of them under Customers, Visit cycle.
ALTER TABLE users ALTER COLUMN touch_days_tier2 SET DEFAULT 30;
ALTER TABLE users ALTER COLUMN touch_days_tier3 SET DEFAULT 180;
ALTER TABLE users ALTER COLUMN touch_days_tier4 SET DEFAULT 180;

CREATE TEMP TABLE cadence_filled ON COMMIT DROP AS
  SELECT id FROM users
   WHERE touch_days_tier2 IS NULL AND touch_days_tier3 IS NULL AND touch_days_tier4 IS NULL;

UPDATE users SET touch_days_tier2 = 30, touch_days_tier3 = 180, touch_days_tier4 = 180
 WHERE id IN (SELECT id FROM cadence_filled);

-- Re-run the next-touch trigger for those accounts' customers, so the new
-- cycles take effect now rather than at each customer's next contact.
UPDATE customers cu SET touch_interval_days = cu.touch_interval_days
  FROM companies c
 WHERE c.id = cu.company_id AND c.owner_id IN (SELECT id FROM cadence_filled);
