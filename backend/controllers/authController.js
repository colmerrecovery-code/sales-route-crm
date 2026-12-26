import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import * as Users from '../models/users.js';
import { signToken } from '../middleware/auth.js';
import { geocode } from '../services/geo.js';
import { sendMail } from '../services/mail.js';
import { sendStepsOnRequest } from '../services/welcome.js';
import { query } from '../config/db.js';
import { enrollNewUser, betaClosed, notifySignup } from '../services/beta.js';
import { TIPS_CONSENT } from '../services/lessons.js';

/* Bump this whenever /legal/terms.html changes in a way people must agree to. */
export const TERMS_VERSION = '2026-12-19';

// "Keep me signed in on this device". Left out (as GoMichi's own scripts do), it means yes.
const remember = z.boolean().optional();

export const registerSchema = z.object({
  email: z.string().email(), password: z.string().min(8), full_name: z.string().min(1),
  accept_terms: z.literal(true, { errorMap: () => ({ message: 'Please agree to the Terms of Service and Privacy Policy' }) }),
  remember,
  tips_ok: z.boolean().optional(),      // ticked the box for tip and check-in emails
  via_invite: z.boolean().optional(),   // signing up from a team invitation: the team covers them
});
export const passwordSchema = z.object({
  current_password: z.string().min(1), new_password: z.string().min(8, 'Use at least 8 characters'),
});
export const forgotSchema = z.object({ email: z.string().email() });
export const resetSchema = z.object({
  token: z.string().min(20).max(200), new_password: z.string().min(8, 'Use at least 8 characters'),
});
export const loginSchema = z.object({ email: z.string().email(), password: z.string(), remember });

export async function register(req, res) {
  const { email, password, full_name } = req.body;
  if (await Users.findByEmail(email)) return res.status(409).json({ error: 'An account with that email already exists' });
  // A free test includes the daily coaching emails, so testers must agree to them.
  if (!req.body.via_invite && !betaClosed() && req.body.tips_ok !== true) {
    return res.status(400).json({ error: 'Please tick the box to agree to the daily emails during your free test.' });
  }
  const user = await Users.create({ email, full_name, password_hash: await bcrypt.hash(password, 10) });
  await query('UPDATE users SET terms_accepted_at=now(), terms_version=$2 WHERE id=$1', [user.id, TERMS_VERSION]);
  if (req.body.tips_ok === true) {
    await query('UPDATE users SET tips_ok=true, tips_ok_at=now(), tips_consent=$2, tips_token=$3 WHERE id=$1',
      [user.id, TIPS_CONSENT, crypto.randomBytes(24).toString('base64url')]);
  }
  const viaInvite = !!req.body.via_invite;
  const beta = await enrollNewUser(user.id, { viaInvite }).catch((e) => { console.error('[beta] enroll failed:', e.message); return {}; });
  notifySignup(user, { ...beta, viaInvite });           // email Troy; doesn't hold up the sign-up
  res.status(201).json({ token: signToken(user, { remember: req.body.remember !== false }), user });
}

/** Change password while signed in: the current one is asked for first.
    Every other phone and computer signed in to the account is signed out (the
    point of changing a password is often that someone else may know it); this
    one gets a fresh sign-in so the person carries on where they are. */
export async function changePassword(req, res) {
  const user = await Users.findByEmail(req.user.email);
  if (!user || !(await bcrypt.compare(req.body.current_password, user.password_hash))) {
    return res.status(400).json({ error: 'Your current password is not right. Try again.' });
  }
  const { rows: [u] } = await query(
    `UPDATE users SET password_hash=$2, password_changed_at=now(), session_version = session_version + 1
      WHERE id=$1 RETURNING id, email, full_name, session_version`,
    [user.id, await bcrypt.hash(req.body.new_password, 10)]);
  res.json({ ok: true, token: signToken(u, { remember: req.user.remember }) });
}

/** A fresh 60 days (or 12 hours), asked for every time the app opens. */
export async function refresh(req, res) {
  const { id, email, name, v, remember } = req.user;
  res.json({ token: signToken({ id, email, full_name: name, session_version: v }, { remember }) });
}

/** "Sign out on all devices": ends every sign-in to this account, this one included. */
export async function signOutEverywhere(req, res) {
  await query('UPDATE users SET session_version = session_version + 1 WHERE id=$1', [req.user.id]);
  res.status(204).end();
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const appUrl = (req) => process.env.APP_URL || `${req.protocol}://${req.get('host')}`;

/* "Forgot password?" Always answers the same way, whether or not the email has
   an account, so the screen cannot be used to find out who uses GoMichi.
   Allows 3 requests an hour per account, so it cannot be used to flood
   someone's inbox. */
export async function forgotPassword(req, res) {
  const done = () => res.json({ ok: true });
  const user = await Users.findByEmail(req.body.email);
  if (!user) return done();
  const { rows } = await query(
    `SELECT count(*)::int AS n FROM password_resets WHERE user_id=$1 AND created_at > now() - interval '1 hour'`, [user.id]);
  if (rows[0].n >= 3) return done();
  const token = crypto.randomBytes(32).toString('base64url');
  await query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')`,
    [user.id, sha(token)]);
  const link = `${appUrl(req)}/login#reset=${token}`;
  const first = (user.full_name || '').split(' ')[0] || 'there';
  await sendMail({
    to: user.email,
    subject: 'Reset your GoMichi password',
    text: `Hi ${first},\n\nSomeone asked to reset the password for your GoMichi account. If it was you, open this link within 1 hour:\n\n${link}\n\nIf it wasn't you, ignore this email and your password stays the same.\n\nGoMichi`,
    html: `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#0f1f1a;max-width:520px">
      <p>Hi ${first.replace(/[<>&"]/g, '')},</p>
      <p>Someone asked to reset the password for your GoMichi account. If it was you, press the button within 1 hour.</p>
      <p><a href="${link}" style="display:inline-block;background:#00463c;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:10px">Reset my password</a></p>
      <p style="font-size:14px;color:#4d5f58">If it wasn't you, ignore this email and your password stays the same.</p>
      <p>GoMichi</p></div>`,
  });
  done();
}

/** Set a new password from an emailed link. Each link works once, for 1 hour. */
export async function resetPassword(req, res) {
  const { rows } = await query(
    `SELECT id, user_id FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now()`,
    [sha(req.body.token)]);
  if (!rows[0]) {
    return res.status(400).json({ error: 'This reset link has expired or was already used. Ask for a new one.' });
  }
  // A reset ends every existing sign-in: whoever had the old password is out.
  await query('UPDATE users SET password_hash=$2, password_changed_at=now(), session_version = session_version + 1 WHERE id=$1',
    [rows[0].user_id, await bcrypt.hash(req.body.new_password, 10)]);
  await query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [rows[0].user_id]);
  res.json({ ok: true });
}

export async function login(req, res) {
  const user = await Users.findByEmail(req.body.email);
  if (!user || !(await bcrypt.compare(req.body.password, user.password_hash))) {
    return res.status(401).json({ error: 'Email or password is incorrect' });
  }
  const { password_hash, ...safe } = user;
  res.json({ token: signToken(user, { remember: req.body.remember !== false }), user: safe });
}

/**
 * Front-end configuration. The map token here is Mapbox's PUBLIC kind — meant
 * to be visible in a browser — but it is still served behind auth and at
 * runtime rather than baked into the built files, so rotating it is a restart
 * rather than a rebuild. Restrict it by URL in the Mapbox account as well.
 */
export const cadenceSchema = z.object({
  touch_days_tier1: z.number().int().min(1).max(1095).nullish(),
  touch_days_tier2: z.number().int().min(1).max(1095).nullish(),
  touch_days_tier3: z.number().int().min(1).max(1095).nullish(),
  touch_days_tier4: z.number().int().min(1).max(1095).nullish(),
});

/** Set how often each tier comes round. null for a tier = no cycle at all. */
export async function setCadence(req, res) {
  res.json(await Users.setCadence(req.user.id, req.body));
}

export async function config(req, res) {
  res.json({
    map_provider: process.env.MAPBOX_PUBLIC_TOKEN ? 'mapbox' : 'openstreetmap',
    mapbox_public_token: process.env.MAPBOX_PUBLIC_TOKEN || null,
    mapbox_style: process.env.MAPBOX_STYLE || 'mapbox/streets-v12',
  });
}

export async function me(req, res) {
  res.json(await Users.me(req.user.id));
}

export async function setHome(req, res) {
  const { home_address, lat, lng } = req.body;
  /* Bias the lookup to Canada unless the address names a country itself.
     Without it a bare street address happily matches the identically-named
     street in the US, and every distance in the app is then measured from
     several hundred kilometres away. */
  const named = /\b(canada|usa|united states)\b/i.test(home_address || '');
  let point = lat != null ? { lat, lng }
    : await geocode({ address: home_address, country: named ? undefined : 'Canada' });
  if (!point) {
    return res.status(400).json({
      error: `Couldn't place "${home_address}" on the map. Add the city and province (e.g. "182 Royal Valley Dr, Caledon, Ontario"), or use the nearest major intersection.`,
    });
  }
  res.json(await Users.setHome(req.user.id, { home_address, ...point }));
}

/* "Email me these steps" on the Add GoMichi to your phone page. */
export async function emailPhoneSteps(req, res) {
  const to = await sendStepsOnRequest(req.user.id, appUrl(req));
  if (!to) return res.status(429).json({ error: 'The steps were emailed to you a few minutes ago. Check your inbox and junk folder.' });
  res.json({ ok: true, to });
}

/* "Not now" (or done) on the Put GoMichi on your phone card on Today. */
export async function dismissPhoneTip(req, res) {
  await query('UPDATE users SET phone_tip_dismissed_at = now() WHERE id=$1', [req.user.id]);
  res.json(await Users.me(req.user.id));
}

/* The "Get set up" checklist on Today: which first steps are done. */
export async function setupStatus(req, res) {
  const { rows: [s] } = await query(
    `SELECT (u.app_installed_at IS NOT NULL) AS phone,
            (u.home_location IS NOT NULL) AS home,
            EXISTS (SELECT 1 FROM companies c WHERE c.owner_id = u.id) AS customers,
            EXISTS (SELECT 1 FROM trip_stops ts JOIN road_trips t ON t.id = ts.trip_id
                     WHERE t.owner_id = u.id AND ts.company_id IS NOT NULL) AS route,
            EXISTS (SELECT 1 FROM follow_ups f WHERE f.owner_id = u.id) AS followup,
            (u.setup_hidden_at IS NOT NULL) AS hidden
       FROM users u WHERE u.id = $1`, [req.user.id]);
  res.json(s);
}

/* {installed:true} when GoMichi is on their phone; {hidden:true} to put the list away. */
export async function saveSetup(req, res) {
  await query(
    `UPDATE users SET app_installed_at = CASE WHEN $2 THEN COALESCE(app_installed_at, now()) ELSE app_installed_at END,
                      setup_hidden_at  = CASE WHEN $3 THEN COALESCE(setup_hidden_at, now()) ELSE setup_hidden_at END
      WHERE id = $1`, [req.user.id, req.body?.installed === true, req.body?.hidden === true]);
  return setupStatus(req, res);
}

/* "I agree" on the Driving Mode safety screen. The first agreement is kept:
   agreeing again does not move the date. */
export async function acceptDriveTerms(req, res) {
  await query('UPDATE users SET drive_terms_accepted_at = COALESCE(drive_terms_accepted_at, now()) WHERE id=$1', [req.user.id]);
  res.json(await Users.me(req.user.id));
}
