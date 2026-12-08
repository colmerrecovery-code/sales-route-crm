import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../services/api.js';

/* "Add GoMichi to your phone".
 *
 * GoMichi is a web app: it goes on a phone from the browser, with no app
 * store. Shown straight after subscribing (/phone?welcome=1), from the side
 * menu, the phone account menu and the card on Today. The same steps go out
 * in the welcome email (backend/services/welcome.js): change both together.
 *
 * The pictures are drawings of the buttons to tap, not screenshots, so they
 * stay right when Apple or Google move things around a little.
 */

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

export function phoneKind() {
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipod|ipad/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'iphone';
  return 'computer';
}

/* Chrome on Android can offer its own one-tap install. main.jsx keeps the
   offer when the browser makes it; this reads it. */
function useInstallOffer() {
  const [offer, setOffer] = useState(() => window.__gomichiInstall || null);
  useEffect(() => {
    const on = () => setOffer(window.__gomichiInstall || null);
    window.addEventListener('gomichi:install', on);
    return () => window.removeEventListener('gomichi:install', on);
  }, []);
  return offer;
}

const site = () => window.location.host;

/* Opened inside another app's built-in browser (the Google app, Gmail,
   Facebook, Instagram, LinkedIn...)? Those can't add a Home Screen icon,
   which is exactly where Troy got stuck on his own iPhone. */
export function inAppBrowser() {
  const ua = navigator.userAgent || '';
  if (/\bGSA\//.test(ua)) return 'the Google app';
  if (/FBAN|FBAV|FB_IAB/.test(ua)) return 'Facebook';
  if (/Instagram/.test(ua)) return 'Instagram';
  if (/LinkedInApp/.test(ua)) return 'LinkedIn';
  if (/GmailApp|com\.google\.Gmail/i.test(ua)) return 'Gmail';
  if (/\bwv\)/.test(ua)) return 'another app';   // Android in-app browser
  return null;
}

/* ---------- the little pictures ---------- */
const Pic = ({ children, label }) => <div className="pic" role="img" aria-label={label}>{children}</div>;
const ShareIcon = () => (
  <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="#0A84FF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16" fill="none" stroke="#0A84FF" strokeWidth="2" strokeLinecap="round" /></svg>
);
const PlusSquare = () => (
  <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="#1c1c1e" strokeWidth="1.8" /><path d="M12 8.5v7M8.5 12h7" stroke="#1c1c1e" strokeWidth="1.8" strokeLinecap="round" /></svg>
);
const Dots = ({ vertical }) => (
  <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true">
    {(vertical ? [[12, 5], [12, 12], [12, 19]] : [[5, 12], [12, 12], [19, 12]]).map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.2" fill="#1c1c1e" />)}
  </svg>
);
const Address = () => (
  <Pic label={`The browser's address bar showing ${site()}`}>
    <div className="pic-bar"><span className="pic-lock">&#128274;</span>{site()}</div>
  </Pic>
);
const HomeIcon = () => (
  <Pic label="The GoMichi icon on the phone's Home Screen">
    <div className="pic-home">
      <div className="pic-app"><img src="/icon-192.png" alt="" width="64" height="64" /><span>GoMichi</span></div>
    </div>
  </Pic>
);

const Lines = () => (
  <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h9" stroke="#1c1c1e" strokeWidth="2" strokeLinecap="round" /></svg>
);
const DownArrow = () => (
  <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="#1c1c1e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

const STEPS = {
  iphone: [
    {
      t: <>Open the <b>Safari</b> app and go to <b>{site()}</b></>,
      note: <>The blue compass icon. <b>Not the Google app or Gmail</b>: they look like a browser but can&rsquo;t add icons. Tap the address bar at the bottom of the screen, type the address, tap <b>Go</b>. No need to sign in yet.</>,
      pic: <Pic label={`Safari's address bar at the bottom of the screen, showing ${site()}`}><div className="pic-bar bottom"><span className="pic-lines"><Lines /></span>{site()}</div></Pic>,
    },
    {
      t: <>Tap the <b>three lines</b> at the left of the address bar, then <b>Share</b></>,
      note: <>On older iPhones, tap the <b>Share</b> button instead: a square with an arrow pointing up.</>,
      pic: <Pic label="The three-lines button in Safari's address bar, or the Share button"><div className="pic-row center"><span className="pic-btn"><Lines /></span><span className="pic-or">then Share, or</span><span className="pic-btn"><ShareIcon /></span></div></Pic>,
    },
    {
      t: <>Tap <b>View More</b>, then <b>Add to Home Screen</b></>,
      note: <>If you can already see <b>Add to Home Screen</b>, just tap it.</>,
      pic: <Pic label="The View More button, then the Add to Home Screen row"><div className="pic-row center" style={{ marginBottom: 10 }}><span className="pic-btn"><DownArrow /></span><span className="pic-or">View More</span></div><div className="pic-menu"><div className="pic-item dim">Copy</div><div className="pic-item on">Add to Home Screen <PlusSquare /></div><div className="pic-item dim">Add Bookmark</div></div></Pic>,
    },
    {
      t: <>If you see <b>Open as Web App</b>, leave it on. Then tap <b>Add</b></>,
      pic: <Pic label="Open as Web App switched on, and the Add button"><div className="pic-menu"><div className="pic-item">Open as Web App <span className="pic-switch" /></div><div className="pic-item right"><span className="pic-add">Add</span></div></div></Pic>,
    },
    { t: <>Open GoMichi from its new icon and sign in there</>, note: <>Your iPhone keeps the app&rsquo;s sign-in separate from Safari&rsquo;s, so sign in once inside the app. Leave <b>Keep me signed in on this device</b> ticked, and GoMichi opens straight to Today from then on.</>, pic: <HomeIcon /> },
  ],
  android: [
    { t: <>Open the <b>Chrome</b> app and go to <b>{site()}</b></>, note: <><b>Not the Google app</b>: it can&rsquo;t add icons.</>, pic: <Address /> },
    {
      t: <>Tap the <b>menu</b> button: three dots at the top right</>,
      pic: <Pic label="Chrome's three-dot menu button"><div className="pic-row right"><span className="pic-btn"><Dots vertical /></span></div></Pic>,
    },
    {
      t: <>Tap <b>Add to Home screen</b> or <b>Install app</b></>,
      pic: <Pic label="The Add to Home screen row in Chrome's menu"><div className="pic-menu"><div className="pic-item dim">Bookmarks</div><div className="pic-item on">Add to Home screen</div><div className="pic-item dim">Settings</div></div></Pic>,
    },
    {
      t: <>Tap <b>Install</b> (or <b>Add</b>)</>,
      pic: <Pic label="The Install button"><div className="pic-menu"><div className="pic-item">Install GoMichi?</div><div className="pic-item right"><span className="pic-add green">Install</span></div></div></Pic>,
    },
    { t: <>Open GoMichi from its new icon and sign in there</>, note: <>Leave <b>Keep me signed in on this device</b> ticked, and GoMichi opens straight to Today from then on.</>, pic: <HomeIcon /> },
  ],
};

export default function Phone({ user, onUserChange }) {
  const welcome = new URLSearchParams(useLocation().search).get('welcome') === '1';
  const here = phoneKind();
  const [kind, setKind] = useState(here === 'android' ? 'android' : 'iphone');
  const [mail, setMail] = useState(null);   // { busy } | { ok, msg }
  const offer = useInstallOffer();
  const installed = isStandalone();
  const trapped = !installed && here !== 'computer' ? inAppBrowser() : null;
  const [copied, setCopied] = useState(false);
  async function copyLink() {
    try { await navigator.clipboard.writeText(`https://${site()}`); setCopied(true); }
    catch { setCopied(false); window.prompt('Copy this address:', `https://${site()}`); }
  }

  /* Having opened the steps, the reminder card on Today has done its job. */
  useEffect(() => { if (!user?.phone_tip_dismissed) api.dismissPhoneTip().then((u) => u && onUserChange?.(u)).catch(() => {}); }, []);

  async function emailMe() {
    setMail({ busy: true });
    try {
      const r = await api.emailPhoneSteps();
      setMail({ ok: true, msg: `Sent to ${r.to}. Open it on your phone and follow the steps.` });
    } catch (e) { setMail({ ok: false, msg: e.message }); }
  }

  async function installNow() {
    try { await offer.prompt(); await offer.userChoice; } catch { /* the steps below still work */ }
    window.__gomichiInstall = null;
    window.dispatchEvent(new Event('gomichi:install'));
  }

  return (
    <div className="page phone-page">
      {welcome && (
        <div className="alert ok welcome" role="status">
          <b>Welcome to GoMichi{user?.full_name ? `, ${user.full_name.split(' ')[0]}` : ''}!</b> Your subscription is on.
          {' '}Last step: put GoMichi on your phone so it&rsquo;s one tap away on the road.
        </div>
      )}
      <h1>Add GoMichi to your phone</h1>
      <p className="lead">It takes about a minute. No app store, nothing to download. GoMichi gets its own icon and opens full screen, like any app.</p>

      {trapped && (
        <div className="alert warn trapped" role="alert">
          <b>You&rsquo;re inside {trapped}, which can&rsquo;t add GoMichi to your Home Screen.</b>
          {' '}Copy the address, then open the <b>{here === 'android' ? 'Chrome' : 'Safari'}</b> app itself, paste it in the address bar and follow the steps below.
          <button className="btn primary big block" style={{ marginTop: 10 }} onClick={copyLink}>{copied ? 'Copied! Now open ' + (here === 'android' ? 'Chrome' : 'Safari') : 'Copy the address'}</button>
        </div>
      )}

      {installed ? (
        <div className="alert ok" role="status">GoMichi is already on this phone&rsquo;s Home Screen. You&rsquo;re all set.</div>
      ) : here === 'computer' && (
        <div className="card on-computer">
          <h2>You&rsquo;re on a computer</h2>
          <p>Do these steps on your phone. On your phone, go to <b className="big-site">{site()}</b> or send yourself the steps:</p>
          <button className="btn primary big" onClick={emailMe} disabled={mail?.busy}>{mail?.busy ? 'Sending…' : 'Email me these steps'}</button>
          {mail?.msg && <div className={`alert ${mail.ok ? 'ok' : 'warn'}`} role="status" style={{ marginTop: 10 }}>{mail.msg}</div>}
        </div>
      )}

      {!installed && (
        <>
          <div className="tabs phone-tabs" role="tablist" aria-label="Which phone do you have?">
            <button role="tab" aria-selected={kind === 'iphone'} className={`btn big ${kind === 'iphone' ? 'primary' : ''}`} onClick={() => setKind('iphone')}>iPhone</button>
            <button role="tab" aria-selected={kind === 'android'} className={`btn big ${kind === 'android' ? 'primary' : ''}`} onClick={() => setKind('android')}>Android</button>
          </div>

          {kind === 'android' && offer && here === 'android' && (
            <div className="card install-now">
              <p style={{ marginTop: 0 }}>Your phone can do it in one tap:</p>
              <button className="btn primary big block" onClick={installNow}>Install GoMichi</button>
              <p className="small muted" style={{ marginBottom: 0 }}>Or follow the steps below.</p>
            </div>
          )}

          <ol className="phone-steps">
            {STEPS[kind].map((s, i) => (
              <li key={i}>
                <span className="num" aria-hidden="true">{i + 1}</span>
                <div className="body">
                  <div className="what">{s.t}</div>
                  {s.note && <div className="note">{s.note}</div>}
                  {s.pic}
                </div>
              </li>
            ))}
          </ol>
          {kind === 'iphone' && <p className="small muted">Using Chrome on an iPhone? It works too: tap the Share button at the top right, then <b>Add to Home Screen</b>.</p>}
        </>
      )}

      <div className="phone-foot">
        <Link className="btn primary big block" to="/">{welcome ? 'Start using GoMichi' : 'Back to Today'}</Link>
        {here !== 'computer' && !installed && (
          <button className="btn ghost block" onClick={emailMe} disabled={mail?.busy} style={{ marginTop: 8 }}>
            {mail?.busy ? 'Sending…' : 'Email me these steps for later'}
          </button>
        )}
        {here !== 'computer' && mail?.msg && <div className={`alert ${mail.ok ? 'ok' : 'warn'}`} role="status" style={{ marginTop: 10 }}>{mail.msg}</div>}
      </div>
    </div>
  );
}
