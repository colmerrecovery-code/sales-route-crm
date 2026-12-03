import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { Field } from './Badges.jsx';
import { IconLink, IconX } from './Icons.jsx';

export const blankContact = {
  first_name: '', last_name: '', company_id: null, company_name: '', title: '',
  mobile: '', phone: '', email: '', notes: '', is_primary: false,
};

/**
 * Where someone works.
 *
 * Type a company and, if it is one of your customers, GoMichi offers to link
 * the person to it, showing the city and code so the right Home Depot gets
 * picked. Leave the suggestion alone and the company is just kept as text:
 * plenty of contacts work somewhere you never visit.
 */
function CompanyPicker({ value, onChange }) {
  const [matches, setMatches] = useState([]);
  const seq = useRef(0);
  const name = value.company_name || '';

  useEffect(() => {
    if (value.company_id || name.trim().length < 2) { setMatches([]); return; }
    const mine = ++seq.current;
    const t = setTimeout(() => {
      api.companiesPage({ q: name.trim() }, 5, 0)
        .then((page) => { if (mine === seq.current) setMatches(page.rows); })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [name, value.company_id]);

  if (value.company_id) {
    return (
      <div className="linked-co">
        <IconLink />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="small muted">Works at your customer</div>
          <b className="name">{value.company_name}</b>
          <div className="small muted">{[value.company_city, value.company_code].filter(Boolean).join(' · ')}</div>
        </div>
        <button type="button" className="btn sm ghost" onClick={() => onChange({ company_id: null })}
          aria-label="Unlink from this customer"><IconX />Unlink</button>
      </div>
    );
  }
  return (
    <>
      <input value={name} placeholder="Where they work" autoComplete="off"
        onChange={(e) => onChange({ company_name: e.target.value })} />
      {matches.length > 0 && (
        <div className="co-suggest">
          <div className="small muted">Is this one of your customers? Tap to link them:</div>
          {matches.map((c) => (
            <button type="button" key={c.id} className="btn sm block"
              onClick={() => onChange({ company_id: c.id, company_name: c.name, company_city: c.city, company_code: c.company_code })}>
              <IconLink />
              <span className="name" style={{ textAlign: 'left', flex: 1 }}>{c.name}</span>
              <span className="small muted">{[c.city, c.company_code].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Add or edit one contact. Used on the Contacts page and inside a customer.
 * onSaved gets the saved contact; onDeleted is called after a delete.
 */
export default function ContactForm({ initial, onSaved, onCancel, onDeleted }) {
  const isNew = !initial.id;
  // Empty boxes, never "null", for anything the contact doesn't have yet.
  const [f, setF] = useState(() => {
    const out = { ...blankContact };
    for (const [k, v] of Object.entries(initial)) out[k] = v ?? (typeof blankContact[k] === 'string' ? '' : v);
    return out;
  });
  const [issues, setIssues] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(null); setIssues({});
    const body = {
      first_name: f.first_name, last_name: f.last_name, title: f.title, email: f.email.trim(),
      phone: f.phone, mobile: f.mobile, notes: f.notes, company_name: f.company_name,
      company_id: f.company_id || null,
    };
    if (f.company_id) body.is_primary = !!f.is_primary;
    try {
      const saved = isNew ? await api.createContact(body) : await api.updateContact(initial.id, body);
      onSaved(saved);
    } catch (err) {
      setError(err.issues ? 'Please check the boxes marked in red.' : err.message);
      setIssues(err.issues || {});
    } finally { setBusy(false); }
  }

  async function remove() {
    const who = [f.first_name, f.last_name].filter(Boolean).join(' ');
    if (!confirm(`Delete ${who} from your contacts? This can't be undone.`)) return;
    setBusy(true);
    try { await api.deleteContact(initial.id); onDeleted?.(initial); }
    catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <form className="list contact-form" onSubmit={submit} noValidate>
      {error && <div className="alert" role="alert">{error}</div>}
      <div className="grid-2">
        <Field label="First name" error={issues.first_name}>
          <input value={f.first_name} onChange={set('first_name')} autoComplete="off" autoCapitalize="words" required />
        </Field>
        <Field label="Last name" error={issues.last_name}>
          <input value={f.last_name} onChange={set('last_name')} autoComplete="off" autoCapitalize="words" />
        </Field>
      </div>
      <Field label="Company">
        <CompanyPicker value={f} onChange={(patch) => setF({ ...f, ...patch })} />
      </Field>
      <Field label="Job title" error={issues.title}>
        <input value={f.title} onChange={set('title')} autoComplete="off" placeholder="e.g. Purchasing Manager" />
      </Field>
      <div className="grid-2">
        <Field label="Mobile" error={issues.mobile}>
          <input type="tel" inputMode="tel" value={f.mobile} onChange={set('mobile')} autoComplete="off" />
        </Field>
        <Field label="Work phone" error={issues.phone}>
          <input type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} autoComplete="off" />
        </Field>
      </div>
      <Field label="Email" error={issues.email}>
        <input type="email" inputMode="email" autoCapitalize="none" value={f.email} onChange={set('email')} autoComplete="off" />
      </Field>
      <Field label="Notes" error={issues.notes}>
        <textarea rows={3} value={f.notes} onChange={set('notes')} placeholder="Anything worth remembering about them" />
      </Field>
      {f.company_id && (
        <label className="agree">
          <input type="checkbox" checked={!!f.is_primary} onChange={(e) => setF({ ...f, is_primary: e.target.checked })} />
          <span>Main contact at {f.company_name || 'this customer'}</span>
        </label>
      )}
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Add contact' : 'Save changes'}</button>
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        {!isNew && <button type="button" className="btn ghost danger" style={{ marginLeft: 'auto' }} onClick={remove} disabled={busy}>Delete contact</button>}
      </div>
    </form>
  );
}
