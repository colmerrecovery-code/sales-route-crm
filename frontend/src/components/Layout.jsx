import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api, auth } from '../services/api.js';
import { IconHome, IconPeople, IconContacts, IconMap, IconRoute, IconReceipt, Lockup } from './Icons.jsx';
import { ThemeSelect } from './ThemePicker.jsx';

const links = [
  ['/', 'Today', IconHome], ['/customers', 'Customers', IconPeople], ['/contacts', 'Contacts', IconContacts],
  ['/map', 'Map', IconMap], ['/trips', 'Road trips', IconRoute], ['/expenses', 'Expenses', IconReceipt],
];

/* For a lost phone or a laptop that's been sold: ends every sign-in to the
   account, this one included. Shared by the side menu and the phone menu. */
export async function signOutEverywhere(onSignOut) {
  if (!confirm('Sign out of GoMichi on every phone and computer, including this one? You\u2019ll sign in again with your password.')) return;
  try { await api.signOutEverywhere(); } catch { /* signed out here regardless */ }
  onSignOut();
}

export default function Layout({ user, onSignOut, onUserChange, children }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(user.home_address || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [pw, setPw] = useState(null);           // null = closed; else { current, next, busy, msg, ok }

  /* Every trip is measured from here. With no home base the router quietly
     falls back to whichever customer happens to be first, so distances and
     times come out measured from the wrong place with nothing to say so —
     which is why this is editable right where it is displayed, rather than
     being something only a script could set. */
  async function save(e) {
    e.preventDefault();
    const home_address = text.trim();
    if (!home_address) return setErr('Type your address first.');
    setBusy(true); setErr(null);
    try {
      const updated = await api.setHome({ home_address });
      onUserChange?.(updated);
      setEditing(false);
    } catch (e2) {
      setErr(e2.message || 'Could not find that address. Try adding the city and province.');
    } finally { setBusy(false); }
  }

  async function savePassword(e) {
    e.preventDefault();
    if (pw.next.length < 8) return setPw({ ...pw, msg: 'Use at least 8 characters.', ok: false });
    setPw({ ...pw, busy: true, msg: null });
    try {
      const res = await api.changePassword(pw.current, pw.next);
      // Every other device is signed out now; this one carries on with a fresh sign-in.
      if (res?.token) auth.set(res.token);
      setPw({ current: '', next: '', busy: false, ok: true, msg: 'Password changed. Any other phone or computer will need the new password.' });
      setTimeout(() => setPw(null), 5000);
    } catch (e2) {
      setPw({ ...pw, busy: false, ok: false, msg: e2.message });
    }
  }

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="brand"><Lockup /></div>
        {links.map(([to, label, Icon]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => isActive ? 'active' : ''}><Icon />{label}</NavLink>
        ))}
        {user.is_owner && (
          <NavLink to="/admin/beta" className={({ isActive }) => isActive ? 'active' : ''}><IconPeople />Owner dashboard</NavLink>
        )}
        <div className="spacer" />
        <div className="who">
          <div className="avatar">{(user.full_name || '?')[0].toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <b>{user.full_name}</b>
            {editing ? (
              <form onSubmit={save} style={{ margin: '4px 0' }}>
                <input autoFocus value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
                  placeholder="182 Royal Valley Dr, Caledon ON"
                  style={{ width: '100%', fontSize: 12, padding: '4px 6px' }} />
                <div className="row" style={{ gap: 6, marginTop: 4 }}>
                  <button type="submit" className="btn sm primary" disabled={busy}>{busy ? 'Looking up…' : 'Save'}</button>
                  <button type="button" className="btn sm ghost" onClick={() => { setEditing(false); setErr(null); setText(user.home_address || ''); }}>Cancel</button>
                </div>
                {err && <div className="small" style={{ color: 'var(--red)', marginTop: 4 }}>{err}</div>}
              </form>
            ) : (
              <>
                {user.home_address
                  ? <span title={user.home_address}>Starts from {user.home_address}</span>
                  : <span style={{ color: 'var(--amber)' }}>No home base set</span>}
                {' '}
                <button onClick={() => { setText(user.home_address || ''); setEditing(true); }}>
                  {user.home_address ? 'Change' : 'Set it'}
                </button>
              </>
            )}
            {pw ? (
              <form onSubmit={savePassword} style={{ margin: '6px 0' }}>
                <input type="password" autoComplete="current-password" placeholder="Current password" value={pw.current}
                  onChange={(e) => setPw({ ...pw, current: e.target.value })} disabled={pw.busy} required
                  style={{ width: '100%', fontSize: 12, padding: '4px 6px' }} />
                <input type="password" autoComplete="new-password" placeholder="New password (8+ characters)" value={pw.next}
                  onChange={(e) => setPw({ ...pw, next: e.target.value })} disabled={pw.busy} required
                  style={{ width: '100%', fontSize: 12, padding: '4px 6px', marginTop: 4 }} />
                <div className="row" style={{ gap: 6, marginTop: 4 }}>
                  <button type="submit" className="btn sm primary" disabled={pw.busy}>{pw.busy ? 'Saving…' : 'Save'}</button>
                  <button type="button" className="btn sm ghost" onClick={() => setPw(null)}>Cancel</button>
                </div>
                {pw.msg && <div className="small" style={{ color: pw.ok ? 'var(--green)' : 'var(--red)', marginTop: 4 }}>{pw.msg}</div>}
              </form>
            ) : (
              <><br /><button onClick={() => setPw({ current: '', next: '', busy: false, msg: null })}>Change password</button>
                <br /><NavLink to="/billing" style={{ color: 'var(--cyan)', fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>Plan &amp; billing</NavLink>
                <br /><NavLink to="/team" style={{ color: 'var(--cyan)', fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>{user.team_name ? `Team: ${user.team_name}` : 'Team plan'}</NavLink>
                <br /><Link to="/phone" className="plain" style={{ color: 'var(--cyan)', fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>Add GoMichi to your phone</Link>
                <br /><a href="/GoMichi-written-instructions.pdf" target="_blank" rel="noreferrer" className="plain" style={{ color: 'var(--cyan)', fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>Written instructions (PDF)</a></>
            )}
            <ThemeSelect />
            <button onClick={onSignOut}>Sign out</button>
            <br /><button onClick={() => signOutEverywhere(onSignOut)} title="For a lost or sold phone or computer">Sign out on all devices</button>
          </div>
        </div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
