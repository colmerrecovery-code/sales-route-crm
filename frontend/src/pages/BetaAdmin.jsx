import { useEffect, useState } from 'react';
import { api } from '../services/api.js';

/* Troy's beta page (gomichi.app/admin/beta): how many testers, who they are,
   their feedback and quotes, and the team requests waiting for his call. */
const d = (x) => x ? new Date(x).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '';
const PAYING = ['active', 'trialing', 'past_due'];

export default function BetaAdmin() {
  const [a, setA] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = () => api.betaAdmin().then(setA).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  async function decide(q, yes) {
    if (!window.confirm(yes ? `Approve the team test for ${q.company}? Their 30 free days start now, and ${q.contact_name} gets an email.` : `Decline ${q.company}'s request?`)) return;
    setBusy(q.id);
    try { await api.decideTeamRequest(q.id, yes); await load(); } catch (e) { setErr(e.message); } finally { setBusy(null); }
  }

  if (!a) return <div className="page"><div className="card"><p className="muted">{err || 'Loading…'}</p></div></div>;
  const pending = a.requests.filter((q) => q.status === 'pending');
  return (
    <div className="page beta-admin">
      <div className="card">
        <h1 style={{ marginTop: 0 }}>GoMichi beta</h1>
        <p><span className="big">{a.counts.testers} of {a.counts.limit}</span> solo testers. {a.counts.open
          ? <>The free beta is <b>open</b>: {a.counts.spots_left} spots left.</>
          : <>The free beta is <b>closed</b>. New sign-ups need a paid plan.</>}</p>
        <p className="small muted">Each tester gets {a.days} free days. When it ends, GoMichi emails them to fill in the survey and subscribe, with the first {a.free_months} months free.</p>
        {err && <div className="alert" role="alert">{err}</div>}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h2 style={{ marginTop: 0 }}>Team requests {pending.length > 0 && <span className="muted">({pending.length} waiting for your call)</span>}</h2>
        {a.requests.length === 0 ? <p className="muted">No team requests yet.</p> : (
          <table><thead><tr><th>Company</th><th>Contact</th><th>On the road</th><th></th></tr></thead><tbody>
            {a.requests.map((q) => (
              <tr key={q.id}>
                <td><b>{q.company}</b><div className="small muted">{d(q.created_at)}</div>{q.notes && <div className="small">{q.notes}</div>}</td>
                <td>{q.contact_name} ({q.contact_role})<div><a className="link" href={`tel:${q.phone}`}>{q.phone}</a></div><div className="small"><a className="link" href={`mailto:${q.email}`}>{q.email}</a></div></td>
                <td>{q.team_size}</td>
                <td>{q.status === 'pending' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <button className="btn primary" disabled={busy === q.id} onClick={() => decide(q, true)}>Approve</button>
                    <button className="btn ghost" disabled={busy === q.id} onClick={() => decide(q, false)}>Decline</button>
                  </div>) : <span className="muted">{q.status === 'approved' ? 'Approved' : 'Declined'} {d(q.decided_at)}</span>}</td>
              </tr>))}
          </tbody></table>)}
        {a.teams.length > 0 && <>
          <h3>Teams testing</h3>
          <table><tbody>{a.teams.map((t) => (
            <tr key={t.id}><td><b>{t.name}</b></td><td>{t.people} {t.people === 1 ? 'person' : 'people'}</td>
              <td>{PAYING.includes(t.subscription_status) ? 'Subscribed' : `Free test until ${d(t.beta_ends_at)}`}</td></tr>))}</tbody></table>
        </>}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h2 style={{ marginTop: 0 }}>Solo testers</h2>
        {a.testers.length === 0 ? <p className="muted">No testers yet.</p> : (
          <table><thead><tr><th>Name</th><th>Test ends</th><th>Survey</th><th>Plan</th></tr></thead><tbody>
            {a.testers.map((u) => (
              <tr key={u.id}><td>{u.full_name}{u.beta_uncounted && <span className="small muted"> (friend, not counted)</span>}<div className="small"><a className="link" href={`mailto:${u.email}`}>{u.email}</a></div></td>
                <td>{d(u.beta_ends_at)}</td><td>{u.feedback_done ? 'Done' : '-'}</td>
                <td>{PAYING.includes(u.subscription_status) ? (u.subscription_status === 'trialing' ? 'Free months on' : 'Paying') : '-'}</td></tr>))}
          </tbody></table>)}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h2 style={{ marginTop: 0 }}>Feedback and quotes</h2>
        <p className="small muted">Everyone here gave permission to be quoted. When you post a quote, say they were a GoMichi beta tester who got free months.</p>
        {a.feedback.length === 0 ? <p className="muted">No feedback yet.</p> : a.feedback.map((f) => (
          <div key={f.id} style={{ borderTop: '1px solid var(--line)', padding: '12px 0' }}>
            <div><b>{f.rating}/10</b> overall &middot; would recommend {f.recommend}/10 &middot; <span className="muted">{d(f.created_at)}, {f.email}</span></div>
            <p className="quote">&ldquo;{f.quote}&rdquo; <br /><span className="small">&mdash; {[f.display_name, f.display_title, f.display_company].filter(Boolean).join(', ')}, GoMichi beta tester</span></p>
            {f.used?.length > 0 && <div className="small muted">Used: {f.used.join(', ')}</div>}
            {f.liked && <p className="small"><b>Liked:</b> {f.liked}</p>}
            {f.confusing && <p className="small"><b>Confusing:</b> {f.confusing}</p>}
            {f.missing && <p className="small"><b>Missing:</b> {f.missing}</p>}
          </div>))}
      </div>
    </div>
  );
}
