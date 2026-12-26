import { query, withTransaction } from '../config/db.js';

/* A contact as the app sees it: the person, plus the customer they are linked
   to if there is one. company_name is the linked customer's current name when
   linked, and the plain-text company otherwise, so every screen can show one
   field without caring which kind of contact it is. */
const SELECT = `
  SELECT cl.id, cl.client_code, cl.company_id, cl.first_name, cl.last_name, cl.title,
         cl.email, cl.phone, cl.mobile, cl.is_primary, cl.notes, cl.created_at, cl.updated_at,
         COALESCE(co.name, cl.company_name) AS company_name,
         co.company_code, co.city AS company_city
    FROM clients cl LEFT JOIN companies co ON co.id = cl.company_id`;

const FIELDS = ['first_name', 'last_name', 'title', 'email', 'phone', 'mobile', 'notes', 'company_name'];
// A malformed id in a URL is simply "not found", not a database error.
const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));

export async function get(ownerId, id) {
  if (!isId(id)) return null;
  const { rows } = await query(`${SELECT} WHERE cl.owner_id = $1 AND cl.id = $2`, [ownerId, id]);
  return rows[0] || null;
}

export async function listForCompany(ownerId, companyId) {
  const { rows } = await query(
    `${SELECT} WHERE cl.owner_id = $1 AND cl.company_id = $2
      ORDER BY cl.is_primary DESC, lower(cl.first_name), lower(coalesce(cl.last_name, ''))`, [ownerId, companyId]);
  return rows;
}

/* The contact book, a page at a time, newest search first. One box searches
   names, company, title and email; anything with three or more digits also
   matches phone numbers however they were typed ("416 555", "(416)555-"). */
export async function list(ownerId, { q, limit, offset } = {}) {
  const params = [ownerId];
  const where = ['cl.owner_id = $1'];
  const text = String(q || '').trim();
  if (text) {
    params.push(`%${text}%`);
    const p = `$${params.length}`;
    const digits = text.replace(/\D/g, '');
    let phone = '';
    if (digits.length >= 3) {
      params.push(`%${digits}%`);
      phone = ` OR regexp_replace(coalesce(cl.phone,'') || ' ' || coalesce(cl.mobile,''), '\\D', '', 'g') LIKE $${params.length}`;
    }
    where.push(`((cl.first_name || ' ' || coalesce(cl.last_name,'')) ILIKE ${p}
      OR coalesce(cl.last_name,'') ILIKE ${p}
      OR coalesce(co.name, cl.company_name, '') ILIKE ${p}
      OR coalesce(cl.title,'') ILIKE ${p}
      OR coalesce(cl.email,'') ILIKE ${p}${phone})`);
  }
  const whereSql = where.join(' AND ');
  const take = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const skip = Math.max(0, Number(offset) || 0);
  const [{ rows }, { rows: [count] }] = await Promise.all([
    query(`${SELECT} WHERE ${whereSql}
            ORDER BY lower(cl.first_name), lower(coalesce(cl.last_name,'')), cl.created_at
            LIMIT ${take} OFFSET ${skip}`, params),
    query(`SELECT count(*)::int AS total FROM clients cl LEFT JOIN companies co ON co.id = cl.company_id
            WHERE ${whereSql}`, params),
  ]);
  return { rows, total: count.total, limit: take, offset: skip };
}

/* Contact codes.
   At a customer: the customer's code plus a number, C-001234-03, as before.
   Not at a customer: P-000001, P-000002... in the rep's own sequence.
   "Biggest number in use, plus one" rather than "how many there are, plus
   one": the old count-based code handed out a number still in use as soon as
   anyone deleted a contact, and the save then failed. */
async function nextCode(db, ownerId, companyId) {
  if (companyId) {
    const { rows: [co] } = await db.query('SELECT company_code FROM companies WHERE id = $1 AND owner_id = $2', [companyId, ownerId]);
    if (!co) return null;
    const { rows: [n] } = await db.query(
      `SELECT COALESCE(MAX(substring(client_code from '-(\\d+)$')::int), 0) + 1 AS n FROM clients WHERE company_id = $1`, [companyId]);
    return `${co.company_code}-${String(n.n).padStart(2, '0')}`;
  }
  const { rows: [n] } = await db.query(
    `SELECT COALESCE(MAX(substring(client_code from '^P-(\\d+)$')::int), 0) + 1 AS n FROM clients WHERE owner_id = $1`, [ownerId]);
  return `P-${String(n.n).padStart(6, '0')}`;
}

/* One main contact per customer: making someone the main contact quietly
   demotes whoever had it before. */
async function onlyPrimary(db, companyId, id) {
  await db.query('UPDATE clients SET is_primary = false WHERE company_id = $1 AND id <> $2 AND is_primary', [companyId, id]);
}

/** Returns the new contact, or null if the customer named isn't this rep's. */
export async function create(ownerId, d) {
  const id = await withTransaction(async (db) => {
    const companyId = d.company_id || null;
    const code = await nextCode(db, ownerId, companyId);
    if (!code) return null;
    // The first person added at a customer is its main contact unless told otherwise.
    let primary = d.is_primary;
    if (primary == null && companyId) {
      const { rows: [x] } = await db.query('SELECT count(*)::int AS n FROM clients WHERE company_id = $1', [companyId]);
      primary = x.n === 0;
    }
    const { rows: [row] } = await db.query(
      `INSERT INTO clients (owner_id, company_id, client_code, first_name, last_name, title, email, phone, mobile, notes, company_name, is_primary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [ownerId, companyId, code, d.first_name, d.last_name ?? null, d.title ?? null, d.email ?? null, d.phone ?? null,
        d.mobile ?? null, d.notes ?? null, d.company_name ?? null, !!primary && !!companyId]);
    if (primary && companyId) await onlyPrimary(db, companyId, row.id);
    return row.id;
  });
  return id ? get(ownerId, id) : null;
}

/** Returns the updated contact, null if it isn't found, or { error } for a bad customer link. */
export async function update(ownerId, id, d) {
  if (!isId(id)) return null;
  const done = await withTransaction(async (db) => {
    const { rows: [cur] } = await db.query('SELECT id, company_id FROM clients WHERE id = $1 AND owner_id = $2 FOR UPDATE', [id, ownerId]);
    if (!cur) return null;
    const sets = []; const params = [];
    const set = (col, v) => { params.push(v); sets.push(`${col} = $${params.length}`); };
    for (const f of FIELDS) if (f in d) set(f, d[f] ?? null);

    let companyId = cur.company_id;
    if ('company_id' in d && (d.company_id || null) !== cur.company_id) {
      companyId = d.company_id || null;
      // Moving to another customer (or out of one) gives the contact a code that says where it lives.
      const code = await nextCode(db, ownerId, companyId);
      if (!code) return { error: 'That customer was not found' };
      set('company_id', companyId);
      set('client_code', code);
      if (!companyId) set('is_primary', false);
    }
    if ('is_primary' in d && companyId) set('is_primary', !!d.is_primary);

    if (sets.length) {
      params.push(id);
      await db.query(`UPDATE clients SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    }
    if (d.is_primary && companyId) await onlyPrimary(db, companyId, id);
    return { ok: true };
  });
  if (!done || done.error) return done;
  return get(ownerId, id);
}

export async function remove(ownerId, id) {
  if (!isId(id)) return false;
  const { rowCount } = await query('DELETE FROM clients WHERE id = $1 AND owner_id = $2', [id, ownerId]);
  return rowCount > 0;
}

// ------------------------------------------------------------------- import

/* "Acme Bins Inc." and "ACME BINS" are the same company to a person, so they
   should be to the import. Lower case, & as "and", punctuation and the usual
   legal endings dropped. Used only for matching; names are stored as typed. */
const ENDINGS = new Set(['inc', 'incorporated', 'ltd', 'limited', 'ltee', 'ltée', 'corp', 'corporation', 'co', 'company', 'llc', 'llp', 'lp', 'plc']);
export function companyKey(name) {
  const words = String(name || '').toLowerCase().replace(/&/g, ' and ').replace(/[.,'’"()]/g, ' ')
    .split(/\s+/).filter(Boolean);
  while (words.length > 1 && ENDINGS.has(words[words.length - 1])) words.pop();
  return words.join(' ');
}

const clean = (v) => {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s : null;
};
const cleanNotes = (v) => {
  if (v == null) return null;
  const s = String(v).replace(/\r\n?/g, '\n').trim();
  return s ? s : null;
};
const EMAIL = /[^\s<>()[\]"',;:]+@[^\s<>()[\]"',;:]+\.[a-z]{2,}/i;
const cleanEmail = (v) => {
  const m = String(v || '').match(EMAIL);
  return m ? m[0].toLowerCase() : null;
};
const nameKey = (first, last, company) =>
  `${(first || '').toLowerCase()}|${(last || '').toLowerCase()}|${companyKey(company)}`;
const digits = (v) => String(v || '').replace(/\D/g, '');
/* For a bare "Dave, 905-555-0101" with no surname, company or email, the
   phone number is the only thing that says it's the same Dave. */
const phoneKeys = (first, ...phones) => phones.map(digits).filter((d) => d.length >= 7)
  .map((d) => `${(first || '').toLowerCase()}|${d.slice(-10)}`);

/**
 * Bring in a whole address book at once.
 *
 * rows:          [{ first_name, last_name, company_name, title, email, phone, mobile, notes,
 *                   address, city, province, postal_code, country }]
 * add_companies: also put companies that aren't customers yet on the Customers list
 * tier:          the tier those new customers start in
 * dry_run:       work everything out and report, but write nothing
 *
 * People already in the book (same email, or same name at the same company)
 * are skipped rather than overwritten: an import should never change something
 * the rep typed in by hand. A contact is linked to a customer only when exactly
 * one customer has that company's name; "Home Depot" with twelve locations is
 * left for the rep to link, because guessing the wrong store is worse than not
 * guessing.
 */
/* One entry per new company in the file, keeping the first address seen. */
function addNewCompany(map, key, name, raw) {
  const addr = { address: clean(raw.address), city: clean(raw.city), province: clean(raw.province),
    postal_code: clean(raw.postal_code), country: clean(raw.country) };
  const hasAddr = Object.values(addr).some(Boolean);
  const known = map.get(key);
  if (!known) map.set(key, { name, ...addr, hasAddr });
  else if (!known.hasAddr && hasAddr) Object.assign(known, addr, { hasAddr });
}

export async function importRows(ownerId, { rows, add_companies = false, tier = 'tier2', dry_run = false }) {
  const report = {
    total: rows.length,   // rows in the file
    imported: 0,          // contacts added (or that would be, on a dry run)
    linked: 0,            // ...of which linked to a customer the rep already had
    linked_new: 0,        // ...of which linked to a customer this import adds
    duplicates: 0,        // already in the book, skipped
    empty: 0,             // no name, email or phone at all, skipped
    ambiguous: 0,         // company matches several customers, left unlinked
    companies_new: 0,     // companies in the file that aren't customers yet
    companies_created: 0, // ...of which added to Customers
    company_only: 0,      // rows that name a company and nobody there
    created_companies: [],
  };

  return withTransaction(async (db) => {
    // What the rep already has.
    const { rows: companies } = await db.query('SELECT id, name, company_code FROM companies WHERE owner_id = $1', [ownerId]);
    const byKey = new Map();
    for (const c of companies) {
      const k = companyKey(c.name);
      if (!k) continue;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(c);
    }
    const { rows: existing } = await db.query(
      `SELECT lower(cl.email) AS email, cl.first_name, cl.last_name, COALESCE(co.name, cl.company_name) AS company,
              cl.phone, cl.mobile
         FROM clients cl LEFT JOIN companies co ON co.id = cl.company_id WHERE cl.owner_id = $1`, [ownerId]);
    const emails = new Set(existing.map((e) => e.email).filter(Boolean));
    const names = new Set(existing.filter((e) => e.last_name || e.company).map((e) => nameKey(e.first_name, e.last_name, e.company)));
    const phones = new Set(existing.flatMap((e) => phoneKeys(e.first_name, e.phone, e.mobile)));

    // Tidy each row and decide what happens to it.
    const keep = [];
    const newCompanies = new Map();   // companyKey -> { name, address... } for companies not on Customers yet
    for (const raw of rows) {
      let first = clean(raw.first_name), last = clean(raw.last_name);
      const email = cleanEmail(raw.email);
      const phone = clean(raw.phone), mobile = clean(raw.mobile);
      if (!first && !last && !email && !phone && !mobile) {
        // A customer list: a company (maybe with its address) and no person.
        // No contact to add, but the company can still go on Customers.
        const name = clean(raw.company_name);
        const key = companyKey(name);
        if (!key) { report.empty++; continue; }
        report.company_only++;
        if (!byKey.has(key)) addNewCompany(newCompanies, key, name, raw);
        continue;
      }
      if (!first && last) { first = last; last = null; }
      if (!first) first = email ? email.split('@')[0] : '(no name)';
      const company = clean(raw.company_name);

      const nk = nameKey(first, last, company);
      const pk = phoneKeys(first, phone, mobile);
      const dup = email ? emails.has(email)
        : (last || company) ? names.has(nk)
        : pk.some((k) => phones.has(k));
      if (dup || (email && (last || company) && names.has(nk))) { report.duplicates++; continue; }
      if (email) emails.add(email);
      if (last || company) names.add(nk);
      pk.forEach((k) => phones.add(k));

      const row = {
        first_name: first, last_name: last, company_name: company, email, phone, mobile,
        title: clean(raw.title), notes: cleanNotes(raw.notes), company_id: null, newKey: null,
      };
      const ck = companyKey(company);
      if (ck) {
        const matches = byKey.get(ck) || [];
        if (matches.length === 1) { row.company_id = matches[0].id; report.linked++; }
        else if (matches.length > 1) report.ambiguous++;
        else {
          row.newKey = ck;
          addNewCompany(newCompanies, ck, company, raw);
        }
      }
      keep.push(row);
    }
    report.companies_new = newCompanies.size;
    report.imported = keep.length;

    // A dry run stops here: the preview needs the counts, not the codes.
    if (dry_run) {
      if (add_companies) {
        report.companies_created = newCompanies.size;
        report.linked_new = keep.filter((r) => r.newKey).length;
      }
      return { ...report, dry_run: true };
    }

    // New customers, if asked for.
    if (add_companies && newCompanies.size) {
      const list = [...newCompanies.entries()];
      const { rows: [mx] } = await db.query(
        `SELECT COALESCE(MAX(substring(company_code from '\\d+$')::int), 1000) AS n FROM companies WHERE owner_id = $1`, [ownerId]);
      let n = mx.n;
      const codes = list.map(() => `C-${String(++n).padStart(6, '0')}`);
      const col = (k) => list.map(([, c]) => c[k] ?? null);
      const { rows: made } = await db.query(
        `INSERT INTO companies (owner_id, company_code, name, address, city, province, postal_code, country, notes)
         SELECT $1, t.code, t.name, t.address, t.city, t.province, t.postal_code, COALESCE(t.country, 'Canada'),
                'Added from a contact import on ' || to_char(now() AT TIME ZONE 'America/Toronto', 'Mon FMDD, YYYY') || '.'
           FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
             AS t(code, name, address, city, province, postal_code, country)
         RETURNING id, company_code, name, address, city, province, postal_code, country`,
        [ownerId, codes, col('name'), col('address'), col('city'), col('province'), col('postal_code'), col('country')]);
      await db.query(
        `INSERT INTO customers (company_id, tier) SELECT unnest($1::uuid[]), $2::customer_tier`,
        [made.map((m) => m.id), tier]);
      const idByCode = new Map(made.map((m) => [m.company_code, m]));
      list.forEach(([key], i) => { newCompanies.get(key).id = idByCode.get(codes[i]).id; });
      for (const r of keep) if (r.newKey) { r.company_id = newCompanies.get(r.newKey).id; report.linked_new++; }
      report.companies_created = made.length;
      // Only those with a street or postal code go on the map: a pin in the
      // middle of town for a city-only address would send the rep to the wrong place.
      report.created_companies = made.filter((m) => m.address || m.postal_code);
    }

    // Codes, in the same scheme as one-at-a-time contacts. A customer that had
    // nobody on file gets its first imported person as the main contact;
    // anyone already there is left exactly as the rep set them.
    const linkedIds = [...new Set(keep.map((r) => r.company_id).filter(Boolean))];
    const next = new Map();
    if (linkedIds.length) {
      const { rows: tops } = await db.query(
        `SELECT co.id, co.company_code,
                COALESCE((SELECT MAX(substring(cl.client_code from '-(\\d+)$')::int) FROM clients cl WHERE cl.company_id = co.id), 0) AS n,
                (SELECT count(*)::int FROM clients cl WHERE cl.company_id = co.id) AS people
           FROM companies co WHERE co.id = ANY($1::uuid[])`, [linkedIds]);
      for (const t of tops) next.set(t.id, { code: t.company_code, n: t.n, needsPrimary: t.people === 0 });
    }
    const { rows: [p] } = await db.query(
      `SELECT COALESCE(MAX(substring(client_code from '^P-(\\d+)$')::int), 0) AS n FROM clients WHERE owner_id = $1`, [ownerId]);
    let pn = p.n;
    for (const r of keep) {
      r.is_primary = false;
      if (r.company_id) {
        const s = next.get(r.company_id);
        s.n++;
        r.client_code = `${s.code}-${String(s.n).padStart(2, '0')}`;
        if (s.needsPrimary) { r.is_primary = true; s.needsPrimary = false; }
      } else r.client_code = `P-${String(++pn).padStart(6, '0')}`;
    }

    if (keep.length) {
      const col = (k) => keep.map((r) => r[k] ?? null);
      await db.query(
        `INSERT INTO clients (owner_id, company_id, client_code, first_name, last_name, company_name, title, email, phone, mobile, notes, is_primary)
         SELECT $1, t.company_id, t.code, t.first_name, t.last_name, t.company_name, t.title, t.email, t.phone, t.mobile, t.notes, t.is_primary
           FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::boolean[])
             AS t(company_id, code, first_name, last_name, company_name, title, email, phone, mobile, notes, is_primary)`,
        [ownerId, col('company_id'), col('client_code'), col('first_name'), col('last_name'), col('company_name'),
          col('title'), col('email'), col('phone'), col('mobile'), col('notes'), col('is_primary')]);
    }

    return report;
  });
}
