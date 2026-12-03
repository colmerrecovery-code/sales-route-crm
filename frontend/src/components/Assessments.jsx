import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Drawer } from './Badges.jsx';
import { IconChat, IconCheck, IconLink, IconMail, IconPlus, IconX } from './Icons.jsx';

/* Needs assessments, the rep's side.
 *
 * Two ways in, because both happen in real life:
 *   "Send them a link"      - text or email it; the customer answers on their own
 *   "Fill it in together"   - at the visit, on the rep's phone, face to face
 * Either way the answers come back with a short AI summary of what the
 * customer needs, and a one-tap follow-up email built from it. */

let me = null;
const repFirstName = async () => {
  me ||= api.me().catch(() => null);
  const u = await me;
  return (u?.full_name || '').split(' ')[0] || '';
};

const STATUS = {
  sent: ['Sent', 'grey'], opened: ['Opened', 'amber'], answered: ['Answered', 'green'], expired: ['Expired', 'red'],
};
const onDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
const smsHref = (n, body) => `sms:${String(n).replace(/[^\d+]/g, '')}${/iPhone|iPad|Mac/.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(body)}`;

export function StatusPill({ status }) {
  const [label, tone] = STATUS[status] || STATUS.sent;
  return <span className={`pill ${tone}`}>{label}</span>;
}

/* ------------------------------------------------------------- answering */

/** The questions as a form: used for "Fill it in together". */
function AnswerForm({ questions, onSubmit, busy }) {
  const [answers, setAnswers] = useState({});
  const pick = (q, o) => setAnswers((a) => {
    if (!q.multi) return { ...a, [q.id]: a[q.id] === o ? undefined : o };
    const cur = Array.isArray(a[q.id]) ? a[q.id] : [];
    return { ...a, [q.id]: cur.includes(o) ? cur.filter((x) => x !== o) : [...cur, o] };
  });
  const picked = (q, o) => (q.multi ? (answers[q.id] || []).includes(o) : answers[q.id] === o);
  return (
    <form className="list" onSubmit={(e) => { e.preventDefault(); onSubmit(answers); }}>
      {questions.map((q, i) => (
        <div key={q.id} className="assess-q">
          {q.kind === 'text' ? (
            <>
              <label className="assess-qt" htmlFor={`aq-${q.id}`}><span className="num">{i + 1}.</span> {q.text}</label>
              <textarea id={`aq-${q.id}`} rows={3} maxLength={3000} value={answers[q.id] || ''}
                onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} disabled={busy} />
            </>
          ) : (
            <>
              <div className="assess-qt"><span className="num">{i + 1}.</span> {q.text} <span className="small muted">{q.multi ? '(pick any)' : '(pick one)'}</span></div>
              <div className="chips">
                {q.options.map((o) => (
                  <button key={o} type="button" disabled={busy} className={`chip${picked(q, o) ? ' on' : ''}`}
                    aria-pressed={picked(q, o)} onClick={() => pick(q, o)}>{o}</button>
                ))}
              </div>
            </>
          )}
        </div>
      ))}
      <button className="btn primary block big-btn" disabled={busy}><IconCheck />{busy ? 'Saving and summing up…' : 'Save the answers'}</button>
    </form>
  );
}

/* ------------------------------------------------------------- starting one */

/**
 * Start an assessment for a person and/or a customer.
 * `target`: { company_id?, client_id?, first_name?, email?, mobile?, name? }
 */
export function AssessmentStart({ target, onClose, onChanged, onOpen }) {
  const [step, setStep] = useState('choose');   // choose | link | together | questions
  const [a, setA] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [rep, setRep] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => { repFirstName().then(setRep); }, []);

  async function start(mode) {
    setBusy(true); setErr(null);
    try {
      const made = await api.createAssessment({ company_id: target.company_id || null, client_id: target.client_id || null, mode });
      setA(made); setStep(mode === 'link' ? 'link' : 'together'); onChanged?.();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }

  async function saveTogether(answers) {
    setBusy(true); setErr(null);
    try {
      const done = await api.answerAssessment(a.id, answers);
      onChanged?.();
      onOpen?.(done.id);
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }

  const hi = target.first_name ? `Hi ${target.first_name}, ` : 'Hi, ';
  const message = a ? `${hi}so I can bring you the right options, could you answer a few quick questions? It takes about 3 minutes: ${a.link}${rep ? `\n\nThanks,\n${rep}` : ''}` : '';

  async function copy() {
    try { await navigator.clipboard.writeText(a.link); setCopied(true); }
    catch { setErr('Your browser wouldn’t copy it. Press and hold the link to copy it instead.'); }
  }

  if (step === 'questions') return <QuestionsEditor onClose={() => setStep('choose')} />;

  return (
    <Drawer title={target.name ? `Needs assessment: ${target.name}` : 'Needs assessment'} sub="Ask what they need" onClose={onClose}>
      {step === 'choose' && (
        <div className="list">
          <p className="small muted" style={{ marginTop: 0 }}>A few short questions about what they need. You get their answers back with a short summary.</p>
          <button className="btn primary block big-btn" disabled={busy} onClick={() => start('link')}>
            <IconLink />Send them a link
          </button>
          <p className="small muted" style={{ margin: '-4px 0 6px' }}>By text or email. They answer on their own phone or computer, no sign-up needed.</p>
          <button className="btn block big-btn" disabled={busy} onClick={() => start('in_person')}>
            <IconCheck />Fill it in together now
          </button>
          <p className="small muted" style={{ margin: '-4px 0 6px' }}>At the visit: you ask the questions and type their answers here.</p>
          {err && <div className="alert">{err}</div>}
          <button className="btn ghost" onClick={() => setStep('questions')}>Edit my questions</button>
        </div>
      )}

      {step === 'link' && a && (
        <div className="list">
          <div className="alert ok">Your link is ready. Send it however suits them.</div>
          {target.mobile && <a className="btn primary block big-btn" href={smsHref(target.mobile, message)}><IconChat />Text it to {target.first_name || 'them'}</a>}
          <a className={`btn block big-btn${target.mobile ? '' : ' primary'}`}
            href={`mailto:${encodeURIComponent(target.email || '')}?subject=${encodeURIComponent('A few quick questions')}&body=${encodeURIComponent(message)}`}>
            <IconMail />Email it{target.first_name ? ` to ${target.first_name}` : ''}
          </a>
          <button className="btn block" onClick={copy}>{copied ? 'Link copied' : 'Copy the link'}</button>
          <div className="card small" style={{ wordBreak: 'break-all' }}>{a.link}</div>
          {!target.email && !target.mobile && <p className="small muted">No email or mobile on file. Copy the link and send it your own way.</p>}
          <p className="small muted">When they answer, you&rsquo;ll get an email and a follow-up on your Today page.</p>
          {err && <div className="alert">{err}</div>}
          <button className="btn ghost" onClick={onClose}>Done</button>
        </div>
      )}

      {step === 'together' && a && (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>Ask each question and type or tap their answer. Skip any that don&rsquo;t fit.</p>
          {err && <div className="alert" style={{ marginBottom: 10 }}>{err}</div>}
          <AnswerForm questions={a.questions} onSubmit={saveTogether} busy={busy} />
        </>
      )}
    </Drawer>
  );
}

/* ------------------------------------------------------------- viewing one */

/** One assessment: the answers, the summary, and what to do next. */
export function AssessmentView({ id, onWrite, onDeleted }) {
  const [a, setA] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.assessment(id).then(setA).catch((x) => setErr(x.message)); }, [id]);
  if (!a) return err ? <div className="alert">{err}</div> : <p className="muted">Loading&hellip;</p>;

  async function again() {
    setBusy(true); setErr(null);
    try { setA(await api.resummarizeAssessment(a.id)); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  async function remove() {
    if (!confirm('Delete this needs assessment and its answers?')) return;
    await api.deleteAssessment(a.id); onDeleted?.();
  }
  const who = a.client_name || a.company_name;
  const answer = (q) => { const v = a.answers?.[q.id]; return Array.isArray(v) ? v.join(', ') : v; };

  return (
    <div className="list">
      <div className="row"><StatusPill status={a.status} />
        <span className="small muted">
          {a.mode === 'in_person' ? 'Filled in together' : 'Sent by link'} {onDay(a.created_at)}
          {a.completed_at && a.mode === 'link' ? ` · answered ${onDay(a.completed_at)}` : ''}
        </span>
      </div>
      {a.status !== 'answered' ? (
        <>
          <p className="muted" style={{ margin: 0 }}>
            {a.status === 'expired' ? 'This link has expired without an answer.'
              : a.status === 'opened' ? `${who} has opened the link but hasn’t sent answers yet.`
                : `Waiting for ${who} to answer.`}
          </p>
          {a.status !== 'expired' && (
            <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(a.link); setCopied(true); } catch { setErr(a.link); } }}>
              <IconLink />{copied ? 'Link copied' : 'Copy the link to send again'}
            </button>
          )}
        </>
      ) : (
        <>
          <div className="card summary-card">
            <div className="eyebrow">What they need</div>
            {a.summary
              ? <div style={{ whiteSpace: 'pre-wrap' }}>{a.summary}</div>
              : <p className="small muted" style={{ margin: 0 }}>No summary yet.</p>}
            <button className="btn sm ghost" style={{ marginTop: 8 }} disabled={busy} onClick={again}>
              {busy ? 'Writing…' : a.summary ? 'Write the summary again' : 'Write a summary'}
            </button>
          </div>
          {onWrite && (
            <button className="btn primary block big-btn"
              onClick={() => onWrite({
                company_id: a.customer_id, client_id: a.client_id, email: a.client_email,
                name: a.client_first_name || a.company_name, purpose: 'thanks',
                notes: `From their needs assessment:\n${a.summary || a.questions.map((q) => answer(q) && `${q.text} ${answer(q)}`).filter(Boolean).join('\n')}`.slice(0, 2000),
              })}>
              <IconMail />Write a follow-up email from this
            </button>
          )}
          <h3 style={{ margin: '10px 0 0' }}>Their answers</h3>
          {a.questions.map((q, i) => (
            <div key={q.id} className="assess-answer">
              <div className="small muted">{i + 1}. {q.text}</div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{answer(q) || <span className="muted">No answer</span>}</div>
            </div>
          ))}
        </>
      )}
      {err && <div className="alert">{err}</div>}
      <div className="row"><button className="btn ghost danger" onClick={remove}>Delete</button></div>
    </div>
  );
}

/* ------------------------------------------------------------- on a contact or customer */

/** The assessments for one person or customer, and "Needs assessment". */
export function AssessmentSection({ target, onWrite }) {
  const [rows, setRows] = useState(null);
  const [starting, setStarting] = useState(false);
  const [open, setOpen] = useState(null);
  const filter = target.client_id ? { client_id: target.client_id } : { company_id: target.company_id };
  const load = () => api.assessments(filter).then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, [target.client_id, target.company_id]);
  return (
    <div className="section">
      <h3>Needs assessments</h3>
      <div className="list">
        {(rows || []).map((a) => (
          <button key={a.id} className="list-item clickable" style={{ width: '100%', textAlign: 'left', color: 'inherit', font: 'inherit' }}
            onClick={() => setOpen(a.id)}>
            <div style={{ minWidth: 0 }}>
              <div className="name">{a.mode === 'in_person' ? 'Filled in together' : 'Sent by link'} &middot; {onDay(a.created_at)}</div>
              {a.summary && <div className="small muted clamp-2">{a.summary.replace(/^- /gm, '')}</div>}
            </div>
            <StatusPill status={a.status} />
          </button>
        ))}
        {rows && rows.length === 0 && <p className="muted small" style={{ margin: 0 }}>None yet. Ask a few questions to learn exactly what they need.</p>}
        <div className="row"><button className="btn" onClick={() => setStarting(true)}><IconPlus />Needs assessment</button></div>
      </div>
      {starting && <AssessmentStart target={target} onClose={() => { setStarting(false); load(); }} onChanged={load}
        onOpen={(id) => { setStarting(false); load(); setOpen(id); }} />}
      {open && (
        <Drawer title={`Needs assessment${target.name ? `: ${target.name}` : ''}`} sub="Their answers" onClose={() => { setOpen(null); load(); }}>
          <AssessmentView id={open} onWrite={onWrite && ((t) => { setOpen(null); onWrite(t); })} onDeleted={() => { setOpen(null); load(); }} />
        </Drawer>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- the page an email links to */

export function AssessmentPage({ id, onWrite }) {
  return (
    <div className="page" style={{ maxWidth: 720 }}>
      <div className="page-head"><div><div className="eyebrow">Needs assessment</div><h1>Their answers</h1></div>
        <Link className="btn" to="/">Back to Today</Link></div>
      <div className="card"><AssessmentView id={id} onWrite={onWrite} onDeleted={() => { window.location.href = '/'; }} /></div>
    </div>
  );
}

/* ------------------------------------------------------------- editing the questions */

const KINDS = [['text', 'Written answer'], ['one', 'Pick one from a list'], ['any', 'Pick any from a list']];
const kindOf = (q) => (q.kind === 'text' ? 'text' : q.multi ? 'any' : 'one');
const newId = () => `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The rep's own question list. Starts as GoMichi's ready-made set. */
export function QuestionsEditor({ onClose }) {
  const [qs, setQs] = useState(null);
  const [isDefault, setIsDefault] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    api.assessmentQuestions().then((r) => {
      setQs(r.questions.map((q) => ({ ...q, _opts: (q.options || []).join('\n') }))); setIsDefault(r.is_default);
    });
  }, []);
  const edit = (i, patch) => setQs((list) => list.map((q, k) => (k === i ? { ...q, ...patch } : q)));
  const move = (i, d) => setQs((list) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x); return l; });

  async function save(reset = false) {
    setBusy(true); setMsg(null);
    try {
      const body = reset ? null : qs.map((q) => {
        const k = kindOf(q);
        if (k === 'text') return { id: q.id, kind: 'text', text: q.text };
        return { id: q.id, kind: 'choice', text: q.text, multi: k === 'any', options: q._opts.split('\n').map((s) => s.trim()).filter(Boolean) };
      });
      const r = await api.saveAssessmentQuestions(body);
      setQs(r.questions.map((q) => ({ ...q, _opts: (q.options || []).join('\n') }))); setIsDefault(r.is_default);
      setMsg({ ok: true, text: reset ? 'Back to GoMichi’s ready-made questions.' : 'Saved. New assessments will use these questions.' });
    } catch (x) {
      const issue = x.issues && Object.values(x.issues).flat()[0];
      setMsg({ ok: false, text: issue || x.message });
    } finally { setBusy(false); }
  }

  return (
    <Drawer title="My questions" sub="Needs assessment" onClose={onClose}>
      {!qs ? <p className="muted">Loading&hellip;</p> : (
        <div className="list">
          <p className="small muted" style={{ marginTop: 0 }}>
            {isDefault ? 'These are GoMichi’s ready-made questions. ' : 'These are your own questions. '}
            Change the words, remove any, or add your own (up to 15). Assessments already sent keep the questions they were sent with.
          </p>
          {qs.map((q, i) => (
            <div key={q.id} className="card list">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b>Question {i + 1}</b>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn sm ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">&uarr;</button>
                  <button type="button" className="btn sm ghost" disabled={i === qs.length - 1} onClick={() => move(i, 1)} aria-label="Move down">&darr;</button>
                  <button type="button" className="btn sm ghost danger" disabled={qs.length === 1}
                    onClick={() => setQs(qs.filter((_, k) => k !== i))} aria-label="Remove question"><IconX /></button>
                </div>
              </div>
              <textarea rows={2} style={{ minHeight: 0 }} value={q.text} maxLength={200} onChange={(e) => edit(i, { text: e.target.value })} aria-label={`Question ${i + 1}`} placeholder="Type the question" />
              <select value={kindOf(q)} aria-label="Answer type"
                onChange={(e) => edit(i, e.target.value === 'text' ? { kind: 'text', multi: false } : { kind: 'choice', multi: e.target.value === 'any' })}>
                {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              {kindOf(q) !== 'text' && (
                <>
                  <label className="small muted" htmlFor={`opts-${q.id}`}>Choices, one per line (2 to 8)</label>
                  <textarea id={`opts-${q.id}`} rows={4} value={q._opts} onChange={(e) => edit(i, { _opts: e.target.value })} />
                </>
              )}
            </div>
          ))}
          {qs.length < 15 && (
            <button type="button" className="btn" onClick={() => setQs([...qs, { id: newId(), kind: 'text', text: '', _opts: '' }])}>
              <IconPlus />Add a question
            </button>
          )}
          {msg && <div className={`alert${msg.ok ? ' ok' : ''}`}>{msg.text}</div>}
          <button className="btn primary block big-btn" disabled={busy} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save my questions'}</button>
          {!isDefault && <button className="btn ghost" disabled={busy} onClick={() => confirm('Go back to GoMichi’s ready-made questions?') && save(true)}>Use GoMichi&rsquo;s ready-made questions</button>}
        </div>
      )}
    </Drawer>
  );
}
