import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { Lockup } from '../components/Icons.jsx';
import DataExport from '../components/DataExport.jsx';

const longDate = (d) => d ? new Date(d).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' }) : '';

/* Plan & billing. Also the whole screen ("gate") for an account whose
   subscription isn't active, so the next step is always one big button.
   Paying, changing the card and cancelling all happen on Stripe's own pages:
   GoMichi never sees a card number. */
export default function Billing({ user, onUserChange, onSignOut, gate }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const justPaid = new URLSearchParams(window.location.search).get('done') === '1';
  const [waiting, setWaiting] = useState(justPaid);
  const navigate = useNavigate();

  async function load() {
    const st = await api.billingStatus();
    setS(st);
    return st;
  }

  useEffect(() => {
    load().catch((e) => setErr(e.message));
    // Arriving from "Download your data": go straight to the downloads.
    if (window.location.hash === '#data') setTimeout(() => document.getElementById('data')?.scrollIntoView({ behavior: 'smooth' }), 50);
  }, []);

  /* Coming back from Stripe after paying: Stripe tells GoMichi a few seconds
     later, so check every 2 seconds for up to 30 before giving up quietly. */
  useEffect(() => {
    if (!justPaid) return;
    let n = 0;
    const t = setInterval(async () => {
      n++;
      const st = await load().catch(() => null);
      if (st?.has_access && st?.status) {
        clearInterval(t); setWaiting(false);
        /* Paid and switched on: straight to the welcome, whose last step is
           putting GoMichi on their phone. */
        navigate('/phone?welcome=1', { replace: true });
        onUserChange?.(await api.me());
      } else if (n >= 15) { clearInterval(t); setWaiting(false); }
    }, 2000);
    return () => clearInterval(t);
  }, []);

  async function go(fn) {
    setBusy(true); setErr(null);
    try { const { url } = await fn(); window.location.href = url; }
    catch (e) { setErr(e.message); setBusy(false); }
  }

  const active = s && ['active', 'trialing', 'past_due'].includes(s.status);
  let body;
  if (!s) body = <p className="muted">{err || 'Loading…'}</p>;
  else if (waiting) body = (
    <div className="alert ok" role="status">Thank you! Your payment went through. Switching on your subscription now…</div>
  );
  else if (active) body = (
    <>
      <div className="alert ok" role="status">
        {s.status === 'trialing' ? 'Your free trial is on.' : 'Your GoMichi subscription is active.'}{' '}
        {s.cancel_at_period_end
          ? <>It is cancelled and stays on until <b>{longDate(s.current_period_end)}</b>. You won't be charged again.</>
          : <>Next payment of $29.99 CAD plus GST/HST on <b>{longDate(s.current_period_end)}</b>.</>}
      </div>
      {s.status === 'past_due' && (
        <div className="alert" role="alert" style={{ marginTop: 10 }}>Your last payment didn't go through. Please update your card so GoMichi keeps working.</div>
      )}
      <button className="btn primary block" style={{ marginTop: 14 }} disabled={busy} onClick={() => go(api.openBillingPortal)}>
        {busy ? 'Opening…' : 'Update card, see receipts or cancel'}
      </button>
      <p className="small muted">Opens Stripe's secure page. Cancel in a few clicks, any time.</p>
    </>
  );
  else if (s.comped && !gate) body = (
    <div className="alert ok" role="status">Your account is free as one of GoMichi's founding members. There's nothing to pay.</div>
  );
  else if (!s.ready) body = <p className="muted">Subscriptions are opening soon.</p>;
  else body = (
    <>
      <div className="price"><span className="amt">$29.99</span> <span className="muted">CAD a month, plus GST/HST</span></div>
      <ul className="small" style={{ paddingLeft: 18, lineHeight: 1.6 }}>
        <li>Route planning, customers, follow-ups and your own contact book</li>
        <li>Tax is added at checkout for your province: $33.89 a month in Ontario with 13% HST</li>
        <li>Renews automatically every month until you cancel</li>
        <li>Cancel any time and keep using GoMichi to the end of the month you paid for</li>
        <li>Paid months are not refunded</li>
      </ul>
      <button className="btn primary block" disabled={busy} onClick={() => go(api.startCheckout)}>
        {busy ? 'Opening secure checkout…' : 'Subscribe for $29.99 a month'}
      </button>
      <p className="small muted">You'll pay on Stripe's secure page. By subscribing you agree to the{' '}
        <a className="link" href="/legal/terms" target="_blank" rel="noreferrer">Terms of Service</a>.</p>
      {s.can_manage && (
        <button className="btn ghost block" style={{ marginTop: 6 }} disabled={busy} onClick={() => go(api.openBillingPortal)}>See past receipts</button>
      )}
    </>
  );

  const card = (
    <div className="card" style={{ maxWidth: 520 }}>
      {gate && <Lockup />}
      <h1 style={{ marginTop: gate ? 8 : 0 }}>{gate ? 'Subscribe to keep using GoMichi' : 'Plan & billing'}</h1>
      {gate && <p className="muted">Hi {user.full_name?.split(' ')[0] || 'there'}, your account needs an active subscription.</p>}
      {err && s && <div className="alert" role="alert" style={{ margin: '10px 0' }}>{err}</div>}
      <div style={{ marginTop: 12 }}>{body}</div>
      {gate && <p className="small muted" style={{ marginBottom: 0 }}><a href="#" className="link" onClick={(e) => { e.preventDefault(); onSignOut(); }}>Sign out</a></p>}
    </div>
  );
  /* The downloads sit under the plan on both screens. On the lapsed-account
     screen they are the one thing that still works without paying. */
  return gate
    ? <div className="login"><div className="gate-stack">{card}<DataExport /></div></div>
    : <div className="page">{card}<DataExport style={{ marginTop: 14 }} /></div>;
}
