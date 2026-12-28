/* Team plan: one company account shared by its owner, managers and reps.
 *
 * Roles
 *   owner    pays, invites anyone, changes roles, removes anyone
 *   manager  sees the whole team, invites and removes reps, approves expenses and mileage
 *   rep      uses GoMichi as usual; their work is visible to the owner and managers
 *
 * Decisions (Troy, Dec 19 2026): the company owns the customers a rep adds
 * while on the team (they move to a teammate when the rep leaves); managers
 * see everything work-related, personal kilometres only as a total; the
 * company pays for every seat ($49.99 a person a month, 3 minimum).
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/db.js';
import { validate } from '../middleware/validate.js';
import { sendMail } from '../services/mail.js';
import { stripe, stripeReady } from '../services/stripe.js';
import { PAYING, CURRENCIES, autoTax, hereUrl, billingRequired } from './billing.js';
import { teamApproval, troyEmail, freeMonthsEnd, FREE_MONTHS, DAYS } from '../services/beta.js';

export const MIN_SEATS = 3;
const teamReady = () => stripeReady() && !!process.env.STRIPE_TEAM_PRICE_ID;
const appUrl = (req) => process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const fail = (res, status, error) => res.status(status).json({ error });
const isDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/* Who the caller is on their team, or null. */
async function membership(userId) {
  const { rows } = await query(
    `SELECT m.team_id, m.role, m.joined_at, t.name, t.currency, t.seats, t.comped, t.beta_ends_at,
            t.subscription_status, t.current_period_end, t.cancel_at_period_end, t.stripe_customer_id
       FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = $1`, [userId]);
  return rows[0] || null;
}
const leads = (m) => m && (m.role === 'owner' || m.role === 'manager');

async function memberCount(teamId) {
  const { rows } = await query('SELECT count(*)::int AS n FROM team_members WHERE team_id=$1', [teamId]);
  return rows[0].n;
}

/* Keep the Stripe seat count equal to the people on the team (3 at least). */
async function syncSeats(teamId) {
  const seats = Math.max(MIN_SEATS, await memberCount(teamId));
  const { rows: [t] } = await query('UPDATE teams SET seats=$2 WHERE id=$1 RETURNING stripe_subscription_id', [teamId, seats]);
  if (!t?.stripe_subscription_id || !stripeReady()) return seats;
  try {
    const sub = await stripe('GET', `subscriptions/${t.stripe_subscription_id}`);
    const item = sub.items?.data?.[0];
    if (item && item.quantity !== seats && !['canceled', 'incomplete_expired'].includes(sub.status)) {
      await stripe('POST', `subscriptions/${sub.id}`, {
        items: [{ id: item.id, quantity: seats }], proration_behavior: 'create_prorations',
      });
    }
  } catch (e) { console.error('[team] seat update failed:', e.message); }
  return seats;
}

/* Someone on a Solo plan who joins a paying team: stop their Solo plan at the
   end of the month they've paid for, so they're never billed twice. */
async function endSoloPlan(userId) {
  const { rows: [u] } = await query(
    'SELECT stripe_subscription_id, subscription_status, cancel_at_period_end FROM users WHERE id=$1', [userId]);
  if (!u?.stripe_subscription_id || !PAYING.includes(u.subscription_status) || u.cancel_at_period_end || !stripeReady()) return false;
  try {
    await stripe('POST', `subscriptions/${u.stripe_subscription_id}`, { cancel_at_period_end: true });
    await query('UPDATE users SET cancel_at_period_end=true WHERE id=$1', [userId]);
    return true;
  } catch (e) { console.error('[team] could not end Solo plan:', e.message); return false; }
}

/* ---------- Public: what an invitation link is for (no sign-in) ---------- */
export const publicTeam = Router();
publicTeam.get('/invite', async (req, res) => {
  const t = String(req.query.t || '');
  if (t.length < 20) return fail(res, 404, 'This invitation link is not valid.');
  const { rows: [i] } = await query(
    `SELECT i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at, tm.name AS team, u.full_name AS invited_by
       FROM team_invites i JOIN teams tm ON tm.id = i.team_id LEFT JOIN users u ON u.id = i.invited_by
      WHERE i.token_hash = $1`, [sha(t)]);
  if (!i) return fail(res, 404, 'This invitation link is not valid.');
  const state = i.revoked_at ? 'revoked' : i.accepted_at ? 'used' : new Date(i.expires_at) < new Date() ? 'expired' : 'open';
  res.json({ team: i.team, email: i.email, role: i.role, invited_by: i.invited_by, state });
});

/* ---------- Signed in ---------- */
const r = Router();

r.get('/', async (req, res) => {
  const m = await membership(req.user.id);
  if (!m) {
    // During the beta a team starts with a request that Troy approves after a call.
    const { rows: [q] } = await query(
      `SELECT id, company, status, created_at FROM team_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1`, [req.user.id]);
    return res.json({ team: null, team_ready: teamReady(), min_seats: MIN_SEATS, approval: teamApproval(), request: q || null });
  }
  const { rows: members } = await query(
    `SELECT u.id, u.full_name, u.email, m.role, m.joined_at
       FROM team_members m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = $1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, u.full_name`, [m.team_id]);
  const invites = leads(m) ? (await query(
    `SELECT id, email, role, created_at, expires_at FROM team_invites
      WHERE team_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
    [m.team_id])).rows : [];
  res.json({
    team: {
      id: m.team_id, name: m.name, currency: m.currency, seats: m.seats,
      paid: !!m.comped || PAYING.includes(m.subscription_status), comped: m.comped,
      beta_ends_at: m.beta_ends_at, beta_active: !!(m.beta_ends_at && new Date(m.beta_ends_at) > new Date()),
      status: m.subscription_status, current_period_end: m.current_period_end,
      cancel_at_period_end: m.cancel_at_period_end, can_manage: !!m.stripe_customer_id,
    },
    role: m.role, me: req.user.id, members, invites, team_ready: teamReady(), min_seats: MIN_SEATS,
    billing_required: billingRequired(),
    feedback_done: !!(await query('SELECT 1 FROM beta_feedback WHERE user_id=$1 AND consent', [req.user.id])).rows[0],
    free_months: FREE_MONTHS,
  });
});

r.post('/', validate(z.object({
  name: z.string().trim().min(2, 'Type your company name').max(120),
  currency: z.enum(['cad', 'usd']).optional(),
})), async (req, res) => {
  if (await membership(req.user.id)) return fail(res, 409, 'You are already on a team.');
  if (teamApproval()) return fail(res, 403, 'During the beta, teams start with a quick call. Send a request and Troy will phone you.');
  await withTransaction(async (db) => {
    const { rows: [t] } = await db.query(
      'INSERT INTO teams (name, created_by, currency) VALUES ($1,$2,$3) RETURNING id',
      [req.body.name, req.user.id, req.body.currency || 'cad']);
    await db.query(`INSERT INTO team_members (user_id, team_id, role) VALUES ($1,$2,'owner')`, [req.user.id, t.id]);
  });
  res.status(201).json({ ok: true });
});

/* "We'd like to test the Team plan": saved for Troy, who phones the owner or
   manager to check the team fits the beta (3 to 5 people on the road), then
   approves it from gomichi.app/admin/beta. */
r.post('/requests', validate(z.object({
  company: z.string().trim().min(2, 'Type your company name').max(120),
  contact_name: z.string().trim().min(2, 'Type your name').max(80),
  contact_role: z.enum(['owner', 'manager']),
  phone: z.string().trim().min(7, 'Type a phone number Troy can call').max(40),
  team_size: z.number().int().min(1).max(500),
  currency: z.enum(['cad', 'usd']).optional(),
  notes: z.string().trim().max(1000).optional().default(''),
})), async (req, res) => {
  if (await membership(req.user.id)) return fail(res, 409, 'You are already on a team.');
  const { rows: [open] } = await query(`SELECT 1 FROM team_requests WHERE user_id=$1 AND status='pending'`, [req.user.id]);
  if (open) return fail(res, 409, 'Your request is already with Troy. He will call you soon.');
  const b = req.body;
  await query(
    `INSERT INTO team_requests (user_id, company, contact_name, contact_role, phone, team_size, currency, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [req.user.id, b.company, b.contact_name, b.contact_role, b.phone, b.team_size, b.currency || 'cad', b.notes]);
  sendMail({
    to: troyEmail(),
    subject: `Team test request: ${b.company} (${b.team_size} people)`,
    text: `A business wants to test the GoMichi Team plan.\n\n`
      + `Company: ${b.company}\nContact: ${b.contact_name} (${b.contact_role})\nPhone: ${b.phone}\nEmail: ${req.user.email}\n`
      + `People on the road: ${b.team_size}\nNotes: ${b.notes || '-'}\n\n`
      + `Call them to check they fit the beta (3 to 5 people on the road), then approve or decline here:\n${appUrl(req)}/admin/beta`,
  }).catch(() => {});
  res.status(201).json({ ok: true });
});

r.patch('/', validate(z.object({ name: z.string().trim().min(2).max(120) })), async (req, res) => {
  const m = await membership(req.user.id);
  if (m?.role !== 'owner') return fail(res, 403, 'Only the owner can rename the team.');
  await query('UPDATE teams SET name=$2 WHERE id=$1', [m.team_id, req.body.name]);
  res.json({ ok: true });
});

/* ---------- Invitations ---------- */
r.post('/invites', validate(z.object({
  email: z.string().trim().email('Please type a valid email address').max(200),
  role: z.enum(['manager', 'rep']),
})), async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner or a manager can invite people.');
  if (m.role === 'manager' && req.body.role !== 'rep') return fail(res, 403, 'Only the owner can invite managers.');
  const email = req.body.email.toLowerCase();
  const { rows: [already] } = await query(
    `SELECT m.team_id FROM users u JOIN team_members m ON m.user_id = u.id WHERE lower(u.email) = $1`, [email]);
  if (already) return fail(res, 409, already.team_id === m.team_id ? 'That person is already on your team.' : 'That person is already on another GoMichi team.');
  const { rows: [{ n }] } = await query(
    `SELECT count(*)::int AS n FROM team_invites WHERE team_id=$1 AND created_at > now() - INTERVAL '1 day'`, [m.team_id]);
  if (n >= 50) return fail(res, 429, 'That is a lot of invitations for one day. Please try again tomorrow.');

  const token = crypto.randomBytes(24).toString('base64url');
  await query(`UPDATE team_invites SET revoked_at = now() WHERE team_id=$1 AND email=$2 AND accepted_at IS NULL AND revoked_at IS NULL`,
    [m.team_id, email]);
  await query(`INSERT INTO team_invites (team_id, email, role, token_hash, invited_by) VALUES ($1,$2,$3,$4,$5)`,
    [m.team_id, email, req.body.role, sha(token), req.user.id]);
  const link = `${appUrl(req)}/join#t=${token}`;
  const roleWord = req.body.role === 'manager' ? 'a manager' : 'a member';
  await sendMail({
    to: email,
    subject: `${req.user.name} invited you to ${m.name} on GoMichi`,
    text: `Hi,\n\n${req.user.name} has invited you to join ${m.name} on GoMichi as ${roleWord}.\n\n` +
      `GoMichi plans your day on the road, reminds you who to follow up with, and keeps your receipts and mileage. ` +
      `${m.name} pays for your account.\n\nAccept the invitation:\n${link}\n\n` +
      `Use this email address (${email}) to sign in or create your account. The link works for 14 days.\n\n` +
      `Good to know: the owner and managers of ${m.name} can see your work in GoMichi (routes, visits, calls, notes, follow-ups, expenses and mileage). ` +
      `Customers you add while on the team belong to ${m.name}.\n\nQuestions? Write to accounts@colmercorp.com.`,
  });
  res.status(201).json({ ok: true });
});

r.delete('/invites/:id', async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner or a manager can cancel invitations.');
  await query('UPDATE team_invites SET revoked_at = now() WHERE id=$1 AND team_id=$2 AND accepted_at IS NULL', [req.params.id, m.team_id]);
  res.status(204).end();
});

r.post('/join', validate(z.object({ token: z.string().min(20).max(100) })), async (req, res) => {
  if (await membership(req.user.id)) return fail(res, 409, 'You are already on a team. Leave it first, then open the invitation again.');
  const { rows: [i] } = await query(
    `SELECT * FROM team_invites WHERE token_hash=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()`,
    [sha(req.body.token)]);
  if (!i) return fail(res, 404, 'This invitation has expired or was already used. Ask for a new one.');
  if (i.email.toLowerCase() !== req.user.email.toLowerCase()) {
    return fail(res, 403, `This invitation is for ${i.email}. Sign out, then sign in or create an account with that email address.`);
  }
  await withTransaction(async (db) => {
    await db.query('INSERT INTO team_members (user_id, team_id, role) VALUES ($1,$2,$3)', [req.user.id, i.team_id, i.role]);
    await db.query('UPDATE team_invites SET accepted_at = now() WHERE id=$1', [i.id]);
  });
  await syncSeats(i.team_id);
  const soloEnded = await endSoloPlan(req.user.id);
  res.json({ ok: true, solo_ended: soloEnded });
});

/* ---------- People ---------- */
r.patch('/members/:id', validate(z.object({ role: z.enum(['owner', 'manager', 'rep']) })), async (req, res) => {
  const m = await membership(req.user.id);
  if (m?.role !== 'owner') return fail(res, 403, 'Only the owner can change roles.');
  const target = await membership(req.params.id);
  if (!target || target.team_id !== m.team_id) return fail(res, 404, 'That person is not on your team.');
  if (req.params.id === req.user.id && req.body.role !== 'owner') {
    const { rows: [{ n }] } = await query(`SELECT count(*)::int AS n FROM team_members WHERE team_id=$1 AND role='owner'`, [m.team_id]);
    if (n < 2) return fail(res, 400, 'Make someone else an owner first, so the team always has one.');
  }
  await query('UPDATE team_members SET role=$2 WHERE user_id=$1', [req.params.id, req.body.role]);
  res.json({ ok: true });
});

/* Remove someone (or leave). Customers they added while on the team move to
   the teammate chosen in transfer_to, with their contacts and follow-ups. */
r.delete('/members/:id', async (req, res) => {
  const m = await membership(req.user.id);
  const leaving = req.params.id === req.user.id;
  const target = await membership(req.params.id);
  if (!m || !target || target.team_id !== m.team_id) return fail(res, 404, 'That person is not on your team.');
  if (!leaving) {
    if (!leads(m)) return fail(res, 403, 'Only the owner or a manager can remove people.');
    if (m.role === 'manager' && target.role !== 'rep') return fail(res, 403, 'Only the owner can remove a manager or owner.');
  }
  if (target.role === 'owner') {
    const { rows: [{ n }] } = await query(`SELECT count(*)::int AS n FROM team_members WHERE team_id=$1 AND role='owner'`, [m.team_id]);
    if (n < 2) return fail(res, 400, 'The team needs an owner. Make someone else an owner first.');
  }
  const to = String(req.query.transfer_to || '');
  const heir = to && await membership(to);
  if (!heir || heir.team_id !== m.team_id || to === req.params.id) {
    return fail(res, 400, 'Choose a teammate to take over their customers.');
  }
  const moved = await withTransaction(async (db) => {
    const { rows } = await db.query(
      'SELECT id FROM companies WHERE owner_id=$1 AND created_at >= $2 ORDER BY created_at', [req.params.id, target.joined_at]);
    const ids = rows.map(x => x.id);
    if (ids.length) {
      // Codes are unique per owner: give each moved customer the next free code.
      const { rows: [{ n }] } = await db.query(
        `SELECT COALESCE(MAX(substring(company_code from '\\d+$')::int), 1000) AS n FROM companies WHERE owner_id=$1`, [to]);
      let next = n;
      for (const id of ids) {
        next += 1;
        await db.query('UPDATE companies SET owner_id=$2, company_code=$3 WHERE id=$1',
          [id, to, `C-${String(next).padStart(6, '0')}`]);
      }
      await db.query('UPDATE clients SET owner_id=$2 WHERE owner_id=$1 AND company_id = ANY($3)', [req.params.id, to, ids]);
      await db.query('UPDATE follow_ups SET owner_id=$2 WHERE owner_id=$1 AND company_id = ANY($3)', [req.params.id, to, ids]);
    }
    await db.query('DELETE FROM team_members WHERE user_id=$1', [req.params.id]);
    return ids.length;
  });
  await syncSeats(m.team_id);
  res.json({ ok: true, customers_moved: moved });
});

/* ---------- Dashboard ---------- */
const period = z.object({ from: isDate, to: isDate, today: isDate.optional() });

r.get('/overview', async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner and managers see the team dashboard.');
  const p = period.safeParse(req.query);
  if (!p.success) return fail(res, 400, 'Pick a date range.');
  const { from, to } = p.data, today = p.data.today || to;
  const { rows } = await query(`
    WITH mem AS (
      SELECT u.id, u.full_name, u.email, m.role FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1
    )
    SELECT mem.*,
      (SELECT count(*) FROM interactions i WHERE i.user_id = mem.id AND i.kind='visit' AND i.occurred_at::date BETWEEN $2 AND $3)::int AS visits,
      (SELECT count(*) FROM interactions i WHERE i.user_id = mem.id AND i.kind='call'  AND i.occurred_at::date BETWEEN $2 AND $3)::int AS calls,
      (SELECT count(*) FROM interactions i WHERE i.user_id = mem.id AND i.kind='email' AND i.occurred_at::date BETWEEN $2 AND $3)::int AS emails,
      (SELECT count(*) FROM interactions i WHERE i.user_id = mem.id AND i.kind='note'  AND i.occurred_at::date BETWEEN $2 AND $3)::int AS notes,
      (SELECT max(i.occurred_at) FROM interactions i WHERE i.user_id = mem.id) AS last_activity,
      (SELECT count(*) FROM follow_ups f WHERE f.owner_id = mem.id AND f.done_at::date BETWEEN $2 AND $3)::int AS followups_done,
      (SELECT count(*) FROM follow_ups f WHERE f.owner_id = mem.id AND f.done_at IS NULL AND f.due_on < $4)::int AS followups_overdue,
      (SELECT count(*) FROM trip_stops s JOIN road_trips t ON t.id = s.trip_id
        WHERE t.owner_id = mem.id AND s.kind='customer' AND NOT s.cancelled AND (t.start_date + (s.day_number - 1)) BETWEEN $2 AND $3)::int AS stops_planned,
      (SELECT count(*) FROM trip_stops s JOIN road_trips t ON t.id = s.trip_id
        WHERE t.owner_id = mem.id AND s.kind='customer' AND s.visited AND (t.start_date + (s.day_number - 1)) BETWEEN $2 AND $3)::int AS stops_visited,
      (SELECT COALESCE(sum(GREATEST(ml.end_km - ml.start_km - ml.personal_km, 0)), 0) FROM mileage_logs ml
        WHERE ml.owner_id = mem.id AND ml.end_km IS NOT NULL AND ml.log_date BETWEEN $2 AND $3)::int AS business_km,
      (SELECT COALESCE(sum(ml.personal_km), 0) FROM mileage_logs ml WHERE ml.owner_id = mem.id AND ml.log_date BETWEEN $2 AND $3)::int AS personal_km,
      (SELECT COALESCE(sum(e.total), 0) FROM expenses e WHERE e.owner_id = mem.id AND e.spent_on BETWEEN $2 AND $3)::float AS expenses_total,
      (SELECT count(*) FROM companies c WHERE c.owner_id = mem.id)::int AS customers
    FROM mem ORDER BY CASE mem.role WHEN 'rep' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, mem.full_name`,
  [m.team_id, from, to, today]);
  const { rows: [pend] } = await query(`
    SELECT (SELECT count(*) FROM expenses e JOIN team_members tm ON tm.user_id = e.owner_id
             WHERE tm.team_id=$1 AND e.submitted_at IS NOT NULL AND e.approved_at IS NULL AND e.paid_at IS NULL)::int AS expenses,
           (SELECT count(*) FROM mileage_logs ml JOIN team_members tm ON tm.user_id = ml.owner_id
             WHERE tm.team_id=$1 AND ml.submitted_at IS NOT NULL AND ml.approved_at IS NULL AND ml.paid_at IS NULL)::int AS mileage`,
  [m.team_id]);
  res.json({ from, to, people: rows, approvals_waiting: pend.expenses + pend.mileage });
});

/* Customers nobody has covered: never contacted, or past their visit date.
   Each with whoever on the team has it. */
r.get('/uncovered', async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner and managers see the team dashboard.');
  const today = isDate.safeParse(req.query.today);
  if (!today.success) return fail(res, 400, 'Pick a date.');
  const { rows } = await query(`
    WITH un AS (
      SELECT c.id, c.name, c.city, u.full_name AS rep, to_char(cu.last_contact_at, 'YYYY-MM-DD') AS last_contact,
             to_char(cu.next_touch_due, 'YYYY-MM-DD') AS due_on,
             CASE WHEN cu.last_contact_at IS NULL THEN 'never' ELSE 'overdue' END AS why
        FROM team_members tm
        JOIN users u ON u.id = tm.user_id
        JOIN companies c ON c.owner_id = tm.user_id
        LEFT JOIN customers cu ON cu.company_id = c.id
       WHERE tm.team_id = $1 AND (cu.last_contact_at IS NULL OR cu.next_touch_due <= $2::date)
    )
    SELECT un.*, (count(*) FILTER (WHERE why='never') OVER ())::int AS never_total,
                 (count(*) FILTER (WHERE why='overdue') OVER ())::int AS overdue_total
      FROM un ORDER BY (why = 'never'), due_on, name LIMIT 200`, [m.team_id, today.data]);
  res.json({ customers: rows, overdue: rows[0]?.overdue_total || 0, never: rows[0]?.never_total || 0 });
});

/* One person's activity: their calls, visits and notes, their route stops,
   and their kilometres, for the dates picked. */
r.get('/members/:id/activity', async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner and managers see a teammate\u2019s activity.');
  const target = await membership(req.params.id);
  if (!target || target.team_id !== m.team_id) return fail(res, 404, 'That person is not on your team.');
  const p = period.safeParse(req.query);
  if (!p.success) return fail(res, 400, 'Pick a date range.');
  const { from, to } = p.data;
  const id = req.params.id;
  const [touches, stops, follow, km] = await Promise.all([
    query(`SELECT i.id, i.kind, i.occurred_at, i.summary, i.outcome, c.name AS company, c.city
             FROM interactions i JOIN companies c ON c.id = i.company_id
            WHERE i.user_id=$1 AND i.occurred_at::date BETWEEN $2 AND $3 ORDER BY i.occurred_at DESC LIMIT 500`, [id, from, to]),
    query(`SELECT s.id, (t.start_date + (s.day_number - 1)) AS day, s.planned_arrival, s.visited, s.cancelled, t.name AS trip,
                  c.name AS company, c.city
             FROM trip_stops s JOIN road_trips t ON t.id = s.trip_id JOIN companies c ON c.id = s.company_id
            WHERE t.owner_id=$1 AND s.kind='customer' AND (t.start_date + (s.day_number - 1)) BETWEEN $2 AND $3
            ORDER BY day, s.planned_arrival NULLS LAST, s.sequence LIMIT 500`, [id, from, to]),
    query(`SELECT id, due_on, done_at, note, company_name, client_name FROM follow_ups
            WHERE owner_id=$1 AND ((done_at::date BETWEEN $2 AND $3) OR (done_at IS NULL AND due_on <= $3))
            ORDER BY done_at IS NULL DESC, due_on LIMIT 300`, [id, from, to]),
    query(`SELECT ml.log_date, v.name AS vehicle, ml.start_km, ml.end_km, ml.personal_km,
                  GREATEST(ml.end_km - ml.start_km - ml.personal_km, 0) AS business_km, ml.destinations, ml.purpose
             FROM mileage_logs ml JOIN vehicles v ON v.id = ml.vehicle_id
            WHERE ml.owner_id=$1 AND ml.log_date BETWEEN $2 AND $3 ORDER BY ml.log_date DESC`, [id, from, to]),
  ]);
  // Personal kilometres stay a total: no per-day personal figure.
  const personal = km.rows.reduce((a, x) => a + (x.personal_km || 0), 0);
  res.json({
    touches: touches.rows, stops: stops.rows, follow_ups: follow.rows,
    mileage: km.rows.map(({ personal_km, start_km, end_km, ...x }) => x), personal_km_total: personal,
  });
});

/* ---------- Approvals ---------- */
r.get('/approvals', async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner and managers approve expenses and mileage.');
  const [ex, mi] = await Promise.all([
    query(`SELECT e.id, e.spent_on, e.category, e.vendor, e.purpose, e.attendees, e.cost::float, e.tip::float, e.tax::float,
                  e.total::float, e.currency, e.submitted_at, e.receipt IS NOT NULL AS has_receipt, u.full_name AS who
             FROM expenses e JOIN team_members tm ON tm.user_id = e.owner_id JOIN users u ON u.id = e.owner_id
            WHERE tm.team_id=$1 AND e.submitted_at IS NOT NULL AND e.approved_at IS NULL AND e.paid_at IS NULL
            ORDER BY e.spent_on`, [m.team_id]),
    query(`SELECT ml.id, ml.log_date, v.name AS vehicle, GREATEST(ml.end_km - ml.start_km - ml.personal_km, 0) AS business_km,
                  ml.destinations, ml.purpose, ml.submitted_at, u.full_name AS who
             FROM mileage_logs ml JOIN team_members tm ON tm.user_id = ml.owner_id JOIN users u ON u.id = ml.owner_id
             JOIN vehicles v ON v.id = ml.vehicle_id
            WHERE tm.team_id=$1 AND ml.submitted_at IS NOT NULL AND ml.approved_at IS NULL AND ml.paid_at IS NULL
            ORDER BY ml.log_date`, [m.team_id]),
  ]);
  res.json({ expenses: ex.rows, mileage: mi.rows });
});

r.post('/approvals/:kind/:id', async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner and managers approve expenses and mileage.');
  const table = { expense: 'expenses', mileage: 'mileage_logs' }[req.params.kind];
  if (!table) return fail(res, 404, 'Not found');
  const { rowCount } = await query(
    `UPDATE ${table} x SET approved_at = now(), approved_by = $3
       FROM team_members tm WHERE x.id = $1 AND tm.user_id = x.owner_id AND tm.team_id = $2
        AND x.submitted_at IS NOT NULL AND x.approved_at IS NULL`, [req.params.id, m.team_id, req.user.id]);
  if (!rowCount) return fail(res, 404, 'That item is no longer waiting for approval.');
  res.json({ ok: true });
});

/* A manager can view a team member's receipt photo while approving. */
r.get('/approvals/expense/:id/receipt', async (req, res) => {
  const m = await membership(req.user.id);
  if (!leads(m)) return fail(res, 403, 'Only the owner and managers see receipts.');
  const { rows: [e] } = await query(
    `SELECT e.receipt, e.receipt_type FROM expenses e JOIN team_members tm ON tm.user_id = e.owner_id
      WHERE e.id=$1 AND tm.team_id=$2`, [req.params.id, m.team_id]);
  if (!e?.receipt) return fail(res, 404, 'No receipt photo.');
  res.set('Content-Type', e.receipt_type || 'image/jpeg').set('Cache-Control', 'private, no-store').send(e.receipt);
});

/* ---------- Team billing ---------- */
async function teamCustomer(m, user) {
  if (m.stripe_customer_id) return m.stripe_customer_id;
  const c = await stripe('POST', 'customers', { email: user.email, name: m.name, metadata: { team_id: m.team_id } });
  await query('UPDATE teams SET stripe_customer_id=$2 WHERE id=$1', [m.team_id, c.id]);
  return c.id;
}

r.post('/billing/checkout', validate(z.object({ currency: z.enum(['cad', 'usd']).optional() })), async (req, res) => {
  const m = await membership(req.user.id);
  if (m?.role !== 'owner') return fail(res, 403, 'Only the owner pays for the team.');
  if (!teamReady()) return fail(res, 503, 'Team subscriptions are not open yet.');
  /* A beta team's thank-you: the first 3 months free, once the owner has
     filled in the feedback survey (gomichi.app/beta/feedback). */
  let thanks = null;
  if (m.beta_ends_at) {
    const { rows: [f] } = await query('SELECT consent FROM beta_feedback WHERE user_id=$1', [req.user.id]);
    if (!f?.consent) return res.status(409).json({ error: 'Please fill in the feedback survey first.', code: 'feedback_required' });
    thanks = freeMonthsEnd();
  }
  const currency = CURRENCIES.includes(req.body?.currency) ? req.body.currency : m.currency;
  await query('UPDATE teams SET currency=$2 WHERE id=$1', [m.team_id, currency]);
  const seats = Math.max(MIN_SEATS, await memberCount(m.team_id));
  const s = await stripe('POST', 'checkout/sessions', {
    mode: 'subscription',
    customer: await teamCustomer(m, req.user),
    currency,
    client_reference_id: `team:${m.team_id}`,
    line_items: [{ price: process.env.STRIPE_TEAM_PRICE_ID, quantity: seats }],
    subscription_data: { metadata: { team_id: m.team_id, ...(thanks ? { offer: 'beta_thank_you' } : {}) }, ...(thanks ? { trial_end: thanks } : {}) },
    ...(thanks ? { payment_method_collection: 'always' } : { allow_promotion_codes: true }),
    ...(autoTax() ? {
      automatic_tax: { enabled: true },
      customer_update: { address: 'auto', name: 'auto' },
      tax_id_collection: { enabled: true },
    } : {}),
    custom_text: {
      submit: { message: (thanks ? `Thank you for testing GoMichi! Your team's first ${FREE_MONTHS} months are free. Then ` : '')
        + `GoMichi Team renews every month for each person on your team (${MIN_SEATS} minimum). Adding or removing people adjusts the next bill. Cancel any time; paid months are not refunded. See gomichi.app/legal/terms.` },
    },
    success_url: `${hereUrl(req)}/team?paid=1`,
    cancel_url: `${hereUrl(req)}/team`,
  });
  res.json({ url: s.url });
});

r.post('/billing/portal', async (req, res) => {
  const m = await membership(req.user.id);
  if (m?.role !== 'owner') return fail(res, 403, 'Only the owner manages the team\u2019s billing.');
  if (!m.stripe_customer_id || !stripeReady()) return fail(res, 400, 'There is no team subscription yet.');
  const s = await stripe('POST', 'billing_portal/sessions', { customer: m.stripe_customer_id, return_url: `${hereUrl(req)}/team` });
  res.json({ url: s.url });
});

export default r;
