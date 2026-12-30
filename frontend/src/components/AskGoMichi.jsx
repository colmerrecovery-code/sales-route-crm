import { useEffect, useRef, useState } from 'react';
import { api, localDay } from '../services/api.js';
import { phoneKind } from '../pages/Phone.jsx';

/* Ask GoMichi (Dec 29 2026): type a question, read the answer.
   GoMichi never talks or listens. On a phone, the keyboard's own microphone
   lets the rep speak the question instead of typing it, when parked. */

const IDEAS = ['What\u2019s left on today\u2019s route?', 'Who\u2019s most overdue for a visit?', 'What follow-ups are due this week?', 'How do I handle "your price is too high"?'];
const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };

export default function AskGoMichi() {
  const [q, setQ] = useState('');
  const [talk, setTalk] = useState([]);   // [{ q, a }] newest last
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const box = useRef(null);
  const end = useRef(null);
  const onPhone = phoneKind() !== 'computer';

  useEffect(() => { if (talk.length) end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [talk]);

  async function ask(text) {
    /* Read the box itself, not only React's copy: words put in by the phone
       keyboard's microphone can reach the box before React hears about them. */
    const question = (text ?? (box.current?.value || q)).trim();
    if (busy) return;
    if (!question) {
      setError('Type your question in the box first, or tap one of the questions above.');
      box.current?.focus();
      return;
    }
    setBusy(true); setError(null);
    try {
      const { answer } = await api.askGoMichi({ question, today: localDay(), tz: tz(), history: talk.slice(-3) });
      setTalk((t) => [...t, { q: question, a: answer }].slice(-6));
      setQ('');
      box.current?.blur();
    } catch (e) {
      setError(e.message || 'That didn\u2019t work. Please try again.');
    } finally { setBusy(false); }
  }

  return (
    <div className="card ask-card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <h2>Ask GoMichi</h2>
        {talk.length > 0 && <button className="btn ghost sm" onClick={() => { setTalk([]); setError(null); }}>Clear</button>}
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>Ask about your customers, today&rsquo;s route or your follow-ups. Or ask for a quick sales tip.</p>

      {talk.map((t, i) => (
        <div key={i} className="ask-pair">
          <div className="ask-q">{t.q}</div>
          <div className="ask-a">{t.a}</div>
        </div>
      ))}
      <div ref={end} />

      {talk.length === 0 && (
        <div className="ask-ideas">
          {IDEAS.map((s) => <button key={s} className="chip" disabled={busy} onClick={() => ask(s)}>{s}</button>)}
        </div>
      )}

      <form className="ask-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <textarea ref={box} className="input" rows={2} value={q} maxLength={500}
          placeholder={talk.length ? 'Ask a follow-up question\u2026' : 'Type your question here\u2026'}
          onChange={(e) => { setQ(e.target.value); if (error) setError(null); }}
          onInput={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !onPhone) { e.preventDefault(); ask(); } }}
          aria-label="Your question for GoMichi" />
        <button className="btn primary block" type="submit" disabled={busy}>
          {busy ? 'GoMichi is thinking\u2026' : 'Ask'}
        </button>
      </form>
      {error && <div className="error small" role="alert">{error}</div>}
      {onPhone && (
        <p className="small muted ask-tip">Parked? Tap the 🎤 on your keyboard to speak your question instead of typing. Never use it while driving.</p>
      )}
    </div>
  );
}
