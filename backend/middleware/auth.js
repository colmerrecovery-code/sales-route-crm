import jwt from 'jsonwebtoken';
import { query } from '../config/db.js';

/* How long a sign-in lasts.
   "Keep me signed in" (the default): 60 days, renewed every time the app is
   opened (POST /api/auth/refresh), so someone who uses GoMichi at least once
   every two months is never asked for their password again. Unticked, for a
   shared computer: 12 hours, kept only until the browser tab is closed. */
const REMEMBER = '60d';
const ONE_SITTING = '12h';

/**
 * Who is asking. Checks the signature and the expiry, and also that the
 * account still exists and the sign-in hasn't been ended since it was made:
 * a password change, a password reset or "Sign out on all devices" moves
 * session_version on, which turns away every sign-in carrying an older one.
 */
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Sign in required' });
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Session expired — sign in again' });
  }
  const { rows: [u] } = await query(
    'SELECT id, email, full_name, session_version FROM users WHERE id = $1', [claims.id]);
  // Sign-ins made before session_version existed carry none: they count as 0.
  if (!u || (claims.v ?? 0) !== u.session_version) {
    return res.status(401).json({ error: 'You were signed out — sign in again' });
  }
  req.user = { id: u.id, email: u.email, name: u.full_name, v: u.session_version, remember: claims.rem !== false };
  next();
}

/** A sign-in for this account. user needs id, email, full_name and session_version. */
export function signToken(user, { remember = true } = {}) {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.full_name, v: user.session_version ?? 0, rem: !!remember },
    process.env.JWT_SECRET, { expiresIn: remember ? REMEMBER : ONE_SITTING });
}
