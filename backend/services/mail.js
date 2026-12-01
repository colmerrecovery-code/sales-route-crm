/* Sending email through Resend (resend.com), over its plain HTTPS API, so no
 * extra package is needed.
 *
 * RESEND_API_KEY is set in the Render dashboard, never in this public repo.
 * MAIL_FROM is the sender people see, e.g. "GoMichi <accounts@colmercorp.com>";
 * its domain must be verified in Resend first.
 *
 * With no key set (on Troy's Mac, or before Resend is set up) nothing is sent:
 * the message is written to the server log instead, so a reset link can still
 * be found while testing. Callers never learn whether a send worked, so the
 * "Forgot password?" screen gives nothing away about which emails have accounts.
 */
export async function sendMail({ to, subject, text, html }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM || 'GoMichi <onboarding@resend.dev>';
  if (!key) {
    console.log(`[mail] RESEND_API_KEY not set; would have sent to ${to}: ${subject}\n${text}`);
    return { sent: false };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
    });
    if (!res.ok) console.error(`[mail] Resend refused the message (${res.status}): ${await res.text()}`);
    return { sent: res.ok };
  } catch (e) {
    console.error('[mail] could not reach Resend:', e.message);
    return { sent: false };
  }
}
