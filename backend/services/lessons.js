/* The first week of a free test: one short email each weekday, each with one
 * thing to try and a three-question check-in. Only to testers who ticked the
 * box at sign-up, and only once MAIL_ADDRESS (the business mailing address
 * Canada's anti-spam law requires in these emails) is set in Render.
 */
import { query } from '../config/db.js';
import { sendMail } from './mail.js';

export const TIPS_CONSENT = 'Email me GoMichi tips and short check-ins during my free test. I can unsubscribe any time.';

export const LESSONS = [
  { title: 'Put your first customers in', minutes: 10, steps: [
    'Add GoMichi to your phone: on the Today page, tap "Show me how".',
    'Tap Customers, then the round + button.',
    'Add 5 customers you plan to see soon, with their full street address.'] },
  { title: 'Plan your first day on the road', minutes: 5, steps: [
    'On Today, tap "Plan a road trip".',
    'Name it, pick the day and your hours, then tap "Create trip".',
    'Tap "Add stops", choose your customers, then tap "Build route".'] },
  { title: 'Log a visit and never forget the follow-up', minutes: 2, steps: [
    'On Today, find "Log a call or visit" and pick a customer.',
    'Tap Visit, Call or Email, and add a one-line note.',
    'Under "Follow up?", pick a date. GoMichi will remind you.'] },
  { title: 'Snap a receipt', minutes: 2, steps: [
    'Tap Expenses, then "Snap a receipt".',
    'Take a photo of any receipt in your wallet or car.',
    'Check what GoMichi read, fix anything wrong, and save.'] },
  { title: 'Start your mileage log', minutes: 3, steps: [
    'Tap Expenses, then Mileage at the top. Add your vehicle once.',
    'Tap "Log today\u2019s kilometres" and snap your odometer.',
    'At the end of the day, open it again and add the end reading.'] },
];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const appUrl = () => (process.env.APP_URL || 'https://gomichi.app').replace(/\/+$/, '');

export function lessonEmail(n, user, address) {
  const l = LESSONS[n - 1];
  const first = (user.full_name || '').trim().split(/\s+/)[0] || 'there';
  const answer = `${appUrl()}/api/lessons/answer?t=${user.tips_token}&n=${n}`;
  const stop = `${appUrl()}/api/lessons/unsubscribe?t=${user.tips_token}`;
  const subject = `Day ${n} of ${LESSONS.length}: ${l.title}`;
  const footer = `GoMichi, a business of Colmer Corporation Inc., ${address}. accounts@colmercorp.com`;
  const text = `Hi ${first},\n\nToday's one thing (about ${l.minutes} minutes): ${l.title}.\n\n`
    + l.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
    + `\n\nThen tell me how it went (3 quick questions):\n${answer}\n\nTroy\n\n--\n${footer}\nUnsubscribe: ${stop}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;font-size:18px;line-height:1.5;color:#0f1f2e">
  <div style="background:#05223F;padding:18px 24px;font-size:26px;font-weight:bold;color:#fff">Go<span style="color:#22C7CB">Michi</span></div>
  <div style="padding:20px 24px"><p>Hi ${esc(first)},</p><p>Today&rsquo;s one thing (about ${l.minutes} minutes): <b>${esc(l.title)}</b>.</p>
  <ol>${l.steps.map((s) => `<li style="margin-bottom:10px">${esc(s)}</li>`).join('')}</ol>
  <p><a href="${esc(answer)}" style="display:block;text-align:center;background:#FF7A1A;color:#fff;font-weight:bold;font-size:20px;text-decoration:none;padding:16px;border-radius:10px">Tell me how it went</a></p>
  <p>Troy</p><p style="font-size:13px;color:#5b6b7d">${esc(footer)}<br><a href="${esc(stop)}">Unsubscribe</a></p></div></div>`;
  return { subject, text, html };
}

/* Today's date, weekday and hour in Toronto. */
function toronto(now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', year: 'numeric',
    month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, weekend: p.weekday === 'Sat' || p.weekday === 'Sun', hour: Number(p.hour) };
}

/* Runs every 15 minutes: weekday mornings from 7, one lesson per person a day. */
export async function runLessonJobs(now = new Date()) {
  const t = toronto(now);
  if (t.weekend || t.hour < 7 || t.hour >= 18) return 0;
  const address = process.env.MAIL_ADDRESS;
  if (!address) { console.log('[lessons] MAIL_ADDRESS not set; no lessons sent.'); return 0; }
  // Claim first, then send, so a restart can never send the same lesson twice.
  const { rows } = await query(
    `UPDATE users SET lessons_sent = lessons_sent + 1, lesson_sent_on = $1
      WHERE beta_tester AND tips_ok AND tips_stopped_at IS NULL AND lessons_sent < $2
        AND beta_started_at <= $3 AND beta_ends_at > $3
        AND (lesson_sent_on IS NULL OR lesson_sent_on < $1)
      RETURNING email, full_name, tips_token, lessons_sent`, [t.date, LESSONS.length, now]);
  for (const u of rows) await sendMail({ to: u.email, ...lessonEmail(u.lessons_sent, u, address) });
  return rows.length;
}

export function startLessonJobs() {
  const run = () => runLessonJobs().catch((e) => console.error('[lessons] job failed:', e.message));
  setTimeout(run, 45 * 1000).unref?.();
  setInterval(run, 15 * 60 * 1000).unref?.();
}
