/**
 * Put newly imported customers on the map, one address at a time, after the
 * import has already answered.
 *
 * An import can add hundreds of customers, and each address lookup takes a
 * moment (and, on OpenStreetMap, must be no more than one a second). Doing
 * them inside the request would leave the rep staring at a spinner for
 * minutes. Instead they queue here and fill in while the rep carries on; the
 * Customers list shows "not on map yet" for any still waiting.
 *
 * The queue lives in memory. If the server restarts part-way, the rest simply
 * stay off the map until the rep opens one and saves it, which retries the
 * lookup. Nothing is lost, and there is no job table to look after.
 */
import { query } from '../config/db.js';
import { geocode, providers } from './geo.js';

const queue = [];
let running = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function placeOnMap(ownerId, companies) {
  for (const c of companies) queue.push({ ownerId, ...c });
  if (!running) run();
}

export const pendingPlacements = () => queue.length;

async function run() {
  running = true;
  try {
    while (queue.length) {
      const c = queue.shift();
      try {
        const hit = await geocode(c);
        if (hit) {
          await query(
            `UPDATE companies SET location = ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography
              WHERE id = $1 AND owner_id = $2 AND location IS NULL`,
            [c.id, c.ownerId, hit.lng, hit.lat]);
        }
      } catch (e) {
        console.error(`placing ${c.name} on the map failed: ${e.message}`);
      }
      // OpenStreetMap's rule is one lookup a second; Mapbox is happy faster.
      await sleep(providers().geocoding === 'mapbox' ? 120 : 1100);
    }
  } finally {
    running = false;
  }
}
