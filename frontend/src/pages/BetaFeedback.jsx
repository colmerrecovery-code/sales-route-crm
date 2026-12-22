import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Lockup } from '../components/Icons.jsx';

/* The end-of-test survey for GoMichi beta testers (Troy, Dec 21 2026).
   Filling it in, including permission to quote them, unlocks the thank-you:
   the first 3 months of the paid plan free. */
const FEATURES = [
  ['routes', 'Route planning'], ['customers', 'Customers'], ['contacts', 'Contacts'], ['followups', 'Follow-up reminders'],
  ['emails', 'Follow-up emails'], ['map', 'Map'], ['expenses', 'Receipts and expenses'], ['mileage', 'Mileage log'],
  ['team', 'Team dashboard'],
];

function Scale({ label, hint, from, value, onChange }) {
  const nums = Array.from({ length: 11 - from }, (_, i) => i + from);
  return (
    <fieldset className="beta-scale">
      <legend><b>{label}</b>{hint && <span className="small muted"> {hint}</span>}</legend>
      <div className="beta-scale-row">
        {nums.map((n) => (
          <button key={n} type="button" className={'chip' + (value === n ? ' on' : '')} aria-pressed={value === n} onClick={() => onChange(n)}>{n}</button>
        ))}
      </div>
    </fieldset>
  );
}

export default function BetaFeedback({ user, gate, onSignOut }) {
  const [f, setF] = useState(null);
  const [consentText, setConsentText] = useState('');
  const [months, setMonths] = useState(3);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.betaFeedback().then((r) => {
      const x = r.feedback;
      setConsentText(r.consent_text); setMonths(r.free_months);
      setF({
        rating: x?.rating ?? null, recommend: x?.recommend ?? null, used: x?.used || [],
        liked: x?.liked || '', confusing: x?.confusing || '', missing: x?.missing || '', quote: x?.quote || '',
        display_name: x?.display_name || user.full_name || '', display_title: x?.display_title || '',
        display_company: x?.display_company || '', consent: !!x?.consent,
      });
    }).catch((e) => setErr(e.message));
  }, []);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggle = (k) => setF({ ...f, used: f.used.includes(k) ? f.used.filter((x) => x !== k) : [...f.used, k] });

  async function submit(e) {
    e.preventDefault(); setErr(null);
    if (f.rating == null || f.recommend == null) { setErr('Please pick a number for both questions at the top.'); return; }
    if (!f.consent) { setErr('Please tick the box to give permission to quote you.'); return; }
    setBusy(true);
    try { await api.sendBetaFeedback(f); setDone(true); window.scrollTo(0, 0); }
    catch (e2) { setErr(e2.message); }
    finally { setBusy(false); }
  }

  let body;
  if (!f) body = <p className="muted">{err || 'Loading…'}</p>;
  else if (done) body = (
    <>
      <div className="alert ok" role="status"><b>Thank you!</b> Your feedback went straight to Troy.</div>
      <p style={{ marginTop: 14 }}>Last step: start your plan. Your first <b>{months} months are free</b>, and you can cancel any time before then and pay nothing.</p>
      <Link className="btn primary block" to={user.team_role === 'owner' ? '/team' : '/billing'}>{user.team_role === 'owner' ? 'Start my team\u2019s free months' : `Start my ${months} free months`}</Link>
      <p className="small muted" style={{ marginTop: 14 }}>One more favour: if GoMichi helped you, tell a co-worker or friend who works on the road. That&rsquo;s the best thank-you there is.</p>
    </>
  );
  else body = (
    <form onSubmit={submit} className="beta-form">
      <p className="muted">Honest answers help the most, the good and the bad. About 3 minutes.</p>
      <Scale label="1. Overall, how was GoMichi?" hint="(1 = poor, 10 = excellent)" from={1} value={f.rating} onChange={(n) => setF({ ...f, rating: n })} />
      <Scale label="2. How likely are you to recommend GoMichi to someone who works on the road?" hint="(0 = not at all, 10 = for sure)" from={0} value={f.recommend} onChange={(n) => setF({ ...f, recommend: n })} />
      <fieldset>
        <legend><b>3. What did you use?</b> <span className="small muted">Tick all that apply.</span></legend>
        <div className="chips">
          {FEATURES.filter(([k]) => k !== 'team' || user.team_id).map(([k, l]) => (
            <button key={k} type="button" className={'chip' + (f.used.includes(k) ? ' on' : '')} aria-pressed={f.used.includes(k)} onClick={() => toggle(k)}>{l}</button>
          ))}
        </div>
      </fieldset>
      <label className="field"><span><b>4. What did you like most?</b></span><textarea rows={3} value={f.liked} onChange={set('liked')} /></label>
      <label className="field"><span><b>5. Where did you get stuck or confused?</b></span><textarea rows={3} value={f.confusing} onChange={set('confusing')} /></label>
      <label className="field"><span><b>6. What&rsquo;s missing that would make you use it every day?</b></span><textarea rows={3} value={f.missing} onChange={set('missing')} /></label>

      <h2 style={{ marginTop: 22 }}>Your quote</h2>
      <label className="field"><span><b>7. In a sentence or two, what would you tell another rep about GoMichi?</b></span>
        <textarea rows={3} required minLength={10} value={f.quote} onChange={set('quote')} placeholder="For example: GoMichi plans my day in seconds, and I haven't lost a receipt since." /></label>
      <p className="small muted">How you&rsquo;d like to be named with the quote:</p>
      <label className="field"><span>Name</span><input required value={f.display_name} onChange={set('display_name')} /></label>
      <label className="field"><span>Job title <span className="muted">(optional)</span></span><input value={f.display_title} onChange={set('display_title')} placeholder="e.g. Territory Sales Rep" /></label>
      <label className="field"><span>Company <span className="muted">(optional)</span></span><input value={f.display_company} onChange={set('display_company')} /></label>
      <label className="check-row beta-consent">
        <input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />
        <span>{consentText}</span>
      </label>
      {err && <div className="alert" role="alert">{err}</div>}
      <button className="btn primary block" disabled={busy}>{busy ? 'Sending…' : 'Send my feedback'}</button>
    </form>
  );

  const card = (
    <div className="card" style={{ maxWidth: 620 }}>
      {gate && <Lockup />}
      <h1 style={{ marginTop: gate ? 8 : 0 }}>How was your GoMichi test?</h1>
      {body}
      {gate && <p className="small muted" style={{ marginBottom: 0 }}><Link className="link" to="/billing">Back</Link> &middot; <a href="#" className="link" onClick={(e) => { e.preventDefault(); onSignOut(); }}>Sign out</a></p>}
    </div>
  );
  return gate ? <div className="login"><div className="gate-stack">{card}</div></div> : <div className="page">{card}</div>;
}
