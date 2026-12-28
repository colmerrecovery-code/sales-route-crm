/* Turn-by-turn directions open in Google Maps (Troy's choice, Dec 19 2026).

   On a phone with the Google Maps app these links open the app; without it,
   Google Maps opens in the browser. A web app can't steer the map app once
   it's open, so:
     navUrl    one stop: tap Go, drive there, come back and tap Go again.
     routeUrl  the rest of the day in one go: Google Maps takes up to 9 stops
               (8 on the way plus the last one), in the order given, and
               guides from stop to stop without coming back to GoMichi. */
const G = 'https://www.google.com/maps/dir/?api=1&travelmode=driving';
const at = (s) => `${s.lat},${s.lng}`;

export const navUrl = (lat, lng) => `${G}&destination=${lat},${lng}`;

/** The day's stops still to visit, in order, as one Google Maps route (or null). */
export function routeUrl(stops) {
  const left = (stops || []).filter((s) => s.kind !== 'break' && s.lat != null && !s.visited && !s.cancelled).slice(0, 9);
  if (!left.length) return null;
  const dest = left[left.length - 1];
  const via = left.slice(0, -1).map(at).join('|');
  return `${G}&destination=${at(dest)}${via ? `&waypoints=${encodeURIComponent(via)}` : ''}`;
}

/** How many stops routeUrl will hand over (Google's limit is 9). */
export const routeCount = (stops) => Math.min(9, (stops || []).filter((s) => s.kind !== 'break' && s.lat != null && !s.visited && !s.cancelled).length);
