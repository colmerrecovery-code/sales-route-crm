import express, { Router } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { query } from '../config/db.js';
import { readOdometer, aiReady, AiError } from '../services/ai.js';

/* Mileage log (Dec 19 2026, Troy's design).

   The odometer is the official number: the rep records it at the start and
   end of a business day, typed or read from a photo of the dashboard (the
   photo is read and thrown away, never stored). Business km = end - start -
   any personal km. The day's road trip fills in where they went and why, so
   the log meets the CRA logbook standard (date, destination, purpose, km),
   and the planned route distance is shown beside the actual one so a big gap
   stands out. Several vehicles are allowed; the rep picks one per day. A
   per-km rate is optional and only shows what to expect back.

   Every query is scoped to the signed-in rep. */

const r = Router();
r.use(express.json({ limit: '12mb' }));   // dashboard photos arrive as base64

const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const text = (max) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const km = z.coerce.number().int().min(0).max(9_999_999);

function validate(schema) {
  return (req, res, next) => {
    const out = schema.safeParse(req.body);
    if (!out.success) return res.status(400).json({ error: 'Check the highlighted fields', issues: out.error.flatten().fieldErrors });
    req.body = out.data; next();
  };
}

/* ---------- Vehicles ---------- */

const vehicleSchema = z.object({
  name: z.string().trim().min(1, 'Give the vehicle a name').max(60),
  plate: text(20),
  rate_per_km: z.coerce.number().min(0).max(10).optional().nullable(),
  is_default: z.boolean().optional(),
});
const VCOLS = 'id, name, plate, rate_per_km::float AS rate_per_km, is_default, archived_at';

r.get('/vehicles', async (req, res) => {
  const { rows } = await query(
    `SELECT ${VCOLS} FROM vehicles WHERE owner_id = $1 AND archived_at IS NULL ORDER BY is_default DESC, created_at`, [req.user.id]);
  res.json(rows);
});

r.post('/vehicles', validate(vehicleSchema), async (req, res) => {
  const b = req.body;
  const { rows: [{ n }] } = await query('SELECT count(*)::int AS n FROM vehicles WHERE owner_id = $1 AND archived_at IS NULL', [req.user.id]);
  const makeDefault = b.is_default || n === 0;   // the first vehicle is the default
  if (makeDefault) await query('UPDATE vehicles SET is_default = false WHERE owner_id = $1', [req.user.id]);
  const { rows: [v] } = await query(
    `INSERT INTO vehicles (owner_id, name, plate, rate_per_km, is_default) VALUES ($1,$2,$3,$4,$5) RETURNING ${VCOLS}`,
    [req.user.id, b.name, b.plate, b.rate_per_km ?? null, makeDefault]);
  res.status(201).json(v);
});

r.patch('/vehicles/:id', validate(vehicleSchema.partial()), async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Vehicle not found' });
  const { rows: [cur] } = await query(`SELECT ${VCOLS} FROM vehicles WHERE id = $1 AND owner_id = $2`, [req.params.id, req.user.id]);
  if (!cur) return res.status(404).json({ error: 'Vehicle not found' });
  const m = { ...cur, ...req.body };
  if (req.body.is_default) await query('UPDATE vehicles SET is_default = false WHERE owner_id = $1', [req.user.id]);
  const { rows: [v] } = await query(
    `UPDATE vehicles SET name=$3, plate=$4, rate_per_km=$5, is_default=$6 WHERE id=$1 AND owner_id=$2 RETURNING ${VCOLS}`,
    [req.params.id, req.user.id, m.name, m.plate, m.rate_per_km ?? null, !!m.is_default]);
  res.json(v);
});

/* A vehicle with history is put away rather than deleted, so old logs keep it. */
r.delete('/vehicles/:id', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Vehicle not found' });
  await query('UPDATE vehicles SET archived_at = now(), is_default = false WHERE id = $1 AND owner_id = $2', [req.params.id, req.user.id]);
  res.status(204).end();
});

/* ---------- What the route planner knows about a day ---------- */

/* Planned km (every leg, including the drive home) and the customers on that
   day of any road trip. Trip dates are plain dates: day N of a trip is
   start_date + N - 1. */
async function plannedDays(ownerId, from, to) {
  const { rows } = await query(
    `SELECT to_char(t.start_date + (s.day_number - 1), 'YYYY-MM-DD') AS day,
            round(sum(COALESCE(s.leg_distance_m, 0) + COALESCE(s.return_distance_m, 0)) / 1000.0)::int AS planned_km,
            string_agg(co.name || COALESCE(' (' || co.city || ')', ''), '; ' ORDER BY s.sequence)
              FILTER (WHERE s.kind = 'customer' AND NOT s.cancelled) AS destinations
       FROM trip_stops s
       JOIN road_trips t ON t.id = s.trip_id
       LEFT JOIN companies co ON co.id = s.company_id
      WHERE t.owner_id = $1 AND t.status <> 'cancelled'
        AND t.start_date + (s.day_number - 1) BETWEEN $2::date AND $3::date
      GROUP BY 1`, [ownerId, from, to]);
  return new Map(rows.map((x) => [x.day, x]));
}

r.get('/planned', async (req, res) => {
  const day = req.query.day;
  if (!isDay(day)) return res.status(400).json({ error: 'Pick a date' });
  const p = (await plannedDays(req.user.id, day, day)).get(day);
  res.json({ day, planned_km: p?.planned_km ?? null, destinations: p?.destinations ?? null });
});

/* The last end reading for a vehicle, so the next start can be filled in. */
r.get('/last-reading', async (req, res) => {
  const v = req.query.vehicle_id;
  if (!isId(v)) return res.json({ odometer: null });
  const { rows: [x] } = await query(
    `SELECT COALESCE(end_km, start_km) AS odometer, to_char(log_date, 'YYYY-MM-DD') AS day
       FROM mileage_logs WHERE owner_id = $1 AND vehicle_id = $2 AND COALESCE(end_km, start_km) IS NOT NULL
      ORDER BY log_date DESC, updated_at DESC LIMIT 1`, [req.user.id, v]);
  res.json({ odometer: x?.odometer ?? null, day: x?.day ?? null });
});

/* ---------- Daily log ---------- */

const logFields = {
  vehicle_id: z.string().refine(isId, 'Pick a vehicle'),
  log_date: z.string().refine(isDay, 'Pick a date'),
  start_km: km.optional().nullable(),
  end_km: km.optional().nullable(),
  personal_km: km.default(0),
  destinations: text(1500), purpose: text(500), notes: text(1000),
};
const createLog = z.object(logFields);
const updateLog = z.object(logFields).partial().extend({ submitted: z.boolean().optional(), paid: z.boolean().optional() });

const LCOLS = `m.id, m.vehicle_id, v.name AS vehicle_name, v.rate_per_km::float AS rate_per_km,
  to_char(m.log_date, 'YYYY-MM-DD') AS log_date, m.start_km, m.end_km, m.personal_km,
  m.destinations, m.purpose, m.notes, m.submitted_at, m.paid_at, m.approved_at`;

function shape(x, planned) {
  const total = x.start_km != null && x.end_km != null ? x.end_km - x.start_km : null;
  const business = total == null ? null : Math.max(0, total - (x.personal_km || 0));
  const p = planned?.get(x.log_date);
  return {
    ...x,
    total_km: total,
    business_km: business,
    planned_km: p?.planned_km ?? null,
    planned_destinations: p?.destinations ?? null,
    amount: business != null && x.rate_per_km ? Math.round(business * x.rate_per_km * 100) / 100 : null,
  };
}

function checkReadings(b) {
  if (b.start_km != null && b.end_km != null && b.end_km < b.start_km) return 'The end reading is lower than the start. Please check both.';
  if (b.start_km != null && b.end_km != null && b.end_km - b.start_km > 3000) return 'That\u2019s over 3,000 km in one day. Please check both readings.';
  if (b.start_km != null && b.end_km != null && (b.personal_km || 0) > b.end_km - b.start_km) return 'Personal km can\u2019t be more than the day\u2019s total.';
  return null;
}

r.get('/', async (req, res) => {
  const { from, to } = req.query;
  if (!isDay(from) || !isDay(to)) return res.status(400).json({ error: 'Pick a start and end date' });
  const [{ rows }, planned] = await Promise.all([
    query(`SELECT ${LCOLS} FROM mileage_logs m JOIN vehicles v ON v.id = m.vehicle_id
            WHERE m.owner_id = $1 AND m.log_date BETWEEN $2 AND $3 ORDER BY m.log_date DESC, v.name`, [req.user.id, from, to]),
    plannedDays(req.user.id, from, to),
  ]);
  res.json(rows.map((x) => shape(x, planned)));
});

/* Business km so far: today, this month, this year (the rep's own calendar). */
r.get('/totals', async (req, res) => {
  const today = isDay(req.query.today) ? req.query.today : new Date().toISOString().slice(0, 10);
  const { rows: [t] } = await query(
    `SELECT COALESCE(sum(b) FILTER (WHERE log_date = $2::date), 0)::int AS today,
            COALESCE(sum(b) FILTER (WHERE date_trunc('month', log_date) = date_trunc('month', $2::date)), 0)::int AS month,
            COALESCE(sum(b) FILTER (WHERE date_trunc('year', log_date) = date_trunc('year', $2::date)), 0)::int AS year
       FROM (SELECT log_date, GREATEST(0, end_km - start_km - personal_km) AS b
               FROM mileage_logs WHERE owner_id = $1 AND start_km IS NOT NULL AND end_km IS NOT NULL) d`,
    [req.user.id, today]);
  res.json(t);
});

async function ownsVehicle(ownerId, id) {
  const { rows } = await query('SELECT 1 FROM vehicles WHERE id = $1 AND owner_id = $2', [id, ownerId]);
  return rows.length > 0;
}

r.post('/', validate(createLog), async (req, res) => {
  const b = req.body;
  if (!(await ownsVehicle(req.user.id, b.vehicle_id))) return res.status(400).json({ error: 'Pick one of your vehicles' });
  const bad = checkReadings(b);
  if (bad) return res.status(400).json({ error: bad });
  // Where they went: the day's road trip, unless the rep wrote their own.
  let { destinations, purpose } = b;
  if (!destinations) destinations = (await plannedDays(req.user.id, b.log_date, b.log_date)).get(b.log_date)?.destinations || null;
  if (!purpose && destinations) purpose = 'Customer visits';
  try {
    const { rows: [x] } = await query(
      `INSERT INTO mileage_logs (owner_id, vehicle_id, log_date, start_km, end_km, personal_km, destinations, purpose, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [req.user.id, b.vehicle_id, b.log_date, b.start_km ?? null, b.end_km ?? null, b.personal_km || 0, destinations, purpose, b.notes]);
    const { rows: [full] } = await query(`SELECT ${LCOLS} FROM mileage_logs m JOIN vehicles v ON v.id = m.vehicle_id WHERE m.id = $1`, [x.id]);
    res.status(201).json(shape(full, await plannedDays(req.user.id, b.log_date, b.log_date)));
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'That vehicle already has a log for this day. Open it from the list to change it.' });
    throw e;
  }
});

r.patch('/:id', validate(updateLog), async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Log not found' });
  const { rows: [cur] } = await query(`SELECT ${LCOLS} FROM mileage_logs m JOIN vehicles v ON v.id = m.vehicle_id WHERE m.id = $1 AND m.owner_id = $2`, [req.params.id, req.user.id]);
  if (!cur) return res.status(404).json({ error: 'Log not found' });
  const b = req.body;
  if (b.vehicle_id && !(await ownsVehicle(req.user.id, b.vehicle_id))) return res.status(400).json({ error: 'Pick one of your vehicles' });
  const m = { ...cur, ...b };
  const bad = checkReadings(m);
  if (bad) return res.status(400).json({ error: bad });
  let submitted = cur.submitted_at, paid = cur.paid_at;
  if (b.submitted === true && !submitted) submitted = new Date();
  if (b.submitted === false) { submitted = null; paid = null; }
  if (b.paid === true) { if (!submitted) return res.status(400).json({ error: 'Mark it submitted first, then paid.' }); if (!paid) paid = new Date(); }
  if (b.paid === false) paid = null;
  try {
    await query(
      `UPDATE mileage_logs SET vehicle_id=$3, log_date=$4, start_km=$5, end_km=$6, personal_km=$7, destinations=$8,
         purpose=$9, notes=$10, submitted_at=$11, paid_at=$12, updated_at=now() WHERE id=$1 AND owner_id=$2`,
      [req.params.id, req.user.id, m.vehicle_id, m.log_date, m.start_km ?? null, m.end_km ?? null, m.personal_km || 0,
        m.destinations, m.purpose, m.notes, submitted, paid]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'That vehicle already has a log for this day.' });
    throw e;
  }
  const { rows: [full] } = await query(`SELECT ${LCOLS} FROM mileage_logs m JOIN vehicles v ON v.id = m.vehicle_id WHERE m.id = $1`, [req.params.id]);
  res.json(shape(full, await plannedDays(req.user.id, full.log_date, full.log_date)));
});

r.delete('/:id', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Log not found' });
  await query('DELETE FROM mileage_logs WHERE id = $1 AND owner_id = $2', [req.params.id, req.user.id]);
  res.status(204).end();
});

/* ---------- Odometer photo ---------- */

const reads = new Map();
r.post('/read-odometer', validate(z.object({
  data: z.string().min(100).max(12_000_000),
  media_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
})), async (req, res) => {
  if (!aiReady()) return res.status(503).json({ error: 'Reading the odometer isn\u2019t switched on. Please type it in.' });
  const k = `${req.user.id}|${new Date().toISOString().slice(0, 10)}`;
  const n = (reads.get(k) || 0) + 1; reads.set(k, n);
  if (reads.size > 5000) reads.clear();
  if (n > 40) return res.status(429).json({ error: 'Please type the reading in.' });
  try {
    const out = await readOdometer(req.body);
    const value = Number.isFinite(Number(out.odometer)) ? Math.round(Number(out.odometer)) : null;
    // A US car shows miles: convert, and say so.
    const miles = String(out.unit || '').toLowerCase() === 'mi';
    res.json({
      readable: out.readable !== false && value != null,
      odometer: value == null ? null : (miles ? Math.round(value * 1.609344) : value),
      converted_from_miles: miles && value != null,
      confident: out.confidence !== 'low',
    });
  } catch (e) {
    if (e instanceof AiError) return res.status(e.status || 503).json({ error: e.message });
    throw e;
  }
});

/* ---------- The logbook, as Excel ---------- */

r.get('/report.xlsx', async (req, res) => {
  const { from, to } = req.query;
  if (!isDay(from) || !isDay(to)) return res.status(400).json({ error: 'Pick a start and end date' });
  const [{ rows: raw }, planned, { rows: [u] }] = await Promise.all([
    query(`SELECT ${LCOLS}, v.plate FROM mileage_logs m JOIN vehicles v ON v.id = m.vehicle_id
            WHERE m.owner_id = $1 AND m.log_date BETWEEN $2 AND $3 ORDER BY m.log_date, v.name`, [req.user.id, from, to]),
    plannedDays(req.user.id, from, to),
    query('SELECT full_name, email FROM users WHERE id = $1', [req.user.id]),
  ]);
  const rows = raw.map((x) => shape(x, planned));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'GoMichi';
  const ws = wb.addWorksheet('Mileage log', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.mergeCells('A1:N1');
  ws.getCell('A1').value = `Vehicle mileage log — ${u?.full_name || ''}`;
  ws.getCell('A1').font = { bold: true, size: 14 };
  ws.mergeCells('A2:N2');
  ws.getCell('A2').value = `${from} to ${to}  ·  ${u?.email || ''}  ·  Kilometres from odometer readings`;
  ws.getCell('A2').font = { color: { argb: 'FF666666' } };

  const head = ['Date', 'Vehicle', 'Plate', 'Start odometer', 'End odometer', 'Total km', 'Personal km', 'Business km',
    'Destinations', 'Purpose', 'Route plan km', 'Rate / km', 'Amount', 'Notes', 'Submitted', 'Paid'];
  const hr = ws.getRow(4);
  hr.values = head; hr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B7A7E' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
  [11, 16, 10, 11, 11, 9, 9, 10, 40, 22, 10, 8, 10, 24, 11, 11].forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  let n = 5;
  for (const x of rows) {
    const row = ws.getRow(n);
    row.values = [x.log_date, x.vehicle_name, x.plate || '', x.start_km, x.end_km,
      x.total_km == null ? null : { formula: `E${n}-D${n}`, result: x.total_km },
      x.personal_km || 0,
      x.total_km == null ? null : { formula: `MAX(0,F${n}-G${n})`, result: x.business_km },
      x.destinations || x.planned_destinations || '', x.purpose || '', x.planned_km, x.rate_per_km || null,
      x.rate_per_km && x.total_km != null ? { formula: `ROUND(H${n}*L${n},2)`, result: x.amount } : null,
      x.notes || '', day(x.submitted_at), day(x.paid_at)];
    row.alignment = { vertical: 'top', wrapText: true };
    n++;
  }
  const last = n - 1;
  const tr = ws.getRow(n);
  tr.getCell(5).value = 'Totals';
  for (const col of ['F', 'G', 'H', 'K', 'M']) tr.getCell(col).value = rows.length ? { formula: `SUM(${col}5:${col}${last})` } : 0;
  tr.font = { bold: true };
  tr.eachCell((c) => { c.border = { top: { style: 'thin' } }; });
  for (const col of ['D', 'E', 'F', 'G', 'H', 'K']) ws.getColumn(col).numFmt = '#,##0';
  ws.getColumn('L').numFmt = '0.00##';
  ws.getColumn('M').numFmt = '#,##0.00';

  // By month, and each vehicle's first and last reading in the period (what an accountant asks for).
  const sm = wb.addWorksheet('Summary');
  sm.getColumn(1).width = 22; sm.getColumn(2).width = 14; sm.getColumn(3).width = 14; sm.getColumn(4).width = 14;
  sm.getRow(1).values = ['Month', 'Business km', 'Personal km', 'Amount'];
  sm.getRow(1).font = { bold: true };
  const months = new Map();
  for (const x of rows) {
    const k = x.log_date.slice(0, 7);
    const t = months.get(k) || { b: 0, p: 0, a: 0 };
    t.b += x.business_km || 0; t.p += x.personal_km || 0; t.a += x.amount || 0;
    months.set(k, t);
  }
  let at = 2;
  for (const [k, t] of [...months].sort()) { sm.getRow(at).values = [k, t.b, t.p, Math.round(t.a * 100) / 100]; at++; }
  at += 1;
  sm.getRow(at).values = ['Vehicle', 'First reading', 'Last reading', 'Distance'];
  sm.getRow(at).font = { bold: true };
  at++;
  const byVehicle = new Map();
  for (const x of rows) {
    const vals = [x.start_km, x.end_km].filter((v) => v != null);
    if (!vals.length) continue;
    const t = byVehicle.get(x.vehicle_name) || { lo: Infinity, hi: -Infinity };
    t.lo = Math.min(t.lo, ...vals); t.hi = Math.max(t.hi, ...vals);
    byVehicle.set(x.vehicle_name, t);
  }
  for (const [name, t] of byVehicle) { sm.getRow(at).values = [name, t.lo, t.hi, t.hi - t.lo]; at++; }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="gomichi-mileage-${from}-to-${to}.xlsx"`);
  res.setHeader('Cache-Control', 'no-store');
  await wb.xlsx.write(res);
  res.end();
});

export default r;
