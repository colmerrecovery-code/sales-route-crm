/* Nearby customers, for a day that opened up (Dec 28 2026).
 *
 * GET  /api/nearby        customers around where the rep is, most in need first
 * POST /api/nearby/plan   the picked ones in driving order, with today's traffic:
 *                         when each visit happens and when the rep gets home.
 *                         Estimates only: Google Maps handles traffic on the road
 * POST /api/nearby/add    the same, put onto today's route
 *
 * Times are wall-clock minutes sent by the phone, so the server's time zone
 * never matters.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/db.js';
import { validate } from '../middleware/validate.js';
import * as Trips from '../models/trips.js';
import * as Users from '../models/users.js';
import { optimizeOrder, directions } from '../services/geo.js';

const r = Router();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuid = z.string().uuid();

/* Customers already on the rep's plan for this date, whatever happened to them:
   visited, still to come, or cancelled. None of them is offered again. */
const ON_TODAY = `
  SELECT s.company_id FROM trip_stops s JOIN road_trips t ON t.id = s.trip_id
   WHERE t.owner_id = $1 AND s.company_id IS NOT NULL AND t.status <> 'cancelled'
     AND t.start_date + (s.day_number - 1) = $2::date`;

r.get('/', async (req, res) => {
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  const km = Math.min(Math.max(Number(req.query.radius_km) || 15, 1), 80);
  const today = date.safeParse(req.query.today);
  if (!req.query.lat || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180) || !today.success) {
    return res.status(400).json({ error: 'GoMichi needs to know where you are to find customers nearby.' });
  }
  const { rows } = await query(`
    SELECT c.id, c.name, c.address, c.city, ST_Y(c.location::geometry) AS lat, ST_X(c.location::geometry) AS lng,
           ST_Distance(c.location, ST_SetSRID(ST_MakePoint($3,$4),4326)::geography)::int AS distance_m,
           to_char(cu.last_contact_at, 'YYYY-MM-DD') AS last_contact,
           CASE WHEN cu.next_touch_due <= $2::date THEN 'overdue'
                WHEN cu.last_contact_at IS NULL THEN 'never'
                ELSE 'other' END AS why
      FROM companies c LEFT JOIN customers cu ON cu.company_id = c.id
     WHERE c.owner_id = $1 AND c.location IS NOT NULL
       AND ST_DWithin(c.location, ST_SetSRID(ST_MakePoint($3,$4),4326)::geography, $5)
       AND c.id NOT IN (${ON_TODAY})
       AND (cu.last_contact_at IS NULL OR cu.last_contact_at < $2::date)
     ORDER BY CASE WHEN cu.next_touch_due <= $2::date THEN 0 WHEN cu.last_contact_at IS NULL THEN 1 ELSE 2 END,
              distance_m
     LIMIT 60`, [req.user.id, today.data, lng, lat, km * 1000]);
  res.json({ customers: rows });
});

const planSchema = z.object({
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  company_ids: z.array(uuid).min(1, 'Choose at least one customer.').max(8, 'Choose up to 8 at a time.'),
  today: date,
  now_minutes: z.number().int().min(0).max(1439),
  visit_min: z.number().int().min(5).max(240).default(30),
  trip_id: uuid.nullish(),
});

/* Today's trip day, if the app named one that is really this rep's. */
async function todaysDay(userId, tripId, today) {
  if (!tripId) return null;
  const trip = await Trips.get(userId, tripId);
  if (!trip) return null;
  const from = new Date(trip.start_date).toISOString().slice(0, 10);
  const day = Math.round((Date.parse(today) - Date.parse(from)) / 86400000) + 1;
  return day >= 1 ? { trip, day } : null;
}

async function plan(userId, d) {
  const { rows } = await query(
    `SELECT id, name, address, city, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
       FROM companies WHERE owner_id=$1 AND id = ANY($2) AND location IS NOT NULL`, [userId, [...new Set(d.company_ids)]]);
  if (!rows.length) return null;
  const on = await todaysDay(userId, d.trip_id, d.today);
  const me = await Users.me(userId);
  // Where the day ends: tonight's hotel if one is set, else the trip's start, else home.
  const stay = on?.trip.day_bases?.find((b) => b.day_number === on.day + 1);
  const home = stay?.lat != null ? { lat: stay.lat, lng: stay.lng }
    : on?.trip.start_lat != null ? { lat: on.trip.start_lat, lng: on.trip.start_lng }
    : me?.home_lat != null ? { lat: me.home_lat, lng: me.home_lng } : null;
  const here = { lat: d.lat, lng: d.lng };

  const pts = [here, ...rows.map((c) => ({ lat: c.lat, lng: c.lng })), ...(home ? [home] : [])];
  const solved = await optimizeOrder(pts, home ? { roundTrip: false, destination: 'last' } : { roundTrip: false });
  const order = (home ? solved.order.slice(1, -1) : solved.order.slice(1)).map((i) => rows[i - 1]);
  const drive = await directions([here, ...order.map((c) => ({ lat: c.lat, lng: c.lng })), ...(home ? [home] : [])]);

  let clock = d.now_minutes;
  const stops = order.map((c, k) => {
    const leg = drive.legs[k] || {};
    const arrive = clock + Math.ceil((leg.duration_s || 0) / 60);
    clock = arrive + d.visit_min;
    return { ...c, arrive_min: arrive, depart_min: clock, leg_distance_m: leg.distance_m ?? null, leg_duration_s: leg.duration_s ?? null };
  });
  const back = home ? drive.legs[order.length] : null;
  return {
    stops,
    done_min: clock,
    home_min: back ? clock + Math.ceil(back.duration_s / 60) : null,
    back,
    visit_min: d.visit_min,
    work_end: (on?.trip.work_end || '17:00').slice(0, 5),
    on,
  };
}

r.post('/plan', validate(planSchema), async (req, res) => {
  const p = await plan(req.user.id, req.body);
  if (!p) return res.status(400).json({ error: 'Those customers have no map location yet.' });
  const { on, back, ...out } = p;
  res.json(out);
});

r.post('/add', validate(planSchema), async (req, res) => {
  const p = await plan(req.user.id, req.body);
  if (!p) return res.status(400).json({ error: 'Those customers have no map location yet.' });
  let { on } = p;
  if (!on) {
    const made = await Trips.create(req.user.id, { name: 'Nearby visits', start_date: req.body.today, end_date: req.body.today });
    on = { trip: made, day: 1 };
  }
  const stamp = (min) => new Date(Date.parse(`${req.body.today}T00:00:00Z`) + min * 60000).toISOString();
  const onDay = new Set(on.trip.stops.filter((s) => s.day_number === on.day).map((s) => s.company_id));
  const fresh = p.stops.filter((s) => !onDay.has(s.id));
  if (fresh.length) await withTransaction(async (c) => {
    // The day now goes on past the old last stop, so its drive home goes.
    await c.query('UPDATE trip_stops SET return_distance_m=NULL, return_duration_s=NULL WHERE trip_id=$1 AND day_number=$2', [on.trip.id, on.day]);
    const { rows: [tail] } = await c.query(
      'SELECT coalesce(max(sequence),0)::int AS n FROM trip_stops WHERE trip_id=$1 AND day_number=$2', [on.trip.id, on.day]);
    let seq = tail.n;
    for (const [k, s] of fresh.entries()) {
      const last = k === fresh.length - 1;
      await c.query(
        `INSERT INTO trip_stops (trip_id, day_number, sequence, kind, company_id, planned_arrival, planned_depart, duration_min,
                                 leg_distance_m, leg_duration_s, return_distance_m, return_duration_s)
         VALUES ($1,$2,$3,'customer',$4,$5,$6,$7,$8,$9,$10,$11)`,
        [on.trip.id, on.day, ++seq, s.id, stamp(s.arrive_min), stamp(s.depart_min), p.visit_min, s.leg_distance_m, s.leg_duration_s,
         last ? p.back?.distance_m ?? null : null, last ? p.back?.duration_s ?? null : null]);
    }
    await c.query(Trips.TOTALS_SQL, [on.trip.id]);
  });
  res.status(201).json({ trip_id: on.trip.id, added: fresh.length });
});

export default r;
