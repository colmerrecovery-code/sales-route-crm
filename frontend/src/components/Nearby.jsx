import { useState } from 'react';
import { api, fmtDate, localDay } from '../services/api.js';
import { routeUrl } from '../services/nav.js';
import { guessCurrency } from '../services/currency.js';
import { IconCheck, IconNav, IconRefresh } from './Icons.jsx';

/* Nearby customers, for a day that opened up (Dec 28 2026).

   Never a pop-up and never while there's still planned work: the question
   appears only once every stop today is visited or cancelled and there are at
   least 45 minutes of the working day left. It is asked once a day. The button
   is there any other time the rep wants it. */

const MILE = 1609.34;
const RADII = { mi: [[16.1, '10 miles'], [32.2, '20 miles']], km: [[15, '15 km'], [30, '30 km']] };
const VISITS = [15, 20, 30, 45, 60];
const WHY = { overdue: ['red', 'Overdue'], never: ['amber', 'Never contacted'] };

const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const clock = (min) => { const m = ((min % 1440) + 1440) % 1440; const h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const lasting = (min) => { const h = Math.floor(min / 60), m = min % 60; return h ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`; };

const dismissedKey = () => `gomichi_nearby_asked_${localDay()}`;
const wasAsked = () => { try { return !!localStorage.getItem(dismissedKey()); } catch { return false; } };
const remember = () => { try { localStorage.setItem(dismissedKey(), '1'); } catch { /* private window */ } };

/** route = { trip, day, stops } for today, or null. */
export default function Nearby({ route, user, onAdded }) {
  const [step, setStep] = useState('closed'); // closed | list | plan
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [here, setHere] = useState(null);
  const [unit] = useState(() => (guessCurrency() === 'usd' ? 'mi' : 'km'));
  const [radius, setRadius] = useState(0);
  const [list, setList] = useState([]);
  const [picked, setPicked] = useState([]);
  const [visit, setVisit] = useState(30);
  const [plan, setPlan] = useState(null);
  const [asked, setAsked] = useState(wasAsked);

  const stops = (route?.stops || []).filter((s) => s.kind === 'customer');
  const workEnd = toMin(route?.trip.work_end || '17:00');
  const endedEarly = stops.length > 0 && stops.every((s) => s.visited || s.cancelled) && workEnd - nowMin() >= 45;
  const offer = step === 'closed' && endedEarly && !asked;

  const run = async (fn) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  /* Where the rep is now. If the phone won't say, the last stop they visited
     is the next best thing, and the screen says that's what was used. */
  const locate = () => new Promise((resolve, reject) => {
    const last = [...stops].reverse().find((s) => s.visited && s.lat != null);
    const fallback = () => {
      if (last) return resolve({ lat: last.lat, lng: last.lng, from: `your last visit, ${last.company_name}` });
      if (user?.home_lat != null) return resolve({ lat: user.home_lat, lng: user.home_lng, from: 'your home base' });
      return reject(new Error('GoMichi couldn\u2019t get your location. Allow location for gomichi.app in your browser, then try again.'));
    };
    if (!navigator.geolocation) return fallback();
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, from: null }),
      fallback, { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
  });

  const search = async (pos, r) => {
    const res = await api.nearby({ lat: pos.lat, lng: pos.lng, radius_km: RADII[unit][r][0], today: localDay() });
    setList(res.customers); setPicked([]); setPlan(null); setStep('list');
  };
  const open = () => run(async () => {
    setDone(null); remember(); setAsked(true);
    const pos = await locate();
    setHere(pos);
    await search(pos, radius);
  });
  const widen = (r) => run(async () => { setRadius(r); await search(here, r); });
  const close = () => { setStep('closed'); setError(null); };
  const notNow = () => { remember(); setAsked(true); };

  const body = () => ({
    lat: here.lat, lng: here.lng, company_ids: picked, today: localDay(), now_minutes: nowMin(),
    visit_min: visit, trip_id: route?.trip.id || null,
  });
  const calculate = () => run(async () => {
    // Start from where they are at this moment, not where the list was made.
    const pos = await locate();
    setHere(pos);
    setPlan({ ...(await api.nearbyPlan({ ...body(), lat: pos.lat, lng: pos.lng })), started: nowMin() });
    setStep('plan');
  });
  const add = () => run(async () => {
    const res = await api.nearbyAdd(body());
    setStep('closed');
    setDone({ text: `${res.added} ${res.added === 1 ? 'visit' : 'visits'} added to today.`, id: res.trip_id });
    await onAdded?.();
  });
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 8 ? [...p, id] : p));
  const away = (m) => (unit === 'mi' ? `${(m / MILE).toFixed(1)} mi` : `${(m / 1000).toFixed(1)} km`);

  if (step === 'closed') {
    return (
      <div style={{ marginBottom: 14 }}>
        {done && <div className="alert ok" role="status" style={{ marginBottom: 8 }}>{done.text}</div>}
        {error && <div className="alert warn" style={{ marginBottom: 8 }}>{error}</div>}
        {offer ? (
          <div className="card nearby-offer">
            <h2 style={{ margin: '0 0 4px' }}>You&rsquo;re finished early</h2>
            <p style={{ margin: '0 0 12px' }}>Would you like to see nearby customers to visit?</p>
            <button className="btn primary block nearby-big" disabled={busy} onClick={open}><IconNav />{busy ? 'Finding you\u2026' : 'Yes, show nearby customers'}</button>
            <button className="btn ghost block" style={{ marginTop: 8 }} onClick={notNow}>No thanks</button>
          </div>
        ) : (
          <button className="btn block nearby-big" disabled={busy} onClick={open}><IconNav />{busy ? 'Finding you\u2026' : 'Show nearby customers'}</button>
        )}
      </div>
    );
  }

  const total = plan ? (plan.home_min ?? plan.done_min) - plan.started : 0;
  const end = toMin(plan?.work_end || '17:00');
  const late = plan && (plan.home_min ?? plan.done_min) > end;

  return (
    <div className="card nearby" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <h2>{step === 'plan' ? 'Your new visits' : 'Nearby customers'}</h2>
        <button className="btn sm ghost" onClick={close}>Close</button>
      </div>
      {error && <div className="alert warn" style={{ marginBottom: 8 }}>{error}</div>}
      {here?.from && <p className="small muted">Your phone didn&rsquo;t share its location, so this starts from {here.from}.</p>}

      {step === 'list' && (
        <>
          <div className="chips" style={{ marginBottom: 8 }}>
            {RADII[unit].map(([, label], i) => (
              <button key={label} className={'chip' + (radius === i ? ' on' : '')} disabled={busy} onClick={() => widen(i)}>Within {label}</button>
            ))}
          </div>
          {list.length === 0 ? (
            <p className="muted">No other customers within {RADII[unit][radius][1]} of you{radius === 0 ? '. Try the wider distance.' : '.'}</p>
          ) : (
            <>
              <p className="small muted" style={{ margin: '0 0 4px' }}>Tap the ones you want to visit (up to 8).</p>
              <div className="nearby-list">
                {list.map((c) => (
                  <label key={c.id} className={'nearby-row' + (picked.includes(c.id) ? ' on' : '')}>
                    <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <b>{c.name}</b>{' '}
                      {WHY[c.why] && <span className={`pill ${WHY[c.why][0]}`}>{WHY[c.why][1]}</span>}
                      <span className="small muted" style={{ display: 'block' }}>
                        {[c.city, away(c.distance_m) + ' away', c.last_contact ? `last contact ${fmtDate(c.last_contact)}` : null].filter(Boolean).join(' \u00b7 ')}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <label className="small muted" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0' }}>
                Time at each visit
                <select value={visit} onChange={(e) => setVisit(Number(e.target.value))} style={{ width: 110 }}>
                  {VISITS.map((v) => <option key={v} value={v}>{v} min</option>)}
                </select>
              </label>
              <button className="btn primary block nearby-big" disabled={busy || !picked.length} onClick={calculate}>
                <IconRefresh />{busy ? 'Working\u2026' : picked.length ? `Calculate route (${picked.length})` : 'Calculate route'}
              </button>
            </>
          )}
        </>
      )}

      {step === 'plan' && plan && (
        <>
          <div className={'alert ' + (late ? 'warn' : 'ok')} style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 17 }}><b>Last visit done {clock(plan.done_min)}</b></div>
            <div style={{ fontSize: 17 }}><b>{plan.home_min != null ? `Home about ${clock(plan.home_min)}` : 'Set a home base to see when you\u2019ll get home'}</b></div>
            <div className="small">{lasting(total)} from now{late ? `. That is past your ${clock(end)} finish. To get home sooner, change your picks.` : '.'}</div>
          </div>
          <ol className="nearby-plan">
            {plan.stops.map((s) => (
              <li key={s.id}><b>{s.name}</b><span className="small muted" style={{ display: 'block' }}>Arrive about {clock(s.arrive_min)}{s.city ? ` \u00b7 ${s.city}` : ''}</span></li>
            ))}
          </ol>
          <p className="small muted">Times are estimates. Google Maps shows traffic and accidents as you drive.</p>
          <button className="btn primary block nearby-big" disabled={busy} onClick={add}><IconCheck />{busy ? 'Saving\u2026' : 'Add these to today'}</button>
          {routeUrl(plan.stops) && <a className="btn block" style={{ marginTop: 8 }} href={routeUrl(plan.stops)} target="_blank" rel="noreferrer"><IconNav />Preview in Google Maps</a>}
          <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => setStep('list')}>Change my picks</button>
        </>
      )}
    </div>
  );
}
