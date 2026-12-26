/* The first week of a free test: one short email each weekday, each with one
 * thing to try and a three-question check-in. Only to testers who ticked the
 * box at sign-up, and only once MAIL_ADDRESS (the business mailing address
 * Canada's anti-spam law requires in these emails) is set in Render.
 */
import { query } from '../config/db.js';
import { sendMail } from './mail.js';
import { aiReady, coachNote } from './ai.js';

export const TIPS_CONSENT = 'I agree that GoMichi may email me each weekday during my free test: coaching based on how I am using the app, and a short check-in on how it is going. I can unsubscribe any time.';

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

/* Troy, Dec 25 2026: remind testers of the referral reward in the daily email.
   The free month is given by hand, so they tell us who they sent. */
export const REFERRAL = 'Know a colleague or a small business who could use GoMichi? If they sign up for a paid subscription, you get another free month. Just reply to this email with their name.';

/* ---------- after the first week: one next step, picked from their own use ---------- */
export async function coachStats(userId, today) {
  const { rows: [s] } = await query(
    `SELECT u.home_location IS NOT NULL AS home,
       (SELECT count(*)::int FROM companies c WHERE c.owner_id = u.id) AS customers,
       (SELECT count(*)::int FROM road_trips t WHERE t.owner_id = u.id) AS routes,
       (SELECT count(*)::int FROM road_trips t WHERE t.owner_id = u.id AND COALESCE(t.end_date, t.start_date) >= $2::date) AS upcoming,
       (SELECT count(*)::int FROM interactions i WHERE i.user_id = u.id AND i.occurred_at > now() - interval '7 days') AS touches,
       (SELECT count(*)::int FROM follow_ups f WHERE f.owner_id = u.id AND f.done_at IS NULL AND f.due_on <= $2::date) AS due,
       (SELECT count(*)::int FROM follow_ups f WHERE f.owner_id = u.id AND f.done_at IS NULL) AS scheduled,
       (SELECT count(*)::int FROM expenses e WHERE e.owner_id = u.id) AS receipts,
       (SELECT count(*)::int FROM mileage_logs m WHERE m.owner_id = u.id) AS mileage
     FROM users u WHERE u.id = $1`, [userId, today]);
  return s;
}

export function nextStep(s) {
  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (!s.customers) return { title: 'Load your customer list', path: '/contacts?import=1', how: 'Tap "Import my list" and choose your file from Excel, Outlook, Google or your phone.' };
  if (!s.home) return { title: 'Set your home base', path: '/', how: 'On Today, type your start address in the Get set up list, so driving times are right.' };
  if (!s.routes) return { title: 'Plan your first route', path: '/trips', how: 'Pick the day, choose your customers and tap "Build route".' };
  if (s.due) return { title: `Clear your ${many(s.due, 'follow-up')} due`, path: '/', how: 'They are waiting on the Today page. Call, write or move each one to a new date.' };
  if (!s.touches) return { title: 'Log one visit or call', path: '/', how: 'On Today, find "Log a call or visit", pick the customer and add one line.' };
  if (!s.upcoming) return { title: 'Plan your next day on the road', path: '/trips', how: 'Choose who you want to see and let GoMichi put them in order.' };
  if (!s.scheduled) return { title: 'Set your next follow-up', path: '/customers', how: 'Open a customer you saw this week and pick a date to get back to them.' };
  if (!s.receipts) return { title: 'Snap a receipt', path: '/expenses', how: 'Tap "Snap a receipt" and check what GoMichi read.' };
  if (!s.mileage) return { title: 'Start your mileage log', path: '/mileage', how: 'Add your vehicle once, then snap your odometer.' };
  return { title: 'Check your day and log as you go', path: '/', how: 'Open Today, follow your route and log each visit while it is fresh.' };
}

export async function coachEmail(n, user, address, today) {
  const s = await coachStats(user.id, today);
  const step = nextStep(s);
  const counts = { customers: s.customers, 'visits and calls logged in the last 7 days': s.touches, 'follow-ups due': s.due, 'routes planned': s.routes };
  let note = '';
  if (aiReady()) note = await coachNote({ counts, step: step.title }).catch((e) => { console.error('[coach] note failed:', e.message); return ''; });
  if (!note) note = 'A few minutes in GoMichi each day is what shows you whether it really saves you time and wins you more visits.';
  const progress = `So far: ${s.customers} customers, ${s.routes} routes planned, ${s.touches} visits and calls logged in the last 7 days.`;
  const first = (user.full_name || '').trim().split(/\s+/)[0] || 'there';
  const open = `${appUrl()}${step.path}`;
  const answer = `${appUrl()}/api/lessons/answer?t=${user.tips_token}&n=${n}`;
  const stop = `${appUrl()}/api/lessons/unsubscribe?t=${user.tips_token}`;
  const footer = `GoMichi, a business of Colmer Corporation Inc., ${address}. accounts@colmercorp.com`;
  const subject = `Your one thing today: ${step.title}`;
  const text = `Hi ${first},\n\n${note}\n\nToday's one thing: ${step.title}.\n${step.how}\n${open}\n\n${progress}\n\n`
    + `How is it going? Tell us (3 quick questions):\n${answer}\n\nYour GoMichi assistant (automated), for Troy\n\nP.S. ${REFERRAL}\n\n--\n${footer}\nUnsubscribe: ${stop}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;font-size:18px;line-height:1.5;color:#0f1f2e">
  <div style="background:#05223F;padding:18px 24px;font-size:26px;font-weight:bold;color:#fff">Go<span style="color:#22C7CB">Michi</span></div>
  <div style="padding:20px 24px"><p>Hi ${esc(first)},</p><p>${esc(note)}</p>
  <p>Today&rsquo;s one thing: <b>${esc(step.title)}</b>.<br>${esc(step.how)}</p>
  <p><a href="${esc(open)}" style="display:block;text-align:center;background:#FF7A1A;color:#fff;font-weight:bold;font-size:20px;text-decoration:none;padding:16px;border-radius:10px">Open GoMichi</a></p>
  <p style="font-size:15px;color:#5b6b7d">${esc(progress)}</p>
  <p><a href="${esc(answer)}">Tell us how it&rsquo;s going</a></p>
  <p>Your GoMichi assistant (automated), for Troy</p>
  <p style="font-size:16px;background:#eef8f8;padding:12px;border-radius:10px">${esc(REFERRAL)}</p><p style="font-size:13px;color:#5b6b7d">${esc(footer)}<br><a href="${esc(stop)}">Unsubscribe</a></p></div></div>`;
  return { subject, text, html };
}

/* Today's date, weekday and hour in Toronto. */
function toronto(now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', year: 'numeric',
    month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, weekend: p.weekday === 'Sat' || p.weekday === 'Sun', hour: Number(p.hour) };
}

/* Runs every 15 minutes: weekday mornings from 7, one email per tester a day:
   the five lessons first, then coaching until the test ends. */
export async function runLessonJobs(now = new Date()) {
  const t = toronto(now);
  if (t.weekend || t.hour < 7 || t.hour >= 18) return 0;
  const address = process.env.MAIL_ADDRESS;
  if (!address) { console.log('[lessons] MAIL_ADDRESS not set; no lessons sent.'); return 0; }
  // Claim first, then send, so a restart can never send the same lesson twice.
  const { rows } = await query(
    `UPDATE users SET lessons_sent = lessons_sent + 1, lesson_sent_on = $1
      WHERE beta_tester AND tips_ok AND tips_stopped_at IS NULL
        AND beta_started_at <= $2 AND beta_ends_at > $2
        AND (lesson_sent_on IS NULL OR lesson_sent_on < $1)
      RETURNING id, email, full_name, tips_token, lessons_sent`, [t.date, now]);
  for (const u of rows) {
    try {
      const n = u.lessons_sent;
      const mail = n <= LESSONS.length ? lessonEmail(n, u, address) : await coachEmail(n, u, address, t.date);
      await sendMail({ to: u.email, ...mail });
    } catch (e) { console.error('[lessons] one email failed:', e.message); }
  }
  return rows.length;
}

export function startLessonJobs() {
  const run = () => runLessonJobs().catch((e) => console.error('[lessons] job failed:', e.message));
  setTimeout(run, 45 * 1000).unref?.();
  setInterval(run, 15 * 60 * 1000).unref?.();
}
