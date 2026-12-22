import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { api, auth, TOKEN_KEY } from './services/api.js';
import Layout from './components/Layout.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Login from './pages/Login.jsx';
import Landing from './pages/Landing.jsx';
import Team from './pages/Team.jsx';
import BetaFeedback from './pages/BetaFeedback.jsx';
import BetaAdmin from './pages/BetaAdmin.jsx';
import Join, { JoinSignedOut } from './pages/Join.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Customers from './pages/Customers.jsx';
import Contacts from './pages/Contacts.jsx';
import MapView from './pages/MapView.jsx';
import Trips from './pages/Trips.jsx';
import TripBuilder from './pages/TripBuilder.jsx';
import Billing from './pages/Billing.jsx';
import AssessmentRoute from './pages/AssessmentRoute.jsx';
import Phone from './pages/Phone.jsx';
import Drive from './pages/Drive.jsx';
import Expenses from './pages/Expenses.jsx';
import Mileage from './pages/Mileage.jsx';
import { autoDriveOn, snoozed, watchForDriving } from './services/autoDrive.js';
import { DRIVING_MODE } from './services/features.js';

/* Switches to Driving Mode when the phone is moving at driving speed, if the
   rep turned that on. Renders nothing. */
function DriveWatcher() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [on, setOn] = useState(autoDriveOn);
  useEffect(() => {
    const changed = () => setOn(autoDriveOn());
    window.addEventListener('gm-auto-drive', changed);
    return () => window.removeEventListener('gm-auto-drive', changed);
  }, []);
  useEffect(() => {
    if (!DRIVING_MODE || !on || pathname === '/drive') return undefined;
    return watchForDriving(() => {
      if (!snoozed() && document.visibilityState === 'visible') navigate('/drive?auto=1');
    });
  }, [on, pathname, navigate]);
  return null;
}

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = loading
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    /* A password-reset link always lands on the reset form, even if this
       browser is still signed in as someone. */
    if (window.location.hash.startsWith('#reset=')) { auth.clear(); return setUser(null); }
    if (!auth.token()) return setUser(null);
    api.me().then((u) => {
      setUser(u);
      /* Opening the app renews the sign-in, so a rep who uses GoMichi at least
         every couple of months never meets the sign-in screen again. */
      api.refreshSignIn().then((r) => { if (r?.token) auth.set(r.token); }).catch(() => {});
    }).catch(() => setUser(null));
  }, []);
  /* Signed out (or signed in as someone else) in another tab or window of
     this browser: follow it here too, rather than carry on showing one
     person's customers while the requests go out as another. */
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== null && e.key !== TOKEN_KEY) return;
      if (!auth.token()) { setUser(null); navigate('/login'); return; }
      if (e.oldValue && e.newValue && auth.userId(e.oldValue) !== auth.userId(e.newValue)) window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [navigate]);
  useEffect(() => {
    const onUnauth = () => { setUser(null); navigate('/login'); };
    /* A 402 means the subscription lapsed while the app was open:
       re-read the account so the Subscribe screen takes over. */
    const onLapsed = () => api.me().then(setUser).catch(() => {});
    window.addEventListener('srcrm:unauthorized', onUnauth);
    window.addEventListener('srcrm:subscription', onLapsed);
    return () => {
      window.removeEventListener('srcrm:unauthorized', onUnauth);
      window.removeEventListener('srcrm:subscription', onLapsed);
    };
  }, [navigate]);

  if (user === undefined) return null;
  /* Signed out: gomichi.app shows the sales page, except to the installed
     app (it opens to sign in) and to a password-reset link (#reset=...). */
  if (!user) {
    const installed = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone;
    const home = installed || window.location.hash.startsWith('#reset=')
      ? <Login onLogin={setUser} /> : <Landing />;
    return (
      <Routes>
        <Route path="/" element={home} />
        <Route path="/us" element={<Landing currency="usd" />} />
        <Route path="/ca" element={<Landing currency="cad" />} />
        <Route path="/signup" element={<Login onLogin={setUser} initialMode="register" />} />
        <Route path="/join" element={<JoinSignedOut onLogin={setUser} />} />
        <Route path="*" element={<Login onLogin={setUser} />} />
      </Routes>
    );
  }

  const signOut = () => { auth.clear(); setUser(null); };
  /* No active subscription (and not a free account): the plan page is the
     only page, with a big Subscribe button and a way to sign out. */
  if (user.billing_required && !user.has_access) {
    /* Still reachable without a plan: accepting a team invitation (the team
       pays), and a team owner's Team page (to start the team's plan). */
    if (location.pathname === '/join') return <div className="login"><Join user={user} onUserChange={setUser} onSignOut={signOut} /></div>;
    /* Team owners can start their team plan; someone on no team can ask for a team test. */
    if (location.pathname === '/team' && (user.team_role === 'owner' || !user.team_role)) return <div className="login gate-team"><Team user={user} onUserChange={setUser} /></div>;
    /* A beta tester whose free test is over: the survey unlocks the free months. */
    if (location.pathname === '/beta/feedback') return <BetaFeedback user={user} gate onSignOut={signOut} />;
    return <Billing user={user} onUserChange={setUser} onSignOut={signOut} gate />;
  }
  /* Driving Mode fills the whole screen: no menus to tap while moving. */
  if (location.pathname === '/drive') {
    if (!DRIVING_MODE) return <Navigate to="/" replace />; // hidden for now (features.js)
    return <ErrorBoundary resetKey="drive"><Drive user={user} onUserChange={setUser} /></ErrorBoundary>;
  }
  return (
    <Layout user={user} onSignOut={signOut} onUserChange={setUser}>
      <DriveWatcher />
      <ErrorBoundary resetKey={location.pathname}>
      <Routes>
        <Route path="/" element={<Dashboard user={user} onSignOut={signOut} onUserChange={setUser} />} />
        <Route path="/customers" element={<Customers user={user} onUserChange={setUser} />} />
        <Route path="/contacts" element={<Contacts />} />
        <Route path="/map" element={<MapView />} />
        <Route path="/trips" element={<Trips />} />
        <Route path="/expenses" element={<Expenses />} />
        <Route path="/mileage" element={<Mileage />} />
        <Route path="/trips/:id" element={<TripBuilder user={user} />} />
        <Route path="/billing" element={<Billing user={user} onUserChange={setUser} />} />
        <Route path="/assessments/:id" element={<AssessmentRoute />} />
        <Route path="/phone" element={<Phone user={user} onUserChange={setUser} />} />
        <Route path="/team" element={<Team user={user} onUserChange={setUser} />} />
        <Route path="/beta/feedback" element={<BetaFeedback user={user} />} />
        <Route path="/admin/beta" element={<BetaAdmin />} />
        <Route path="/join" element={<Join user={user} onUserChange={setUser} onSignOut={signOut} />} />
        {/* Just created an account from the sales page's "Start a team" button. */}
        <Route path="/signup" element={<Navigate to={new URLSearchParams(location.search).get('next') === 'team' ? '/team' : '/'} replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </ErrorBoundary>
    </Layout>
  );
}
