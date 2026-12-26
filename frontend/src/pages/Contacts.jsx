import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, downloadExport } from '../services/api.js';
import { Drawer } from '../components/Badges.jsx';
import ContactForm, { blankContact } from '../components/ContactForm.jsx';
import ImportContacts from '../components/ImportContacts.jsx';
import { EmailWriter, FollowUpSection } from '../components/FollowUps.jsx';
import { AssessmentSection } from '../components/Assessments.jsx';
import { IconPlus, IconPhone, IconMail, IconChat, IconUpload, IconDownload, IconLink, IconSearch } from '../components/Icons.jsx';

const PAGE = 50;
const fullName = (c) => [c.first_name, c.last_name].filter(Boolean).join(' ');
const telHref = (n) => `tel:${String(n).replace(/[^\d+,;*#]/g, '')}`;
const smsHref = (n) => `sms:${String(n).replace(/[^\d+]/g, '')}`;
// A moment in time, shown on the rep's own calendar (fmtDate is for calendar dates).
const onDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });

/** Call / Text / Email, big enough to hit with a thumb in a parking lot. */
function QuickActions({ c, size = 'sm' }) {
  const call = c.mobile || c.phone;
  return (
    <div className="contact-actions" onClick={(e) => e.stopPropagation()}>
      {call && <a className={`btn ${size} good`} href={telHref(call)}><IconPhone />Call</a>}
      {c.mobile && <a className={`btn ${size}`} href={smsHref(c.mobile)}><IconChat />Text</a>}
      {c.email && <a className={`btn ${size}`} href={`mailto:${c.email}`}><IconMail />Email</a>}
    </div>
  );
}

function ContactDetail({ c, onClose, onEdit, onWrite }) {
  const lines = [
    c.mobile && ['Mobile', c.mobile, <><a className="btn sm good" href={telHref(c.mobile)}><IconPhone />Call</a><a className="btn sm" href={smsHref(c.mobile)}><IconChat />Text</a></>],
    c.phone && ['Work phone', c.phone, <a className="btn sm good" href={telHref(c.phone)}><IconPhone />Call</a>],
    c.email && ['Email', c.email, <a className="btn sm" href={`mailto:${c.email}`}><IconMail />Email</a>],
  ].filter(Boolean);
  return (
    <Drawer title={fullName(c)} sub={[c.title, c.company_name].filter(Boolean).join(' · ') || 'Contact'} onClose={onClose}>
      {c.company_id ? (
        <div className="linked-co">
          <IconLink />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="small muted">Works at your customer{c.is_primary ? ' · main contact' : ''}</div>
            <b className="name">{c.company_name}</b>
            <div className="small muted">{[c.company_city, c.company_code].filter(Boolean).join(' · ')}</div>
          </div>
          <Link className="btn sm" to={`/customers?open=${c.company_id}`}>Open customer</Link>
        </div>
      ) : c.company_name ? (
        <p style={{ marginTop: 0 }}>{c.company_name} <span className="small muted">· not one of your customers</span></p>
      ) : null}

      <div className="list section" style={{ marginTop: 14 }}>
        {lines.map(([label, value, actions]) => (
          <div key={label} className="list-item">
            <div style={{ minWidth: 0 }}><div className="small muted">{label}</div><div className="name">{value}</div></div>
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>{actions}</div>
          </div>
        ))}
        {lines.length === 0 && <p className="muted small">No phone number or email yet. Tap Edit to add one.</p>}
      </div>

      <div className="section">
        <button className="btn primary block big-btn" onClick={() => onWrite({ client_id: c.id, company_id: c.company_id, email: c.email, name: c.first_name })}>
          <IconMail />Write a follow-up email
        </button>
      </div>

      <FollowUpSection key={c.id} client_id={c.id} about={c.first_name}
        onWrite={(f) => onWrite({ follow_up_id: f.id, client_id: c.id, company_id: c.company_id, email: c.email, name: c.first_name })} />

      <AssessmentSection key={`a-${c.id}`} onWrite={onWrite}
        target={{ client_id: c.id, company_id: c.company_id, first_name: c.first_name, email: c.email, mobile: c.mobile, name: [c.first_name, c.last_name].filter(Boolean).join(' ') }} />

      {c.notes && <div className="section"><h3>Notes</h3><div className="card" style={{ whiteSpace: 'pre-wrap' }}>{c.notes}</div></div>}

      <div className="row section">
        <button className="btn" onClick={onEdit}>Edit</button>
      </div>
      <p className="small muted">{c.client_code} · Added {onDay(c.created_at)}</p>
    </Drawer>
  );
}

export default function Contacts() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const [text, setText] = useState(q);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [everyone, setEveryone] = useState(null);   // total with no search, for the empty state
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);
  const [importing, setImporting] = useState(false);
  // The setup checklist on Today links straight to the file picker.
  useEffect(() => { if (params.get('import')) setImporting(true); }, []);
  const [note, setNote] = useState(null);
  const [writing, setWriting] = useState(null);
  const seq = useRef(0);

  const fetchPage = useCallback(async (offset) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const page = await api.contacts(q, PAGE, offset);
      if (mine !== seq.current) return;
      setTotal(page.total);
      if (!q) setEveryone(page.total);
      setRows((prev) => (offset === 0 ? page.rows : [...prev, ...page.rows]));
    } finally { if (mine === seq.current) setLoading(false); }
  }, [q]);
  const reload = useCallback(() => fetchPage(0), [fetchPage]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { if (everyone == null && q) api.contacts('', 1, 0).then((p) => setEveryone(p.total)).catch(() => {}); }, [q, everyone]);

  // Typing searches after a short pause rather than on every key.
  useEffect(() => {
    const t = setTimeout(() => {
      if (text.trim() === q) return;
      const p = new URLSearchParams(params);
      text.trim() ? p.set('q', text.trim()) : p.delete('q');
      setParams(p, { replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [text]);

  // ?open=<id> opens a contact, so a link or the back button lands on it.
  useEffect(() => {
    const id = params.get('open');
    if (id && id !== open?.id) api.contact(id).then(setOpen).catch(() => {});
    if (!id) setOpen(null);
  }, [params]);

  const show = (c) => { const p = new URLSearchParams(params); p.set('open', c.id); setParams(p); };
  const closeAll = () => { setEditing(null); const p = new URLSearchParams(params); p.delete('open'); setParams(p); };

  async function downloadAll() {
    setNote(null);
    try { await downloadExport('contacts'); setNote('Downloaded. Check your Downloads folder (on an iPhone: the Files app).'); }
    catch (e) { setNote(e.message); }
  }

  const empty = everyone === 0 && !loading;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">{everyone == null ? 'Contacts' : q ? `${total} of ${everyone} match` : `${total} ${total === 1 ? 'person' : 'people'}`}</div>
          <h1>Contacts</h1>
          <div className="small muted" style={{ marginTop: 4 }}>Private to you. Nobody else using GoMichi can see them.</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {!empty && <button className="btn" onClick={() => setImporting(true)}><IconUpload />Import</button>}
          {!empty && <button className="btn" onClick={downloadAll}><IconDownload />Download</button>}
          <button className="btn primary hide-mobile" onClick={() => setEditing({ ...blankContact })}><IconPlus />Add contact</button>
        </div>
      </div>
      {note && <div className="small muted" role="status" style={{ marginBottom: 10 }}>{note}</div>}

      {empty ? (
        <div className="card empty-book">
          <h2>Your contact book is empty</h2>
          <p className="muted">Bring everyone in at once from Outlook, Google, your iPhone or LinkedIn, or add people one at a time. They&rsquo;re linked to your customers automatically when the company matches.</p>
          <div className="list">
            <button className="btn primary block" onClick={() => setImporting(true)}><IconUpload />Import my contacts</button>
            <button className="btn block" onClick={() => setEditing({ ...blankContact })}><IconPlus />Add one person</button>
          </div>
        </div>
      ) : (
        <>
          <div className="search-box">
            <IconSearch />
            <input type="search" value={text} onChange={(e) => setText(e.target.value)}
              placeholder="Search name, company, email or phone" aria-label="Search contacts" />
          </div>

          {rows.length === 0 && !loading && q && <div className="card muted">Nobody matches &ldquo;{q}&rdquo;. Try part of a name, a company or a few digits of a phone number.</div>}
          {rows.length === 0 && loading && <div className="card muted">Loading…</div>}

          <div className="cust-cards">
            {rows.map((c) => (
              <div key={c.id} className="contact-card clickable" onClick={() => show(c)}>
                <div className="contact-who">
                  <div className="avatar-sm" aria-hidden="true">{(c.first_name[0] || '?').toUpperCase()}{(c.last_name?.[0] || '').toUpperCase()}</div>
                  <div style={{ minWidth: 0 }}>
                    <div className="name">{fullName(c)}</div>
                    <div className="small muted">
                      {[c.title, c.company_name].filter(Boolean).join(' · ') || ' '}
                      {c.company_id && <IconLink className="inline-icon" aria-label="your customer" />}
                    </div>
                  </div>
                </div>
                <QuickActions c={c} />
              </div>
            ))}
          </div>

          <div className="card cust-table" style={{ padding: 0 }}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Company</th><th>Job title</th><th>Mobile</th><th>Work phone</th><th>Email</th></tr></thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => show(c)}>
                      <td><b>{fullName(c)}</b>{c.is_primary && <div className="small muted">Main contact</div>}</td>
                      <td>{c.company_name}{c.company_id && <IconLink className="inline-icon" aria-label="your customer" />}{c.company_code && <div className="small muted">{c.company_code}</div>}</td>
                      <td>{c.title}</td>
                      <td className="num">{c.mobile && <a className="link" href={telHref(c.mobile)} onClick={(e) => e.stopPropagation()}>{c.mobile}</a>}</td>
                      <td className="num">{c.phone && <a className="link" href={telHref(c.phone)} onClick={(e) => e.stopPropagation()}>{c.phone}</a>}</td>
                      <td>{c.email && <a className="link" href={`mailto:${c.email}`} onClick={(e) => e.stopPropagation()}>{c.email}</a>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {rows.length < total && (
            <div className="row" style={{ justifyContent: 'center', margin: '14px 0 4px' }}>
              <button className="btn ghost" disabled={loading} onClick={() => fetchPage(rows.length)}>
                {loading ? 'Loading…' : `Show ${Math.min(PAGE, total - rows.length)} more (${total - rows.length} left)`}
              </button>
            </div>
          )}
        </>
      )}

      <button className="fab" aria-label="Add contact" onClick={() => setEditing({ ...blankContact })}><IconPlus /></button>

      {open && !editing && !writing && <ContactDetail c={open} onClose={closeAll} onEdit={() => setEditing(open)} onWrite={setWriting} />}
      {writing && <EmailWriter to={writing} onClose={() => setWriting(null)} />}
      {editing && (
        <Drawer title={editing.id ? `Edit ${fullName(editing)}` : 'New contact'} sub={editing.client_code || 'Contact'} onClose={() => setEditing(null)}>
          <ContactForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSaved={(saved) => { setEditing(null); setOpen(saved); const p = new URLSearchParams(params); p.set('open', saved.id); setParams(p); reload(); }}
            onDeleted={() => { setOpen(null); closeAll(); reload(); }}
          />
        </Drawer>
      )}
      {importing && <ImportContacts onClose={() => setImporting(false)} onImported={() => { setEveryone(null); reload(); }} />}
    </div>
  );
}
