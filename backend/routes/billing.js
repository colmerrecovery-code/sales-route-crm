/* GoMichi subscriptions: Stripe Checkout to subscribe, Stripe's customer
 * portal to update a card or cancel, and Stripe's webhook to tell us what
 * changed. Card numbers never touch GoMichi: people type them on Stripe's page.
 *
 * Billing is only enforced when BILLING_REQUIRED=true is set in Render, so it
 * can be built and tested in Stripe's sandbox without locking anyone out.
 */
import { Router } from 'express';
import { query } from '../config/db.js';
import { stripe, stripeReady, verifyWebhook } from '../services/stripe.js';
import { sendWelcomeOnce } from '../services/welcome.js';
import { betaClosed, betaActive, freeMonthsEnd, FREE_MONTHS, notifySubscribed } from '../services/beta.js';

const PAYING = ['active', 'trialing', 'past_due'];   // past_due: Stripe is still retrying the card
/* Plans are required once BILLING_REQUIRED=true is set in Render, or by
   themselves the moment the free beta fills up (services/beta.js). */
export const billingRequired = () => (process.env.BILLING_REQUIRED === 'true' || betaClosed()) && stripeReady();
const appUrl = (req) => process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
// Stripe's "back to GoMichi" links return the rep to the address they are on
// (gomichi.app or gomichi.onrender.com). Sign-in is kept per address, so
// sending them to the other one would land them signed out.
const hereUrl = (req) => `${req.protocol}://${req.get('host')}`;
const autoTax = () => process.env.STRIPE_AUTOMATIC_TAX !== 'false';

/* Access comes from the person's own Solo plan, or from the Team plan of the
   team they belong to (u.team_status / u.team_comped, see ACCESS_SQL). */
export function hasAccess(u) {
  return !billingRequired() || !!u?.comped || PAYING.includes(u?.subscription_status)
    || !!u?.team_comped || PAYING.includes(u?.team_status) || !!betaActive(u);
}
export const ACCESS_SQL = `SELECT u.comped, u.subscription_status, u.beta_ends_at, t.comped AS team_comped, t.subscription_status AS team_status, t.beta_ends_at AS team_beta_ends_at
  FROM users u LEFT JOIN team_members m ON m.user_id = u.id LEFT JOIN teams t ON t.id = m.team_id WHERE u.id = $1`;
export const CURRENCIES = ['cad', 'usd'];

/* Put in front of the app's data routes: an account without access gets a
   402 the app turns into the "Subscribe" screen. */
export async function requireActive(req, res, next) {
  if (!billingRequired()) return next();
  const { rows } = await query(ACCESS_SQL, [req.user.id]);
  if (hasAccess(rows[0])) return next();
  res.status(402).json({ error: 'Your GoMichi subscription is not active.', code: 'subscription_required' });
}

const r = Router();

r.get('/status', async (req, res) => {
  const { rows } = await query(
    `SELECT u.comped, u.subscription_status, u.current_period_end, u.cancel_at_period_end, u.stripe_customer_id, u.currency,
            t.comped AS team_comped, t.subscription_status AS team_status, t.name AS team_name,
            u.beta_tester, u.beta_ends_at, t.beta_ends_at AS team_beta_ends_at,
            (f.id IS NOT NULL) AS feedback_done
       FROM users u LEFT JOIN team_members m ON m.user_id = u.id LEFT JOIN teams t ON t.id = m.team_id
       LEFT JOIN beta_feedback f ON f.user_id = u.id
      WHERE u.id=$1`, [req.user.id]);
  const u = rows[0] || {};
  res.json({
    ready: stripeReady(), required: billingRequired(), has_access: hasAccess(u), comped: u.comped,
    status: u.subscription_status, current_period_end: u.current_period_end,
    cancel_at_period_end: u.cancel_at_period_end, can_manage: !!u.stripe_customer_id, currency: u.currency,
    team_name: u.team_name, team_covers: !!u.team_comped || PAYING.includes(u.team_status),
    beta: {
      tester: !!u.beta_tester, ends_at: u.beta_ends_at, active: !!(u.beta_ends_at && new Date(u.beta_ends_at) > new Date()),
      feedback_done: !!u.feedback_done, free_months: FREE_MONTHS,
      // The thank-you offer: a tester with no plan yet, survey done.
      offer: !!u.beta_tester && !PAYING.includes(u.subscription_status),
    },
  });
});

async function customerFor(userId) {
  const { rows } = await query('SELECT id, email, full_name, stripe_customer_id FROM users WHERE id=$1', [userId]);
  const u = rows[0];
  if (u.stripe_customer_id) return u.stripe_customer_id;
  const c = await stripe('POST', 'customers', { email: u.email, name: u.full_name, metadata: { user_id: u.id } });
  await query('UPDATE users SET stripe_customer_id=$2 WHERE id=$1', [u.id, c.id]);
  return c.id;
}

/* Start a subscription: returns the address of Stripe's checkout page. */
r.post('/checkout', async (req, res) => {
  if (!stripeReady()) return res.status(503).json({ error: 'Subscriptions are not open yet.' });
  const trial = Number(process.env.STRIPE_TRIAL_DAYS || 0);
  /* Beta testers' thank-you: the first 3 months free, once they have filled
     in the feedback survey (with permission to quote them). */
  let thanks = null;
  if (req.body?.offer === 'beta') {
    const { rows: [b] } = await query(
      `SELECT u.beta_tester, u.subscription_status, f.consent FROM users u
         LEFT JOIN beta_feedback f ON f.user_id = u.id WHERE u.id=$1`, [req.user.id]);
    if (!b?.beta_tester) return res.status(403).json({ error: 'The free months are for GoMichi beta testers.' });
    if (!b.consent) return res.status(409).json({ error: 'Please fill in the feedback survey first.', code: 'feedback_required' });
    if (PAYING.includes(b.subscription_status)) return res.status(409).json({ error: 'Your plan is already on.' });
    thanks = freeMonthsEnd();
  }
  // CAD for Canadians, USD for US buyers: the same price in Stripe carries
  // both (currency_options), and the buyer's choice picks one.
  const currency = CURRENCIES.includes(req.body?.currency) ? req.body.currency : 'cad';
  const customer = await customerFor(req.user.id);
  await query('UPDATE users SET currency=$2 WHERE id=$1', [req.user.id, currency]);
  const s = await stripe('POST', 'checkout/sessions', {
    mode: 'subscription',
    customer,
    currency,
    client_reference_id: req.user.id,
    line_items: [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }],
    subscription_data: {
      metadata: { user_id: req.user.id, ...(thanks ? { offer: 'beta_thank_you' } : {}) },
      ...(thanks ? { trial_end: thanks } : trial > 0 ? { trial_period_days: trial } : {}),
    },
    ...(thanks ? { payment_method_collection: 'always' } : { allow_promotion_codes: true }),
    // GST/HST: Stripe Tax picks the rate from the customer's address (13% HST
    // in Ontario, 5% GST in Alberta, ...) and adds it on top of $29.99.
    // Set STRIPE_AUTOMATIC_TAX=false in Render to switch it off.
    ...(autoTax() ? {
      automatic_tax: { enabled: true },
      customer_update: { address: 'auto', name: 'auto' },   // save what they type at checkout to their Stripe customer
      tax_id_collection: { enabled: true },                 // a business can add its own GST/HST number to its receipts
    } : {}),
    custom_text: {
      submit: { message: thanks
        ? `Thank you for testing GoMichi! Your first ${FREE_MONTHS} months are free. Then GoMichi renews automatically every month until you cancel. Cancel any time before the free months end and you pay nothing. See gomichi.app/legal/terms.`
        : 'GoMichi renews automatically every month until you cancel. Cancel any time; you keep access to the end of the month you paid for. Paid months are not refunded. See gomichi.app/legal/terms.' },
    },
    success_url: `${hereUrl(req)}/billing?done=1`,
    cancel_url: `${hereUrl(req)}/billing`,
  });
  res.json({ url: s.url });
});

/* Update the card, see receipts, or cancel: Stripe's own customer page. */
r.post('/portal', async (req, res) => {
  if (!stripeReady()) return res.status(503).json({ error: 'Subscriptions are not open yet.' });
  const customer = await customerFor(req.user.id);
  const s = await stripe('POST', 'billing_portal/sessions', { customer, return_url: `${hereUrl(req)}/billing` });
  res.json({ url: s.url });
});

export { PAYING, autoTax, hereUrl };
export default r;

/* Stripe calls this (no sign-in; trust comes from the signature). It needs
   the body exactly as sent, so it is mounted before express.json(). */
export async function webhook(req, res) {
  const raw = req.body.toString('utf8');
  if (!verifyWebhook(raw, req.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET)) {
    return res.status(400).send('Bad signature');
  }
  const event = JSON.parse(raw);
  const o = event.data.object;
  const base = appUrl(req);
  try {
    if (event.type === 'checkout.session.completed' && o.mode === 'subscription') {
      if (o.client_reference_id && o.customer && !String(o.client_reference_id).startsWith('team:')) {
        await query('UPDATE users SET stripe_customer_id=$2 WHERE id=$1 AND stripe_customer_id IS NULL',
          [o.client_reference_id, o.customer]);
      }
      if (o.subscription) await saveSubscription(await stripe('GET', `subscriptions/${o.subscription}`), base);
      notifySubscribed(o);                               // email Troy; Stripe sends this event once per checkout
    } else if (event.type.startsWith('customer.subscription.')) {
      await saveSubscription(o, base);
    }
  } catch (e) {
    console.error('[billing] webhook failed:', e.message);
    return res.status(500).send('Try again');      // Stripe retries
  }
  res.json({ received: true });
}

async function saveSubscription(sub, base) {
  // Newer Stripe API versions keep the period on the subscription item.
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  // "Cancel at the end of the month" from Stripe's customer portal arrives as
  // a cancel_at date, with cancel_at_period_end left false (API 2026-11-18,
  // seen in the Sandbox test on Dec 1 2026). Either one means it won't renew.
  const ending = !!sub.cancel_at_period_end || !!sub.cancel_at;
  await query(
    `UPDATE users SET stripe_subscription_id=$2, subscription_status=$3,
            current_period_end=to_timestamp($4), cancel_at_period_end=$5
      WHERE stripe_customer_id=$1`,
    [sub.customer, sub.id, sub.status, end || null, ending]);
  // A Team plan's subscription belongs to the team, not to a person.
  await query(
    `UPDATE teams SET stripe_subscription_id=$2, subscription_status=$3,
            current_period_end=to_timestamp($4), cancel_at_period_end=$5
      WHERE stripe_customer_id=$1`,
    [sub.customer, sub.id, sub.status, end || null, ending]);
  /* First time this account's plan is on: the "Add GoMichi to your phone"
     welcome email. Sent once per account however many events Stripe sends.
     A failed email never fails the webhook (Stripe would retry the payment
     news, not the email). */
  if (PAYING.includes(sub.status) && base) {
    sendWelcomeOnce(sub.customer, base).catch((e) => console.error('[billing] welcome email failed:', e.message));
  }
}
