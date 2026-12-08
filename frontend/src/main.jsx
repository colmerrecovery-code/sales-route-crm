import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './styles.css';

/* Chrome on Android offers a one-tap "Install" once it decides the site can be
   installed. Keep the offer so the Add GoMichi to your phone page can show an
   Install button instead of the menu steps. */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__gomichiInstall = e;
  window.dispatchEvent(new Event('gomichi:install'));
});
window.addEventListener('appinstalled', () => {
  window.__gomichiInstall = null;
  window.dispatchEvent(new Event('gomichi:install'));
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter><App /></BrowserRouter>
  </React.StrictMode>,
);
