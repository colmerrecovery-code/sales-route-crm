import { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { api, fmtTime, localDay } from '../services/api.js';
import { findToday } from '../services/today.js';
import { phoneKind } from './Phone.jsx';
import { canListen, canSpeak, listen, speak, stopListening, stopSpeaking, prepareVoice } from '../services/voice.js';
import { understand, sayDate } from '../services/driveIntents.js';
import { autoDriveOn, setAutoDrive, snoozeAutoDrive, locationOk } from '../services/autoDrive.js';

/* Driving Mode. One screen, one big Talk button, nothing to read or scroll.
   Ontario (and most provinces) allow a mounted phone to be touched once to turn
   on a hands-free function; everything after that tap is by voice, and
   GoMichi answers out loud. Things that need reading or typing wait until the
   driver is parked. */

const mapsLink = (s) => (phoneKind() === 'android'
  ? `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`
  : `https://maps.apple.com/?daddr=${s.lat},${s.lng}`);

const HELP = 'You can say: next stop. Mark it visited. Directions. Call them. '
  + 'Remind me to follow up Friday. Read my follow-ups. How many stops are left. Or, I’m parked.';

export default function Drive({ user, onUserChange }) {
  const navigate = useNavigate();
  const auto = new URLSearchParams(useLocation().search).get('auto') === '1';
  const [route, setRoute] = useState(undefined);  // undefined = loading, null = no route today
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [offer, setOffer] = useState(null);       // a one-tap button the last command set up {label, href}
  const [askAuto, setAskAuto] = useState(false);
  const [rules, setRules] = useState(false);       // reread the safety rules any time
  const pending = useRef(null);                    // an action waiting for "yes"
  const lastVisited = useRef(null);                // the stop just ticked off, for "remind me…"
  const agreed = !!user?.drive_terms_accepted_at;

  const load = () => api.trips().then(findToday).then((r) => { setRoute(r); return r; }).catch(() => setRoute(null));
  useEffect(() => { load(); return () => { stopListening(); stopSpeaking(); }; }, []);

  /* Keep the screen on while driving, where the phone supports it. */
  useEffect(() => {
    let lock = null;
    const grab = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ } };
    const again = () => { if (document.visibilityState === 'visible') grab(); };
    grab();
    document.addEventListener('visibilitychange', again);
    return () => { document.removeEventListener('visibilitychange', again); lock?.release?.().catch(() => {}); };
  }, []);

  const stops = route?.stops.filter((s) => s.kind === 'customer' && !s.cancelled) || [];
  const next = stops.find((s) => !s.visited) || null;
  const done = stops.filter((s) => s.visited).length;

  const say = async (text) => { setReply(text); await speak(text); };

  /* Who "them" is for a reminder: the stop just visited, else the last one
     visited today, else the one being driven to. */
  const reminderTarget = () => lastVisited.current
    || [...stops].reverse().find((s) => s.visited) || next;

  const act = async (cmd) => {
    setOffer(null);
    // A yes or no answers the question just asked.
    if (pending.current && (cmd.intent === 'yes' || cmd.intent === 'no')) {
      const p = pending.current; pending.current = null;
      if (cmd.intent === 'no') return say('Okay, I left it.');
      return p();
    }
    pending.current = null;
    switch (cmd.intent) {
      case 'nothing': return say('I didn’t hear anything. Tap Talk and try again.');
      case 'help': return say(HELP);
      case 'exit': return leave();
      case 'next':
        if (!route) return say('There’s no route planned for today.');
        if (!next) return say(`That’s everyone. All ${stops.length} stops are visited.`);
        setOffer(next.lat != null ? { label: `Start directions to ${next.company_name}`, href: mapsLink(next) } : null);
        return say(`Next stop, ${next.company_name}, in ${next.city || 'town'}${next.planned_arrival ? `, planned for ${fmtTime(next.planned_arrival)}` : ''}.`);
      case 'summary':
        if (!route) return say('There’s no route planned for today.');
        return say(next
          ? `${done} of ${stops.length} visited. ${stops.length - done} to go. Next is ${next.company_name}.`
          : `All ${stops.length} stops are visited. Nice work.`);
      case 'directions':
        if (!next || next.lat == null) return say('I don’t have a next stop with an address.');
        setOffer({ label: `Start directions to ${next.company_name}`, href: mapsLink(next) });
        return say(`Tap the button to start directions to ${next.company_name}.`);
      case 'call': {
        const s = next || reminderTarget();
        if (!s) return say('There’s no customer to call yet.');
        if (!s.call_phone) return say(`I don’t have a phone number for ${s.company_name}.`);
        setOffer({ label: `Call ${s.call_name || s.company_name}`, href: `tel:${s.call_phone.replace(/[^\d+]/g, '')}` });
        return say(`Tap the button to call ${s.call_name ? `${s.call_name} at ` : ''}${s.company_name}.`);
      }
      case 'visited': {
        if (!next) return say('There’s no stop left to mark.');
        const s = next;
        pending.current = async () => {
          await api.updateStop(route.trip.id, s.id, { visited: true });
          lastVisited.current = s;
          const r = await load();
          const n = r?.stops.filter((x) => x.kind === 'customer').find((x) => !x.visited);
          return say(`Done. ${s.company_name} is marked visited.${n ? ` Next is ${n.company_name}.` : ' That was your last stop today.'}`);
        };
        return say(`Mark ${s.company_name} visited? Tap Talk and say yes or no.`);
      }
      case 'followup': {
        const s = reminderTarget();
        if (!s) return say('Who should the reminder be for? Open the customer when you’re parked.');
        if (!cmd.when) return say(`When should I remind you about ${s.company_name}? Tap Talk and say, for example, remind me Friday.`);
        pending.current = async () => {
          await api.createFollowUp({ company_id: s.company_id, due_on: cmd.when, note: cmd.note ? `Follow up about ${cmd.note}` : 'Follow up after the visit' });
          return say(`Reminder set for ${sayDate(cmd.when)}.`);
        };
        return say(`Remind you to follow up with ${s.company_name} on ${sayDate(cmd.when)}? Tap Talk and say yes or no.`);
      }
      case 'followups': {
        const list = await api.followUps({ until: localDay() }).catch(() => []);
        if (!list.length) return say('No follow-ups are due today.');
        const names = list.slice(0, 5).map((f) => f.company_name || f.client_name).filter(Boolean);
        return say(`${list.length} follow-up${list.length > 1 ? 's' : ''} due: ${names.join(', ')}${list.length > 5 ? ', and more' : ''}. The details will wait until you’re parked.`);
      }
      default: {
        if (!cmd.heard) return say('I didn’t hear anything. Tap Talk and try again.');
        /* Not one of the built-in commands: ask the assistant, in the rep's own
           words, with today's route and follow-ups (Troy didn't want reps
           memorising phrases, Dec 12 2026). */
        try {
          const due = await api.followUps({ until: localDay() }).catch(() => []);
          const today = [
            route ? `Route today: ${stops.length} stops, ${stops.filter((x) => x.visited).length} visited.` : 'No route planned today.',
            ...stops.map((x, i) => `Stop ${i + 1}: ${x.company_name}${x.city ? `, ${x.city}` : ''}${x.planned_arrival ? `, planned ${fmtTime(x.planned_arrival)}` : ''}${x.visited ? ' (visited)' : ''}${x.call_name ? `, contact ${x.call_name}` : ''}`),
            next ? `Next stop: ${next.company_name}.` : '',
            due.length ? `Follow-ups due: ${due.slice(0, 10).map((f) => `${f.company_name || f.client_name || 'customer'}${f.note ? ` (${f.note})` : ''}${f.due_on ? ` due ${f.due_on}` : ''}`).join('; ')}.` : 'No follow-ups due.',
          ].filter(Boolean).join('\n');
          const { reply } = await api.voiceAsk(cmd.heard, today);
          if (reply) return say(reply);
        } catch { /* fall through */ }
        return say(`I heard “${cmd.heard}”, but I couldn’t work that one out. Say help to hear what I can do.`);
      }
    }
  };

  /* The very first Talk after opening GoMichi pops up the iPhone's microphone
     question. Answering it eats the listening session, so the driver spoke
     into nothing and heard "I didn't hear anything" (Troy, Dec 12 2026). If
     that first try comes back empty, listen once more by itself. */
  const firstTry = useRef(true);
  // Find out once whether the natural (Azure) voice is set up on the server.
  useEffect(() => { prepareVoice(); }, []);
  const talk = async () => {
    if (listening) { stopListening(); return; }
    setHeard(''); setListening(true);
    try {
      let text = await listen({ onInterim: setHeard });
      if (!text && firstTry.current) {
        firstTry.current = false;
        await speak('Okay, I’m listening.').catch(() => {});
        text = await listen({ onInterim: setHeard }).catch(() => '');
      }
      firstTry.current = false;
      setListening(false);
      setHeard(text);
      await act({ ...understand(text), heard: text });
    } catch (e) {
      setListening(false);
      say(e.message);
    }
  };

  const leave = () => {
    stopListening(); stopSpeaking();
    snoozeAutoDrive(10); // don't pop straight back while still rolling into the lot
    navigate('/');
  };
  const passenger = () => { snoozeAutoDrive(180); stopListening(); stopSpeaking(); navigate('/'); };

  const agree = async () => {
    const u = await api.acceptDriveTerms();
    onUserChange?.(u);
    if (!autoDriveOn() && locationOk()) setAskAuto(true);
  };

  /* ---- The safety agreement: once before first use, and to reread any time ---- */
  if (!agreed || rules) {
    return (
      <div className="drive">
        <div className="drive-agree">
          <h1>Before you drive</h1>
          <p className="drive-lead">Driving Mode lets you use GoMichi by voice. Please agree to these four things first.</p>
          <ol className="drive-rules">
            <li><b>Mount your phone</b> securely in a holder before you start driving.</li>
            <li><b>Use your voice only</b> while the vehicle is moving. One tap on Talk, then speak.</li>
            <li><b>Never read, type or scroll</b> while driving. Anything to read waits until you&rsquo;re parked.</li>
            <li><b>You are responsible</b> for driving safely and obeying the law. If anything distracts you, stop using GoMichi.</li>
          </ol>
          {agreed ? (
            <button className="btn primary block drive-big" onClick={() => setRules(false)}>Back to Driving Mode</button>
          ) : (<>
            <button className="btn primary block drive-big" onClick={agree}>I agree</button>
            <button className="btn ghost block" style={{ marginTop: 10 }} onClick={() => navigate('/')}>Not now</button>
          </>)}
        </div>
      </div>
    );
  }

  return (
    <div className="drive">
      <div className="drive-top">
        <b>Driving Mode</b>
        <div className="row" style={{ gap: 8 }}>
          {auto && <button className="btn sm ghost" onClick={passenger}>I&rsquo;m a passenger</button>}
          <button className="btn sm" onClick={leave}>I&rsquo;m parked</button>
        </div>
      </div>

      {askAuto && (
        <div className="drive-card">
          <b>Turn on Driving Mode automatically?</b>
          <p className="muted" style={{ margin: '6px 0 12px' }}>GoMichi will switch to this screen when your phone is moving at driving speed. It uses your location only while GoMichi is open.</p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => { setAutoDrive(true); setAskAuto(false); }}>Yes, switch automatically</button>
            <button className="btn ghost" onClick={() => setAskAuto(false)}>No thanks</button>
          </div>
        </div>
      )}

      <div className="drive-stop">
        {route === undefined ? <div className="muted">Loading today&rsquo;s route&hellip;</div>
          : !route ? (<>
            <div className="drive-name">No route planned for today</div>
            <div className="drive-city">You can still say &ldquo;Read my follow-ups&rdquo;.</div>
          </>)
          : next ? (<>
            <div className="drive-eyebrow">Next stop &middot; {done + 1} of {stops.length}{next.planned_arrival ? ` · ${fmtTime(next.planned_arrival)}` : ''}</div>
            <div className="drive-name">{next.company_name}</div>
            <div className="drive-city">{[next.address, next.city].filter(Boolean).join(', ')}</div>
          </>) : <div className="drive-name">All {stops.length} stops visited</div>}
      </div>

      <div className="drive-reply" aria-live="polite">
        {listening ? (heard ? `“${heard}”` : 'Listening…') : (reply || 'Tap Talk, then say what you need.')}
      </div>

      {offer && <a className="btn primary block drive-big drive-offer" href={offer.href} target="_blank" rel="noreferrer" onClick={() => setOffer(null)}>{offer.label}</a>}

      <button className={`drive-talk${listening ? ' on' : ''}`} onClick={talk} disabled={!canListen()} aria-label={listening ? 'Stop listening' : 'Talk'}>
        <svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><path d="M12 17v4" /><path d="M8 21h8" />
        </svg>
        <span>{listening ? 'Listening' : 'Talk'}</span>
      </button>

      {!canListen() && (
        <p className="drive-warn">Voice isn&rsquo;t available on this phone or browser. On an iPhone, turn on Settings &rarr; Siri &rarr; Siri &amp; Dictation, then reopen GoMichi.</p>
      )}
      {canListen() && !canSpeak() && <p className="drive-warn">This phone can&rsquo;t speak answers aloud; they will show on screen.</p>}
      <p className="drive-hint">Try: &ldquo;Next stop&rdquo; &middot; &ldquo;Mark it visited&rdquo; &middot; &ldquo;Remind me Friday&rdquo; &middot; &ldquo;Help&rdquo;</p>
      <button className="drive-rules-link" onClick={() => setRules(true)}>Safety rules</button>
    </div>
  );
}
