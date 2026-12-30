import { useEffect, useRef, useState } from 'react';
import { api, localDay } from '../services/api.js';
import { phoneKind } from '../pages/Phone.jsx';
import { listen, unlock, finishListening, stopListening } from '../services/cloudVoice.js';

/* Ask GoMichi (Dec 29 2026): type or speak a question, read the answer.
   "Tap to speak" records the question (Azure turns it into words) and sends it.
   GoMichi never talks back: answers are always in writing. */

const IDEAS = ['What\u2019s left on today\u2019s route?', 'Who\u2019s most overdue for a visit?', 'What follow-ups are due this week?', 'How do I handle "your price is too high"?'];
/* "Near me" questions send where the phone is, so GoMichi can say what's close.
   Only for those questions, and quietly skipped if the phone won't say. */
const NEAR = /\b(near|nearby|close|closest|around|here|area|on my way|this way|by me|where i am)\b/i;
const where = () => new Promise((resolve) => {
  if (!navigator.geolocation) return resolve(null);
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
    () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 120000 });
});
const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };

export default function AskGoMichi() {
  const [q, setQ] = useState('');
  const [talk, setTalk] = useState([]);   // [{ q, a }] newest last
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const box = useRef(null);
  const end = useRef(null);
  const onPhone = phoneKind() !== 'computer';
  const [canSpeak, setCanSpeak] = useState(false);
  const [mic, setMic] = useState(null);   // null | 'listening' | 'hearing'

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) return;
    api.assistantStatus().then((d) => setCanSpeak(!!d?.listen)).catch(() => {});
    return () => stopListening();
  }, []);

  async function speak() {
    if (mic === 'listening') { finishListening(); return; }   // tapped again: done talking
    if (mic || busy) return;
    setError(null);
    unlock();                       // an iPhone only allows the microphone inside the tap
    setMic('listening');
    try {
      const said = await listen({
        path: '/assistant/listen', keepCase: true, maxMs: 20000, button: 'Tap to speak',
        onState: (st) => st === 'thinking' && setMic('hearing'),
      });
      setMic(null);
      if (!said) { setError('I didn\u2019t catch that. Tap the microphone and try again, close to the phone.'); return; }
      setQ(said);
      await ask(said);
    } catch (e) {
      setMic(null);
      setError(e.message || 'The microphone didn\u2019t work. Please type your question.');
    }
  }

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
      const here = NEAR.test(question) ? await where() : null;
      const { answer } = await api.askGoMichi({ question, today: localDay(), tz: tz(), history: talk.slice(-3), ...(here || {}) });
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

      {canSpeak && (
        <button type="button" className={`btn block ask-mic${mic === 'listening' ? ' on' : ''}`} onClick={speak} disabled={mic === 'hearing' || busy}
          aria-label={mic === 'listening' ? 'Stop listening and ask' : 'Tap to speak your question'}>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><path d="M12 17v4" /></svg>
          {mic === 'listening' ? 'Listening\u2026 tap when done' : mic === 'hearing' ? 'Getting your words\u2026' : 'Tap to speak'}
        </button>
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
        <p className="small muted ask-tip">{canSpeak ? 'Speak or type your question when parked. Never while driving.' : 'Parked? Tap the 🎤 on your keyboard to speak your question instead of typing. Never use it while driving.'}</p>
      )}
    </div>
  );
}
