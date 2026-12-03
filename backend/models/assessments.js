import crypto from 'node:crypto';
import { query } from '../config/db.js';
import { DEFAULT_QUESTIONS } from '../services/assessmentQuestions.js';

/* Needs assessments. Every rep-side query is scoped to the signed-in rep; the
   customer side reaches one assessment only through its secret token. */

const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));
export const isToken = (t) => /^[A-Za-z0-9_-]{24,64}$/.test(String(t));

const SELECT = `
  SELECT a.id, a.token, a.mode, a.questions, a.answers, a.summary, a.opened_at, a.completed_at,
         a.expires_at, a.created_at, a.company_id, a.client_id,
         COALESCE(co.name, a.company_name, cl.company_name, clco.name) AS company_name,
         COALESCE(NULLIF(trim(cl.first_name || ' ' || coalesce(cl.last_name, '')), ''), a.client_name) AS client_name,
         cl.first_name AS client_first_name, cl.email AS client_email, cl.mobile AS client_mobile,
         COALESCE(a.company_id, cl.company_id) AS customer_id
    FROM assessments a
    LEFT JOIN companies co ON co.id = a.company_id
    LEFT JOIN clients cl ON cl.id = a.client_id
    LEFT JOIN companies clco ON clco.id = cl.company_id`;

export async function questionsFor(ownerId) {
  const { rows: [u] } = await query('SELECT assessment_questions FROM users WHERE id = $1', [ownerId]);
  const own = u?.assessment_questions;
  return { questions: own?.length ? own : DEFAULT_QUESTIONS, is_default: !own?.length };
}

export async function saveQuestions(ownerId, questions) {
  await query('UPDATE users SET assessment_questions = $2 WHERE id = $1', [ownerId, questions ? JSON.stringify(questions) : null]);
  return questionsFor(ownerId);
}

export async function list(ownerId, { company_id, client_id } = {}) {
  const params = [ownerId];
  const where = ['a.owner_id = $1'];
  if (company_id) {
    if (!isId(company_id)) return [];
    params.push(company_id);
    where.push(`(a.company_id = $${params.length} OR cl.company_id = $${params.length})`);
  }
  if (client_id) {
    if (!isId(client_id)) return [];
    params.push(client_id); where.push(`a.client_id = $${params.length}`);
  }
  const { rows } = await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC LIMIT 200`, params);
  return rows;
}

export async function get(ownerId, id) {
  if (!isId(id)) return null;
  const { rows } = await query(`${SELECT} WHERE a.owner_id = $1 AND a.id = $2`, [ownerId, id]);
  return rows[0] || null;
}

/** Create one, for this rep's own customer and/or contact. */
export async function create(ownerId, { company_id, client_id, mode }) {
  let client = null, company = null;
  if (client_id) {
    const { rows } = await query(
      `SELECT id, company_id, trim(first_name || ' ' || coalesce(last_name, '')) AS name
         FROM clients WHERE id = $1 AND owner_id = $2`, [client_id, ownerId]);
    client = rows[0];
    if (!client) return { error: 'That contact was not found' };
  }
  const coId = company_id || client?.company_id || null;
  if (coId) {
    const { rows } = await query('SELECT id, name FROM companies WHERE id = $1 AND owner_id = $2', [coId, ownerId]);
    company = rows[0];
    if (!company) return { error: 'That customer was not found' };
  }
  if (!client && !company) return { error: 'Choose a customer or a contact' };
  const { questions } = await questionsFor(ownerId);
  const token = crypto.randomBytes(18).toString('base64url');   // 24 characters, 144 random bits
  const { rows: [row] } = await query(
    `INSERT INTO assessments (owner_id, company_id, client_id, company_name, client_name, token, mode, questions)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [ownerId, company?.id || null, client?.id || null, company?.name || null, client?.name || null,
     token, mode === 'in_person' ? 'in_person' : 'link', JSON.stringify(questions)]);
  return get(ownerId, row.id);
}

/** Save answers. Only once: a completed assessment is never overwritten. */
export async function complete(id, answers) {
  const { rowCount } = await query(
    `UPDATE assessments SET answers = $2, completed_at = now() WHERE id = $1 AND completed_at IS NULL`,
    [id, JSON.stringify(answers)]);
  return rowCount > 0;
}

export async function setSummary(id, summary) {
  await query('UPDATE assessments SET summary = $2 WHERE id = $1', [id, summary]);
}

export async function remove(ownerId, id) {
  if (!isId(id)) return false;
  const { rowCount } = await query('DELETE FROM assessments WHERE owner_id = $1 AND id = $2', [ownerId, id]);
  return rowCount > 0;
}

/* The customer's side: only what their page needs, found by token. Never the
   rep's email, the customer's contact details, or anyone else's data. */
export async function byToken(token) {
  if (!isToken(token)) return null;
  const { rows } = await query(
    `SELECT a.id, a.owner_id, a.questions, a.completed_at, a.expires_at < now() AS expired, a.opened_at,
            a.company_id, a.client_id,
            u.full_name AS rep_name,
            cl.first_name AS client_first_name,
            COALESCE(NULLIF(trim(cl.first_name || ' ' || coalesce(cl.last_name, '')), ''), a.client_name) AS client_name,
            COALESCE(co.name, a.company_name, cl.company_name, clco.name) AS company_name
       FROM assessments a
       JOIN users u ON u.id = a.owner_id
       LEFT JOIN companies co ON co.id = a.company_id
       LEFT JOIN clients cl ON cl.id = a.client_id
       LEFT JOIN companies clco ON clco.id = cl.company_id
      WHERE a.token = $1`, [token]);
  return rows[0] || null;
}

export async function markOpened(id) {
  await query('UPDATE assessments SET opened_at = now() WHERE id = $1 AND opened_at IS NULL', [id]);
}
