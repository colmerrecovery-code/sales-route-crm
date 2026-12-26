/* The beta program (Troy, Dec 21 2026). See database/migrations/019_beta.sql.
 *
 *  BETA_SOLO_LIMIT  how many Solo testers before the free beta closes (20)
 *  BETA_DAYS        length of each free test (30)
 *  BETA_EMAIL       where Troy gets beta news (troy@colmercorp.com)
 *  TEAM_APPROVAL    "off" lets anyone create a team without asking (after the beta)
 */
import { query, withTransaction } from '../config/db.js';
import { sendMail } from './mail.js';

export const LIMIT = () => Number(process.env.BETA_SOLO_LIMIT || 20);
export const DAYS = () => Number(process.env.BETA_DAYS || 30);
export const FREE_MONTHS = 3;
/* Christmas Special: nobody's 30 days start before Monday, January 4, 2027.
   They can use GoMichi as soon as they sign up. */
export const START = () => new Date(process.env.BETA_START || '2027-01-04T00:00:00-05:00');
export const troyEmail = () => process.env.BETA_EMAIL || 'troy@colmercorp.com';
export const teamApproval = () => process.env.TEAM_APPROVAL !== 'off';
const appUrl = () => process.env.APP_URL || 'https://gomichi.app';
const PAYING = ['active', 'trialing', 'past_due'];

/* Whether the free beta has closed. Kept in memory so billing checks stay
   instant; refreshed from the database every minute and right after it changes. */
let closedAt = null;
export const betaClosed = () => !!closedAt;
export async function loadBetaState() {
  try {
    const { rows } = await query(`SELECT value FROM app_settings WHERE key='beta_closed_at'`);
    closedAt = rows[0]?.value || null;
  } catch { /* table not there yet (first deploy, before migrations) */ }
}

export async function betaCounts() {
  const { rows: [r] } = await query(`SELECT count(*)::int AS n FROM users WHERE beta_tester AND NOT beta_uncounted`);
  return { testers: r.n, limit: LIMIT(), open: !betaClosed(), spots_left: Math.max(0, LIMIT() - r.n) };
}

/* Called for every new account. While the beta is open, the account becomes a
   tester; the one that fills the last spot closes the beta. People joining a
   team from an invitation are not counted: their team covers them. */
export async function enrollNewUser(userId, { viaInvite = false } = {}) {
  if (viaInvite || betaClosed()) return { tester: false };
  let closedNow = false, tester = false, n = 0;
  await withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(4207)');             // one sign-up at a time here
    const { rows: [s] } = await db.query(`SELECT value FROM app_settings WHERE key='beta_closed_at'`);
    if (s?.value) return;
    ({ rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM users WHERE beta_tester AND NOT beta_uncounted`));
    if (n < LIMIT()) {
      await db.query(
      `UPDATE users SET beta_tester=true, beta_started_at=GREATEST(now(), $3::timestamptz),
              beta_ends_at=GREATEST(now(), $3::timestamptz) + make_interval(days => $2) WHERE id=$1`,
        [userId, DAYS(), START()]);
      tester = true; n += 1;
    }
    if (n >= LIMIT()) {                                                // full (or already over): close it
      await db.query(`INSERT INTO app_settings (key, value) VALUES ('beta_closed_at', now()::text)
                      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`);
      closedNow = true;
    }
  });
  if (closedNow) {
    await loadBetaState();
    sendMail({
      to: troyEmail(),
      subject: `GoMichi beta is full: ${LIMIT()} testers`,
      text: `Good news, Troy: tester number ${LIMIT()} just signed up, so the free beta is now closed.\n\n`
        + `From now on, anyone new who signs up on gomichi.app needs a paid plan ($29.99 a month).\n`
        + `Each tester keeps their own 30-day test. When it ends, GoMichi emails them to fill in the feedback survey and subscribe, with their first ${FREE_MONTHS} months free.\n\n`
        + `See all your testers and their feedback: ${appUrl()}/admin/beta`,
    }).catch(() => {});
  }
  return { tester, number: tester ? n : null };
}

/* "First 3 months free": the trial ends 3 calendar months from today. */
export function freeMonthsEnd(from = new Date()) {
  const d = new Date(from);
  d.setMonth(d.getMonth() + FREE_MONTHS);
  return Math.floor(d.getTime() / 1000);
}

/* ---------- emails at the end of the test ---------- */
function soloEmail(name, kind, endsAt) {
  const first = (name || '').split(' ')[0] || 'there';
  const date = new Date(endsAt).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
  const steps = `Two quick steps keep GoMichi going:\n\n`
    + `1. Tell me how it went: ${appUrl()}/beta/feedback (about 3 minutes).\n`
    + `2. Subscribe, and your first ${FREE_MONTHS} months are free as my thank you. After that it's $29.99 a month plus tax, and you can cancel any time.\n\n`
    + `One more favour: if GoMichi helped you, tell a co-worker or friend who works on the road about it.\n\n`
    + `Thank you for testing GoMichi. It means a lot.\n\nTroy Colmer\nGoMichi\n${appUrl()}`;
  if (kind === 'reminder') {
    const days = Math.max(1, Math.ceil((new Date(endsAt) - Date.now()) / 86400000));
    return { subject: `Your GoMichi test ends in ${days} ${days === 1 ? 'day' : 'days'}`,
      text: `Hi ${first},\n\nYour free 30-day GoMichi test ends on ${date}.\n\n${steps}` };
  }
  return { subject: 'Your GoMichi test is over: thank you!',
    text: `Hi ${first},\n\nYour free 30-day GoMichi test ended on ${date}. Thank you for being one of my first testers.\n\n${steps}` };
}

/* Runs every hour: the 5-days-left reminder, then the test-is-over email.
   Anyone already paying is skipped. */
export async function runBetaJobs() {
  const sendAll = async (kind) => {
    const col = kind === 'reminder' ? 'beta_reminder_emailed_at' : 'beta_end_emailed_at';
    // Reminder: ends within 5 days but not yet over (someone already past the end gets only the thank-you email).
    const when = kind === 'reminder' ? `now() + interval '5 days' AND {e} > now()` : 'now()';
    const { rows } = await query(
      `SELECT u.id, u.email, u.full_name, u.beta_ends_at FROM users u
        WHERE u.beta_tester AND u.beta_ends_at <= ${when.replace('{e}', 'u.beta_ends_at')} AND u.${col} IS NULL
          AND coalesce(u.subscription_status, '') NOT IN ('active', 'trialing', 'past_due')
          AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.user_id = u.id)`);
    for (const u of rows) {
      const m = soloEmail(u.full_name, kind, u.beta_ends_at);
      await sendMail({ to: u.email, ...m }).catch(() => {});
      await query(`UPDATE users SET ${col}=now() WHERE id=$1`, [u.id]);
    }
    const { rows: teams } = await query(
      `SELECT t.id, t.name, t.beta_ends_at, u.email, u.full_name FROM teams t
         JOIN team_members m ON m.team_id = t.id AND m.role = 'owner' JOIN users u ON u.id = m.user_id
        WHERE t.beta_ends_at <= ${when.replace('{e}', 't.beta_ends_at')} AND t.${col} IS NULL AND NOT t.comped
          AND coalesce(t.subscription_status, '') NOT IN ('active', 'trialing', 'past_due')`);
    for (const t of teams) {
      const m = soloEmail(t.full_name, kind, t.beta_ends_at);
      await sendMail({ to: t.email, subject: m.subject.replace('Your GoMichi test', `${t.name}'s GoMichi test`),
        text: m.text.replace('Subscribe, and', 'Start your team\u2019s plan on the Team page, and').replace('$29.99 a month', '$49.99 a person a month (3 minimum)') }).catch(() => {});
      await query(`UPDATE teams SET ${col}=now() WHERE id=$1`, [t.id]);
    }
  };
  try { await sendAll('reminder'); await sendAll('end'); }
  catch (e) { console.error('[beta] job failed:', e.message); }
}

export function startBetaJobs() {
  loadBetaState();
  setInterval(loadBetaState, 60 * 1000).unref?.();
  setTimeout(runBetaJobs, 30 * 1000).unref?.();
  setInterval(runBetaJobs, 60 * 60 * 1000).unref?.();
}

/* Is this person's (or their team's) free test still running? */
export const betaActive = (u) => (u?.beta_ends_at && new Date(u.beta_ends_at) > new Date())
  || (u?.team_beta_ends_at && new Date(u.team_beta_ends_at) > new Date());
export { PAYING };

/* Troy hears about every new account and every new subscription right away. */
const money = (cents, cur) => `${(cur || 'cad') === 'usd' ? 'US$' : '$'}${(Number(cents || 0) / 100).toFixed(2)} ${(cur || 'cad').toUpperCase()}`;

export async function notifySignup(user, { tester, number, viaInvite } = {}) {
  const status = viaInvite ? 'Joined through a team invitation.'
    : tester ? `Free beta tester number ${number} of ${LIMIT()}. Their 30-day test ends ${new Date(Math.max(Date.now(), START().getTime()) + DAYS() * 86400000).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', timeZone: 'America/Toronto' })}.`
    : 'The free beta is full, so they need a paid plan to use GoMichi.';
  await sendMail({
    to: troyEmail(),
    subject: `New GoMichi sign-up: ${user.full_name}`,
    text: `${user.full_name} (${user.email}) just created a GoMichi account.\n\n${status}\n\nSee all your testers: ${appUrl()}/admin/beta`,
  }).catch((e) => console.error('[notify] sign-up email failed:', e.message));
}

export async function notifySubscribed(session) {
  try {
    const ref = String(session.client_reference_id || '');
    let who;
    if (ref.startsWith('team:')) {
      const { rows: [t] } = await query('SELECT name FROM teams WHERE id=$1', [ref.slice(5)]);
      who = `The team ${t?.name || ''}`.trim();
    } else {
      const { rows: [u] } = await query('SELECT full_name, email FROM users WHERE id=$1', [ref]);
      who = u ? `${u.full_name} (${u.email})` : (session.customer_details?.email || 'Someone');
    }
    const free = session.metadata?.offer === 'beta_thank_you' || session.amount_total === 0;
    await sendMail({
      to: troyEmail(),
      subject: `New GoMichi subscription: ${who}`,
      text: `${who} just started a GoMichi subscription.\n\n`
        + (free ? `Beta thank-you: their first ${FREE_MONTHS} months are free, then it renews monthly.\n`
                : `Paid today: ${money(session.amount_total, session.currency)} (tax included).\n`)
        + `\nDetails are in your Stripe dashboard under Customers.`,
    });
  } catch (e) { console.error('[notify] subscription email failed:', e.message); }
}
