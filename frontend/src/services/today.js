import { api } from './api.js';

/* Today, as the calendar on the wall has it. Trip dates are plain dates stored
   at midnight UTC, so they are compared as YYYY-MM-DD strings rather than as
   moments in time -- a Date built from "now" is an instant, and west of
   Greenwich that instant belongs to yesterday in UTC. */
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayOnly = (iso) => (iso ? String(iso).slice(0, 10) : null);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayGap = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/* Which trip, if any, is today's.
   Prefer one already under way, then the earliest that covers today. An
   open-ended trip has no end date to test against, so it is given a
   fortnight's benefit of the doubt and then judged on whether the day it
   lands on actually has stops -- which is the real question anyway. */
export async function findToday(all) {
  const today = todayISO();
  const candidates = all
    .filter((t) => ['draft', 'planned', 'in_progress'].includes(t.status))
    .filter((t) => {
      const from = dayOnly(t.start_date);
      const to = dayOnly(t.end_date) || addDays(from, 13);
      return from <= today && today <= to;
    })
    .sort((a, b) => (a.status === 'in_progress' ? -1 : b.status === 'in_progress' ? 1 : 0)
      || dayOnly(a.start_date).localeCompare(dayOnly(b.start_date)))
    .slice(0, 3);

  for (const c of candidates) {
    const trip = await api.trip(c.id);
    const day = dayGap(dayOnly(trip.start_date), today) + 1;
    const stops = trip.stops.filter((x) => x.day_number === day);
    if (stops.length) return { trip, day, stops };
  }
  return null;
}
