import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { Lockup } from '../components/Icons.jsx';
import DataExport from '../components/DataExport.jsx';
import { Link } from 'react-router-dom';
import { guessCurrency, saveCurrency, PRICES, priceLabel, taxNote } from '../services/currency.js';

const longDate = (d) => d ? new Date(d).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
const daysLeft = (d) => { const n = Math.max(0, Math.ceil((new Date(d) - Date.now()) / 864e5)); return n === 1 ? '1 day left' : `${n} days left`; };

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
  const [cur, setCur] = useState(guessCurrency);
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
  const paidCur = s?.currency || 'cad';
  let body;
  if (!s) body = <p className="muted">{err || 'Loading…'}</p>;
  else if (s.team_covers && !active) body = (
    <div className="alert ok" role="status">Your GoMichi plan is paid by your team, <b>{s.team_name}</b>. There&rsquo;s nothing for you to pay. <Link className="link" to="/team">Open your team</Link></div>
  );
  else if (gate && user.team_id) body = user.team_role === 'owner' ? (
    <>
      <p>Your team, <b>{user.team_name}</b>, doesn&rsquo;t have an active subscription. Start it to switch GoMichi back on for everyone.</p>
      <Link className="btn primary block" to="/team">Open my team&rsquo;s billing</Link>
    </>
  ) : (
    <p>Your team, <b>{user.team_name}</b>, doesn&rsquo;t have an active subscription right now. Please ask your team owner to start it.</p>
  );
  else if (waiting) body = (
    <div className="alert ok" role="status">Thank you! Your payment went through. Switching on your subscription now…</div>
  );
  else if (active) body = (
    <>
      <div className="alert ok" role="status">
        {s.status === 'trialing' ? 'Your free trial is on.' : 'Your GoMichi subscription is active.'}{' '}
        {s.cancel_at_period_end
          ? <>It is cancelled and stays on until <b>{longDate(s.current_period_end)}</b>. You won't be charged again.</>
          : <>Next payment of {priceLabel(PRICES.solo, paidCur)} {taxNote(paidCur)} on <b>{longDate(s.current_period_end)}</b>.</>}
        {s.team_covers && <> Your team, {s.team_name}, now pays for GoMichi: cancel this Solo plan below so you don&rsquo;t pay twice.</>}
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
  else if (s.beta?.offer && s.ready) body = (
    <>
      {s.beta.active
        ? <div className="alert ok" role="status">You&rsquo;re a GoMichi beta tester. Your free test runs until <b>{longDate(s.beta.ends_at)}</b> ({daysLeft(s.beta.ends_at)}).</div>
        : <div className="alert ok" role="status">Your free test is over. Thank you for being one of GoMichi&rsquo;s first testers!</div>}
      <p style={{ marginTop: 12 }}>To keep GoMichi, two quick steps. Your first <b>{s.beta.free_months} months are free</b> as a thank you.</p>
      <ol className="beta-steps">
        <li className={s.beta.feedback_done ? 'done' : ''}>
          <b>Tell Troy how it went.</b> About 3 minutes.
          {s.beta.feedback_done
            ? <div className="small muted">Done. Thank you! <Link className="link" to="/beta/feedback">Change my answers</Link></div>
            : <Link className="btn primary block" style={{ marginTop: 8 }} to="/beta/feedback">Fill in the feedback survey</Link>}
        </li>
        <li className={s.beta.feedback_done ? '' : 'later'}>
          <b>Subscribe: {s.beta.free_months} months free.</b> Then {priceLabel(PRICES.solo, cur)} a month, {taxNote(cur)}.
          <div className="chips" role="radiogroup" aria-label="Currency" style={{ margin: '8px 0 4px' }}>
            <span className="small muted">Pay in:</span>
            {[['cad', 'Canadian dollars'], ['usd', 'US dollars']].map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={cur === k} className={'chip' + (cur === k ? ' on' : '')}
                onClick={() => { setCur(k); saveCurrency(k); }}>{l}</button>
            ))}
          </div>
          <button className="btn primary block" disabled={busy || !s.beta.feedback_done} onClick={() => go(() => api.startCheckout(cur, 'beta'))}>
            {busy ? 'Opening secure checkout…' : s.beta.feedback_done ? `Start my ${s.beta.free_months} free months` : 'Fill in the survey first'}
          </button>
          <p className="small muted">You add a card on Stripe&rsquo;s secure page, but nothing is charged for {s.beta.free_months} months. Cancel any time before then and you pay nothing. By subscribing you agree to the{' '}
            <a className="link" href="/legal/terms" target="_blank" rel="noreferrer">Terms of Service</a>.</p>
        </li>
      </ol>
    </>
  );
  else if (s.comped && !gate) body = (
    <div className="alert ok" role="status">Your account is free as one of GoMichi's founding members. There's nothing to pay.</div>
  );
  else if (!s.ready) body = <p className="muted">Subscriptions are opening soon.</p>;
  else body = (
    <>
      <div className="price"><span className="amt">{priceLabel(PRICES.solo, cur)}</span> <span className="muted">a month, {taxNote(cur)}</span></div>
      <div className="chips" role="radiogroup" aria-label="Currency" style={{ margin: '8px 0 4px' }}>
        <span className="small muted">Pay in:</span>
        {[['cad', 'Canadian dollars'], ['usd', 'US dollars']].map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={cur === k} className={'chip' + (cur === k ? ' on' : '')}
            onClick={() => { setCur(k); saveCurrency(k); }}>{l}</button>
        ))}
      </div>
      <ul className="small" style={{ paddingLeft: 18, lineHeight: 1.6 }}>
        <li>Route planning, customers, follow-ups, expenses, mileage and your own contact book</li>
        <li>{cur === 'usd' ? 'US sales tax is added at checkout only where it applies' : 'Tax is added at checkout for your province: $33.89 a month in Ontario with 13% HST'}</li>
        <li>Renews automatically every month until you cancel</li>
        <li>Cancel any time and keep using GoMichi to the end of the month you paid for</li>
        <li>Paid months are not refunded</li>
      </ul>
      <button className="btn primary block" disabled={busy} onClick={() => go(() => api.startCheckout(cur))}>
        {busy ? 'Opening secure checkout…' : `Subscribe for ${priceLabel(PRICES.solo, cur)} a month`}
      </button>
      {!gate && !user.team_id && <p className="small muted">Buying for a whole team? <Link className="link" to="/team">See the Team plan</Link>, {priceLabel(PRICES.team, cur)} per person with a shared manager dashboard.</p>}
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
      <h1 style={{ marginTop: gate ? 8 : 0 }}>{gate ? (s?.beta?.offer ? 'Thank you for testing GoMichi' : 'Subscribe to keep using GoMichi') : 'Plan & billing'}</h1>
      {gate && !s?.beta?.offer && <p className="muted">Hi {user.full_name?.split(' ')[0] || 'there'}, your account needs an active subscription.</p>}
      {err && s && <div className="alert" role="alert" style={{ margin: '10px 0' }}>{err}</div>}
      <div style={{ marginTop: 12 }}>{body}</div>
      {gate && !user.team_role && !s?.beta?.offer && <p className="small" style={{ marginTop: 14 }}>Running a sales team of 3 to 5? <a className="link" href="/team" onClick={(e) => { e.preventDefault(); navigate('/team'); }}>Ask Troy about a free team test</a>.</p>}
      {gate && <p className="small muted" style={{ marginBottom: 0 }}><a href="#" className="link" onClick={(e) => { e.preventDefault(); onSignOut(); }}>Sign out</a></p>}
    </div>
  );
  /* The downloads sit under the plan on both screens. On the lapsed-account
     screen they are the one thing that still works without paying. */
  return gate
    ? <div className="login"><div className="gate-stack">{card}<DataExport /></div></div>
    : <div className="page">{card}<DataExport style={{ marginTop: 14 }} /></div>;
}
