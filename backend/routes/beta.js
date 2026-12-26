/* Beta program: public status, the end-of-test survey, and Troy's admin page
 * (testers, feedback, team requests). See services/beta.js.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { sendMail } from '../services/mail.js';
import { betaClosed, betaCounts, DAYS, FREE_MONTHS, troyEmail, teamApproval } from '../services/beta.js';
import { isOwner } from './survey.js';

const r = Router();
const appUrl = (req) => process.env.APP_URL || `${req.protocol}://${req.get('host')}`;

/* For the sales page: free beta wording while it's open, prices after. */
r.get('/status', (req, res) => res.json({ open: !betaClosed(), team_approval: teamApproval() }));

export const CONSENT_TEXT = 'I agree that Troy Colmer and GoMichi (Colmer Corporation Inc.) may quote my feedback, '
  + 'with the name, job title and company I gave above, on social media and on gomichi.app. '
  + `Any quote will say that I was a GoMichi beta tester and received free months of GoMichi.`;

const feedbackSchema = z.object({
  rating: z.number().int().min(1).max(10),
  recommend: z.number().int().min(0).max(10),
  used: z.array(z.string().max(40)).max(12).default([]),
  liked: z.string().trim().max(2000).optional().default(''),
  confusing: z.string().trim().max(2000).optional().default(''),
  missing: z.string().trim().max(2000).optional().default(''),
  quote: z.string().trim().min(10, 'Please write a sentence or two we can quote').max(600),
  display_name: z.string().trim().min(2, 'Please type your name as you want it shown').max(80),
  display_title: z.string().trim().max(80).optional().default(''),
  display_company: z.string().trim().max(120).optional().default(''),
  consent: z.literal(true, { errorMap: () => ({ message: 'Please tick the box to give permission to quote you' }) }),
});

r.get('/feedback', requireAuth, async (req, res) => {
  const { rows } = await query('SELECT * FROM beta_feedback WHERE user_id=$1', [req.user.id]);
  res.json({ feedback: rows[0] || null, consent_text: CONSENT_TEXT, free_months: FREE_MONTHS });
});

r.post('/feedback', requireAuth, validate(feedbackSchema), async (req, res) => {
  const b = req.body;
  const { rows: [m] } = await query('SELECT team_id FROM team_members WHERE user_id=$1', [req.user.id]);
  await query(
    `INSERT INTO beta_feedback (user_id, team_id, rating, recommend, used, liked, confusing, missing, quote,
                                display_name, display_title, display_company, consent, consent_text)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true,$13)
     ON CONFLICT (user_id) DO UPDATE SET rating=EXCLUDED.rating, recommend=EXCLUDED.recommend, used=EXCLUDED.used,
       liked=EXCLUDED.liked, confusing=EXCLUDED.confusing, missing=EXCLUDED.missing, quote=EXCLUDED.quote,
       display_name=EXCLUDED.display_name, display_title=EXCLUDED.display_title, display_company=EXCLUDED.display_company,
       consent=true, consent_text=EXCLUDED.consent_text, created_at=now()`,
    [req.user.id, m?.team_id || null, b.rating, b.recommend, b.used, b.liked, b.confusing, b.missing, b.quote,
     b.display_name, b.display_title, b.display_company, CONSENT_TEXT]);
  const who = [b.display_name, b.display_title, b.display_company].filter(Boolean).join(', ');
  sendMail({
    to: troyEmail(),
    subject: `GoMichi beta feedback: ${b.rating}/10 from ${b.display_name}`,
    text: `New beta feedback from ${req.user.email}\n\n`
      + `Rating: ${b.rating}/10\nWould recommend (0-10): ${b.recommend}\nUsed: ${b.used.join(', ') || '-'}\n\n`
      + `Liked most:\n${b.liked || '-'}\n\nConfusing:\n${b.confusing || '-'}\n\nMissing:\n${b.missing || '-'}\n\n`
      + `Quote (permission given):\n"${b.quote}"\n- ${who}, GoMichi beta tester\n\n`
      + `When you post this quote, say they were a beta tester who got free months.\n\nAll feedback: ${appUrl(req)}/admin/beta`,
  }).catch(() => {});
  res.json({ ok: true });
});

/* ---------- Troy's admin page ---------- */
const ownerOnly = (req, res, next) => (isOwner(req.user.email) ? next() : res.status(403).json({ error: 'Only the GoMichi owner can see this.' }));

r.get('/admin', requireAuth, ownerOnly, async (req, res) => {
  const counts = await betaCounts();
  const { rows: testers } = await query(
    `SELECT u.id, u.full_name, u.email, u.beta_started_at, u.beta_ends_at, u.subscription_status, u.current_period_end, u.beta_uncounted,
            (f.id IS NOT NULL) AS feedback_done
       FROM users u LEFT JOIN beta_feedback f ON f.user_id = u.id
      WHERE u.beta_tester ORDER BY u.beta_started_at`);
  const { rows: feedback } = await query(
    `SELECT f.*, u.email FROM beta_feedback f JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC`);
  const { rows: requests } = await query(
    `SELECT q.*, u.email FROM team_requests q JOIN users u ON u.id = q.user_id ORDER BY q.status='pending' DESC, q.created_at DESC`);
  const { rows: teams } = await query(
    `SELECT t.id, t.name, t.beta_ends_at, t.subscription_status, t.comped,
            (SELECT count(*)::int FROM team_members m WHERE m.team_id = t.id) AS people
       FROM teams t WHERE t.beta_ends_at IS NOT NULL ORDER BY t.created_at`);
  res.json({ counts, testers, feedback, requests, teams, days: DAYS(), free_months: FREE_MONTHS });
});

r.post('/admin/team-requests/:id/approve', requireAuth, ownerOnly, async (req, res) => {
  const { rows: [q] } = await query(`SELECT q.*, u.email, u.full_name FROM team_requests q JOIN users u ON u.id = q.user_id WHERE q.id=$1`, [req.params.id]);
  if (!q) return res.status(404).json({ error: 'That request is gone.' });
  if (q.status !== 'pending') return res.status(409).json({ error: 'That request was already answered.' });
  const { rows: [m] } = await query('SELECT 1 FROM team_members WHERE user_id=$1', [q.user_id]);
  if (m) return res.status(409).json({ error: `${q.contact_name} is already on a team.` });
  await withTransaction(async (db) => {
    const { rows: [t] } = await db.query(
      `INSERT INTO teams (name, created_by, currency, beta_ends_at) VALUES ($1,$2,$3, now() + make_interval(days => $4)) RETURNING id`,
      [q.company, q.user_id, q.currency, DAYS()]);
    await db.query(`INSERT INTO team_members (user_id, team_id, role) VALUES ($1,$2,'owner')`, [q.user_id, t.id]);
    await db.query(`UPDATE team_requests SET status='approved', decided_at=now(), team_id=$2 WHERE id=$1`, [q.id, t.id]);
  });
  const first = (q.contact_name || q.full_name || '').split(' ')[0] || 'there';
  sendMail({
    to: q.email,
    subject: `Your GoMichi team test is on: ${q.company}`,
    text: `Hi ${first},\n\nThanks for talking with me. ${q.company}'s GoMichi team test is now on, free for ${DAYS()} days.\n\n`
      + `Next step: open ${appUrl(req)}/team and tap People to invite your reps and managers by email.\n\n`
      + `When the ${DAYS()} days are up, I'll ask you for your honest feedback, and your team's first ${FREE_MONTHS} months of the paid plan are free as my thank you.\n\n`
      + `Troy Colmer\nGoMichi\n${troyEmail()}`,
  }).catch(() => {});
  res.json({ ok: true });
});

r.post('/admin/team-requests/:id/decline', requireAuth, ownerOnly, async (req, res) => {
  const { rowCount } = await query(`UPDATE team_requests SET status='declined', decided_at=now() WHERE id=$1 AND status='pending'`, [req.params.id]);
  if (!rowCount) return res.status(409).json({ error: 'That request was already answered.' });
  res.json({ ok: true });
});

export default r;
