-- Mileage log (Dec 19 2026, Troy's design).
-- A rep can have several vehicles and picks the one driven that day. Each
-- business day records the odometer at the start and end (typed, or read from
-- a photo of the dashboard; the photo itself is not kept). Business km is
-- end - start - personal km. Destinations and purpose are filled in from that
-- day's road trip, so the log meets the CRA logbook standard: date,
-- destination, purpose and kilometres for each business trip.
-- The per-km rate is optional and only shows the rep what to expect back.
CREATE TABLE IF NOT EXISTS vehicles (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  plate        TEXT,
  rate_per_km  NUMERIC(6,4),
  is_default   BOOLEAN NOT NULL DEFAULT false,
  archived_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vehicles_owner ON vehicles (owner_id);

CREATE TABLE IF NOT EXISTS mileage_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id   UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  log_date     DATE NOT NULL,
  start_km     INTEGER,
  end_km       INTEGER,
  personal_km  INTEGER NOT NULL DEFAULT 0,
  destinations TEXT,
  purpose      TEXT,
  notes        TEXT,
  submitted_at TIMESTAMPTZ,
  paid_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, vehicle_id, log_date),
  CHECK (start_km IS NULL OR start_km >= 0),
  CHECK (end_km IS NULL OR start_km IS NULL OR end_km >= start_km)
);
CREATE INDEX IF NOT EXISTS mileage_owner_day ON mileage_logs (owner_id, log_date);
