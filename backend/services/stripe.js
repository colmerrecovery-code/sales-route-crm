/* Talking to Stripe over its plain HTTPS API, so no extra package is needed.
 *
 * Settings (Render dashboard, never this public repo):
 *   STRIPE_SECRET_KEY      sk_test_... while testing, sk_live_... for real money
 *   STRIPE_PRICE_ID        price_... for the $29.99 CAD monthly price
 *   STRIPE_WEBHOOK_SECRET  whsec_... from the webhook endpoint in Stripe
 *   STRIPE_TRIAL_DAYS      optional: free days before the first charge
 *   STRIPE_AUTOMATIC_TAX   optional: set to false to stop adding GST/HST at checkout
 *                          (on by default; needs Stripe Tax set up in that Stripe mode)
 */
import crypto from 'node:crypto';

export const stripeReady = () => !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_ID);

/* Stripe wants form encoding with bracketed keys: a nested object
   { line_items: [{ price: 'p', quantity: 1 }] } becomes line_items[0][price]=p&... */
function encode(obj, prefix, out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') encode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
  }
  return out.join('&');
}

export async function stripe(method, path, params) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: method === 'GET' ? undefined : encode(params || {}),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error?.message || `Stripe error ${res.status}`);
    err.status = 502;
    throw err;
  }
  return data;
}

/* A webhook is only trusted if Stripe signed it with our webhook secret:
   the Stripe-Signature header holds t=<time>,v1=<HMAC of "time.body">.
   Older than 5 minutes is refused, so a captured message can't be replayed. */
export function verifyWebhook(raw, header, secret) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')).map(([k, ...v]) => [k, v.join('=')]));
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}
