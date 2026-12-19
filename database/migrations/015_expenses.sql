-- Expenses on the road (Dec 19 2026).
-- One row per expense. Cost, tip and tax are kept apart because accounting
-- needs them as separate entries; total is always cost + tip + tax. The tax is
-- also kept by type (HST, GST, PST, QST) in `taxes`, since companies claim
-- some of these back.
-- The receipt photo is stored here, compressed, so it can't be lost. Once the
-- rep marks an expense paid, the photo is deleted (their own copy stays on
-- their phone); receipt_deleted_at records that it once existed.
CREATE TABLE IF NOT EXISTS expenses (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  spent_on           DATE NOT NULL,
  category           TEXT NOT NULL,
  vendor             TEXT,
  location           TEXT,
  purpose            TEXT,
  attendees          TEXT,
  paid_with          TEXT,
  notes              TEXT,
  cost               NUMERIC(10,2) NOT NULL DEFAULT 0,
  tip                NUMERIC(10,2) NOT NULL DEFAULT 0,
  tax                NUMERIC(10,2) NOT NULL DEFAULT 0,
  taxes              JSONB NOT NULL DEFAULT '[]'::jsonb,
  total              NUMERIC(10,2) NOT NULL DEFAULT 0,
  currency           TEXT NOT NULL DEFAULT 'CAD',
  submitted_at       TIMESTAMPTZ,
  paid_at            TIMESTAMPTZ,
  receipt            BYTEA,
  receipt_type       TEXT,
  receipt_deleted_at TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expenses_owner_day ON expenses (owner_id, spent_on);
