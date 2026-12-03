import { z } from 'zod';
import * as Clients from '../models/clients.js';
import { placeOnMap } from '../services/geoQueue.js';

const str = z.string().trim().max(500).nullish().transform((v) => (v ? v : null));
const notes = z.string().trim().max(10000).nullish().transform((v) => (v ? v : null));
const EMAIL = /^[^\s@<>()[\]"',;:]+@[^\s@<>()[\]"',;:]+\.[a-z]{2,}$/i;
const email = z.string().trim().max(320).nullish().transform((v) => (v ? v : null))
  .refine((v) => v == null || EMAIL.test(v), 'That email address doesn’t look right');

export const contactSchema = z.object({
  first_name: z.string().trim().min(1, 'Add a first name').max(200),
  last_name: str, title: str, email, phone: str, mobile: str, notes,
  company_name: str,
  company_id: z.string().uuid().nullish(),
  is_primary: z.boolean().optional(),
});
export const contactPatchSchema = contactSchema.partial();

export async function list(req, res) {
  res.json(await Clients.list(req.user.id, req.query));
}

export async function get(req, res) {
  const c = await Clients.get(req.user.id, req.params.id);
  if (!c) return res.status(404).json({ error: 'Contact not found' });
  res.json(c);
}

export async function create(req, res) {
  const c = await Clients.create(req.user.id, req.body);
  if (!c) return res.status(404).json({ error: 'That customer was not found' });
  res.status(201).json(c);
}

export async function update(req, res) {
  const c = await Clients.update(req.user.id, req.params.id, req.body);
  if (!c) return res.status(404).json({ error: 'Contact not found' });
  if (c.error) return res.status(404).json({ error: c.error });
  res.json(c);
}

export async function remove(req, res) {
  if (!(await Clients.remove(req.user.id, req.params.id))) return res.status(404).json({ error: 'Contact not found' });
  res.status(204).end();
}

// -------------------------------------------------------------------- import

/* Rows arrive already matched to GoMichi's fields by the browser, which is
   where the file is read. Every field is optional here; the model decides
   what a usable row is. Generous limits: notes in some exports are long. */
const cell = z.union([z.string(), z.number()]).nullish().transform((v) => (v == null ? null : String(v).slice(0, 2000)));
const longCell = z.union([z.string(), z.number()]).nullish().transform((v) => (v == null ? null : String(v).slice(0, 10000)));
export const IMPORT_MAX = 10000;
export const importSchema = z.object({
  rows: z.array(z.object({
    first_name: cell, last_name: cell, company_name: cell, title: cell, email: cell,
    phone: cell, mobile: cell, notes: longCell,
    address: cell, city: cell, province: cell, postal_code: cell, country: cell,
  })).min(1, 'That file has no contacts in it').max(IMPORT_MAX, `Up to ${IMPORT_MAX.toLocaleString('en-CA')} contacts at a time. Split the file and import each part.`),
  add_companies: z.boolean().optional(),
  tier: z.enum(['tier1', 'tier2', 'tier3', 'tier4']).optional(),
  dry_run: z.boolean().optional(),
});

export async function importContacts(req, res) {
  const report = await Clients.importRows(req.user.id, req.body);
  // New customers with an address go on the map in the background: looking
  // up hundreds of addresses takes minutes, and nobody should wait on that.
  const toPlace = report.created_companies || [];
  if (toPlace.length) placeOnMap(req.user.id, toPlace);
  res.json({ ...report, created_companies: undefined, placing_on_map: toPlace.length });
}
