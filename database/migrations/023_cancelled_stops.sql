-- Dec 28 2026: a customer who cancels is marked on the stop, so GoMichi
-- knows the day got shorter and can offer nearby customers instead. The rebook
-- reminder it sets is remembered, so undoing the cancel removes it. Safe to run twice.
ALTER TABLE trip_stops ADD COLUMN IF NOT EXISTS cancelled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE trip_stops ADD COLUMN IF NOT EXISTS cancel_follow_up_id UUID;
