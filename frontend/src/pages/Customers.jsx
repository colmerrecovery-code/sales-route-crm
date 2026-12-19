import { useEffect, useState, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, TIERS, PROVINCES, provinceParam, fmtDate, daysAgo } from '../services/api.js';
import { Code, Tier, Temp, Field, Drawer, TouchPill } from '../components/Badges.jsx';
import { IconPlus, IconPhone, IconNav, IconMail, IconChat } from '../components/Icons.jsx';
import ContactForm, { blankContact } from '../components/ContactForm.jsx';
import { EmailWriter, FollowUpSection } from '../components/FollowUps.jsx';
import { AssessmentSection } from '../components/Assessments.jsx';
import { navUrl } from '../services/nav.js';

const blank = { name: '', address: '', city: '', postal_code: '', province: 'ON', country: 'Canada', phone: '', tier: 'tier2', temperature: 'warm', notes: '' };

/**
 * How often to come back to THIS customer.
 *
 * Blank means "use whatever I set for this tier", which is the common case —
 * a rep sets one rhythm and only overrides the handful that need it. Saying so
 * in the placeholder matters: an empty box that silently means "never" would
 * quietly drop customers out of the cycle.
 */
/**
 * The rhythm of the roster: how often each kind of customer comes round.
 *
 * This is the setting the whole "never lose touch with a customer" idea rests
 * on, and until now it was a 90-day constant buried in a database trigger that
 * only applied to current customers. A rep selling consumables works a six-week
 * cycle; capital equipment is six months; and prospects need a cycle of their
 * own, which tier-1-only never gave them.
 *
 * Blank means that tier has NO cycle — those customers simply never fall due.
 * That is a legitimate choice, so it is spelled out rather than left to guess.
 */
function CadenceDefaults({ user, onUserChange }) {
  const keys = { tier1: 'touch_days_tier1', tier2: 'touch_days_tier2', tier3: 'touch_days_tier3', tier4: 'touch_days_tier4' };
  const current = () => Object.fromEntries(Object.entries(keys).map(([t, k]) => [t, user?.[k] ?? '']));
  const [vals, setVals] = useState(current);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setVals(current()); }, [user]);

  const dirty = Object.entries(keys).some(([t, k]) => String(user?.[k] ?? '') !== String(vals[t]));

  async function save() {
    setBusy(true); setMsg(null);
    try {
      const body = Object.fromEntries(Object.entries(keys)
        .map(([t, k]) => [k, vals[t] === '' ? null : Number(vals[t])]));
      onUserChange?.(await api.setCadence(body));
      setMsg('Saved. Every customer\u2019s next touch has been recalculated.');
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="card section">
      <div className="eyebrow">Visit cycle</div>
      <p className="small muted" style={{ marginTop: 4 }}>
        How long before a customer is due again. Leave one blank and that group never falls due.
        Any single customer can override this on their own page.
      </p>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginTop: 8 }}>
        {Object.entries(TIERS).map(([t, meta]) => (
          <label key={t} className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Tier tier={t} />
            <input type="number" min={1} max={1095} value={vals[t]} disabled={busy}
              placeholder="never"
              onChange={(e) => setVals({ ...vals, [t]: e.target.value })}
              style={{ width: 84, padding: '4px 6px' }} />
            <span className="muted">days</span>
          </label>
        ))}
        <button className="btn sm primary" disabled={busy || !dirty} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {msg && <div className="small muted" style={{ marginTop: 8 }}>{msg}</div>}
    </div>
  );
}

function CadenceRow({ c, onSaved }) {
  const [val, setVal] = useState(c.touch_interval_days ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setVal(c.touch_interval_days ?? ''); setMsg(null); }, [c.id, c.touch_interval_days]);

  const save = async (v) => {
    setBusy(true); setMsg(null);
    try {
      await api.updateCompany(c.id, { touch_interval_days: v === '' ? null : Number(v) });
      setMsg(v === '' ? 'Back to the default for this tier.' : `Every ${v} days.`);
      onSaved?.();
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="row section" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="small muted">Come back every</span>
      <input type="number" min={1} max={1095} value={val} disabled={busy}
        placeholder="tier default"
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') save(val); }}
        style={{ width: 110, padding: '4px 6px' }} />
      <span className="small muted">days</span>
      <button className="btn sm" disabled={busy || String(c.touch_interval_days ?? '') === String(val)}
        onClick={() => save(val)}>Save</button>
      {c.touch_interval_days != null && (
        <button className="btn sm ghost" disabled={busy} onClick={() => save('')}>Use tier default</button>
      )}
      {msg && <span className="small muted">{msg}</span>}
    </div>
  );
}

export default function Customers({ user, onUserChange }) {
  const PAGE = 50;
  const [showCycle, setShowCycle] = useState(false);
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);
  /* No ?prov in the URL means the territory, not the country. That default is
     the whole point: the list opens on the customers he can actually visit. */
  const prov = params.get('prov') || 'territory';
  const filters = { tier: params.get('tier') || '', temperature: params.get('temperature') || '', city: params.get('city') || '', postal_code: params.get('postal_code') || '', q: params.get('q') || '', due: params.get('due') || '', untouched: params.get('untouched') || '', provinces: provinceParam(prov) };

  /* Load one page at a time. Drawing all 956 at once locked the phone up for
     several seconds; 50 renders instantly and most searches never need more. */
  const fetchPage = useCallback(async (offset) => {
    setLoading(true);
    try {
      const page = await api.companiesPage(filters, PAGE, offset);
      setTotal(page.total);
      setRows((prev) => (offset === 0 ? page.rows : [...prev, ...page.rows]));
    } finally { setLoading(false); }
  }, [params]);

  const load = useCallback(() => fetchPage(0), [fetchPage]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const id = params.get('open'); if (id) api.company(id).then(setOpen); }, [params]);

  const setFilter = (k, v) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); p.delete('open'); setParams(p); };
  const openCompany = (id) => api.company(id).then(setOpen);
  const closeAll = () => { setOpen(null); setEditing(null); const p = new URLSearchParams(params); p.delete('open'); setParams(p); };

  return (
    <div className="page">
      <div className="page-head">
        <div><div className="eyebrow">{total ? (rows.length < total ? `${rows.length} of ${total} companies` : `${total} companies`) : 'Companies'}{prov === 'territory' ? ' in your territory' : prov === 'all' ? ' across Canada' : ` in ${prov}`}</div><h1>Customers</h1></div>
        <button className="btn primary hide-mobile" onClick={() => setEditing({ ...blank })}><IconPlus />Add company</button>
      </div>

      <div className="filters">
        <input placeholder="Search name or code" value={filters.q} onChange={(e) => setFilter('q', e.target.value)} />
        <button className={`btn sm ${showCycle ? 'primary' : ''}`} onClick={() => setShowCycle((v) => !v)}
          title="How often each kind of customer comes round">Visit cycle</button>
        <select value={filters.tier} onChange={(e) => setFilter('tier', e.target.value)}>
          <option value="">All tiers</option>{Object.entries(TIERS).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
        </select>
        <select value={filters.temperature} onChange={(e) => setFilter('temperature', e.target.value)}>
          <option value="">Any temperature</option><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option>
        </select>
        {/* One status question, three answers -- overdue and never-contacted are
            mutually exclusive, so they share a control rather than sitting as
            two filters that can be set to contradict each other. */}
        <select
          value={filters.due === 'true' ? 'due' : filters.untouched === 'true' ? 'untouched' : ''}
          onChange={(e) => {
            const p = new URLSearchParams(params);
            p.delete('due'); p.delete('untouched'); p.delete('open');
            if (e.target.value === 'due') p.set('due', 'true');
            if (e.target.value === 'untouched') p.set('untouched', 'true');
            setParams(p);
          }}>
          <option value="">Any status</option>
          <option value="due">Overdue only</option>
          <option value="untouched">Never contacted</option>
        </select>
        <select value={prov} onChange={(e) => setFilter('prov', e.target.value)} title="Which provinces to show">
          <option value="territory">My territory</option>
          <option value="all">All provinces</option>
          <optgroup label="One province">{PROVINCES.map((p) => <option key={p} value={p}>{p}</option>)}</optgroup>
        </select>
        <input placeholder="City" value={filters.city} onChange={(e) => setFilter('city', e.target.value)} />
        <input placeholder="Postal code" value={filters.postal_code} onChange={(e) => setFilter('postal_code', e.target.value)} />
      </div>

      {showCycle && <CadenceDefaults user={user} onUserChange={onUserChange} />}

      {rows.length === 0 && !loading && <div className="card muted">No companies match. Clear a filter or add your first company.</div>}
      {rows.length === 0 && loading && <div className="card muted">Loading…</div>}

      <div className="cust-cards">
        {rows.map((c) => (
          <div key={c.id} className="list-item clickable" onClick={() => openCompany(c.id)}>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 8 }}><Code>{c.company_code}</Code><Tier tier={c.tier} />{c.tier !== 'tier4' && <Temp t={c.temperature} />}</div>
              <div className="name" style={{ marginTop: 6 }}>{c.name}</div>
              <div className="small muted">{c.city}{c.lat == null ? ' · not on map' : ''}{c.last_contact_at ? ` · ${daysAgo(c.last_contact_at)}d since contact` : ''}</div>
            </div>
            <TouchPill next_touch_due={c.next_touch_due} last_contact_at={c.last_contact_at} />
          </div>
        ))}
      </div>

      <div className="card cust-table" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Code</th><th>Company</th><th>Location</th><th>Status</th><th>Last contact</th><th>Next touch</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => openCompany(c.id)}>
                  <td><Code>{c.company_code}</Code></td>
                  <td><b>{c.name}</b>{c.lat == null && <div className="small muted">Not on map yet</div>}</td>
                  <td>{c.city}{c.postal_code ? ` · ${c.postal_code}` : ''}</td>
                  <td><span className="row" style={{ gap: 6 }}><Tier tier={c.tier} />{c.tier !== 'tier4' && <Temp t={c.temperature} />}</span></td>
                  <td className="num">{c.last_contact_at ? `${daysAgo(c.last_contact_at)}d ago` : '—'}</td>
                  <td><TouchPill next_touch_due={c.next_touch_due} last_contact_at={c.last_contact_at} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {rows.length < total && (
        <div className="row" style={{ justifyContent: 'center', margin: '14px 0 4px' }}>
          <button className="btn ghost" disabled={loading} onClick={() => fetchPage(rows.length)}>
            {loading ? 'Loading…' : `Show 50 more (${total - rows.length} left)`}
          </button>
        </div>
      )}

      <button className="fab" aria-label="Add company" onClick={() => setEditing({ ...blank })}><IconPlus /></button>

      {open && !editing && <CompanyDetail company={open} onClose={closeAll} onEdit={() => setEditing(open)} onChange={(c) => { setOpen(c); load(); }} />}
      {editing && <CompanyForm initial={editing} onClose={() => setEditing(null)} onSaved={(c) => { setEditing(null); setOpen(c); load(); }} />}
    </div>
  );
}

function CompanyDetail({ company: c, onClose, onEdit, onChange }) {
  const [log, setLog] = useState({ kind: 'visit', summary: '', outcome: '' });
  const [client, setClient] = useState(null);   // the contact being added or edited here, if any
  const refresh = () => api.company(c.id).then(onChange);
  async function addLog(e) { e.preventDefault(); await api.logInteraction(c.id, log); setLog({ kind: 'visit', summary: '', outcome: '' }); refresh(); }
  async function remove() {
    const people = c.clients.length ? ` The ${c.clients.length === 1 ? 'person who works' : `${c.clients.length} people who work`} there stay in your Contacts.` : '';
    if (confirm(`Delete ${c.name} and its visit history?${people}`)) { await api.deleteCompany(c.id); onClose(); onChange(null); }
  }
  const mapsUrl = c.lat != null ? navUrl(c.lat, c.lng) : null;
  const primary = c.clients.find((p) => p.is_primary) || c.clients[0];
  /* The email writer, for this customer: to its main contact with an email
     address, or the first person here who has one. */
  const [writing, setWriting] = useState(null);
  const emailee = c.clients.find((p) => p.is_primary && p.email) || c.clients.find((p) => p.email) || primary;
  const writeTo = (extra = {}) => setWriting({
    company_id: c.id, client_id: emailee?.id || null, email: emailee?.email || null,
    name: emailee?.first_name || c.name, ...extra,
  });
  if (writing) return <EmailWriter to={writing} onClose={() => setWriting(null)} onDone={refresh} />;

  return (
    <Drawer title={c.name} sub={c.company_code} onClose={onClose}>
      <div className="row"><Tier tier={c.tier} />{c.tier !== 'tier4' && <Temp t={c.temperature} />}<TouchPill next_touch_due={c.next_touch_due} last_contact_at={c.last_contact_at} />{c.inactive_365 && <span className="pill red">No purchase 365+ days</span>}</div>
      <p style={{ marginBottom: 2 }}>{[c.address, c.city, c.province, c.postal_code].filter(Boolean).join(', ')}</p>
      <p className="small muted" style={{ marginTop: 0 }}>{c.website}{c.lat == null ? ' · Not on map — check the address' : ''}</p>
      <div className="row">
        {c.phone && <a className="btn good" href={`tel:${c.phone}`}><IconPhone />Call</a>}
        {mapsUrl && <a className="btn" href={mapsUrl} target="_blank" rel="noreferrer"><IconNav />Directions</a>}
        <button className="btn" onClick={onEdit}>Edit</button>
        <button className="btn ghost danger" onClick={remove}>Delete</button>
      </div>
      <div className="grid-3 section" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <div className="card" style={{ padding: 12 }}><div className="eyebrow">Last contact</div><b>{fmtDate(c.last_contact_at)}</b></div>
        <div className="card" style={{ padding: 12 }}><div className="eyebrow">Last purchase</div><b>{fmtDate(c.last_purchase_at)}</b></div>
        <div className="card" style={{ padding: 12 }}><div className="eyebrow">Next touch</div><b className={c.next_touch_due && new Date(c.next_touch_due) <= new Date() ? 'bad' : ''}>{fmtDate(c.next_touch_due)}</b></div>
      </div>

      <CadenceRow c={c} onSaved={refresh} />

      <div className="section">
        <button className="btn primary block big-btn" onClick={() => writeTo()}>
          <IconMail />Write a follow-up email{emailee?.first_name ? ` to ${emailee.first_name}` : ''}
        </button>
      </div>

      <FollowUpSection key={c.id} company_id={c.id} about={c.name}
        onWrite={(f) => f.client_id
          ? setWriting({ follow_up_id: f.id, company_id: c.id, client_id: f.client_id, email: f.client_email, name: f.client_first_name || f.client_name })
          : writeTo({ follow_up_id: f.id })} />

      <AssessmentSection key={`a-${c.id}`} onWrite={(t) => setWriting(t)}
        target={{ company_id: c.id, client_id: emailee?.id || null, first_name: emailee?.first_name, email: emailee?.email, mobile: emailee?.mobile, name: c.name }} />

      <div className="section">
        <h3>Log an interaction</h3>
        <form className="card list" onSubmit={addLog}>
          <div className="row">
            <select value={log.kind} onChange={(e) => setLog({ ...log, kind: e.target.value })} style={{ width: 120 }}>
              <option value="visit">Visit</option><option value="call">Call</option><option value="email">Email</option><option value="note">Note</option>
            </select>
            <input placeholder="What happened?" value={log.summary} onChange={(e) => setLog({ ...log, summary: e.target.value })} style={{ flex: 1, minWidth: 160 }} />
            <button className="btn primary">Log</button>
          </div>
        </form>
        <div className="list" style={{ marginTop: 10 }}>
          {c.interactions.map((i) => (
            <div key={i.id} className="list-item"><div><span className="pill cyan">{i.kind}</span> {i.summary}{i.client_name?.trim() ? <span className="small muted"> · {i.client_name}</span> : ''}</div><span className="small muted num">{fmtDate(i.occurred_at)}</span></div>
          ))}
          {c.interactions.length === 0 && <p className="muted small">No history yet. Logging a visit or call updates the last-contact date automatically.</p>}
        </div>
      </div>

      <div className="section">
        <h3>Contacts</h3>
        <div className="list">
          {c.clients.map((p) => (client?.id === p.id ? (
            // Edited right where it sits in the list, so it's never off-screen.
            <div key={p.id} className="card">
              <h2 style={{ marginBottom: 10 }}>Edit {p.first_name}</h2>
              <ContactForm initial={client} onCancel={() => setClient(null)}
                onSaved={() => { setClient(null); refresh(); }}
                onDeleted={() => { setClient(null); refresh(); }} />
            </div>
          ) : (
            <div key={p.id} className="list-item">
              <div style={{ minWidth: 0 }}>
                <b className="name">{p.first_name} {p.last_name}</b>
                {p.is_primary && <div><span className="pill cyan">Main contact</span></div>}
                <div className="small muted">{[p.title, p.email].filter(Boolean).join(' · ')}</div>
                <div className="small muted">{[p.mobile && `Mobile ${p.mobile}`, p.phone && `Work ${p.phone}`].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                {(p.mobile || p.phone) && <a className="btn sm good" href={`tel:${p.mobile || p.phone}`} aria-label={`Call ${p.first_name}`}><IconPhone /></a>}
                {p.mobile && <a className="btn sm" href={`sms:${p.mobile}`} aria-label={`Text ${p.first_name}`}><IconChat /></a>}
                {p.email && <a className="btn sm" href={`mailto:${p.email}`} aria-label={`Email ${p.first_name}`}><IconMail /></a>}
                <button className="btn sm ghost" onClick={() => setClient(p)}>Edit</button>
              </div>
            </div>
          )))}
          {client && !client.id ? (
            <div className="card">
              <h2 style={{ marginBottom: 10 }}>New contact</h2>
              <ContactForm initial={client} onCancel={() => setClient(null)}
                onSaved={() => { setClient(null); refresh(); }} />
            </div>
          ) : client ? null : (
            <div className="row">
              <button className="btn" onClick={() => setClient({ ...blankContact, company_id: c.id, company_name: c.name, company_city: c.city, company_code: c.company_code, is_primary: c.clients.length === 0 })}><IconPlus />Add contact</button>
              <Link className="link" to="/contacts">All my contacts</Link>
            </div>
          )}
        </div>
      </div>
      {c.notes && <div className="section"><h3>Notes</h3><div className="card" style={{ whiteSpace: 'pre-wrap' }}>{c.notes}</div></div>}
    </Drawer>
  );
}

function CompanyForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [f, setF] = useState(() => Object.fromEntries(Object.keys(blank).map((k) => [k, initial[k] ?? blank[k]])));
  const [issues, setIssues] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(null);
    const payload = { ...f, temperature: ['tier2', 'tier4'].includes(f.tier) ? f.temperature : null };
    try {
      const saved = isNew ? await api.createCompany(payload) : await api.updateCompany(initial.id, payload);
      if (isNew && !saved.geocoded) setError("Saved, but the address couldn't be placed on the map. Check it and edit to retry.");
      onSaved(saved.clients ? saved : await api.company(saved.id));
    } catch (err) { setError(err.message); setIssues(err.issues || {}); } finally { setBusy(false); }
  }
  return (
    <Drawer title={isNew ? 'New company' : `Edit ${initial.name}`} sub={initial.company_code || 'Code assigned on save'} onClose={onClose}>
      <form className="list" onSubmit={submit}>
        {error && <div className="alert">{error}</div>}
        <Field label="Company name" error={issues.name}><input required value={f.name} onChange={set('name')} /></Field>
        <Field label="Street address"><input value={f.address} onChange={set('address')} /></Field>
        <div className="grid-2">
          <Field label="City"><input value={f.city} onChange={set('city')} /></Field>
          <Field label="Postal code"><input value={f.postal_code} onChange={set('postal_code')} /></Field>
          <Field label="Province"><input value={f.province} onChange={set('province')} /></Field>
          <Field label="Country"><input value={f.country} onChange={set('country')} /></Field>
        </div>
        <Field label="Phone"><input type="tel" value={f.phone} onChange={set('phone')} /></Field>
        <div className="grid-2">
          <Field label="Tier"><select value={f.tier} onChange={set('tier')}>{Object.entries(TIERS).map(([k, t]) => <option key={k} value={k}>{t.label} — {t.hint}</option>)}</select></Field>
          <Field label="Lead temperature"><select value={f.temperature || ''} onChange={set('temperature')} disabled={!['tier2', 'tier4'].includes(f.tier)}><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option></select></Field>
        </div>
        <Field label="Notes"><textarea rows={3} value={f.notes || ''} onChange={set('notes')} /></Field>
        <div className="row"><button className="btn primary" disabled={busy}>{isNew ? 'Add company' : 'Save changes'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}
