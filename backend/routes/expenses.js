import express, { Router } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { query } from '../config/db.js';
import { readReceipt, aiReady, AiError } from '../services/ai.js';

/* Expenses on the road (Dec 19 2026, Troy's design).

   Each expense keeps cost, tip and tax apart, because accounting needs them as
   separate entries, and total is always cost + tip + tax. Tax is also kept by
   type (HST, GST, PST, QST). A receipt photo can be attached, and Claude can
   read it to fill in the form. Two checkboxes follow the money: Submitted,
   then Paid. Marking it paid deletes the photo from GoMichi; the rep's own
   copy on their phone is untouched.

   The report is any date range the rep picks, as an Excel file with the
   receipt photos on a second sheet. Every query is scoped to the signed-in rep. */

const r = Router();
// Receipt photos arrive as base64 inside JSON, so this router reads its own,
// larger body. The phone shrinks photos first, so 12 MB is generous.
r.use(express.json({ limit: '12mb' }));

export const CATEGORIES = [
  'Meals & entertainment', 'Fuel', 'Parking', 'Tolls', 'Hotel / lodging', 'Airfare',
  'Car rental', 'Taxi / rideshare', 'Public transit', 'Office supplies',
  'Phone & internet', 'Client gifts', 'Conference / trade show',
];
const TAX_TYPES = ['HST', 'GST', 'PST', 'QST', 'Tax'];
const PAID_WITH = ['Company card', 'Personal card', 'Cash', 'Other'];

const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

const money = z.coerce.number().min(0).max(1000000).transform(cents);
const text = (max) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const photo = z.object({
  data: z.string().min(100).max(12_000_000),
  media_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
});

const fields = {
  spent_on: z.string().refine(isDay, 'Pick a date'),
  // Any category: one from the list, or the rep's own words when they chose Other.
  category: z.string().trim().min(1, 'Pick a category').max(60),
  vendor: text(160), location: text(200), purpose: text(500), attendees: text(1000),
  paid_with: text(40), notes: text(1000),
  cost: money.default(0), tip: money.default(0),
  taxes: z.array(z.object({ type: z.string().trim().max(10), amount: money })).max(6).default([]),
  currency: z.string().trim().max(3).default('CAD'),
};
const createSchema = z.object({ ...fields, receipt: photo.optional().nullable() });
const updateSchema = z.object({ ...fields }).partial().extend({
  submitted: z.boolean().optional(),
  paid: z.boolean().optional(),
});

/* What the app sees: everything but the photo itself. */
const COLS = `id, to_char(spent_on, 'YYYY-MM-DD') AS spent_on, category, vendor, location, purpose,
  attendees, paid_with, notes, cost::float AS cost, tip::float AS tip, tax::float AS tax, taxes,
  total::float AS total, currency, submitted_at, paid_at, approved_at, receipt IS NOT NULL AS has_receipt,
  receipt_deleted_at, created_at`;

function totals(b) {
  const taxes = (b.taxes || []).filter((t) => t.amount > 0).map((t) => ({ type: t.type || 'Tax', amount: cents(t.amount) }));
  const tax = cents(taxes.reduce((s, t) => s + t.amount, 0));
  const cost = cents(b.cost), tip = cents(b.tip);
  return { cost, tip, taxes, tax, total: cents(cost + tip + tax) };
}

function validate(schema) {
  return (req, res, next) => {
    const out = schema.safeParse(req.body);
    if (!out.success) return res.status(400).json({ error: 'Check the highlighted fields', issues: out.error.flatten().fieldErrors });
    req.body = out.data; next();
  };
}

r.get('/categories', (_req, res) => res.json({ categories: CATEGORIES, tax_types: TAX_TYPES, paid_with: PAID_WITH }));

r.get('/', async (req, res) => {
  const { from, to } = req.query;
  if ((from && !isDay(from)) || (to && !isDay(to))) return res.status(400).json({ error: 'Bad date' });
  const where = ['owner_id = $1']; const p = [req.user.id];
  if (from) { p.push(from); where.push(`spent_on >= $${p.length}`); }
  if (to) { p.push(to); where.push(`spent_on <= $${p.length}`); }
  const { rows } = await query(`SELECT ${COLS} FROM expenses WHERE ${where.join(' AND ')} ORDER BY spent_on DESC, created_at DESC LIMIT 1000`, p);
  res.json(rows);
});

r.post('/', validate(createSchema), async (req, res) => {
  const b = req.body; const t = totals(b);
  const img = b.receipt ? Buffer.from(b.receipt.data, 'base64') : null;
  const { rows: [e] } = await query(
    `INSERT INTO expenses (owner_id, spent_on, category, vendor, location, purpose, attendees, paid_with, notes,
       cost, tip, tax, taxes, total, currency, receipt, receipt_type)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING ${COLS}`,
    [req.user.id, b.spent_on, b.category, b.vendor, b.location, b.purpose, b.attendees, b.paid_with, b.notes,
      t.cost, t.tip, t.tax, JSON.stringify(t.taxes), t.total, b.currency || 'CAD', img, img ? b.receipt.media_type : null]);
  res.status(201).json(e);
});

r.patch('/:id', validate(updateSchema), async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Expense not found' });
  const { rows: [cur] } = await query(`SELECT ${COLS} FROM expenses WHERE id = $1 AND owner_id = $2`, [req.params.id, req.user.id]);
  if (!cur) return res.status(404).json({ error: 'Expense not found' });
  const b = req.body;
  const merged = { ...cur, ...b };
  const t = totals({ cost: merged.cost, tip: merged.tip, taxes: b.taxes ?? cur.taxes });

  let submitted = cur.submitted_at, paid = cur.paid_at, wipePhoto = false;
  if (b.submitted === true && !submitted) submitted = new Date();
  if (b.submitted === false) { submitted = null; paid = null; }
  if (b.paid === true) {
    if (!submitted) return res.status(400).json({ error: 'Mark it submitted first, then paid.' });
    if (!paid) { paid = new Date(); wipePhoto = true; }
  }
  if (b.paid === false) paid = null;

  const { rows: [e] } = await query(
    `UPDATE expenses SET spent_on=$3, category=$4, vendor=$5, location=$6, purpose=$7, attendees=$8, paid_with=$9,
       notes=$10, cost=$11, tip=$12, tax=$13, taxes=$14, total=$15, currency=$16, submitted_at=$17, paid_at=$18,
       receipt = CASE WHEN $19 THEN NULL ELSE receipt END,
       receipt_type = CASE WHEN $19 THEN NULL ELSE receipt_type END,
       receipt_deleted_at = CASE WHEN $19 AND receipt IS NOT NULL THEN now() ELSE receipt_deleted_at END,
       updated_at = now()
     WHERE id = $1 AND owner_id = $2 RETURNING ${COLS}`,
    [req.params.id, req.user.id, merged.spent_on, merged.category, merged.vendor, merged.location, merged.purpose,
      merged.attendees, merged.paid_with, merged.notes, t.cost, t.tip, t.tax, JSON.stringify(t.taxes), t.total,
      merged.currency || 'CAD', submitted, paid, wipePhoto]);
  res.json(e);
});

r.delete('/:id', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Expense not found' });
  const { rowCount } = await query('DELETE FROM expenses WHERE id = $1 AND owner_id = $2', [req.params.id, req.user.id]);
  if (!rowCount) return res.status(404).json({ error: 'Expense not found' });
  res.status(204).end();
});

/* The receipt photo: view, add or replace, delete. */
r.get('/:id/receipt', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).end();
  const { rows: [e] } = await query('SELECT receipt, receipt_type FROM expenses WHERE id = $1 AND owner_id = $2', [req.params.id, req.user.id]);
  if (!e?.receipt) return res.status(404).json({ error: 'No receipt photo' });
  res.set('Content-Type', e.receipt_type || 'image/jpeg').set('Cache-Control', 'private, no-store').send(e.receipt);
});

r.put('/:id/receipt', validate(photo), async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Expense not found' });
  const { rows: [e] } = await query(
    `UPDATE expenses SET receipt = $3, receipt_type = $4, receipt_deleted_at = NULL, updated_at = now()
     WHERE id = $1 AND owner_id = $2 RETURNING ${COLS}`,
    [req.params.id, req.user.id, Buffer.from(req.body.data, 'base64'), req.body.media_type]);
  if (!e) return res.status(404).json({ error: 'Expense not found' });
  res.json(e);
});

r.delete('/:id/receipt', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Expense not found' });
  const { rows: [e] } = await query(
    `UPDATE expenses SET receipt = NULL, receipt_type = NULL,
       receipt_deleted_at = CASE WHEN receipt IS NOT NULL THEN now() ELSE receipt_deleted_at END, updated_at = now()
     WHERE id = $1 AND owner_id = $2 RETURNING ${COLS}`, [req.params.id, req.user.id]);
  if (!e) return res.status(404).json({ error: 'Expense not found' });
  res.json(e);
});

/* Read a receipt photo with Claude. Nothing is saved here: the answer only
   fills in the form, and the rep checks it before saving. */
const scans = new Map();
r.post('/scan', validate(photo), async (req, res) => {
  if (!aiReady()) return res.status(503).json({ error: 'Receipt reading is not switched on. You can still enter it by hand.' });
  const k = `${req.user.id}|${new Date().toISOString().slice(0, 10)}`;
  const n = (scans.get(k) || 0) + 1; scans.set(k, n);
  if (scans.size > 5000) scans.clear();
  if (n > Number(process.env.RECEIPT_DAILY_LIMIT || 60)) return res.status(429).json({ error: 'That\u2019s a lot of receipts for one day. Please enter the rest by hand.' });
  try {
    const out = await readReceipt(req.body);
    const taxes = Array.isArray(out.taxes) ? out.taxes.filter((t) => Number(t?.amount) > 0)
      .map((t) => ({ type: TAX_TYPES.includes(String(t.type).toUpperCase()) ? String(t.type).toUpperCase() : 'Tax', amount: cents(t.amount) })) : [];
    const subtotal = out.subtotal == null ? null : cents(out.subtotal);
    const tip = out.tip == null ? null : cents(out.tip);
    const total = out.total == null ? null : cents(out.total);
    const sum = cents((subtotal || 0) + (tip || 0) + taxes.reduce((s, t) => s + t.amount, 0));
    res.json({
      readable: out.readable !== false,
      spent_on: isDay(out.date) ? out.date : null,
      vendor: out.vendor || null,
      location: out.location || null,
      cost: subtotal, tip, taxes, total,
      currency: typeof out.currency === 'string' ? out.currency.slice(0, 3).toUpperCase() : 'CAD',
      category: CATEGORIES.includes(out.category) ? out.category : null,
      // The receipt's own total doesn't equal cost + tip + tax: the rep should look.
      mismatch: total != null && subtotal != null && Math.abs(total - sum) > 0.02,
    });
  } catch (e) {
    if (e instanceof AiError) return res.status(e.status || 503).json({ error: e.message });
    throw e;
  }
});

/* The expense report: any dates the rep picks, as an Excel workbook. */
r.get('/report.xlsx', async (req, res) => {
  const { from, to } = req.query;
  if (!isDay(from) || !isDay(to)) return res.status(400).json({ error: 'Pick a start and end date' });
  const { rows } = await query(
    `SELECT ${COLS}, receipt, receipt_type FROM expenses WHERE owner_id = $1 AND spent_on BETWEEN $2 AND $3
     ORDER BY spent_on, created_at`, [req.user.id, from, to]);
  const { rows: [u] } = await query('SELECT full_name, email FROM users WHERE id = $1', [req.user.id]);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'GoMichi';
  const ws = wb.addWorksheet('Expense report', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.mergeCells('A1:P1');
  ws.getCell('A1').value = `Expense report — ${u?.full_name || ''}`;
  ws.getCell('A1').font = { bold: true, size: 14 };
  ws.mergeCells('A2:P2');
  ws.getCell('A2').value = `${from} to ${to}  ·  ${u?.email || ''}  ·  Amounts in CAD unless noted`;
  ws.getCell('A2').font = { color: { argb: 'FF666666' } };

  const head = ['Date', 'Category', 'Where', 'Location', 'Purpose', 'Who attended', 'Paid with',
    'Cost', 'Tip', 'GST', 'HST', 'PST', 'QST', 'Other tax', 'Tax total', 'Total', 'Currency', 'Submitted', 'Paid', 'Receipt'];
  const hr = ws.getRow(4);
  hr.values = head; hr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B7A7E' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
  const widths = [11, 20, 22, 22, 30, 28, 14, 10, 9, 9, 9, 9, 9, 9, 10, 11, 9, 11, 11, 16];
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  const by = (taxes, type) => cents((taxes || []).filter((t) => t.type === type).reduce((s, t) => s + Number(t.amount || 0), 0)) || null;
  const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  let rowNo = 5;
  for (const e of rows) {
    const other = cents((e.taxes || []).filter((t) => !['GST', 'HST', 'PST', 'QST'].includes(t.type)).reduce((s, t) => s + Number(t.amount || 0), 0)) || null;
    const row = ws.getRow(rowNo);
    row.values = [e.spent_on, e.category, e.vendor, e.location, e.purpose, e.attendees, e.paid_with,
      e.cost, e.tip || null, by(e.taxes, 'GST'), by(e.taxes, 'HST'), by(e.taxes, 'PST'), by(e.taxes, 'QST'), other,
      { formula: `SUM(J${rowNo}:N${rowNo})`, result: e.tax },
      { formula: `H${rowNo}+I${rowNo}+O${rowNo}`, result: e.total },
      e.currency, day(e.submitted_at), day(e.paid_at),
      e.receipt ? 'See Receipts sheet' : (e.receipt_deleted_at ? 'Deleted after payment' : 'No photo')];
    row.alignment = { vertical: 'top', wrapText: true };
    rowNo++;
  }
  const last = rowNo - 1;
  const tr = ws.getRow(rowNo);
  tr.getCell(7).value = 'Totals';
  for (const col of ['H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P']) {
    tr.getCell(col).value = rows.length ? { formula: `SUM(${col}5:${col}${last})` } : 0;
  }
  tr.font = { bold: true };
  tr.eachCell((c) => { c.border = { top: { style: 'thin' } }; });
  for (const col of ['H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P']) ws.getColumn(col).numFmt = '#,##0.00';

  // The receipt photos, one under another, each labelled with its expense.
  const withPhotos = rows.filter((e) => e.receipt);
  if (withPhotos.length) {
    const rs = wb.addWorksheet('Receipts');
    rs.getColumn(1).width = 60;
    let at = 1;
    for (const e of withPhotos) {
      rs.getCell(`A${at}`).value = `${e.spent_on} · ${e.vendor || e.category} · $${Number(e.total).toFixed(2)}`;
      rs.getCell(`A${at}`).font = { bold: true };
      const ext = (e.receipt_type || 'image/jpeg').split('/')[1].replace('jpg', 'jpeg');
      const id = wb.addImage({ buffer: e.receipt, extension: ext === 'webp' ? 'png' : ext });
      rs.addImage(id, { tl: { col: 0, row: at }, ext: { width: 360, height: 480 } });
      at += 27;
    }
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="gomichi-expenses-${from}-to-${to}.xlsx"`);
  res.setHeader('Cache-Control', 'no-store');
  await wb.xlsx.write(res);
  res.end();
});

export default r;
