import { query } from '../config/db.js';

/* Follow-up reminders. Every query is scoped to the signed-in rep, and a
   reminder can only point at that rep's own customers and contacts. */

const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));

/* A reminder as the app sees it: what it's about, plus enough of the person
   and the customer to call, text or email them straight from the list. */
const SELECT = `
  SELECT f.id, to_char(f.due_on, 'YYYY-MM-DD') AS due_on, f.note, f.done_at, f.created_at, f.company_id, f.client_id,
         COALESCE(co.name, f.company_name, cl.company_name, clco.name) AS company_name,
         COALESCE(co.company_code, clco.company_code) AS company_code,
         COALESCE(co.city, clco.city) AS city,
         COALESCE(NULLIF(trim(cl.first_name || ' ' || coalesce(cl.last_name, '')), ''), f.client_name) AS client_name,
         cl.first_name AS client_first_name, cl.title AS client_title,
         cl.email AS client_email, cl.mobile AS client_mobile, cl.phone AS client_phone,
         co.phone AS company_phone
    FROM follow_ups f
    LEFT JOIN companies co ON co.id = f.company_id
    LEFT JOIN clients cl ON cl.id = f.client_id
    LEFT JOIN companies clco ON clco.id = cl.company_id`;

/** Open reminders due on or before `until`, oldest first; or one customer's / person's. */
export async function list(ownerId, { until, company_id, client_id, include_done } = {}) {
  const params = [ownerId];
  const where = ['f.owner_id = $1'];
  if (!include_done) where.push('f.done_at IS NULL');
  if (until) { params.push(until); where.push(`f.due_on <= $${params.length}`); }
  if (company_id) {
    if (!isId(company_id)) return [];
    params.push(company_id);
    // A customer's reminders include those about the people who work there.
    where.push(`(f.company_id = $${params.length} OR cl.company_id = $${params.length})`);
  }
  if (client_id) {
    if (!isId(client_id)) return [];
    params.push(client_id); where.push(`f.client_id = $${params.length}`);
  }
  const { rows } = await query(`${SELECT} WHERE ${where.join(' AND ')}
    ORDER BY f.due_on, f.created_at LIMIT 300`, params);
  return rows;
}

export async function get(ownerId, id) {
  if (!isId(id)) return null;
  const { rows } = await query(`${SELECT} WHERE f.owner_id = $1 AND f.id = $2`, [ownerId, id]);
  return rows[0] || null;
}

/* Checks the customer and the person belong to this rep, and fills in the
   customer from the person when only the person was given. Returns the ids
   and names to store, or an error. */
async function resolveLinks(ownerId, companyId, clientId) {
  let company = null, client = null;
  if (clientId) {
    const { rows } = await query(
      `SELECT id, company_id, trim(first_name || ' ' || coalesce(last_name, '')) AS name
         FROM clients WHERE id = $1 AND owner_id = $2`, [clientId, ownerId]);
    client = rows[0];
    if (!client) return { error: 'That contact was not found' };
  }
  const coId = companyId || client?.company_id || null;
  if (coId) {
    const { rows } = await query('SELECT id, name FROM companies WHERE id = $1 AND owner_id = $2', [coId, ownerId]);
    company = rows[0];
    if (!company) return { error: 'That customer was not found' };
  }
  return { company, client };
}

export async function create(ownerId, d) {
  const links = await resolveLinks(ownerId, d.company_id, d.client_id);
  if (links.error) return links;
  if (!links.company && !links.client) return { error: 'Choose a customer or a contact for this follow-up' };
  const { rows: [row] } = await query(
    `INSERT INTO follow_ups (owner_id, company_id, client_id, company_name, client_name, due_on, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [ownerId, links.company?.id || null, links.client?.id || null, links.company?.name || null,
     links.client?.name || null, d.due_on, d.note || null]);
  return get(ownerId, row.id);
}

/** Change the date or the note, or tick it off (done: true) / bring it back (done: false). */
export async function update(ownerId, id, d) {
  if (!isId(id)) return null;
  const sets = [], params = [ownerId, id];
  if (d.due_on !== undefined) { params.push(d.due_on); sets.push(`due_on = $${params.length}`); }
  if (d.note !== undefined) { params.push(d.note || null); sets.push(`note = $${params.length}`); }
  if (d.done !== undefined) sets.push(d.done ? 'done_at = COALESCE(done_at, now())' : 'done_at = NULL');
  if (!sets.length) return get(ownerId, id);
  const { rowCount } = await query(
    `UPDATE follow_ups SET ${sets.join(', ')} WHERE owner_id = $1 AND id = $2`, params);
  return rowCount ? get(ownerId, id) : null;
}

export async function remove(ownerId, id) {
  if (!isId(id)) return false;
  const { rowCount } = await query('DELETE FROM follow_ups WHERE owner_id = $1 AND id = $2', [ownerId, id]);
  return rowCount > 0;
}
