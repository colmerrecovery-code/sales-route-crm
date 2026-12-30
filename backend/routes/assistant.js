/* Ask GoMichi (Dec 29 2026): the rep types a question, GoMichi answers from
 * the rep's own customers, today's route, follow-ups and visit history.
 *
 * POST /api/assistant/ask  { question, today: 'YYYY-MM-DD', tz, history: [{q,a}] }
 * GET  /api/assistant      whether it's switched on, and today's count
 *
 * No voice: Troy dropped GoMichi's talking voice. On a phone the keyboard's
 * own microphone lets the rep speak the question when parked.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { validate } from '../middleware/validate.js';
import { askAssistant, aiReady, AiError } from '../services/ai.js';

const r = Router();
const LIMIT = () => Number(process.env.ASK_DAILY_LIMIT || 60);
const TIER = { tier1: 'Current', tier2: 'Lead', tier3: 'Inactive', tier4: 'Cold lead' };
const KIND = { visit: 'visit', call: 'call', email: 'email', note: 'note' };

const schema = z.object({
  question: z.string().trim().min(1, 'Type a question first.').max(500, 'Please keep it under 500 characters.'),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tz: z.string().max(60).optional(),
  history: z.array(z.object({ q: z.string().max(500), a: z.string().max(3000) })).max(3).optional(),
});

const zone = (tz) => { try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return tz; } catch { return 'America/Toronto'; } };
const clip = (s, n) => (s ? String(s).replace(/\s+/g, ' ').trim().slice(0, n) : '');
const STOP = new Set('the and for with who what when where which how many much any are was were have has had did does that this from near around about show list tell give customers customer route today week follow ups ups visit visits overdue need should can you me my our all due last next than more most there their they them want get see call email emails'.split(' '));

/* Everything the assistant may know, as plain lines. Kept compact: a few
   thousand words at most, so an answer costs a fraction of a cent. */
async function gather(owner, today, tz, question) {
  const wd = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'long', timeZone: 'UTC' });
  const L = [`Today is ${wd}, ${today}.`];

  const { rows: tiers } = await query(`
    SELECT cu.tier, count(*)::int n,
           count(*) FILTER (WHERE cu.next_touch_due <= $2::date)::int overdue,
           count(*) FILTER (WHERE cu.last_contact_at IS NULL)::int never
      FROM companies c JOIN customers cu ON cu.company_id = c.id
     WHERE c.owner_id = $1 GROUP BY cu.tier`, [owner, today]);
  const tot = tiers.reduce((a, t) => a + t.n, 0);
  L.push(`\nCustomers: ${tot} in all. ` + (tiers.map((t) => `${TIER[t.tier]} ${t.n} (${t.overdue} overdue, ${t.never} never contacted)`).join('; ') || 'none yet.'));

  const { rows: stops } = await query(`
    SELECT t.name trip, s.sequence, c.name, c.city, s.visited, s.cancelled,
           to_char(s.planned_arrival AT TIME ZONE 'UTC', 'FMHH12:MI AM') arrive
      FROM trip_stops s JOIN road_trips t ON t.id = s.trip_id LEFT JOIN companies c ON c.id = s.company_id
     WHERE t.owner_id = $1 AND t.status <> 'cancelled' AND s.kind = 'customer'
       AND t.start_date + (s.day_number - 1) = $2::date
     ORDER BY s.sequence`, [owner, today]);
  if (stops.length) {
    L.push(`\nToday's route (${stops[0].trip}), in order:`);
    for (const s of stops) L.push(`- ${s.arrive || 'no time'} ${s.name}${s.city ? ', ' + s.city : ''}: ${s.cancelled ? 'cancelled' : s.visited ? 'visited' : 'still to visit'}`);
  } else L.push('\nToday\'s route: nothing planned for today.');

  const { rows: trips } = await query(`
    SELECT t.name, t.start_date::text s, t.end_date::text e, t.status,
           (SELECT count(*) FROM trip_stops x WHERE x.trip_id = t.id AND x.kind = 'customer')::int n
      FROM road_trips t WHERE t.owner_id = $1 AND t.status IN ('draft','planned','in_progress')
       AND coalesce(t.end_date, t.start_date) >= $2::date AND t.start_date <= $2::date + 21
     ORDER BY t.start_date LIMIT 8`, [owner, today]);
  if (trips.length) {
    L.push('\nRoutes in the next 3 weeks:');
    for (const t of trips) L.push(`- ${t.name}: ${t.s}${t.e && t.e !== t.s ? ' to ' + t.e : ''}, ${t.n} customer stops`);
  }

  const { rows: fus } = await query(`
    SELECT due_on::text d, company_name co, client_name who, note FROM follow_ups
     WHERE owner_id = $1 AND done_at IS NULL AND due_on <= $2::date + 14
     ORDER BY due_on LIMIT 40`, [owner, today]);
  L.push(fus.length ? '\nOpen follow-ups (overdue and next 2 weeks):' : '\nOpen follow-ups: none due in the next 2 weeks.');
  for (const f of fus) L.push(`- due ${f.d}${f.d < today ? ' (late)' : ''}: ${[f.who, f.co].filter(Boolean).join(' at ') || 'no customer'}${f.note ? ' - ' + clip(f.note, 160) : ''}`);

  const { rows: late } = await query(`
    SELECT c.name, c.city, cu.tier, to_char(cu.last_contact_at,'YYYY-MM-DD') last, cu.next_touch_due::text due
      FROM companies c JOIN customers cu ON cu.company_id = c.id
     WHERE c.owner_id = $1 AND cu.next_touch_due <= $2::date
     ORDER BY cu.next_touch_due LIMIT 80`, [owner, today]);
  if (late.length) {
    L.push('\nMost overdue customers (longest overdue first, up to 80):');
    for (const c of late) L.push(`- ${c.name}${c.city ? ', ' + c.city : ''} (${TIER[c.tier]}): last contact ${c.last || 'never'}, was due ${c.due}`);
  }

  /* Customers the question names, by company or city, with their history. */
  const words = [...new Set((question.toLowerCase().match(/[a-z0-9'&.-]{3,}/g) || []).filter((w) => !STOP.has(w)))].slice(0, 6);
  if (words.length) {
    const pats = words.map((w) => `%${w.replace(/[%_\\]/g, '')}%`);
    const { rows: hits } = await query(`
      SELECT c.id, c.name, c.city, c.province, cu.tier, to_char(cu.last_contact_at,'YYYY-MM-DD') last,
             cu.next_touch_due::text due, cu.annual_value
        FROM companies c LEFT JOIN customers cu ON cu.company_id = c.id
       WHERE c.owner_id = $1 AND (c.name ILIKE ANY($2) OR c.city ILIKE ANY($2))
       ORDER BY cu.next_touch_due NULLS LAST LIMIT 30`, [owner, pats]);
    if (hits.length) {
      const { rows: notes } = await query(`
        SELECT company_id, kind, to_char(occurred_at AT TIME ZONE $2,'YYYY-MM-DD') d, summary, outcome,
               row_number() OVER (PARTITION BY company_id ORDER BY occurred_at DESC) rn
          FROM interactions WHERE company_id = ANY($1)`, [hits.map((h) => h.id), tz]);
      L.push('\nCustomers matching the question (up to 30):');
      for (const h of hits) {
        L.push(`- ${h.name}${h.city ? ', ' + h.city : ''}${h.province ? ' ' + h.province : ''} (${TIER[h.tier] || 'no kind set'}): last contact ${h.last || 'never'}${h.due ? ', next visit due ' + h.due : ''}${h.annual_value ? ', about $' + Math.round(h.annual_value) + ' a year' : ''}`);
        for (const n of notes.filter((x) => x.company_id === h.id && x.rn <= 2)) {
          L.push(`    ${KIND[n.kind]} ${n.d}: ${clip([n.summary, n.outcome].filter(Boolean).join(' - '), 160) || '(no notes)'}`);
        }
      }
    }
  }
  return L.join('\n').slice(0, 24000);
}

r.get('/', async (req, res) => {
  const { rows: [u] } = await query('SELECT questions FROM ai_usage WHERE user_id = $1 AND day = CURRENT_DATE', [req.user.id]);
  res.json({ ready: aiReady(), used_today: u?.questions || 0, daily_limit: LIMIT() });
});

r.post('/ask', validate(schema), async (req, res) => {
  if (!aiReady()) return res.status(503).json({ error: 'Ask GoMichi is not switched on yet.' });
  const owner = req.user.id;
  const { rows: [use] } = await query(
    `INSERT INTO ai_usage (user_id, day, questions) VALUES ($1, CURRENT_DATE, 1)
     ON CONFLICT (user_id, day) DO UPDATE SET questions = ai_usage.questions + 1
     RETURNING questions`, [owner]);
  if (use.questions > LIMIT()) {
    await query('UPDATE ai_usage SET questions = questions - 1 WHERE user_id = $1 AND day = CURRENT_DATE', [owner]);
    return res.status(429).json({ error: `That's ${LIMIT()} questions today, the daily limit. It resets tomorrow.` });
  }
  try {
    const { question, today, history } = req.body;
    const data = await gather(owner, today, zone(req.body.tz), question);
    const answer = await askAssistant({ rep: req.user.name, question, data, history });
    res.json({ answer });
  } catch (e) {
    await query('UPDATE ai_usage SET questions = GREATEST(questions - 1, 0) WHERE user_id = $1 AND day = CURRENT_DATE', [owner]);
    if (e instanceof AiError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

export default r;
