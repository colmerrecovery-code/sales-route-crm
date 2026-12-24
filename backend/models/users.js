import { query } from '../config/db.js';

export async function findByEmail(email) {
  const { rows } = await query('SELECT * FROM users WHERE email=$1', [email]);
  return rows[0] || null;
}
export async function create({ email, password_hash, full_name }) {
  const { rows } = await query(
    'INSERT INTO users (email, password_hash, full_name) VALUES ($1,$2,$3) RETURNING id, email, full_name, created_at',
    [email, password_hash, full_name]);
  return rows[0];
}
export async function me(id) {
  const { rows } = await query(
    `SELECT u.id, u.email, u.full_name, u.home_address,
            ST_Y(home_location::geometry) AS home_lat, ST_X(home_location::geometry) AS home_lng,
            touch_days_tier1, touch_days_tier2, touch_days_tier3, touch_days_tier4,
            u.comped, u.subscription_status, u.current_period_end, u.cancel_at_period_end,
            (u.phone_tip_dismissed_at IS NOT NULL) AS phone_tip_dismissed,
            u.drive_terms_accepted_at, u.currency,
            m.team_id, m.role AS team_role, t.name AS team_name,
            t.comped AS team_comped, t.subscription_status AS team_status,
            u.beta_tester, u.beta_ends_at, t.beta_ends_at AS team_beta_ends_at
       FROM users u LEFT JOIN team_members m ON m.user_id = u.id LEFT JOIN teams t ON t.id = m.team_id
      WHERE u.id=$1`, [id]);
  const u = rows[0];
  if (!u) return null;
  // Whether this account may use the app, worked out the same way the server
  // decides it, so the front end shows "Subscribe" exactly when it should.
  const { hasAccess, billingRequired } = await import('../routes/billing.js');
  // Only shows or hides the Owner dashboard link; the page's own API checks again.
  const { isOwner } = await import('../routes/survey.js');
  return { ...u, billing_required: billingRequired(), has_access: hasAccess(u), is_owner: isOwner(u.email) };
}
/**
 * How often this rep comes back round to a customer, per tier.
 *
 * The second query looks pointless — it writes each customer's interval back to
 * itself — but it is what makes a changed default take effect. next_touch_due
 * is maintained by a trigger on the customers row, so without touching those
 * rows a new default would not apply until each customer was next contacted,
 * and the rep would think the setting had done nothing.
 */
export async function setCadence(id, days) {
  const cols = ['touch_days_tier1', 'touch_days_tier2', 'touch_days_tier3', 'touch_days_tier4'];
  const sets = []; const params = [id];
  for (const c of cols) if (c in days) { params.push(days[c]); sets.push(`${c}=$${params.length}`); }
  if (sets.length) await query(`UPDATE users SET ${sets.join(',')} WHERE id=$1`, params);

  await query(`
    UPDATE customers cu SET touch_interval_days = cu.touch_interval_days
      FROM companies c WHERE c.id = cu.company_id AND c.owner_id = $1`, [id]);
  return me(id);
}

export async function setHome(id, { home_address, lat, lng }) {
  await query(`UPDATE users SET home_address=$2, home_location=ST_SetSRID(ST_MakePoint($4,$3),4326)::geography WHERE id=$1`, [id, home_address, lat, lng]);
  return me(id);
}
