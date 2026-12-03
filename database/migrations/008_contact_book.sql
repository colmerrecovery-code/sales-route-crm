-- The private contact book.
--
-- Until now a contact could only exist inside a customer location, and the
-- only thing tying it to a rep was the customer it sat under. Three things
-- change:
--
-- 1. Every contact belongs to its rep directly (owner_id), so the contact book
--    can be listed, searched and exported without going through customers.
-- 2. A contact no longer has to belong to a customer. Most of an Outlook,
--    Google or LinkedIn export is people at companies the rep never visits;
--    forcing each one into Customers would bury the real roster under
--    hundreds of map pins. Those contacts keep their company as plain text
--    (company_name) and can be linked to a customer later.
-- 3. Deleting a customer no longer deletes the people who worked there. They
--    stay in the contact book with the company's name, because losing a
--    phone number someone spent years collecting is worse than keeping one
--    they no longer need.
--
-- Also adds a mobile number, because reps keep a desk number and a cell for
-- most of their contacts and the old table only had room for one.
--
-- Every statement is safe to run twice: schema.sql builds a fresh volume and
-- the migration runner then replays the later migrations on top of it.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE CASCADE;

-- Existing contacts: their rep is whoever owns the customer they sit under.
UPDATE clients cl SET owner_id = c.owner_id
  FROM companies c
 WHERE c.id = cl.company_id AND cl.owner_id IS NULL;

ALTER TABLE clients ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE clients ALTER COLUMN company_id DROP NOT NULL;

ALTER TABLE clients ADD COLUMN IF NOT EXISTS company_name TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS mobile TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Keep the person when their customer is deleted (point 3 above). The old
-- foreign key cascaded; find it by what it does rather than by name, since a
-- hand-built database may have named it differently.
DO $$
DECLARE fk TEXT;
BEGIN
  FOR fk IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'clients'::regclass AND contype = 'f'
       AND confrelid = 'companies'::regclass
  LOOP
    EXECUTE format('ALTER TABLE clients DROP CONSTRAINT %I', fk);
  END LOOP;
END $$;
ALTER TABLE clients ADD CONSTRAINT clients_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL;

-- ...and remember which company they were at, so the contact book still says
-- "Acme Bins" rather than nothing once Acme Bins is gone from Customers.
CREATE OR REPLACE FUNCTION companies_keep_contacts() RETURNS trigger AS $$
BEGIN
  UPDATE clients SET company_name = OLD.name WHERE company_id = OLD.id;
  RETURN OLD;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS companies_keep_contacts ON companies;
CREATE TRIGGER companies_keep_contacts BEFORE DELETE ON companies
  FOR EACH ROW EXECUTE FUNCTION companies_keep_contacts();

-- Older code (the import scripts on Troy's Mac, the demo seeder, seed-data.sql)
-- inserts a contact with only its customer. Fill in the rep from that customer
-- so those keep working unchanged.
CREATE OR REPLACE FUNCTION clients_fill_owner() RETURNS trigger AS $$
BEGIN
  IF NEW.owner_id IS NULL AND NEW.company_id IS NOT NULL THEN
    SELECT owner_id INTO NEW.owner_id FROM companies WHERE id = NEW.company_id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clients_fill_owner ON clients;
CREATE TRIGGER clients_fill_owner BEFORE INSERT ON clients
  FOR EACH ROW EXECUTE FUNCTION clients_fill_owner();

DROP TRIGGER IF EXISTS clients_touch ON clients;
CREATE TRIGGER clients_touch BEFORE UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE INDEX IF NOT EXISTS clients_owner_idx ON clients (owner_id);
CREATE INDEX IF NOT EXISTS clients_company_idx ON clients (company_id);
CREATE INDEX IF NOT EXISTS clients_owner_email_idx ON clients (owner_id, lower(email));
