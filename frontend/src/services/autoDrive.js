/* Automatic Driving Mode: when the phone is moving at driving speed, GoMichi
   switches to the Driving Mode screen. Off until the rep turns it on (it asks
   for location). The choice lives on this phone only. A passenger, or a driver
   who has just parked, can snooze it. */

const KEY = 'gm-auto-drive';
const SNOOZE = 'gm-auto-drive-snooze';
const store = () => { try { return window.localStorage; } catch { return null; } };

export const locationOk = () => typeof navigator !== 'undefined' && !!navigator.geolocation && window.isSecureContext;
export const autoDriveOn = () => store()?.getItem(KEY) === 'on';
export function setAutoDrive(on) {
  try { on ? store().setItem(KEY, 'on') : store().removeItem(KEY); } catch { /* private browsing */ }
  window.dispatchEvent(new Event('gm-auto-drive'));
}
export function snoozeAutoDrive(minutes) {
  try { store().setItem(SNOOZE, String(Date.now() + minutes * 60000)); } catch { /* ignore */ }
}
export const snoozed = () => Number(store()?.getItem(SNOOZE) || 0) > Date.now();

/* About 18 km/h. Faster than walking or a slow parking lot crawl. */
export const DRIVING_SPEED = 5; // metres per second

/* Metres between two fixes. */
export function metres(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad, dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* Watch the phone's speed and call onDriving once it has been at driving speed
   for two readings in a row (one fast reading can be a GPS jump). Returns a
   function that stops watching. */
export function watchForDriving(onDriving) {
  if (!locationOk()) return () => {};
  let prev = null, fast = 0;
  const id = navigator.geolocation.watchPosition((pos) => {
    const c = pos.coords;
    let speed = c.speed;
    if ((speed == null || Number.isNaN(speed)) && prev) {
      const secs = (pos.timestamp - prev.timestamp) / 1000;
      // Ignore fixes too close together or too vague to judge a speed from.
      speed = secs >= 2 && c.accuracy < 60 ? metres(prev.coords, c) / secs : null;
    }
    prev = pos;
    if (speed == null) return;
    fast = speed >= DRIVING_SPEED ? fast + 1 : 0;
    if (fast >= 2) { fast = 0; onDriving(); }
  }, () => { /* location refused or unavailable: simply never switches */ }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  return () => navigator.geolocation.clearWatch(id);
}
