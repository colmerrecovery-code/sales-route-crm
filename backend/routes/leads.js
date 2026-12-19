/* Leads from the public sales page (gomichi.app, signed out).
 *
 * POST /api/leads needs no account: a visitor who used the hours-saved
 * calculator asks for their results, or a manager joins the team-accounts
 * waiting list. Each lead is saved and emailed to Troy (LEADS_EMAIL, else
 * accounts@colmercorp.com). A visitor who asked for their results gets a copy.
 * GET /api/leads is for the survey owner only (same owner list as the survey).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { sendMail } from '../services/mail.js';
import { isOwner } from './survey.js';

const hits = new Map();
function rateLimit(req, res, next) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now(), recent = (hits.get(ip) || []).filter(t => now - t < 3600_000);
  if (recent.length >= 10) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  next();
}

const num = z.number().finite().min(0).max(1e7);
const schema = z.object({
  kind: z.enum(['savings', 'teams']),
  name: z.string().trim().max(100).optional(),
  email: z.string().trim().email('Please type a valid email address').max(200),
  company: z.string().trim().max(150).optional(),
  role: z.string().trim().max(60).optional(),
  team_size: z.number().int().min(1).max(10000).optional(),
  updates_ok: z.boolean().optional(),
  answers: z.record(z.string(), num).optional(),
  results: z.record(z.string(), num).optional(),
});

const money = (n) => '$' + Math.round(n).toLocaleString('en-CA');
const LINES = {
  people: 'People on the road', routeHrs: 'Hours a week planning routes',
  expenseHrs: 'Hours a month on expenses', mileageHrs: 'Hours a month on mileage',
  slips: 'Follow-ups that slip each month', sale: 'Average sale ($)', rate: 'Time is worth ($/hour)',
};

function summary(b) {
  const r = b.results || {}, a = b.answers || {};
  const out = [];
  if (r.hours != null) {
    out.push(`Hours saved a month: about ${Math.round(r.hours)}`);
    out.push(`Value of that time: about ${money(r.timeValue)} a month`);
    out.push(`Extra customer visits that time allows: about ${Math.round(r.visits)} a month`);
    out.push(`GoMichi cost: ${money(r.cost)} a month`);
  }
  if (Object.keys(a).length) {
    out.push('', 'Their answers:');
    for (const [k, v] of Object.entries(a)) out.push(`- ${LINES[k] || k}: ${v}`);
  }
  return out.join('\n');
}

const r = Router();

r.post('/', rateLimit, validate(schema), async (req, res) => {
  const b = req.body;
  await query(
    `INSERT INTO leads (kind, name, email, company, role, team_size, updates_ok, answers, results)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [b.kind, b.name || null, b.email, b.company || null, b.role || null, b.team_size || null,
     !!b.updates_ok, b.answers || {}, b.results || {}]);

  const who = [b.name, b.company, b.role].filter(Boolean).join(', ') || 'No name given';
  const what = b.kind === 'teams' ? 'joined the team accounts waiting list' : 'used the hours-saved calculator';
  sendMail({
    to: process.env.LEADS_EMAIL || 'accounts@colmercorp.com',
    subject: `New GoMichi lead: ${b.email}`,
    text: `${who} (${b.email}) ${what}.\n` +
      (b.team_size ? `Team size: ${b.team_size}\n` : '') +
      `OK to send GoMichi news: ${b.updates_ok ? 'yes' : 'no'}\n\n${summary(b)}`,
  }).catch(() => {});

  if (b.kind === 'savings' && b.results?.hours != null) {
    sendMail({
      to: b.email,
      subject: 'Your GoMichi time savings',
      text: `Hi${b.name ? ' ' + b.name.split(' ')[0] : ''},\n\nHere's what GoMichi could save, from your answers:\n\n${summary({ results: b.results })}\n\n` +
        `These are estimates. Your own results will depend on how you work.\n\n` +
        `Start any time at https://gomichi.app/signup\n\nQuestions? Just reply to accounts@colmercorp.com.\n\nTroy Colmer, GoMichi`,
    }).catch(() => {});
  }
  res.status(201).json({ ok: true });
});

r.get('/', requireAuth, async (req, res) => {
  if (!isOwner(req.user.email)) return res.status(403).json({ error: 'Only the owner can see leads.' });
  const { rows } = await query('SELECT * FROM leads ORDER BY created_at DESC LIMIT 5000');
  res.json(rows);
});

export default r;
