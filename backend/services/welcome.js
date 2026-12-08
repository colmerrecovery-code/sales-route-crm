/* "Add GoMichi to your phone": the email.
 *
 * Sent once, automatically, when a subscription first becomes active (from
 * Stripe's webhook), and again whenever a rep presses "Email me these steps"
 * on the /phone page (which beta testers and free accounts need, since they
 * never go through checkout). The same steps are on the /phone page itself.
 */
import { query } from '../config/db.js';
import { sendMail } from './mail.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const firstName = (full) => (full || '').trim().split(/\s+/)[0] || 'there';
const hostOf = (url) => url.replace(/^https?:\/\//, '').replace(/\/+$/, '');

/* Checked step by step on Troy's iPhone 15, Dec 8 2026. Two traps found:
   the Google app looks like a browser but can't add icons, and newer Safari
   hides Share behind the three-lines button and Add to Home Screen behind
   View More. */
export const IPHONE_STEPS = [
  'Open the Safari app (the blue compass). Not the Google app or Gmail: they can\u2019t add icons. Tap the address bar at the bottom of the screen, type {site} and tap Go. No need to sign in yet.',
  'Tap the three lines (\u2261) at the left end of the address bar, then tap Share. (On older iPhones, tap the Share button instead: a square with an arrow pointing up.)',
  'If you don\u2019t see "Add to Home Screen", tap View More at the bottom right. Then tap "Add to Home Screen".',
  'If you see "Open as Web App", leave it switched on. Then tap Add.',
  'Open GoMichi from its new icon on your Home Screen and sign in there. Leave "Keep me signed in on this device" ticked.',
];
export const ANDROID_STEPS = [
  'Open the Chrome app and go to {site}. Not the Google app: it can\u2019t add icons.',
  'Tap the menu button: three dots ⋮ at the top right.',
  'Tap "Add to Home screen" or "Install app".',
  'Tap Install (or Add).',
  'Open GoMichi from its new icon on your Home Screen and sign in there. Leave "Keep me signed in on this device" ticked.',
];

export function phoneStepsEmail({ name, appUrl, welcome }) {
  const site = hostOf(appUrl);
  const link = `${appUrl.replace(/\/+$/, '')}/phone`;
  const first = firstName(name);
  const fill = (s) => s.replace('{site}', site);
  const subject = welcome ? 'Welcome to GoMichi: put it on your phone' : 'How to put GoMichi on your phone';
  const intro = welcome
    ? 'Thank you for subscribing. Your GoMichi plan is on. GoMichi works best as an app on your phone, and it takes about a minute to add it to your Home Screen. No app store needed.'
    : 'Here are the steps to add GoMichi to your phone’s Home Screen. It takes about a minute, and no app store is needed.';

  const text = [
    `Hi ${first},`, '', intro, '',
    'ON AN IPHONE', ...IPHONE_STEPS.map((s, i) => `${i + 1}. ${fill(s)}`), '',
    'ON AN ANDROID PHONE', ...ANDROID_STEPS.map((s, i) => `${i + 1}. ${fill(s)}`), '',
    `The same steps, with pictures: ${link}`, '',
    'Questions? Write to accounts@colmercorp.com.', '', 'GoMichi',
  ].join('\n');

  const list = (steps) => steps.map((s, i) => `
      <tr><td valign="top" style="padding:0 12px 14px 0"><div style="width:34px;height:34px;border-radius:17px;background:#077A80;color:#ffffff;font-weight:bold;font-size:18px;line-height:34px;text-align:center">${i + 1}</div></td>
      <td valign="top" style="padding:5px 0 14px 0;font-size:18px;line-height:1.45;color:#0f1f2e">${esc(fill(s))}</td></tr>`).join('');

  const html = `<div style="background:#f3f6fa;padding:20px 0">
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #dde4ee">
    <div style="background:#05223F;padding:22px 24px">
      <div style="font-size:26px;font-weight:bold;color:#ffffff">Go<span style="color:#22C7CB">Michi</span></div>
      <div style="font-size:13px;letter-spacing:2px;color:#b9c6d8;margin-top:2px">PLAN. VISIT. GROW.</div>
    </div>
    <div style="padding:24px">
      <p style="font-size:18px;line-height:1.5;color:#0f1f2e;margin:0 0 12px">Hi ${esc(first)},</p>
      <p style="font-size:18px;line-height:1.5;color:#0f1f2e;margin:0 0 22px">${esc(intro)}</p>
      <h2 style="font-size:21px;color:#05223F;margin:0 0 14px">On an iPhone</h2>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0">${list(IPHONE_STEPS)}</table>
      <h2 style="font-size:21px;color:#05223F;margin:10px 0 14px">On an Android phone</h2>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0">${list(ANDROID_STEPS)}</table>
      <p style="margin:18px 0 8px"><a href="${esc(link)}" style="display:inline-block;background:#077A80;color:#ffffff;text-decoration:none;font-weight:bold;font-size:18px;padding:16px 26px;border-radius:12px">See the steps with pictures</a></p>
      <p style="font-size:15px;line-height:1.5;color:#4d5f6e;margin:18px 0 0">Questions? Write to accounts@colmercorp.com.</p>
    </div>
  </div></div>`;
  return { subject, text, html };
}

/* The automatic welcome. Claims the send first, so it goes out once per
   account even though Stripe sends several events for one new subscription. */
export async function sendWelcomeOnce(customerId, appUrl) {
  const { rows } = await query(
    `UPDATE users SET welcome_email_sent_at = now()
      WHERE stripe_customer_id = $1 AND welcome_email_sent_at IS NULL
      RETURNING email, full_name`, [customerId]);
  const u = rows[0];
  if (!u) return false;
  await sendMail({ to: u.email, ...phoneStepsEmail({ name: u.full_name, appUrl, welcome: true }) });
  return true;
}

/* "Email me these steps": at most once every 10 minutes per account. */
export async function sendStepsOnRequest(userId, appUrl) {
  const { rows } = await query(
    `UPDATE users SET phone_steps_sent_at = now()
      WHERE id = $1 AND (phone_steps_sent_at IS NULL OR phone_steps_sent_at < now() - interval '10 minutes')
      RETURNING email, full_name`, [userId]);
  const u = rows[0];
  if (!u) return null;
  await sendMail({ to: u.email, ...phoneStepsEmail({ name: u.full_name, appUrl, welcome: false }) });
  return u.email;
}
