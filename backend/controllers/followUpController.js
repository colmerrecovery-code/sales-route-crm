import { z } from 'zod';
import * as FollowUps from '../models/followUps.js';
import { query } from '../config/db.js';
import { draftFollowUp, aiReady, AiError, PURPOSE_KEYS } from '../services/ai.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');
const id = z.string().uuid().nullish();
const note = z.string().trim().max(2000).nullish().transform((v) => (v ? v : null));

export const createSchema = z.object({ company_id: id, client_id: id, due_on: day, note });
export const updateSchema = z.object({ due_on: day.optional(), note: note.optional(), done: z.boolean().optional() });
export const draftSchema = z.object({
  company_id: id, client_id: id, follow_up_id: id,
  purpose: z.enum(PURPOSE_KEYS).optional(),
  notes: z.string().trim().max(2000).nullish(),
});

/* How many drafts one rep can ask for in a day. Generous for real use; it
   only exists so one account can't spend the month's AI credit by itself. */
const DAILY = () => Number(process.env.AI_DAILY_LIMIT || 40);

export async function list(req, res) {
  const { until, company_id, client_id } = req.query;
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return res.status(400).json({ error: 'Bad date' });
  res.json(await FollowUps.list(req.user.id, { until, company_id, client_id }));
}

export async function create(req, res) {
  const f = await FollowUps.create(req.user.id, req.body);
  if (f?.error) return res.status(400).json({ error: f.error });
  res.status(201).json(f);
}

export async function update(req, res) {
  const f = await FollowUps.update(req.user.id, req.params.id, req.body);
  if (!f) return res.status(404).json({ error: 'Follow-up not found' });
  res.json(f);
}

export async function remove(req, res) {
  if (!(await FollowUps.remove(req.user.id, req.params.id))) return res.status(404).json({ error: 'Follow-up not found' });
  res.status(204).end();
}

export async function aiStatus(req, res) {
  const { rows: [u] } = await query(
    'SELECT drafts FROM ai_usage WHERE user_id = $1 AND day = CURRENT_DATE', [req.user.id]);
  res.json({ ready: aiReady(), used_today: u?.drafts || 0, daily_limit: DAILY() });
}

/* Write a follow-up email draft. Everything it reads is the rep's own: the
   person, the customer, the reminder and the last few visit notes. */
export async function draft(req, res) {
  if (!aiReady()) return res.status(503).json({ error: 'AI emails are not switched on yet.' });
  const owner = req.user.id;
  const { follow_up_id, purpose, notes } = req.body;
  let { company_id, client_id } = req.body;

  let reminder = null;
  if (follow_up_id) {
    const f = await FollowUps.get(owner, follow_up_id);
    if (!f) return res.status(404).json({ error: 'Follow-up not found' });
    reminder = f.note;
    company_id ||= f.company_id;
    client_id ||= f.client_id;
  }

  let person = null, company = null;
  if (client_id) {
    const { rows: [p] } = await query(
      `SELECT first_name, last_name, title, company_id, company_name FROM clients WHERE id = $1 AND owner_id = $2`,
      [client_id, owner]);
    if (!p) return res.status(404).json({ error: 'That contact was not found' });
    person = { name: [p.first_name, p.last_name].filter(Boolean).join(' '), title: p.title };
    company_id ||= p.company_id;
    if (!company_id && p.company_name) company = { name: p.company_name };
  }
  if (company_id) {
    const { rows: [c] } = await query('SELECT id, name, city FROM companies WHERE id = $1 AND owner_id = $2', [company_id, owner]);
    if (!c) return res.status(404).json({ error: 'That customer was not found' });
    company = c;
  }
  if (!person && !company) return res.status(400).json({ error: 'Choose who the email is to' });

  let history = [];
  if (company?.id) {
    const { rows } = await query(
      `SELECT kind, occurred_at, summary FROM interactions
        WHERE company_id = $1 AND user_id = $2 ORDER BY occurred_at DESC LIMIT 4`, [company.id, owner]);
    history = rows.map((r) => ({
      kind: r.kind, summary: r.summary,
      when: new Date(r.occurred_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'America/Toronto' }),
    }));
  }

  /* Count the draft before asking for it, in one statement, so two taps at
     once can't both slip under the limit. A failed draft gives it back. */
  const { rows: [use] } = await query(
    `INSERT INTO ai_usage (user_id, day, drafts) VALUES ($1, CURRENT_DATE, 1)
     ON CONFLICT (user_id, day) DO UPDATE SET drafts = ai_usage.drafts + 1
     RETURNING drafts`, [owner]);
  if (use.drafts > DAILY()) {
    await query('UPDATE ai_usage SET drafts = drafts - 1 WHERE user_id = $1 AND day = CURRENT_DATE', [owner]);
    return res.status(429).json({ error: `That's ${DAILY()} AI emails today, the daily limit. It resets tomorrow; you can still write emails yourself.` });
  }

  try {
    const out = await draftFollowUp({
      rep: req.user.name, person, company, purpose: purpose || 'checkin',
      notes: notes?.trim() || null, reminder, history,
    });
    res.json(out);
  } catch (e) {
    await query('UPDATE ai_usage SET drafts = GREATEST(drafts - 1, 0) WHERE user_id = $1 AND day = CURRENT_DATE', [owner]);
    if (e instanceof AiError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
}
