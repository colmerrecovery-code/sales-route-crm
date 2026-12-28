import { Router } from 'express';
import { query } from '../config/db.js';
import { pairs } from '../services/assessmentQuestions.js';

/**
 * "Your data is yours, and you can export it whenever you like."
 *
 * That is a promise in the Terms, so these routes sit behind sign-in only, NOT
 * behind an active subscription: a rep whose card failed, or who cancelled,
 * must still be able to take everything with them.
 *
 * Plain CSV, because it opens in Excel, Numbers and Google Sheets and imports
 * into every other CRM. The contacts file uses Outlook's column names, so it
 * goes straight back into Outlook or Google Contacts without any matching.
 */
const r = Router();
const TZ = 'America/Toronto';

const TIER = { tier1: 'Current', tier2: 'Lead', tier3: 'Inactive', tier4: 'Cold lead' };

/* One spreadsheet cell. Quotes when needed, and defuses anything a
   spreadsheet would run as a formula (=, @, or a + or - that isn't simply a
   phone number) by putting an apostrophe in front, so a contact's notes can
   never do anything but sit there when the file is opened. */
const PHONEISH = /^[+-][\d\s().+-]*$/;
function cell(v) {
  if (v == null) return '';
  let s = String(v);
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !PHONEISH.test(s))) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/* With a byte-order mark first, so Excel reads accents (Québec, Côté) as
   accents instead of garbage; Windows line endings for the same reason. */
function sendCsv(res, name, headers, rows) {
  const lines = [headers.map(cell).join(','), ...rows.map((row) => row.map(cell).join(','))];
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="gomichi-${name}-${today}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`﻿${lines.join('\r\n')}\r\n`);
}

r.get('/contacts.csv', async (req, res) => {
  const { rows } = await query(
    `SELECT cl.first_name, cl.last_name, COALESCE(co.name, cl.company_name) AS company, cl.title, cl.email,
            cl.phone, cl.mobile, cl.notes, cl.client_code, co.company_code, cl.is_primary,
            to_char(cl.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS added
       FROM clients cl LEFT JOIN companies co ON co.id = cl.company_id
      WHERE cl.owner_id = $1
      ORDER BY lower(cl.first_name), lower(coalesce(cl.last_name, '')), cl.created_at`, [req.user.id]);
  sendCsv(res, 'contacts',
    ['First Name', 'Last Name', 'Company', 'Job Title', 'E-mail Address', 'Business Phone', 'Mobile Phone', 'Notes',
      'GoMichi Code', 'Customer Code', 'Main Contact', 'Added'],
    rows.map((c) => [c.first_name, c.last_name, c.company, c.title, c.email, c.phone, c.mobile, c.notes,
      c.client_code, c.company_code, c.is_primary ? 'Yes' : '', c.added]));
});

r.get('/customers.csv', async (req, res) => {
  const { rows } = await query(
    `SELECT company_code, name, tier, temperature, address, city, province, postal_code, country, phone, website,
            to_char(last_contact_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS last_contact,
            to_char(last_purchase_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS last_purchase,
            to_char(next_touch_due, 'YYYY-MM-DD') AS next_touch, touch_interval_days, annual_value,
            round(lat::numeric, 6) AS lat, round(lng::numeric, 6) AS lng, notes,
            to_char(created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS added
       FROM company_overview WHERE owner_id = $1 ORDER BY lower(name), company_code`, [req.user.id]);
  sendCsv(res, 'customers',
    ['Customer Code', 'Company', 'Tier', 'Temperature', 'Street Address', 'City', 'Province', 'Postal Code', 'Country',
      'Phone', 'Website', 'Last Contact', 'Last Purchase', 'Next Touch Due', 'Visit Every (days)', 'Annual Value',
      'Latitude', 'Longitude', 'Notes', 'Added'],
    rows.map((c) => [c.company_code, c.name, TIER[c.tier] || c.tier, c.temperature, c.address, c.city, c.province,
      c.postal_code, c.country, c.phone, c.website, c.last_contact, c.last_purchase, c.next_touch, c.touch_interval_days,
      c.annual_value, c.lat, c.lng, c.notes, c.added]));
});

r.get('/history.csv', async (req, res) => {
  const { rows } = await query(
    `SELECT to_char(i.occurred_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS at, i.kind,
            co.company_code, co.name AS company,
            NULLIF(btrim(cl.first_name || ' ' || coalesce(cl.last_name, '')), '') AS contact,
            i.summary, i.outcome
       FROM interactions i JOIN companies co ON co.id = i.company_id
       LEFT JOIN clients cl ON cl.id = i.client_id
      WHERE co.owner_id = $1 ORDER BY i.occurred_at DESC`, [req.user.id]);
  const KIND = { visit: 'Visit', call: 'Call', email: 'Email', note: 'Note' };
  sendCsv(res, 'history',
    ['Date', 'Type', 'Customer Code', 'Customer', 'Contact', 'What Happened', 'Outcome'],
    rows.map((h) => [h.at, KIND[h.kind] || h.kind, h.company_code, h.company, h.contact, h.summary, h.outcome]));
});

r.get('/trips.csv', async (req, res) => {
  // Stop times are stored as the clock time of the day they happen, in UTC
  // fields (see fmtTime in the app), so they are read back the same way.
  const { rows } = await query(
    `SELECT t.name, t.status, to_char(t.start_date, 'YYYY-MM-DD') AS start_date, to_char(t.end_date, 'YYYY-MM-DD') AS end_date,
            s.day_number, s.sequence, s.kind, co.company_code, co.name AS company, co.address, co.city,
            coalesce(b.label, initcap(replace(b.kind::text, '_', ' '))) AS break_label,
            to_char(s.planned_arrival AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS arrive,
            to_char(s.planned_depart AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS depart,
            s.duration_min, s.visited, s.cancelled, s.notes
       FROM road_trips t
       LEFT JOIN trip_stops s ON s.trip_id = t.id
       LEFT JOIN companies co ON co.id = s.company_id
       LEFT JOIN break_times b ON b.id = s.break_id
      WHERE t.owner_id = $1
      ORDER BY t.start_date DESC, t.name, s.day_number, s.sequence`, [req.user.id]);
  sendCsv(res, 'road-trips',
    ['Trip', 'Status', 'Trip Starts', 'Trip Ends', 'Day', 'Stop', 'Stop Type', 'Customer Code', 'Customer',
      'Street Address', 'City', 'Arrive', 'Leave', 'Minutes', 'Visited', 'Notes'],
    rows.map((s) => [s.name, s.status?.replace('_', ' '), s.start_date, s.end_date, s.day_number, s.sequence,
      s.kind === 'break' ? `Break: ${s.break_label || 'break'}` : s.kind ? 'Customer' : '',
      s.company_code, s.company, s.address, s.city, s.arrive, s.depart, s.duration_min,
      s.kind ? (s.visited ? 'Yes' : s.cancelled ? 'Cancelled' : 'No') : '', s.notes]));
});

r.get('/follow-ups.csv', async (req, res) => {
  const { rows } = await query(
    `SELECT to_char(f.due_on, 'YYYY-MM-DD') AS due, f.note,
            COALESCE(co.company_code, clco.company_code) AS company_code,
            COALESCE(co.name, f.company_name, cl.company_name, clco.name) AS company,
            COALESCE(NULLIF(btrim(cl.first_name || ' ' || coalesce(cl.last_name, '')), ''), f.client_name) AS contact,
            to_char(f.done_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS done,
            to_char(f.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS added
       FROM follow_ups f
       LEFT JOIN companies co ON co.id = f.company_id
       LEFT JOIN clients cl ON cl.id = f.client_id
       LEFT JOIN companies clco ON clco.id = cl.company_id
      WHERE f.owner_id = $1 ORDER BY f.due_on DESC, f.created_at DESC`, [req.user.id]);
  sendCsv(res, 'follow-ups',
    ['Due', 'Reminder', 'Customer Code', 'Customer', 'Contact', 'Done', 'Added'],
    rows.map((f) => [f.due, f.note, f.company_code, f.company, f.contact, f.done, f.added]));
});

r.get('/assessments.csv', async (req, res) => {
  const { rows } = await query(
    `SELECT to_char(a.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS sent,
            to_char(a.completed_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS answered, a.mode,
            COALESCE(co.name, a.company_name, cl.company_name, clco.name) AS company,
            COALESCE(NULLIF(btrim(cl.first_name || ' ' || coalesce(cl.last_name, '')), ''), a.client_name) AS contact,
            a.questions, a.answers, a.summary
       FROM assessments a
       LEFT JOIN companies co ON co.id = a.company_id
       LEFT JOIN clients cl ON cl.id = a.client_id
       LEFT JOIN companies clco ON clco.id = cl.company_id
      WHERE a.owner_id = $1 ORDER BY a.created_at DESC`, [req.user.id]);
  // One row per answer, so the file reads like the sheet itself.
  const out = [];
  for (const a of rows) {
    const how = a.mode === 'in_person' ? 'Filled in together' : 'Link';
    if (!a.answered) { out.push([a.sent, '', how, a.company, a.contact, '', 'Not answered yet']); continue; }
    for (const { q, a: ans } of pairs(a.questions, a.answers)) out.push([a.sent, a.answered, how, a.company, a.contact, q, ans]);
    if (a.summary) out.push([a.sent, a.answered, how, a.company, a.contact, 'Summary of needs', a.summary]);
  }
  sendCsv(res, 'needs-assessments',
    ['Sent', 'Answered', 'How', 'Customer', 'Contact', 'Question', 'Answer'], out);
});

export default r;
