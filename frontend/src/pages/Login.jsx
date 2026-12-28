import { useEffect, useState } from 'react';
import { api, auth } from '../services/api.js';
import { pixelPageView, pixelSignedUp } from '../services/pixel.js';
import { Field } from '../components/Badges.jsx';
import { Lockup } from '../components/Icons.jsx';
import { inAppBrowser, phoneKind } from './Phone.jsx';

/* The first message a validation error carries, so a person reads
   "Use at least 8 characters" rather than "Check the highlighted fields". */
const say = (err) => {
  const first = err.issues && Object.values(err.issues).flat()[0];
  return first || err.message;
};

const resetToken = () => {
  const m = window.location.hash.match(/^#reset=([\w-]+)/);
  return m ? m[1] : null;
};

/* Four screens in one card: sign in, create an account, "forgot password"
   (asks for an email) and "set a new password" (opened from the emailed link). */
export default function Login({ onLogin, initialMode, banner, initialEmail, viaInvite }) {
  const [token] = useState(resetToken);
  const [mode, setMode] = useState(token ? 'reset' : (initialMode || 'login'));
  const [form, setForm] = useState({ email: initialEmail || '', password: '', full_name: '', accept: false, tips: false, remember: true });
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [betaOpen, setBetaOpen] = useState(true);   // free testers agree to the daily emails
  useEffect(() => { api.betaStatus().then((r) => setBetaOpen(!!r.open)).catch(() => {}); }, []);
  const needsTips = betaOpen && !viaInvite;
  /* Christmas Special: the offer someone tapped on stays in view while they sign up. */
  const offer = mode === 'register' && needsTips && Date.now() < Date.parse('2027-01-01T00:00:00-05:00');
  useEffect(() => { if (mode === 'register' && !viaInvite) pixelPageView(); }, [mode, viaInvite]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const go = (m) => (e) => { e?.preventDefault(); setMode(m); setError(null); setNote(null); };

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(null); setNote(null);
    try {
      if (mode === 'forgot') {
        await api.forgotPassword(form.email);
        setNote(`If ${form.email} has a GoMichi account, a reset link is on its way. Check your inbox, and your junk folder too. The link works for 1 hour.`);
        return;
      }
      if (mode === 'reset') {
        await api.resetPassword(token, form.password);
        history.replaceState(null, '', '/login');
        setForm({ ...form, password: '' });
        setMode('login');
        setNote('Your password is changed. Sign in with your new password.');
        return;
      }
      if (mode === 'register' && !form.accept) {
        setError('Please tick the box to agree to the Terms of Service and Privacy Policy.');
        return;
      }
      if (mode === 'register' && needsTips && !form.tips) {
        setError('Please tick the box to agree to the daily emails during your free test.');
        return;
      }
      const res = mode === 'login'
        ? await api.login(form.email, form.password, form.remember)
        : await api.register({ email: form.email, password: form.password, full_name: form.full_name, accept_terms: form.accept, tips_ok: form.tips, remember: form.remember, ...(viaInvite ? { via_invite: true } : {}) });
      // A team member joining by invitation did not come from an ad.
      if (mode === 'register' && !viaInvite) pixelSignedUp();
      auth.set(res.token, form.remember);
      onLogin(await api.me());
    } catch (err) { setError(say(err)); } finally { setBusy(false); }
  }

  const title = { login: 'Sign in', register: 'Create account', forgot: 'Reset your password', reset: 'Choose a new password' }[mode];
  const button = { login: 'Sign in', register: 'Create account', forgot: 'Email me a reset link', reset: 'Save new password' }[mode];
  const intro = {
    login: 'Customers, routes, and follow-ups in one place.',
    register: 'Customers, routes, and follow-ups in one place.',
    forgot: "Type the email you sign in with and we'll send you a link to choose a new password.",
    reset: 'Type a new password. Use at least 8 characters.',
  }[mode];

  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <Lockup />
        <h1>{offer ? 'Claim your free spot' : title}</h1>
        <p className="muted" style={{ marginTop: 0 }}>{intro}</p>
        {offer && (
          <div className="offer">
            <b>Christmas Special: 20 free tester spots</b>
            <span><b>Start using it today.</b> Your 30 free days don&rsquo;t begin until January 4.</span>
            <span>No credit card. Sign up by December 31.</span>
            <span>3 more months free when you send feedback and subscribe.</span>
          </div>
        )}
        {banner}
        {/* Opened from the welcome email inside Gmail or the Google app: those
            can't add GoMichi to the Home Screen, so say so before they sign in. */}
        {window.location.pathname === '/phone' && inAppBrowser() && (
          <div className="alert warn" role="alert" style={{ marginBottom: 12 }}>
            You&rsquo;re inside {inAppBrowser()}, which can&rsquo;t add GoMichi to your Home Screen. Open the <b>{phoneKind() === 'android' ? 'Chrome' : 'Safari'}</b> app itself and go to <b>{window.location.host}/phone</b>.
          </div>
        )}
        {error && <div className="alert" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
        {note && <div className="alert ok" role="status" style={{ marginBottom: 12 }}>{note}</div>}
        <div className="list">
          {mode === 'register' && <Field label="Your name"><input required value={form.full_name} onChange={set('full_name')} /></Field>}
          {mode !== 'reset' && (
            <Field label="Email"><input type="email" autoComplete="email" required value={form.email} onChange={set('email')} /></Field>
          )}
          {mode !== 'forgot' && (
            <Field label={mode === 'reset' ? 'New password' : 'Password'}>
              <input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required
                minLength={mode === 'login' ? 1 : 8} value={form.password} onChange={set('password')} />
            </Field>
          )}
          {mode === 'register' && (
            <label className="agree">
              <input type="checkbox" checked={form.accept} onChange={set('accept')} />
              <span>I agree to the <a href="/legal/terms" target="_blank" rel="noreferrer" className="link">Terms of Service</a> and{' '}
                <a href="/legal/privacy" target="_blank" rel="noreferrer" className="link">Privacy Policy</a>.</span>
            </label>
          )}
          {mode === 'register' && needsTips && (
            <label className="agree">
              <input type="checkbox" checked={form.tips} onChange={set('tips')} />
              <span>Send me a short weekday coaching email during my free test, based on how I use the app. I can unsubscribe any time.</span>
            </label>
          )}
          {(mode === 'login' || mode === 'register') && (
            <label className="agree">
              <input type="checkbox" checked={form.remember} onChange={set('remember')} />
              <span>Keep me signed in on this device
                <span className="small muted" style={{ display: 'block' }}>Untick on a shared or public computer.</span></span>
            </label>
          )}
          {!(mode === 'forgot' && note) && (
            <button className="btn primary block" disabled={busy}>{busy ? 'One moment…' : offer ? 'Claim my free spot' : button}</button>
          )}
          {mode === 'login' && (
            <a href="#" className="link small" style={{ alignSelf: 'center', padding: '8px 0' }} onClick={go('forgot')}>Forgot your password?</a>
          )}
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          {mode === 'login' && <>Don't have an account? <a href="#" className="link" onClick={go('register')}>Create one</a></>}
          {mode === 'register' && <>Already have an account? <a href="#" className="link" onClick={go('login')}>Sign in</a></>}
          {(mode === 'forgot' || mode === 'reset') && <a href="#" className="link" onClick={go('login')}>Back to sign in</a>}
        </p>
        <p style={{ marginBottom: 0 }}>
          <a href="/GoMichi-written-instructions.pdf" target="_blank" rel="noreferrer" className="link" style={{ fontWeight: 600 }}>New to GoMichi? Download the written instructions (PDF)</a>
        </p>
        <p className="small muted" style={{ marginBottom: 0 }}>
          <a href="/" className="link">About GoMichi</a> · <a href="/legal/terms" target="_blank" rel="noreferrer" className="link">Terms</a> · <a href="/legal/privacy" target="_blank" rel="noreferrer" className="link">Privacy</a>
          {mode === 'register' && !viaInvite && <> · We use the Meta Pixel to measure our ads. <a href="/?ads=off" className="link">Turn it off</a></>}
        </p>
      </form>
    </div>
  );
}
