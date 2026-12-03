import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { api, auth } from './services/api.js';
import Layout from './components/Layout.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Customers from './pages/Customers.jsx';
import Contacts from './pages/Contacts.jsx';
import MapView from './pages/MapView.jsx';
import Trips from './pages/Trips.jsx';
import TripBuilder from './pages/TripBuilder.jsx';
import Billing from './pages/Billing.jsx';

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = loading
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    /* A password-reset link always lands on the reset form, even if this
       browser is still signed in as someone. */
    if (window.location.hash.startsWith('#reset=')) { auth.clear(); return setUser(null); }
    if (!auth.token()) return setUser(null);
    api.me().then(setUser).catch(() => setUser(null));
  }, []);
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
  if (!user) return <Routes><Route path="*" element={<Login onLogin={setUser} />} /></Routes>;

  const signOut = () => { auth.clear(); setUser(null); };
  /* No active subscription (and not a free account): the plan page is the
     only page, with a big Subscribe button and a way to sign out. */
  if (user.billing_required && !user.has_access) {
    return <Billing user={user} onUserChange={setUser} onSignOut={signOut} gate />;
  }
  return (
    <Layout user={user} onSignOut={signOut} onUserChange={setUser}>
      <ErrorBoundary resetKey={location.pathname}>
      <Routes>
        <Route path="/" element={<Dashboard user={user} onSignOut={signOut} />} />
        <Route path="/customers" element={<Customers user={user} onUserChange={setUser} />} />
        <Route path="/contacts" element={<Contacts />} />
        <Route path="/map" element={<MapView />} />
        <Route path="/trips" element={<Trips />} />
        <Route path="/trips/:id" element={<TripBuilder user={user} />} />
        <Route path="/billing" element={<Billing user={user} onUserChange={setUser} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </ErrorBoundary>
    </Layout>
  );
}
