import { useEffect, useState } from 'react';
import { api, localDay, plusDays, dueLabel } from '../services/api.js';
import { Drawer } from './Badges.jsx';
import { IconCheck, IconClock, IconMail, IconPhone } from './Icons.jsx';

/* Follow-ups: "get back to this person on this day", and the AI email writer.
 *
 * Everything here is built for a thumb in a parking lot: big buttons, a few
 * one-tap choices instead of a calendar, and nothing that needs typing unless
 * the rep wants to add a note. */

export const WHEN = [
  ['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7], ['In 2 weeks', 14], ['In a month', 30],
];

const telHref = (n) => `tel:${String(n).replace(/[^\d+,;*#]/g, '')}`;
const who = (f) => [f.client_name, f.company_name].filter(Boolean).join(' · ') || 'Follow-up';

/** One-tap dates, plus "Pick a date" for anything else. */
export function WhenChips({ value, onChange, allowNone = false, disabled }) {
  const today = localDay();
  const preset = WHEN.some(([, n]) => plusDays(today, n) === value);
  const [picking, setPicking] = useState(!!value && !preset);
  return (
    <div className="chips" role="group" aria-label="When">
      {allowNone && (
        <button type="button" disabled={disabled} className={`chip${!value ? ' on' : ''}`}
          onClick={() => { setPicking(false); onChange(null); }}>No reminder</button>
      )}
      {WHEN.map(([label, n]) => {
        const d = plusDays(today, n);
        return (
          <button type="button" key={n} disabled={disabled} className={`chip${value === d && !picking ? ' on' : ''}`}
            onClick={() => { setPicking(false); onChange(d); }}>{label}</button>
        );
      })}
      <button type="button" disabled={disabled} className={`chip${picking ? ' on' : ''}`}
        onClick={() => setPicking(true)}>Pick a date</button>
      {picking && (
        <input type="date" aria-label="Follow-up date" min={today} value={value || ''} disabled={disabled}
          onChange={(e) => e.target.value && onChange(e.target.value)} style={{ width: 'auto' }} />
      )}
    </div>
  );
}

/** "Remind me": a date and an optional note, about a customer and/or a person. */
export function FollowUpForm({ company_id, client_id, about, onSaved, onCancel }) {
  const [due, setDue] = useState(plusDays(localDay(), 7));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function save(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const f = await api.createFollowUp({ company_id, client_id, due_on: due, note: note.trim() || null });
      onSaved?.(f);
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <form className="card list" onSubmit={save}>
      <h2 style={{ margin: 0 }}>Remind me to follow up{about ? ` with ${about}` : ''}</h2>
      <div className="small muted">When?</div>
      <WhenChips value={due} onChange={setDue} disabled={busy} />
      <input placeholder="What about? e.g. Send the bin sizes (optional)" value={note} disabled={busy}
        onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      {err && <div className="alert">{err}</div>}
      <div className="row">
        <button className="btn primary" disabled={busy}><IconClock />{busy ? 'Saving…' : 'Save reminder'}</button>
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

/** One reminder, with what can be done about it right there. */
export function FollowUpRow({ f, onChanged, onWrite, today = localDay() }) {
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const due = dueLabel(f.due_on, today);
  const call = f.client_mobile || f.client_phone || f.company_phone;
  async function change(d) {
    setBusy(true);
    try { await api.updateFollowUp(f.id, d); setMoving(false); onChanged?.(); } finally { setBusy(false); }
  }
  return (
    <div className="li-row follow-row">
      <div className="follow-main">
        <span className={`pill ${due.tone}`}>{due.text}</span>
        <div style={{ minWidth: 0 }}>
          <div className="name">{who(f)}</div>
          {f.note && <div className="small">{f.note}</div>}
        </div>
      </div>
      {moving ? (
        <div className="list" style={{ gap: 8 }}>
          <div className="small muted">Move it to:</div>
          <WhenChips value={null} onChange={(d) => d && change({ due_on: d })} disabled={busy} />
          <div><button className="btn sm ghost" onClick={() => setMoving(false)}>Cancel</button></div>
        </div>
      ) : (
        <div className="contact-actions follow-actions">
          <button className="btn sm primary" onClick={() => onWrite(f)}><IconMail />Write email</button>
          {call && <a className="btn sm" href={telHref(call)}><IconPhone />Call</a>}
          <button className="btn sm good" disabled={busy} onClick={() => change({ done: true })}><IconCheck />Done</button>
          <button className="btn sm" disabled={busy} onClick={() => setMoving(true)}><IconClock />Later</button>
        </div>
      )}
    </div>
  );
}

/** The reminders about one customer or one person, with "Remind me". */
export function FollowUpSection({ company_id, client_id, about, onWrite }) {
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  const load = () => api.followUps({ company_id, client_id }).then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, [company_id, client_id]);
  return (
    <div className="section">
      <h3>Follow-ups</h3>
      <div className="list">
        {(rows || []).map((f) => <FollowUpRow key={f.id} f={f} onChanged={load} onWrite={onWrite} />)}
        {rows && rows.length === 0 && !adding && <p className="muted small" style={{ margin: 0 }}>No follow-ups set.</p>}
        {adding ? (
          <FollowUpForm company_id={company_id} client_id={client_id} about={about}
            onSaved={() => { setAdding(false); load(); }} onCancel={() => setAdding(false)} />
        ) : (
          <div className="row">
            <button className="btn" onClick={() => setAdding(true)}><IconClock />Remind me</button>
          </div>
        )}
      </div>
    </div>
  );
}

const PURPOSES = [
  ['thanks', 'Thanks for your time'],
  ['checkin', 'Just checking in'],
  ['quote', 'Following up on a quote'],
  ['promised', 'Sending what I promised'],
  ['meeting', 'Asking for a meeting'],
  ['winback', 'Haven’t heard from you in a while'],
];

/**
 * The email writer. Step 1: what the email is for, and anything to mention.
 * Step 2: the draft, to change freely, then "Open in my email" hands it to
 * the phone's or computer's own email app. GoMichi never sends it.
 *
 * `to`: { client_id?, company_id?, follow_up_id?, email?, name? }
 */
export function EmailWriter({ to, onClose, onDone }) {
  const [purpose, setPurpose] = useState(to.purpose || (to.follow_up_id ? 'promised' : 'thanks'));
  const [notes, setNotes] = useState(to.notes || '');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  const [finished, setFinished] = useState(null);

  async function write() {
    setBusy(true); setErr(null); setCopied(false);
    try {
      setDraft(await api.draftEmail({
        client_id: to.client_id || null, company_id: to.company_id || null,
        follow_up_id: to.follow_up_id || null, purpose, notes: notes.trim() || null,
      }));
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }

  const mailto = draft
    ? `mailto:${encodeURIComponent(to.email || '')}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`
    : '#';

  async function copy() {
    const text = `Subject: ${draft.subject}\n\n${draft.body}`;
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch { setErr('Your browser wouldn’t copy it. Press and hold in the box below to copy instead.'); }
  }

  /* "I sent it": log the email on the customer's history (which also moves
     its next-touch date) and tick off the reminder it came from. */
  async function sent() {
    setBusy(true); setErr(null);
    try {
      if (to.company_id) {
        await api.logInteraction(to.company_id, {
          kind: 'email', client_id: to.client_id || null, summary: `Emailed: ${draft.subject}`.slice(0, 500),
        });
      }
      if (to.follow_up_id) await api.updateFollowUp(to.follow_up_id, { done: true });
      setFinished(to.company_id || to.follow_up_id ? 'Logged. Nice work.' : 'Done.');
      onDone?.();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }

  return (
    <Drawer title={to.name ? `Email ${to.name}` : 'Write an email'} sub="Follow-up email" onClose={onClose}>
      {!draft ? (
        <div className="list">
          <div className="small muted">What&rsquo;s the email for?</div>
          <div className="purpose-grid">
            {PURPOSES.map(([k, label]) => (
              <button key={k} type="button" className={`btn purpose${purpose === k ? ' on' : ''}`}
                aria-pressed={purpose === k} onClick={() => setPurpose(k)}>{label}</button>
            ))}
          </div>
          <label className="small muted" htmlFor="ew-notes">Anything to mention? (optional)</label>
          <textarea id="ew-notes" rows={3} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. They liked the 24-inch totes. Samples go out Friday." />
          {err && <div className="alert">{err}</div>}
          <button className="btn primary block big-btn" disabled={busy} onClick={write}>
            <IconMail />{busy ? 'Writing your email…' : 'Write it for me'}
          </button>
          <p className="small muted">GoMichi writes a draft. You read it, change anything you like, and send it from your own email.</p>
        </div>
      ) : (
        <div className="list">
          {!to.email && <div className="alert warn">No email address on file for {to.name || 'this contact'}. You can add it in your email app before sending.</div>}
          <label className="small muted" htmlFor="ew-subject">Subject</label>
          <input id="ew-subject" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
          <label className="small muted" htmlFor="ew-body">Email</label>
          <textarea id="ew-body" rows={12} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
          {/\[[^\]]+\]/.test(draft.body + draft.subject) && (
            <div className="alert warn">Fill in the parts in [square brackets] before you send it.</div>
          )}
          {err && <div className="alert">{err}</div>}
          {finished ? (
            <>
              <div className="alert ok">{finished}</div>
              <button className="btn block" onClick={onClose}>Close</button>
            </>
          ) : (
            <>
              <a className="btn primary block big-btn" href={mailto} onClick={() => setOpened(true)}><IconMail />Open in my email</a>
              <div className="grid-2">
                <button className="btn" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
                <button className="btn" disabled={busy} onClick={() => { setDraft(null); setOpened(false); }}>Write it again</button>
              </div>
              {opened && (
                <div className="card list">
                  <b>Did you send it?</b>
                  <button className="btn good block" disabled={busy} onClick={sent}>
                    <IconCheck />{busy ? 'Saving…' : to.follow_up_id ? 'Yes, sent. Tick off the follow-up' : 'Yes, sent. Log it'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}

/** Who to email for a reminder: the person on it, or the customer's main contact. */
export async function emailTargetFor(f) {
  if (f.client_id) {
    return { follow_up_id: f.id, client_id: f.client_id, company_id: f.company_id, email: f.client_email, name: f.client_first_name || f.client_name };
  }
  let main = null;
  if (f.company_id) {
    const co = await api.company(f.company_id).catch(() => null);
    main = co?.clients?.find((p) => p.is_primary && p.email) || co?.clients?.find((p) => p.email) || null;
  }
  return {
    follow_up_id: f.id, company_id: f.company_id, client_id: main?.id || null,
    email: main?.email || null, name: main?.first_name || f.company_name,
  };
}
