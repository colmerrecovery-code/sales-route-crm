import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { isStandalone, phoneKind } from '../pages/Phone.jsx';
import { IconCheck } from './Icons.jsx';

/* A new rep's first 15 minutes, in order. Each step ticks itself off from
   their own data; the list goes away when all five are done. */
export default function SetupChecklist({ onUserChange, onShowing }) {
  const [status, setStatus] = useState(null);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    // Opened from the Home Screen icon means step 1 is done.
    const first = isStandalone() && phoneKind() !== 'computer' ? api.saveSetup({ installed: true }) : api.setup();
    first.then(setStatus).catch(() => setStatus(null));
  }, []);

  const steps = status ? [
    ['phone', 'Put GoMichi on your phone', 'One minute, no app store.'],
    ['home', 'Set your home base', 'Where your day starts, so driving times are right.'],
    ['customers', 'Load your customers', 'From Excel, Outlook, Google or your phone contacts.'],
    ['route', 'Plan your first route', 'One day or several.'],
    ['followup', 'Set your first follow-up', 'Open a customer and pick a day to get back to them.'],
  ] : [];
  const done = steps.filter(([k]) => status[k]).length;
  const showing = !!status && !status.hidden && done < steps.length;
  useEffect(() => { onShowing?.(showing); }, [showing]);
  if (!showing) return null;
  const next = steps.find(([k]) => !status[k])[0];

  const saveHome = async (e) => {
    e.preventDefault();
    if (!address.trim()) return setError('Type your address first.');
    setBusy(true); setError(null);
    try {
      const u = await api.setHome({ home_address: address.trim() });
      onUserChange?.(u);
      setStatus(await api.setup());
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const action = (key) => {
    const cls = `btn sm${key === next ? ' primary' : ''}`;
    if (key === 'phone') return (
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Link className={cls} to="/phone">Show me how</Link>
        <button type="button" className="btn sm ghost" onClick={() => api.saveSetup({ installed: true }).then(setStatus)}>I&rsquo;ve done it</button>
      </div>
    );
    if (key === 'home') return (
      <form onSubmit={saveHome} style={{ marginTop: 6 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input aria-label="Your home base address" placeholder="Street, city, province" value={address}
            onChange={(e) => setAddress(e.target.value)} style={{ flex: '1 1 200px' }} disabled={busy} />
          <button className={cls} disabled={busy}>{busy ? 'Saving\u2026' : 'Save'}</button>
        </div>
        {error && <p className="small bad" style={{ margin: '6px 0 0' }}>{error}</p>}
      </form>
    );
    if (key === 'customers') return <Link className={cls} to="/contacts?import=1">Import my list</Link>;
    if (key === 'route') return <Link className={cls} to="/trips">Plan a route</Link>;
    return <Link className={cls} to="/customers">Pick a customer</Link>;
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <h2>Get set up &middot; {done} of {steps.length} done</h2>
        <button type="button" className="btn sm ghost" onClick={() => api.saveSetup({ hidden: true }).then(setStatus)}>Hide</button>
      </div>
      <p className="small muted" style={{ margin: '-6px 0 6px' }}>About 15 minutes. Have your customer list handy.</p>
      {steps.map(([key, title, hint], i) => (
        <div key={key} className="li-row" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', opacity: status[key] ? 0.6 : 1 }}>
          <span className={`pill${key === next ? ' cyan' : ''}`} style={{ flex: '0 0 auto' }}>{status[key] ? <IconCheck className="inline-icon" style={{ margin: 0 }} /> : i + 1}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="name" style={{ textDecoration: status[key] ? 'line-through' : 'none' }}>{title}</div>
            {!status[key] && <div className="small muted" style={{ marginBottom: 6 }}>{hint}</div>}
            {!status[key] && action(key)}
          </div>
        </div>
      ))}
    </div>
  );
}
