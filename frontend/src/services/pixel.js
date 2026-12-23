/* Meta Pixel, to see which ad brought a sign-up.

   PUBLIC PAGES ONLY (the sales page and Create account). Never call this from
   a signed-in page: users' customer data must not be anywhere near it.
     autoConfig off    - Meta does not read buttons or form fields on its own.
     disablePushState  - no page views when the app changes screens.
   Not loaded for browsers that send "Global Privacy Control" or "Do Not Track",
   or after the visitor opens gomichi.app/?ads=off (?ads=on undoes it). */

const PIXEL_ID = '1163267876414664';
const OFF_KEY = 'gm-ads-off';

function allowed() {
  try {
    const choice = new URLSearchParams(window.location.search).get('ads');
    if (choice === 'off') localStorage.setItem(OFF_KEY, '1');
    if (choice === 'on') localStorage.removeItem(OFF_KEY);
    if (localStorage.getItem(OFF_KEY)) return false;
  } catch { /* storage blocked: the browser signals below still apply */ }
  return !(navigator.globalPrivacyControl || navigator.doNotTrack === '1');
}

function load() {
  if (window.fbq) return;
  const fbq = function () {
    if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
    else fbq.queue.push(arguments);
  };
  Object.assign(fbq, { push: fbq, loaded: true, version: '2.0', queue: [], disablePushState: true });
  window.fbq = window._fbq = fbq;
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://connect.facebook.net/en_US/fbevents.js';
  document.head.appendChild(s);
  fbq('set', 'autoConfig', false, PIXEL_ID);
  fbq('init', PIXEL_ID);
}

function track(event) {
  if (!allowed()) return;
  load();
  window.fbq('track', event);
}

export const pixelPageView = () => track('PageView');
export const pixelSignedUp = () => track('CompleteRegistration');
