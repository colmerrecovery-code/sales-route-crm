import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fetchBlob } from '../services/api.js';
import { Field } from '../components/Badges.jsx';
import { guessCurrency, saveCurrency, PRICES, priceLabel, taxNote } from '../services/currency.js';

/* The Team plan: one shared portal for a company's owner, managers and reps.
   Owner and managers see the dashboard, people, approvals (and the owner,
   billing). A rep sees which team they're on and what the team can see. */

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function range(kind) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  if (kind === 'today') return [ymd(now), ymd(now)];
  if (kind === 'week') { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); const e = new Date(d); e.setDate(d.getDate() + 6); return [ymd(d), ymd(e)]; }
  if (kind === 'month') return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
  if (kind === 'quarter') { const q = Math.floor(m / 3) * 3; return [ymd(new Date(y, q, 1)), ymd(new Date(y, q + 3, 0))]; }
  return [ymd(new Date(y, 0, 1)), ymd(new Date(y, 11, 31))];
}
const PERIODS = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year']];
const ROLE = { owner: 'Owner', manager: 'Manager', rep: 'Rep' };
const money = (n) => '$' + (Number(n) || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateWord = (d) => d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
const timeWord = (d) => d ? new Date(d).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }) : '';
const issue = (e) => (e.issues && Object.values(e.issues).flat()[0]) || e.message;

export default function Team({ user, onUserChange }) {
  const [t, setT] = useState(null);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState('dash');
  const load = () => api.team().then(setT).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  const refreshUser = async () => onUserChange?.(await api.me());

  if (!t) return <div className="page"><p className="muted">{err || 'Loading\u2026'}</p></div>;
  if (!t.team) return t.approval
    ? <TeamRequest request={t.request} onSent={load} minSeats={t.min_seats} />
    : <NoTeam onMade={async () => { await load(); await refreshUser(); }} minSeats={t.min_seats} />;

  const lead = t.role === 'owner' || t.role === 'manager';
  return (
    <div className="page team-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Team plan</div>
          <h1 style={{ margin: 0 }}>{t.team.name}</h1>
          <div className="small muted">You&rsquo;re the {ROLE[t.role].toLowerCase()} &middot; {t.members.length} {t.members.length === 1 ? 'person' : 'people'}</div>
        </div>
      </div>
      {!t.team.paid && t.team.beta_active && <div className="alert ok" role="status" style={{ marginBottom: 14 }}>Your team&rsquo;s free GoMichi test runs until <b>{dateWord(t.team.beta_ends_at)}</b>.</div>}
      {!t.team.paid && !t.team.beta_active && t.billing_required && <UnpaidNote t={t} />}
      {lead ? (
        <>
          <div className="team-tabs" role="tablist">
            {[['dash', 'Dashboard'], ['people', 'People'], ['approve', 'Approvals'], ...(t.role === 'owner' ? [['billing', 'Billing']] : [])].map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={'team-tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>
          {tab === 'dash' && <Dashboard t={t} />}
          {tab === 'people' && <People t={t} reload={load} />}
          {tab === 'approve' && <Approvals />}
          {tab === 'billing' && <TeamBilling t={t} />}
        </>
      ) : <RepView t={t} onLeft={async () => { await load(); await refreshUser(); }} />}
    </div>
  );
}

/* ---------- No team yet ---------- */
function NoTeam({ onMade, minSeats }) {
  const [name, setName] = useState('');
  const [cur, setCur] = useState(guessCurrency);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function make(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { saveCurrency(cur); await api.createTeam(name, cur); await onMade(); }
    catch (x) { setErr(issue(x)); setBusy(false); }
  }
  return (
    <div className="page">
      <div className="card" style={{ maxWidth: 620 }}>
        <div className="eyebrow">Team plan</div>
        <h1 style={{ marginTop: 4 }}>Put your whole team on GoMichi</h1>
        <p>One shared portal for your reps, managers and owners. Everyone plans their routes and follow-ups as usual, and managers see the whole team in one place.</p>
        <ul className="team-list">
          <li><b>Dashboard:</b> each person&rsquo;s visits, calls, emails, follow-ups, route stops and kilometres, by day, week, month, quarter or year.</li>
          <li><b>Coaching:</b> see who&rsquo;s falling behind on follow-ups, and open anyone&rsquo;s activity and notes.</li>
          <li><b>Approvals:</b> approve expenses and mileage right in GoMichi.</li>
          <li><b>Your customers stay yours:</b> when someone leaves, their customers and history move to a teammate.</li>
        </ul>
        <div className="price" style={{ margin: '10px 0' }}><span className="amt">{priceLabel(PRICES.team, cur)}</span> <span className="muted">per person a month, {taxNote(cur)}. {minSeats} people minimum.</span></div>
        <CurrencyPick cur={cur} setCur={setCur} />
        <form onSubmit={make} style={{ marginTop: 14 }}>
          <Field label="Your company name">
            <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Acme Supply Ltd." required />
          </Field>
          <button className="btn primary block" disabled={busy}>{busy ? 'Creating\u2026' : 'Create my team'}</button>
          {err && <div className="alert" role="alert" style={{ marginTop: 10 }}>{err}</div>}
        </form>
        <p className="small muted" style={{ marginBottom: 0 }}>Joining someone else&rsquo;s team? Ask your manager to invite you. The invitation comes by email.</p>
      </div>
    </div>
  );
}

/* During the beta a team starts with a request: Troy phones the owner or
   manager to check the team fits (3 to 5 people on the road), then approves it. */
function TeamRequest({ request, onSent, minSeats }) {
  const [f, setF] = useState({ company: '', contact_name: '', contact_role: 'owner', phone: '', team_size: '', notes: '' });
  const [cur, setCur] = useState(guessCurrency);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function send(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api.requestTeam({ ...f, team_size: Number(f.team_size), currency: cur }); await onSent(); }
    catch (x) { setErr(issue(x)); setBusy(false); }
  }
  const pending = request?.status === 'pending';
  return (
    <div className="page">
      <div className="card" style={{ maxWidth: 620 }}>
        <div className="eyebrow">Team plan beta</div>
        <h1 style={{ marginTop: 4 }}>Test GoMichi with your whole team</h1>
        {pending ? (
          <div className="alert ok" role="status">Thank you! Your request for <b>{request.company}</b> is with Troy. He&rsquo;ll call you soon to set up your team&rsquo;s free test.</div>
        ) : (
          <>
            <p>I&rsquo;m looking for a few businesses with <b>3 to 5 people on the road</b> to test the Team plan free for 30 days, then get <b>3 more months free</b> as a thank you. Tell me about your team, and I&rsquo;ll give you a call.</p>
            <ul className="team-list">
              <li><b>Dashboard:</b> each person&rsquo;s visits, calls, emails, follow-ups, route stops and kilometres.</li>
              <li><b>Approvals:</b> approve expenses and mileage right in GoMichi.</li>
              <li><b>Your customers stay yours:</b> when someone leaves, their customers move to a teammate.</li>
            </ul>
            {request?.status === 'declined' && <div className="alert warn" role="status">Thanks for your interest in the team test. Troy will be in touch about when the Team plan opens.</div>}
            <form onSubmit={send} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
              <Field label="Company name"><input required value={f.company} onChange={set('company')} placeholder="e.g. Acme Supply Ltd." /></Field>
              <Field label="Your name"><input required value={f.contact_name} onChange={set('contact_name')} /></Field>
              <div className="chips" role="radiogroup" aria-label="Your role">
                <span className="small muted">I&rsquo;m the:</span>
                {[['owner', 'Owner'], ['manager', 'Sales manager']].map(([k, l]) => (
                  <button key={k} type="button" role="radio" aria-checked={f.contact_role === k} className={'chip' + (f.contact_role === k ? ' on' : '')} onClick={() => setF({ ...f, contact_role: k })}>{l}</button>
                ))}
              </div>
              <Field label="Phone number Troy can call"><input required type="tel" value={f.phone} onChange={set('phone')} /></Field>
              <Field label="How many people are on the road?"><input required type="number" min="1" inputMode="numeric" value={f.team_size} onChange={set('team_size')} /></Field>
              <Field label="Anything else Troy should know? (optional)"><textarea rows={3} value={f.notes} onChange={set('notes')} placeholder="e.g. what you sell, where your reps travel" /></Field>
              <CurrencyPick cur={cur} setCur={setCur} />
              <button className="btn primary block" disabled={busy}>{busy ? 'Sending…' : 'Ask for a team test'}</button>
              {err && <div className="alert" role="alert">{err}</div>}
            </form>
          </>
        )}
        <p className="small muted" style={{ marginBottom: 0, marginTop: 12 }}>Joining someone else&rsquo;s team? Ask your manager to invite you. The invitation comes by email.</p>
      </div>
    </div>
  );
}

function CurrencyPick({ cur, setCur }) {
  return (
    <div className="chips" role="radiogroup" aria-label="Currency">
      <span className="small muted">Pay in:</span>
      {[['cad', 'Canadian dollars'], ['usd', 'US dollars']].map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={cur === k} className={'chip' + (cur === k ? ' on' : '')}
          onClick={() => { setCur(k); saveCurrency(k); }}>{l}</button>
      ))}
    </div>
  );
}

function UnpaidNote({ t }) {
  if (t.role === 'owner') return <div className="alert" role="status" style={{ marginBottom: 14 }}>Your team&rsquo;s subscription isn&rsquo;t on yet. Open <b>Billing</b> to start it.</div>;
  return <div className="alert" role="status" style={{ marginBottom: 14 }}>Your team&rsquo;s subscription isn&rsquo;t on yet. Your team owner can start it.</div>;
}

/* ---------- Dashboard ---------- */
function Dashboard({ t }) {
  const [p, setP] = useState('week');
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null);
  const [from, to] = useMemo(() => range(p), [p]);
  useEffect(() => {
    setD(null); setErr(null);
    api.teamOverview(from, to, ymd(new Date())).then(setD).catch(e => setErr(e.message));
  }, [from, to]);
  const sum = (k) => (d?.people || []).reduce((a, x) => a + (Number(x[k]) || 0), 0);
  return (
    <>
      <div className="chips" style={{ marginBottom: 14 }}>
        {PERIODS.map(([k, l]) => <button key={k} className={'chip' + (p === k ? ' on' : '')} onClick={() => setP(k)}>{l}</button>)}
      </div>
      {err && <div className="alert">{err}</div>}
      {!d ? <p className="muted">Loading&hellip;</p> : (
        <>
          <div className="stats team-stats">
            <Stat label="Visits" v={sum('visits')} />
            <Stat label="Calls" v={sum('calls')} />
            <Stat label="Emails" v={sum('emails')} />
            <Stat label="Follow-ups done" v={sum('followups_done')} />
            <Stat label="Follow-ups overdue" v={sum('followups_overdue')} bad={sum('followups_overdue') > 0} />
            <Stat label="Business km" v={sum('business_km').toLocaleString('en-CA')} />
          </div>
          {d.approvals_waiting > 0 && <div className="alert ok" style={{ margin: '12px 0' }}>{d.approvals_waiting} expense and mileage {d.approvals_waiting === 1 ? 'item is' : 'items are'} waiting for approval. Open <b>Approvals</b>.</div>}
          <h2 style={{ margin: '18px 0 8px' }}>Each person</h2>
          <div className="team-people">
            {d.people.map(x => (
              <button key={x.id} className="team-person" onClick={() => setOpen(x)}>
                <div className="team-person-head">
                  <div><b>{x.full_name}</b> <span className="small muted">{ROLE[x.role]}</span></div>
                  <span className="small muted">{x.last_activity ? 'Last touch ' + dateWord(x.last_activity) : 'No touches logged yet'}</span>
                </div>
                <div className="team-nums">
                  <Num l="Visits" v={x.visits} /><Num l="Calls" v={x.calls} /><Num l="Emails" v={x.emails} />
                  <Num l="Stops" v={`${x.stops_visited}/${x.stops_planned}`} />
                  <Num l="Follow-ups done" v={x.followups_done} />
                  <Num l="Overdue" v={x.followups_overdue} bad={x.followups_overdue > 0} />
                  <Num l="Business km" v={x.business_km.toLocaleString('en-CA')} />
                  <Num l="Expenses" v={money(x.expenses_total)} />
                </div>
                <div className="small link">See {x.full_name.split(' ')[0]}&rsquo;s activity &rsaquo;</div>
              </button>
            ))}
          </div>
          <Uncovered />
          <p className="small muted">Stops = customers visited out of those planned on their road trips. Personal kilometres are never shown day by day.</p>
        </>
      )}
      {open && <Activity person={open} from={from} to={to} onClose={() => setOpen(null)} />}
    </>
  );
}
/* Customers nobody has covered, today: overdue first, then never contacted. */
function Uncovered() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => { api.teamUncovered(ymd(new Date())).then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return <div className="alert">{err}</div>;
  if (!d) return null;
  const rows = all ? d.customers : d.customers.slice(0, 10);
  return (
    <div className="card" style={{ margin: '14px 0' }}>
      <h2 style={{ margin: '0 0 4px' }}>Not covered</h2>
      <p className="small muted" style={{ marginTop: 0 }}>{d.overdue} overdue for a visit &middot; {d.never} never contacted. As of today.</p>
      {!d.customers.length && <p className="good">Everyone is covered.</p>}
      {rows.map((c) => (
        <div key={c.id} className="li-row">
          <span className={'pill ' + (c.why === 'overdue' ? 'red' : 'amber')}>{c.why === 'overdue' ? 'Overdue' : 'Never'}</span>
          <div><b>{c.name}</b><div className="small muted">{[c.city, c.why === 'overdue' ? `due ${dateWord(c.due_on)}` : 'no contact logged'].filter(Boolean).join(' \u00b7 ')}</div></div>
          <span className="small">{c.rep}</span>
        </div>
      ))}
      {d.customers.length > 10 && <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${d.customers.length} of them`}</button>}
      {d.overdue + d.never > d.customers.length && all && <p className="small muted">Showing the first {d.customers.length}.</p>}
    </div>
  );
}
const Stat = ({ label, v, bad }) => (
  <div className="stat"><div><div className="label">{label}</div><div className="big num" style={bad ? { color: 'var(--red)' } : undefined}>{v}</div></div></div>
);
const Num = ({ l, v, bad }) => <div className="team-num"><div className="small muted">{l}</div><div className={'num' + (bad ? ' bad' : '')}><b>{v}</b></div></div>;

const KIND = { visit: 'Visit', call: 'Call', email: 'Email', note: 'Note' };
function Activity({ person, from, to, onClose }) {
  const [a, setA] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api.teamActivity(person.id, from, to).then(setA).catch(e => setErr(e.message)); }, [person.id, from, to]);
  return (
    <>
      <div className="drawer-bg" onClick={onClose} />
      <div className="drawer" role="dialog" aria-label={`${person.full_name}'s activity`}>
        <div className="drawer-head">
          <div><h2 style={{ margin: 0 }}>{person.full_name}</h2><div className="small muted">{dateWord(from)}{from !== to ? ` to ${dateWord(to)}` : ''}</div></div>
          <button className="btn sm ghost" onClick={onClose}>Close</button>
        </div>
        {err && <div className="alert">{err}</div>}
        {!a ? <p className="muted">Loading&hellip;</p> : (
          <>
            <h3>Calls, visits, emails and notes ({a.touches.length})</h3>
            {a.touches.length ? <div className="list">{a.touches.map(x => (
              <div key={x.id} className="list-item team-touch">
                <div><b>{KIND[x.kind]}</b> &middot; {x.company}{x.city ? `, ${x.city}` : ''}</div>
                <div className="small muted">{dateWord(x.occurred_at)} {timeWord(x.occurred_at)}</div>
                {(x.summary || x.outcome) && <div className="small">{[x.summary, x.outcome].filter(Boolean).join(' \u2014 ')}</div>}
              </div>))}</div> : <p className="small muted">Nothing logged for these dates.</p>}

            <h3>Route stops ({a.stops.length})</h3>
            {a.stops.length ? <div className="list">{a.stops.map(x => (
              <div key={x.id} className="list-item team-touch">
                <div>{x.visited ? '\u2713 ' : x.cancelled ? '\u2715 ' : ''}<b>{x.company}</b>{x.city ? `, ${x.city}` : ''}</div>
                <div className="small muted">{dateWord(x.day)}{x.planned_arrival ? ` at ${timeWord(x.planned_arrival)}` : ''} &middot; {x.trip} &middot; {x.visited ? 'Visited' : x.cancelled ? 'Cancelled by customer' : 'Not visited yet'}</div>
              </div>))}</div> : <p className="small muted">No route stops planned for these dates.</p>}

            <h3>Follow-ups</h3>
            {a.follow_ups.length ? <div className="list">{a.follow_ups.map(x => (
              <div key={x.id} className="list-item team-touch">
                <div><b>{x.company_name || x.client_name || 'Follow-up'}</b>{x.note ? ` \u2014 ${x.note}` : ''}</div>
                <div className={'small ' + (x.done_at ? 'muted' : 'bad')}>{x.done_at ? `Done ${dateWord(x.done_at)}` : `Due ${dateWord(x.due_on)}, not done yet`}</div>
              </div>))}</div> : <p className="small muted">No follow-ups for these dates.</p>}

            <h3>Mileage</h3>
            {a.mileage.length ? <div className="list">{a.mileage.map(x => (
              <div key={x.log_date + x.vehicle} className="list-item team-touch">
                <div><b>{x.business_km ?? '\u2013'} business km</b> &middot; {dateWord(x.log_date)} &middot; {x.vehicle}</div>
                {(x.destinations || x.purpose) && <div className="small muted">{[x.purpose, x.destinations].filter(Boolean).join(': ')}</div>}
              </div>))}</div> : <p className="small muted">No mileage logged for these dates.</p>}
            {a.personal_km_total > 0 && <p className="small muted">Personal driving for these dates: {a.personal_km_total} km in total.</p>}
          </>
        )}
      </div>
    </>
  );
}

/* ---------- People ---------- */
function People({ t, reload }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('rep');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const owner = t.role === 'owner';

  async function invite(e) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api.inviteToTeam(email, role); setMsg({ ok: true, text: `Invitation sent to ${email}.` }); setEmail(''); await reload(); }
    catch (x) { setMsg({ ok: false, text: issue(x) }); }
    finally { setBusy(false); }
  }
  async function changeRole(id, r) {
    try { await api.setTeamRole(id, r); await reload(); } catch (x) { setMsg({ ok: false, text: issue(x) }); }
  }
  return (
    <>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Invite someone</h2>
        <p className="small muted">They get an email with a link. They sign in, or create an account, with that same email address.</p>
        <form onSubmit={invite} className="team-invite">
          <input type="email" required placeholder="Their work email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="off" />
          {owner ? (
            <select value={role} onChange={e => setRole(e.target.value)} aria-label="Role">
              <option value="rep">Rep</option><option value="manager">Manager</option>
            </select>
          ) : <span className="small muted">as a rep</span>}
          <button className="btn primary" disabled={busy}>{busy ? 'Sending\u2026' : 'Send invitation'}</button>
        </form>
        {msg && <div className={'alert' + (msg.ok ? ' ok' : '')} style={{ marginTop: 10 }}>{msg.text}</div>}
        <p className="small muted" style={{ marginBottom: 0 }}>Your plan counts everyone on the team, {t.min_seats} people minimum. Adding or removing someone adjusts the next bill.</p>
      </div>

      {t.invites.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <h2 style={{ marginTop: 0 }}>Waiting to join</h2>
          <div className="list">{t.invites.map(i => (
            <div key={i.id} className="list-item team-row">
              <div><b>{i.email}</b><div className="small muted">{ROLE[i.role]} &middot; invited {dateWord(i.created_at)}</div></div>
              <button className="btn sm ghost" onClick={async () => { await api.cancelInvite(i.id); await reload(); }}>Cancel</button>
            </div>))}</div>
        </div>
      )}

      <div className="card" style={{ marginTop: 14 }}>
        <h2 style={{ marginTop: 0 }}>On the team</h2>
        <div className="list">{t.members.map(x => (
          <div key={x.id} className="list-item team-row">
            <div><b>{x.full_name}</b>{x.id === t.me && <span className="small muted"> (you)</span>}<div className="small muted">{x.email}</div></div>
            <div className="team-row-actions">
              {owner ? (
                <select value={x.role} onChange={e => changeRole(x.id, e.target.value)} aria-label={`Role for ${x.full_name}`}>
                  <option value="rep">Rep</option><option value="manager">Manager</option><option value="owner">Owner</option>
                </select>
              ) : <span className="small">{ROLE[x.role]}</span>}
              {x.id !== t.me && (owner || x.role === 'rep') && <button className="btn sm ghost danger" onClick={() => setRemoving(x)}>Remove</button>}
            </div>
          </div>))}</div>
      </div>
      {removing && <RemoveDialog t={t} person={removing} onClose={() => setRemoving(null)} onDone={async () => { setRemoving(null); await reload(); }} />}
    </>
  );
}

function RemoveDialog({ t, person, onClose, onDone, leaving }) {
  const others = t.members.filter(m => m.id !== person.id);
  const [to, setTo] = useState(others.find(m => m.role === 'owner')?.id || others[0]?.id || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function go() {
    setBusy(true); setErr(null);
    try { await api.removeFromTeam(person.id, to); await onDone(); } catch (x) { setErr(issue(x)); setBusy(false); }
  }
  return (
    <>
      <div className="drawer-bg" onClick={onClose} />
      <div className="drawer" role="dialog" aria-label={leaving ? 'Leave the team' : `Remove ${person.full_name}`}>
        <h2 style={{ marginTop: 0 }}>{leaving ? `Leave ${t.team.name}?` : `Remove ${person.full_name}?`}</h2>
        <p>{leaving ? 'The customers you added while on the team stay with the team.' : `The customers ${person.full_name.split(' ')[0]} added while on the team stay with ${t.team.name}.`} Choose who takes them over, with their contacts and follow-ups.</p>
        <Field label="Give their customers to">
          <select value={to} onChange={e => setTo(e.target.value)}>
            {others.map(m => <option key={m.id} value={m.id}>{m.full_name} ({ROLE[m.role]})</option>)}
          </select>
        </Field>
        <p className="small muted">{leaving ? 'You' : person.full_name.split(' ')[0]} keep{leaving ? '' : 's'} a GoMichi account and any customers from before joining the team.{leaving ? ' To keep using GoMichi after leaving, you\u2019ll need your own Solo plan.' : ''}</p>
        {err && <div className="alert" role="alert">{err}</div>}
        <div className="row" style={{ gap: 10, marginTop: 10 }}>
          <button className="btn danger" disabled={busy || !to} onClick={go}>{busy ? 'Working\u2026' : leaving ? 'Leave the team' : 'Remove from team'}</button>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </>
  );
}

/* ---------- Approvals ---------- */
function Approvals() {
  const [a, setA] = useState(null);
  const [err, setErr] = useState(null);
  const [photo, setPhoto] = useState(null);
  const load = () => api.teamApprovals().then(setA).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  async function ok(kind, id) {
    try { await api.approve(kind, id); await load(); } catch (x) { setErr(issue(x)); }
  }
  async function view(id) {
    try { setPhoto(URL.createObjectURL(await fetchBlob(`/team/approvals/expense/${id}/receipt`))); } catch (x) { setErr(issue(x)); }
  }
  if (!a) return <p className="muted">{err || 'Loading\u2026'}</p>;
  return (
    <>
      {err && <div className="alert">{err}</div>}
      <p className="small muted">These were ticked <b>Submitted</b> by your team. Approve them here; the person still ticks <b>Paid</b> when they get their money back.</p>
      <h2>Expenses ({a.expenses.length})</h2>
      {a.expenses.length ? <div className="list">{a.expenses.map(x => (
        <div key={x.id} className="list-item team-row">
          <div>
            <b>{money(x.total)}</b> {x.currency && x.currency !== 'CAD' ? x.currency : ''} &middot; {x.vendor || x.category}
            <div className="small muted">{x.who} &middot; {dateWord(x.spent_on)} &middot; {x.category}{x.purpose ? ` \u2014 ${x.purpose}` : ''}</div>
            <div className="small muted">Cost {money(x.cost)} + tip {money(x.tip)} + tax {money(x.tax)}{x.attendees ? ` \u00b7 With: ${x.attendees}` : ''}</div>
          </div>
          <div className="team-row-actions">
            {x.has_receipt && <button className="btn sm ghost" onClick={() => view(x.id)}>Receipt</button>}
            <button className="btn sm primary" onClick={() => ok('expense', x.id)}>Approve</button>
          </div>
        </div>))}</div> : <p className="small muted">No expenses waiting.</p>}
      <h2>Mileage ({a.mileage.length})</h2>
      {a.mileage.length ? <div className="list">{a.mileage.map(x => (
        <div key={x.id} className="list-item team-row">
          <div><b>{x.business_km ?? '\u2013'} business km</b> &middot; {x.who}
            <div className="small muted">{dateWord(x.log_date)} &middot; {x.vehicle}{x.purpose ? ` \u00b7 ${x.purpose}` : ''}{x.destinations ? `: ${x.destinations}` : ''}</div></div>
          <div className="team-row-actions"><button className="btn sm primary" onClick={() => ok('mileage', x.id)}>Approve</button></div>
        </div>))}</div> : <p className="small muted">No mileage waiting.</p>}
      {photo && (
        <>
          <div className="drawer-bg" onClick={() => setPhoto(null)} />
          <div className="drawer" role="dialog" aria-label="Receipt photo">
            <div className="drawer-head"><h2 style={{ margin: 0 }}>Receipt</h2><button className="btn sm ghost" onClick={() => setPhoto(null)}>Close</button></div>
            <img src={photo} alt="Receipt" style={{ width: '100%', borderRadius: 12 }} />
          </div>
        </>
      )}
    </>
  );
}

/* ---------- Billing (owner) ---------- */
function TeamBilling({ t }) {
  const [cur, setCur] = useState(t.team.currency || guessCurrency());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const seats = Math.max(t.min_seats, t.members.length);
  const total = (seats * PRICES.team).toFixed(2);
  async function go(fn) {
    setBusy(true); setErr(null);
    try { const { url } = await fn(); window.location.href = url; } catch (x) { setErr(issue(x)); setBusy(false); }
  }
  const curShown = t.team.currency || cur;
  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <h2 style={{ marginTop: 0 }}>Team billing</h2>
      {t.team.comped ? <div className="alert ok">Your team uses GoMichi free as a founding team. There&rsquo;s nothing to pay.</div>
        : t.team.paid ? (
          <>
            <div className="alert ok">Your team subscription is on: {seats} {seats === 1 ? 'seat' : 'seats'} at {priceLabel(PRICES.team, curShown)} each, {taxNote(curShown)}.
              {t.team.cancel_at_period_end ? ` It is cancelled and ends on ${dateWord(t.team.current_period_end)}.` : ` Next bill on ${dateWord(t.team.current_period_end)}.`}</div>
            <button className="btn primary block" style={{ marginTop: 12 }} disabled={busy} onClick={() => go(api.teamPortal)}>{busy ? 'Opening\u2026' : 'Update card, see receipts or cancel'}</button>
          </>
        ) : !t.team_ready ? <p className="muted">Team subscriptions are opening soon. Your team can use GoMichi in the meantime.</p>
        : t.team.beta_ends_at ? (
          <>
            <p>{t.team.beta_active ? <>Your team&rsquo;s free test runs until <b>{dateWord(t.team.beta_ends_at)}</b>.</> : <>Your team&rsquo;s free test is over. Thank you for testing GoMichi!</>}
              {' '}To keep GoMichi, two quick steps. Your team&rsquo;s first <b>{t.free_months} months are free</b> as a thank you.</p>
            <ol className="beta-steps">
              <li className={t.feedback_done ? 'done' : ''}><b>Tell Troy how it went.</b> About 3 minutes.
                {t.feedback_done ? <div className="small muted">Done. Thank you!</div> : <Link className="btn primary block" style={{ marginTop: 8 }} to="/beta/feedback">Fill in the feedback survey</Link>}
              </li>
              <li className={t.feedback_done ? '' : 'later'}><b>Start the team plan: {t.free_months} months free.</b> Then {priceLabel(PRICES.team, cur)} per person a month ({seats} people), {taxNote(cur)}.
                <CurrencyPick cur={cur} setCur={setCur} />
                <button className="btn primary block" style={{ marginTop: 8 }} disabled={busy || !t.feedback_done} onClick={() => go(() => api.teamCheckout(cur))}>
                  {busy ? 'Opening secure checkout…' : t.feedback_done ? `Start my team’s ${t.free_months} free months` : 'Fill in the survey first'}</button>
                <p className="small muted">You add a card on Stripe&rsquo;s secure page, but nothing is charged for {t.free_months} months. Cancel any time before then and you pay nothing.</p>
              </li>
            </ol>
          </>
        ) : (
          <>
            <div className="price"><span className="amt">{priceLabel(PRICES.team, cur)}</span> <span className="muted">per person a month, {taxNote(cur)}</span></div>
            <p>{t.members.length} on the team now; you pay for {seats} ({t.min_seats} minimum): <b>{cur === 'usd' ? 'US$' : '$'}{total}</b> a month{cur === 'cad' ? ' CAD' : ''}, {taxNote(cur)}.</p>
            <CurrencyPick cur={cur} setCur={setCur} />
            <ul className="small" style={{ paddingLeft: 18, lineHeight: 1.6, marginTop: 12 }}>
              <li>Adding or removing people adjusts the next bill automatically</li>
              <li>Renews every month until you cancel; paid months are not refunded</li>
              <li>Anyone on a Solo plan who joins your team has their Solo plan stopped at the end of its month, so nobody pays twice</li>
            </ul>
            <button className="btn primary block" disabled={busy} onClick={() => go(() => api.teamCheckout(cur))}>{busy ? 'Opening secure checkout\u2026' : 'Start the team subscription'}</button>
            <p className="small muted">You&rsquo;ll pay on Stripe&rsquo;s secure page. By subscribing you agree to the <a className="link" href="/legal/terms" target="_blank" rel="noreferrer">Terms of Service</a>.</p>
          </>
        )}
      {err && <div className="alert" role="alert" style={{ marginTop: 10 }}>{err}</div>}
    </div>
  );
}

/* ---------- A rep's view ---------- */
function RepView({ t, onLeft }) {
  const [leaving, setLeaving] = useState(false);
  const meRow = t.members.find(m => m.id === t.me);
  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <p>You&rsquo;re on <b>{t.team.name}</b>{t.team.paid ? ', and your GoMichi plan is paid by the team.' : '.'}</p>
      <h2>What your team can see</h2>
      <ul className="team-list">
        <li>Your owner and managers can see your work in GoMichi: routes, visits, calls, notes, follow-ups, expenses and mileage.</li>
        <li>Personal kilometres are only shown as a total, never day by day.</li>
        <li>Customers you add while on the team belong to {t.team.name}. Customers you had before joining stay yours.</li>
      </ul>
      <h2>Your team</h2>
      <div className="list">{t.members.map(x => (
        <div key={x.id} className="list-item team-row"><div><b>{x.full_name}</b><div className="small muted">{ROLE[x.role]}</div></div></div>
      ))}</div>
      <button className="btn ghost danger" style={{ marginTop: 14 }} onClick={() => setLeaving(true)}>Leave the team</button>
      {leaving && <RemoveDialog leaving t={t} person={meRow} onClose={() => setLeaving(false)} onDone={async () => { setLeaving(false); await onLeft(); }} />}
    </div>
  );
}
