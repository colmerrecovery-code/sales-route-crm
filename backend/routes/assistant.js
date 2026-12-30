/* Ask GoMichi (Dec 29 2026): the rep types a question, GoMichi answers from
 * the rep's own customers, today's route, follow-ups and visit history.
 *
 * POST /api/assistant/ask  { question, today: 'YYYY-MM-DD', tz, history: [{q,a}] }
 * GET  /api/assistant      whether it's switched on, and today's count
 * POST /api/assistant/listen a short WAV of the rep's question in, the words out
 *                          (Microsoft Azure speech-to-text; GoMichi never speaks)
 *
 * No voice: Troy dropped GoMichi's talking voice. On a phone the keyboard's
 * own microphone lets the rep speak the question when parked.
 */
import express, { Router } from 'express';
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
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  history: z.array(z.object({ q: z.string().max(500), a: z.string().max(3000) })).max(3).optional(),
});

const zone = (tz) => { try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return tz; } catch { return 'America/Toronto'; } };
const clip = (s, n) => (s ? String(s).replace(/\s+/g, ' ').trim().slice(0, n) : '');
const STOP = new Set('the and for with who what when where which how many much any are was were have has had did does that this from near around about show list tell give customers customer route today week follow ups ups visit visits overdue need should can you me my our all due last next than more most there their they them want get see call email emails'.split(' '));

/* Everything the assistant may know, as plain lines. Kept compact: a few
   thousand words at most, so an answer costs a fraction of a cent. */
async function gather(owner, today, tz, question, here) {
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

  /* Where the rep is now, for "near me" questions: the closest customers,
     the same picks as Nearby (overdue first, then never contacted). */
  if (here) {
    const { rows: near } = await query(`
      SELECT c.name, c.city, cu.tier, to_char(cu.last_contact_at,'YYYY-MM-DD') last, cu.next_touch_due::text due,
             round((ST_Distance(c.location, ST_SetSRID(ST_MakePoint($3,$4),4326)::geography) / 1000)::numeric, 1) km
        FROM companies c LEFT JOIN customers cu ON cu.company_id = c.id
       WHERE c.owner_id = $1 AND c.location IS NOT NULL
         AND ST_DWithin(c.location, ST_SetSRID(ST_MakePoint($3,$4),4326)::geography, 30000)
       ORDER BY CASE WHEN cu.next_touch_due <= $2::date THEN 0 WHEN cu.last_contact_at IS NULL THEN 1 ELSE 2 END,
                c.location <-> ST_SetSRID(ST_MakePoint($3,$4),4326)::geography
       LIMIT 40`, [owner, today, here.lng, here.lat]);
    L.push(near.length
      ? '\nCustomers within 30 km of where the rep is right now (overdue first, then never contacted, then the rest; closest first within each), straight-line distance:'
      : '\nCustomers within 30 km of where the rep is right now: none.');
    for (const c of near) {
      const why = c.due && c.due <= today ? `OVERDUE (was due ${c.due})` : !c.last ? 'never contacted' : `last contact ${c.last}`;
      L.push(`- ${c.name}${c.city ? ', ' + c.city : ''} (${TIER[c.tier] || 'no kind set'}): ${c.km} km away, ${why}`);
    }
  } else {
    L.push('\nWhere the rep is right now: not known (the phone did not share its location).');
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
  res.json({ ready: aiReady(), listen: !!AZ_KEY(), used_today: u?.questions || 0, daily_limit: LIMIT() });
});

/* "Tap to speak" (Troy, Dec 29 2026): the phone records the question and
   Azure turns it into words. Same Azure resource as Driving Mode (free tier).
   Listening only: answers are always shown in writing. */
const AZ_KEY = () => (process.env.AZURE_SPEECH_KEY || '').replace(/\s+/g, '');
const AZ_REGION = () => (process.env.AZURE_SPEECH_REGION || 'canadacentral').trim().toLowerCase();
const heard = new Map();   // per-rep daily cap, a safety net kept in memory
const mayListen = (id) => {
  const k = `${id}|${new Date().toISOString().slice(0, 10)}`;
  if (heard.size > 5000) heard.clear();
  heard.set(k, (heard.get(k) || 0) + 1);
  return heard.get(k) <= Number(process.env.LISTEN_DAILY_LIMIT || 150);
};

r.post('/listen', express.raw({ type: () => true, limit: '3mb' }), async (req, res) => {
  if (!AZ_KEY()) return res.status(503).json({ error: 'Speaking your question is not switched on yet. Please type it.' });
  if (!mayListen(req.user.id)) return res.status(429).json({ error: 'That\u2019s today\u2019s limit for spoken questions. Please type it.' });
  if (!req.body?.length) return res.json({ text: '' });
  const url = `https://${AZ_REGION()}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-CA&format=simple&profanity=raw`;
  let az;
  try {
    az = await fetch(url, {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': AZ_KEY(), 'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000', Accept: 'application/json' },
      body: req.body, signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    console.error('Ask listen: Azure unreachable -', e.message);
    return res.status(502).json({ error: 'Voice service unavailable.' });
  }
  if (!az.ok) {
    console.error('Ask listen: Azure said', az.status, `region=${AZ_REGION()} keyLength=${AZ_KEY().length}`, (await az.text()).slice(0, 300));
    return res.status(502).json({ error: 'Voice service unavailable.' });
  }
  const out = await az.json().catch(() => ({}));
  res.json({ text: out.RecognitionStatus === 'Success' ? (out.DisplayText || '') : '' });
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
    const here = Number.isFinite(req.body.lat) && Number.isFinite(req.body.lng) ? { lat: req.body.lat, lng: req.body.lng } : null;
    const data = await gather(owner, today, zone(req.body.tz), question, here);
    const answer = await askAssistant({ rep: req.user.name, question, data, history });
    res.json({ answer });
  } catch (e) {
    await query('UPDATE ai_usage SET questions = GREATEST(questions - 1, 0) WHERE user_id = $1 AND day = CURRENT_DATE', [owner]);
    if (e instanceof AiError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

export default r;
