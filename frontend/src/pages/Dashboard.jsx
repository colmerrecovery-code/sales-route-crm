import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate, fmtKm, fmtDur, fmtTime, provinceParam, localDay, plusDays } from '../services/api.js';
import { Code, Ring, TouchPill } from '../components/Badges.jsx';
import AccountSheet from '../components/AccountSheet.jsx';
import SetupChecklist from '../components/SetupChecklist.jsx';
import { isStandalone, phoneKind } from './Phone.jsx';
import { findToday } from '../services/today.js';
import { FollowUpRow, EmailWriter, WhenChips, emailTargetFor } from '../components/FollowUps.jsx';
import { IconCheck, IconClock, IconFlame, IconMail, IconNav, IconPhone, IconRefresh, IconRoute } from '../components/Icons.jsx';
import { DRIVING_MODE } from '../services/features.js';
import { navUrl, routeUrl, routeCount } from '../services/nav.js';
import Nearby from '../components/Nearby.jsx';
import AskGoMichi from '../components/AskGoMichi.jsx';

export default function Dashboard({ user, onSignOut, onUserChange }) {
  const [account, setAccount] = useState(false);
  /* "Put GoMichi on your phone": until it's on the Home Screen, or they say
     Not now. Never shown inside the installed app itself. */
  const [phoneTip, setPhoneTip] = useState(() => !!user && !user.phone_tip_dismissed && !isStandalone());
  const notNow = () => { setPhoneTip(false); api.dismissPhoneTip().then((u) => u && onUserChange?.(u)).catch(() => {}); };
  const [settingUp, setSettingUp] = useState(false);  // the checklist covers the phone step
  const [stats, setStats] = useState([]);
  const [due, setDue] = useState([]);
  const [leads, setLeads] = useState([]);
  const [trips, setTrips] = useState([]);
  const [todayRoute, setTodayRoute] = useState(null); // { trip, day, stops } when a trip covers today
  const [busyStop, setBusyStop] = useState(null);
  /* Logging a touch from this page. Nothing on the Today page counts until
     touches actually get logged, and they only get logged if it takes seconds:
     type three letters, tap the name, tap Call. */
  const [pool, setPool] = useState(null);      // customers to search, loaded on first use
  const [loadingPool, setLoadingPool] = useState(false);
  const [find, setFind] = useState('');
  const [who, setWho] = useState(null);        // the company picked
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [logged, setLogged] = useState(null);
  const [cold, setCold] = useState(null);      // { rows, total } never contacted
  /* Follow-ups: what he promised to get back to people about. Due ones first;
     the rest of the week is one tap away. */
  const [followUps, setFollowUps] = useState(null);
  const [showWeek, setShowWeek] = useState(false);
  const [fuDate, setFuDate] = useState(null);   // follow-up to set while logging a touch
  const [lastLogged, setLastLogged] = useState(null); // the customer just logged, for "write an email"
  const [writing, setWriting] = useState(null); // who the email writer is open for

  const loadTrips = () => api.trips().then(async (all) => {
    setTrips(all.filter((x) => ['draft', 'planned', 'in_progress'].includes(x.status)).slice(0, 4));
    setTodayRoute(await findToday(all));
  });

  useEffect(() => {
    const inTerritory = { provinces: provinceParam('territory') };
    api.companyStats(inTerritory).then(setStats);
    api.companies({ ...inTerritory, due: 'true' }).then(setDue);
    api.companies({ ...inTerritory, tier: 'tier2' }).then(setLeads);
    api.companiesPage({ ...inTerritory, untouched: 'true', order: 'value' }, 6, 0).then(setCold);
    loadTrips();
    loadFollowUps();
  }, []);

  const loadFollowUps = () => api.followUps({ until: plusDays(localDay(), 7) }).then(setFollowUps).catch(() => setFollowUps([]));
  const writeFor = async (f) => setWriting(await emailTargetFor(f));

  const refreshTouchNumbers = () => {
    const inTerritory = { provinces: provinceParam('territory') };
    api.companyStats(inTerritory).then(setStats);
    api.companies({ ...inTerritory, due: 'true' }).then(setDue);
    /* Biggest accounts first, and only the first handful: the count matters
       more than the tail, and logging one touch moves an account off this list
       and onto its visit cycle. */
    api.companiesPage({ ...inTerritory, untouched: 'true', order: 'value' }, 6, 0).then(setCold);
  };

  /* The search list is the territory, fetched once on first use rather than on
     every visit to this page. */
  const loadPool = () => {
    if (pool || loadingPool) return;
    setLoadingPool(true);
    api.companiesForMap({ provinces: provinceParam('territory') })
      .then((p) => setPool(p))
      .finally(() => setLoadingPool(false));
  };

  const matches = (() => {
    const q = find.trim().toLowerCase();
    if (!q || !pool) return [];
    return pool.filter((c) => `${c.name} ${c.city || ''} ${c.company_code || ''}`.toLowerCase().includes(q)).slice(0, 6);
  })();

  /* One tap saves it. The database trigger on interactions moves the account's
     last-contact date and its next touch date, so the tiles above are stale the
     moment this returns - hence the refresh. */
  const saveTouch = async (kind) => {
    setSaving(true);
    try {
      await api.logInteraction(who.id, { kind, summary: note.trim() || null });
      const what = kind === 'visit' ? 'Visit' : kind === 'call' ? 'Call' : 'Email';
      let extra = '';
      if (fuDate) {
        await api.createFollowUp({
          company_id: who.id, due_on: fuDate,
          note: note.trim() || `Follow up after the ${kind}`,
        });
        extra = ' Follow-up reminder set.';
        loadFollowUps();
      }
      setLogged(`${what} logged for ${who.name}.${extra}`);
      setLastLogged(kind === 'email' ? null : { company_id: who.id, company_name: who.name });
      setWho(null); setNote(''); setFind(''); setFuDate(null);
      refreshTouchNumbers();
    } catch (e) {
      setLogged(`Couldn't log that: ${e.message}`);
    } finally { setSaving(false); }
  };

  /* From "who have I never called" straight into logging the call: the logger
     is on this same page, so picking one fills it in and scrolls up to it. */
  const logThis = (c) => {
    setWho(c); setNote(''); setLogged(null); setLastLogged(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /* Ticking a stop off from here, rather than making him open the trip to do
     it. Same call the trip page makes. */
  /* A customer who cancels: the stop is struck through and a reminder to
     rebook is set for tomorrow. */
  const cancelStop = async (stop, cancelled) => {
    setBusyStop(stop.id);
    try { await api.updateStop(todayRoute.trip.id, stop.id, { cancelled, today: localDay() }); await loadTrips(); loadFollowUps(); }
    finally { setBusyStop(null); }
  };
  const markVisited = async (stop) => {
    setBusyStop(stop.id);
    // Visited now logs a visit on the customer too, so the tiles move with it.
    try { await api.updateStop(todayRoute.trip.id, stop.id, { visited: true }); await loadTrips(); refreshTouchNumbers(); }
    finally { setBusyStop(null); }
  };
  const by = Object.fromEntries(stats.map((s) => [s.tier, s]));
  const t1 = by.tier1?.count ?? 0, overdue = by.tier1?.due ?? 0, good = t1 - overdue;
  const nLeads = (by.tier2?.count ?? 0) + (by.tier4?.count ?? 0);
  const hot = leads.filter((l) => l.temperature === 'hot').length, warm = leads.filter((l) => l.temperature === 'warm').length;
  const inactive = by.tier3?.count ?? 0, total = stats.reduce((a, s) => a + s.count, 0) || 1;

  /* Today's visits, and the one he is driving to next: the first stop of the
     day that isn't ticked off. Breaks are shown but are never "next". */
  const dayStops = todayRoute?.stops.filter((s) => s.kind === 'customer' && !s.cancelled) || [];
  const cancelledToday = todayRoute?.stops.filter((s) => s.cancelled).length || 0;
  const nextStop = dayStops.find((s) => !s.visited) || null;
  const doneToday = dayStops.filter((s) => s.visited).length;
  const kmToday = (todayRoute?.stops || []).reduce((a, s) => a + (s.leg_distance_m || 0) + (s.return_distance_m || 0), 0);
  const secToday = (todayRoute?.stops || []).reduce((a, s) => a + (s.leg_duration_s || 0) + (s.return_duration_s || 0), 0);
  const laterTrips = trips.filter((t) => t.id !== todayRoute?.trip.id).slice(0, 3);

  return (
    <div className="page">
      <div className="page-head">
        <div><div className="eyebrow">{new Date().toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })}</div><h1>Today</h1></div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn primary" to="/trips"><IconRoute />Plan a road trip</Link>
          {user && (
            <button className="avatar-btn show-mobile" onClick={() => setAccount(true)} aria-label="Your account, billing and sign out">
              {(user.full_name || '?')[0].toUpperCase()}
            </button>
          )}
        </div>
      </div>
      {account && <AccountSheet user={user} onClose={() => setAccount(false)} onSignOut={onSignOut} />}

      <SetupChecklist onUserChange={onUserChange} onShowing={setSettingUp} />

      {phoneTip && !settingUp && (
        <div className="card phone-tip" style={{ marginBottom: 14 }}>
          <img src="/icon-192.png" alt="" width="48" height="48" />
          <div className="grow">
            <b>Put GoMichi on your phone</b>
            <div className="small muted">{phoneKind() === 'computer'
              ? 'One minute on your phone, then GoMichi is one tap away on the road.'
              : 'One minute, no app store. GoMichi gets its own icon on your Home Screen.'}</div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <Link className="btn primary" to="/phone">Show me how</Link>
            <button className="btn ghost" onClick={notNow}>Not now</button>
          </div>
        </div>
      )}

      <Nearby route={todayRoute} user={user} onAdded={loadTrips} />

      <AskGoMichi />

      {todayRoute && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-head">
            <h2>Today&rsquo;s route</h2>
            <Link className="link" to={`/trips/${todayRoute.trip.id}`}>Open the trip &rarr;</Link>
          </div>
          {DRIVING_MODE && (<>
          {/* One tap before setting off: the big voice screen for the road. */}
          <Link className="btn primary block drive-start" to="/drive">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><path d="M12 17v4" /></svg>
            Start Driving Mode
          </Link>
          </>)}
          <div className="small muted" style={{ marginTop: DRIVING_MODE ? -6 : 0, marginBottom: 10 }}>
            Day {todayRoute.day} of {todayRoute.trip.name} &middot;{' '}
            <b className={doneToday === dayStops.length ? 'good' : ''}>{doneToday} of {dayStops.length} visited</b>
            {kmToday ? ` \u00b7 ${fmtKm(kmToday)} \u00b7 ${fmtDur(secToday)} driving` : ''}
          </div>

          {routeUrl(dayStops) && (
            <a className="btn primary block gm-route" href={routeUrl(dayStops)} target="_blank" rel="noreferrer">
              <IconNav />Start today&rsquo;s route in Google Maps
            </a>
          )}
          {routeCount(dayStops) > 0 && dayStops.filter((s) => !s.visited).length > 9 && (
            <div className="small muted" style={{ marginBottom: 8 }}>Google Maps takes 9 stops at a time: it loads the next 9. Tap again after them for the rest.</div>
          )}
          {nextStop ? (
            <div className="li-row" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', borderLeft: '3px solid var(--cyan)', paddingLeft: 10 }}>
              <span className="pill cyan">{fmtTime(nextStop.planned_arrival) || 'no time'}</span>
              {/* At least ~170px for the name: on a phone the buttons drop to the
                  next line instead of crushing the name to one word per line. */}
              <div style={{ minWidth: 0, flex: '1 1 170px' }}>
                <div className="name">Next &middot; {nextStop.company_name}</div>
                <div className="small muted">{[nextStop.address, nextStop.city].filter(Boolean).join(', ')}</div>
              </div>
              {nextStop.lat != null && (
                <a className="btn sm" href={navUrl(nextStop.lat, nextStop.lng)}
                   target="_blank" rel="noreferrer"><IconNav />Go</a>
              )}
              <button className="btn sm good" disabled={busyStop === nextStop.id} onClick={() => markVisited(nextStop)}>
                <IconCheck />{busyStop === nextStop.id ? 'Saving\u2026' : 'Visited'}
              </button>
              <button className="btn sm ghost" disabled={busyStop === nextStop.id} onClick={() => cancelStop(nextStop, true)}>Cancelled</button>
            </div>
          ) : (
            <p className="good" style={{ margin: '0 0 6px' }}>
              Day done &mdash; {dayStops.length ? `all ${dayStops.length} visited` : 'nothing left to visit'}{cancelledToday ? `, ${cancelledToday} cancelled` : ''}.
            </p>
          )}

          {/* The rest of the day, so he can see what is coming without leaving this page. */}
          {todayRoute.stops.filter((s) => s.id !== nextStop?.id).map((s) => s.kind === 'break' ? (
            <div key={s.id} className="li-row" style={{ display: 'flex', gap: 12, alignItems: 'center', opacity: 0.6 }}>
              <span className="small muted" style={{ width: 62 }}>{fmtTime(s.planned_arrival)}</span>
              <div className="small muted">{s.break_label || s.break_kind?.replace('_', ' ')} &middot; {s.duration_min} min</div>
            </div>
          ) : (
            <div key={s.id} className="li-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', opacity: s.visited || s.cancelled ? 0.55 : 1 }}>
              <span className="small muted num" style={{ width: 62, flex: '0 0 62px' }}>{s.visited ? '\u2713 ' : ''}{fmtTime(s.planned_arrival) || '\u2014'}</span>
              <span className="hide-mobile"><Code>{s.company_code}</Code></span>
              <div style={{ minWidth: 0, flex: '1 1 160px' }}>
                <div className="name" style={{ textDecoration: s.visited || s.cancelled ? 'line-through' : 'none' }}>{s.company_name}</div>
                <div className="small muted">{s.cancelled ? 'Cancelled \u00b7 rebook reminder set' : s.city}</div>
              </div>
              {s.cancelled && <button className="btn sm ghost" disabled={busyStop === s.id} onClick={() => cancelStop(s, false)}>Undo</button>}
              {!s.visited && !s.cancelled && <button className="btn sm ghost" disabled={busyStop === s.id} onClick={() => cancelStop(s, true)}>Cancelled</button>}
              {!s.visited && !s.cancelled && (
                <button className="btn sm ghost" disabled={busyStop === s.id} onClick={() => markVisited(s)}>
                  <IconCheck />{busyStop === s.id ? '\u2026' : 'Visited'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Follow-ups due. Above the logger: these are promises already made. */}
      {followUps && (() => {
        const today = localDay();
        const dueNow = followUps.filter((f) => f.due_on <= today);
        const later = followUps.filter((f) => f.due_on > today);
        if (!dueNow.length && !later.length) return null;
        return (
          <div className="card" style={{ marginBottom: 14 }}>
            <div className="card-head">
              <h2>Follow-ups{dueNow.length ? ` \u00b7 ${dueNow.length} due` : ''}</h2>
            </div>
            {dueNow.length === 0 && <p className="muted small" style={{ margin: '-6px 0 4px' }}>Nothing due today.</p>}
            {dueNow.map((f) => <FollowUpRow key={f.id} f={f} today={today} onChanged={loadFollowUps} onWrite={writeFor} />)}
            {later.length > 0 && (showWeek
              ? later.map((f) => <FollowUpRow key={f.id} f={f} today={today} onChanged={loadFollowUps} onWrite={writeFor} />)
              : (
                <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => setShowWeek(true)}>
                  <IconClock />Coming up this week ({later.length})
                </button>
              ))}
          </div>
        );
      })()}
      {writing && <EmailWriter to={writing} onClose={() => setWriting(null)} onDone={() => { loadFollowUps(); refreshTouchNumbers(); }} />}

      {/* Log a touch. Deliberately the first thing under the route: it is the
          only thing on this page that puts data IN, and everything else here is
          computed from it. */}
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-head">
          <h2>Log a call or visit</h2>
          <Link className="link" to="/customers">All customers &rarr;</Link>
        </div>

        {who ? (
          <div>
            <div className="li-row" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <Code>{who.company_code}</Code>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="name">{who.name}</div>
                <div className="small muted">{who.city}</div>
              </div>
              <button className="btn sm ghost" disabled={saving} onClick={() => { setWho(null); setNote(''); }}>Change</button>
            </div>
            <input
              placeholder="What happened? (optional one-liner)"
              value={note} disabled={saving}
              onChange={(e) => setNote(e.target.value)}
              style={{ width: '100%', margin: '10px 0' }} />
            <div className="small muted" style={{ marginBottom: 6 }}>Follow up?</div>
            <div style={{ marginBottom: 10 }}><WhenChips value={fuDate} onChange={setFuDate} allowNone disabled={saving} /></div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn primary" disabled={saving} onClick={() => saveTouch('visit')}><IconCheck />Visit</button>
              <button className="btn" disabled={saving} onClick={() => saveTouch('call')}><IconPhone />Call</button>
              <button className="btn" disabled={saving} onClick={() => saveTouch('email')}>Email</button>
              <span className="small muted">{saving ? 'Saving\u2026' : 'One tap saves it and sets the next touch date.'}</span>
            </div>
          </div>
        ) : (
          <div>
            <input
              placeholder="Search by name, city or code"
              value={find}
              onFocus={loadPool}
              onChange={(e) => { loadPool(); setFind(e.target.value); setLogged(null); }}
              style={{ width: '100%' }} />
            {find.trim() && (
              <p className="small muted" style={{ margin: '8px 0 0' }}>
                {loadingPool ? 'Loading your customers\u2026'
                  : matches.length ? `${matches.length} match${matches.length === 1 ? '' : 'es'}`
                  : 'Nothing matches that.'}
              </p>
            )}
            {matches.map((c) => (
              <button key={c.id} className="li-row" onClick={() => setWho(c)}
                style={{ display: 'flex', gap: 12, alignItems: 'center', width: '100%', background: 'none', border: 0,
                         borderTop: '1px solid var(--line)', cursor: 'pointer', textAlign: 'left', color: 'inherit' }}>
                <Code>{c.company_code}</Code>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="name">{c.name}</div>
                  <div className="small muted">{c.city}</div>
                </div>
                <span className="muted">&rsaquo;</span>
              </button>
            ))}
          </div>
        )}

        {logged && <p className={logged.startsWith("Couldn't") ? 'small bad' : 'small good'} style={{ margin: '10px 0 0' }}>{logged}</p>}
        {logged && lastLogged && !who && (
          <button className="btn" style={{ marginTop: 10 }} onClick={async () => setWriting(await emailTargetFor(lastLogged))}>
            <IconMail />Write a follow-up email to {lastLogged.company_name}
          </button>
        )}
      </div>

      <div className="stats">
        <Link to="/customers?tier=tier1" className="stat">
          <div><div className="label">Current customers</div><div className="big num">{t1}</div><div className="sub good">● {good} in good standing</div></div>
          <Ring value={t1 ? good / t1 : 0} color="var(--green)"><IconCheck /></Ring>
        </Link>
        <Link to="/customers?tier=tier1&due=true" className="stat">
          <div><div className="label">Touches overdue</div><div className="big num" style={{ color: overdue ? 'var(--red)' : 'var(--text)' }}>{overdue}</div><div className={`sub ${overdue ? 'bad' : ''}`}>{overdue ? '● Past 90 days — call or visit' : 'Nobody overdue'}</div></div>
          <Ring value={t1 ? overdue / t1 : 0} color="var(--red)"><IconClock /></Ring>
        </Link>
        <Link to="/customers?tier=tier2" className="stat">
          <div><div className="label">Leads</div><div className="big num">{nLeads}</div><div className="sub"><span className="dot" style={{ background: 'var(--orange)' }} />{hot} hot · <span className="dot" style={{ background: 'var(--amber)' }} />{warm} warm</div></div>
          <Ring value={nLeads / total} color="var(--orange)"><IconFlame /></Ring>
        </Link>
        <Link to="/customers?tier=tier3" className="stat">
          <div><div className="label">Inactive 365+</div><div className="big num">{inactive}</div><div className="sub">Worth a win-back call</div></div>
          <Ring value={inactive / total} color="var(--muted)"><IconRefresh /></Ring>
        </Link>
      </div>

      <div className="dash section">
        <div className="card">
          <div className="card-head"><h2>Touches due</h2><Link className="link" to="/customers?due=true">See all →</Link></div>
          {due.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nobody is overdue. Nice.</p> : due.slice(0, 6).map((c) => (
            <Link key={c.id} to={`/customers?open=${c.id}`} className="li-row" style={{ textDecoration: 'none' }}>
              <Code>{c.company_code}</Code>
              <div><div className="name">{c.name}</div><div className="small muted">{c.city}</div></div>
              <TouchPill next_touch_due={c.next_touch_due} last_contact_at={c.last_contact_at} />
            </Link>
          ))}
        </div>
        <div className="card">
          <div className="card-head"><h2>Upcoming trips</h2><Link className="link" to="/trips">All trips →</Link></div>
          {laterTrips.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              {todayRoute ? 'Nothing after today\u2019s trip.' : <>No trips planned. <Link className="link" to="/map">Pick customers on the map</Link> to build one.</>}
            </p>
          ) : laterTrips.map((t) => (
            <Link key={t.id} to={`/trips/${t.id}`} className="li-row" style={{ textDecoration: 'none' }}>
              <span className="pill cyan">{new Date(t.start_date).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
              <div><div className="name">{t.name}</div><div className="small muted">{t.stop_count} stops{t.total_distance_m ? ` · ${fmtKm(t.total_distance_m)}` : ' · not routed yet'}</div></div>
              <span className="small muted">{t.status.replace('_', ' ')}</span>
            </Link>
          ))}
        </div>
      </div>

      {/* Never contacted.
          The overdue tile can only ever count accounts that have a last-contact
          date, so an account nobody has called is not "in good standing" - it is
          unmeasured, and it never appears anywhere. This is that list. */}
      {cold && cold.total > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-head">
            <h2>No contact logged yet</h2>
            <Link className="link" to="/customers?untouched=true">See all {cold.total} &rarr;</Link>
          </div>
          <p className="small muted" style={{ margin: '-6px 0 4px' }}>
            {cold.total} account{cold.total === 1 ? '' : 's'} in your territory have no contact date, so they never
            come up as due. Biggest first. Log one touch and it joins its visit cycle.
          </p>
          {cold.rows.map((c) => (
            <div key={c.id} className="li-row" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <Code>{c.company_code}</Code>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="name">{c.name}</div>
                <div className="small muted">
                  {c.city}
                  {c.annual_value ? ` \u00b7 $${Number(c.annual_value).toLocaleString('en-CA')}/yr` : ''}
                  {c.last_purchase_at ? ` \u00b7 last bought ${fmtDate(c.last_purchase_at)}` : ''}
                </div>
              </div>
              <button className="btn sm" onClick={() => logThis(c)}><IconPhone />Log a touch</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
