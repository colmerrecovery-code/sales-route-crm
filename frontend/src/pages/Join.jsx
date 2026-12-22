import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../services/api.js';
import Login from './Login.jsx';

/* An invitation link: gomichi.app/join#t=<secret>. Signed out, it shows the
   invitation above the sign-in / create-account card (create account first,
   with the invited address filled in). Signed in, it asks to join. */
const tokenFromHash = () => (window.location.hash.match(/^#t=([\w-]+)/) || [])[1] || null;
const ROLE = { manager: 'a manager', rep: 'a member' };

function useInvite() {
  const [token] = useState(tokenFromHash);
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    if (!token) { setErr('This invitation link is incomplete. Open it again from the email.'); return; }
    api.inviteInfo(token).then(setInfo).catch(e => setErr(e.message));
  }, [token]);
  return { token, info, err };
}

function What({ info }) {
  return (
    <ul className="small" style={{ paddingLeft: 18, lineHeight: 1.6 }}>
      <li>{info.team} pays for your GoMichi account.</li>
      <li>The owner and managers of {info.team} can see your work in GoMichi: routes, visits, calls, notes, follow-ups, expenses and mileage.</li>
      <li>Customers you add while on the team belong to {info.team}.</li>
    </ul>
  );
}

const stateWords = { used: 'This invitation was already used.', expired: 'This invitation has expired. Ask for a new one.', revoked: 'This invitation was cancelled. Ask for a new one.' };

export function JoinSignedOut({ onLogin }) {
  const { info, err } = useInvite();
  const banner = (
    <div className="alert ok" role="status" style={{ marginBottom: 12 }}>
      {err ? err : !info ? 'Checking your invitation\u2026' : info.state !== 'open' ? stateWords[info.state] : (
        <>
          <b>{info.invited_by || 'Your manager'}</b> invited you to join <b>{info.team}</b> as {ROLE[info.role]}.
          {' '}New to GoMichi? Create your account below with <b>{info.email}</b>. Already have one? Tap <b>Sign in</b>.
        </>
      )}
    </div>
  );
  if (!info && !err) return <Login onLogin={onLogin} banner={banner} initialMode="register" viaInvite />;
  return <Login key={info?.email || 'x'} onLogin={onLogin} banner={banner} initialMode="register" initialEmail={info?.email} viaInvite />;
}

export default function Join({ user, onUserChange, onSignOut }) {
  const { token, info, err } = useInvite();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const navigate = useNavigate();
  const wrongPerson = info && info.email.toLowerCase() !== String(user.email).toLowerCase();
  async function join() {
    setBusy(true); setMsg(null);
    try {
      const r = await api.joinTeam(token);
      onUserChange?.(await api.me());
      navigate('/team' + (r.solo_ended ? '?solo=ended' : ''), { replace: true });
    } catch (e) { setMsg(e.message); setBusy(false); }
  }
  return (
    <div className="page">
      <div className="card" style={{ maxWidth: 560 }}>
        <h1 style={{ marginTop: 0 }}>Join a team</h1>
        {err && <div className="alert">{err}</div>}
        {!info && !err && <p className="muted">Checking your invitation&hellip;</p>}
        {info && info.state !== 'open' && <div className="alert">{stateWords[info.state]}</div>}
        {info && info.state === 'open' && (
          <>
            <p><b>{info.invited_by || 'Your manager'}</b> invited you to join <b>{info.team}</b> as {ROLE[info.role]}.</p>
            <What info={info} />
            {wrongPerson ? (
              <>
                <div className="alert" role="alert">This invitation is for <b>{info.email}</b>, but you&rsquo;re signed in as <b>{user.email}</b>. Sign out, then sign in or create an account with {info.email}.</div>
                <button className="btn primary block" style={{ marginTop: 12 }} onClick={() => { auth.clear(); onSignOut?.(); }}>Sign out</button>
              </>
            ) : (
              <button className="btn primary block" disabled={busy} onClick={join}>{busy ? 'Joining\u2026' : `Join ${info.team}`}</button>
            )}
            {user.subscription_status && ['active', 'trialing', 'past_due'].includes(user.subscription_status) && !wrongPerson && (
              <p className="small muted">You have your own Solo plan. Once you join, it stops at the end of the month you&rsquo;ve paid for, so you never pay twice.</p>
            )}
          </>
        )}
        {msg && <div className="alert" role="alert" style={{ marginTop: 10 }}>{msg}</div>}
      </div>
    </div>
  );
}
