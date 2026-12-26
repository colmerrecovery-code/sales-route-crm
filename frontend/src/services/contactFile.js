/**
 * Reading a contacts file in the browser.
 *
 * Reps will bring whatever their old system gives them: Outlook's CSV, Google
 * Contacts' CSV (two different layouts, old and new), LinkedIn's
 * Connections.csv, an iPhone or Mac vCard, or a spreadsheet they typed up
 * themselves. This turns any of those into GoMichi's fields without asking the
 * rep to know what a "column mapping" is. The file never leaves the phone or
 * computer as a file: only the matched fields are sent, in the import request.
 *
 * Plain functions, no React, so they can be tested on their own.
 */

export const FIELDS = [
  ['first_name', 'First name'],
  ['last_name', 'Last name'],
  ['company_name', 'Company'],
  ['title', 'Job title'],
  ['email', 'Email'],
  ['phone', 'Work phone'],
  ['mobile', 'Mobile'],
  ['notes', 'Notes'],
  ['address', 'Street address'],
  ['city', 'City'],
  ['province', 'Province'],
  ['postal_code', 'Postal code'],
  ['country', 'Country'],
];

// ------------------------------------------------------------------ decoding

/* Outlook on Windows still writes CSV in the old Windows character set, and
   Excel's "Unicode Text" is UTF-16. Reading those as UTF-8 turns Côté into
   C�t�, so look at the bytes first. */
export function decodeFile(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b.subarray(2));
  const start = b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF ? 3 : 0;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(start));
  } catch {
    return new TextDecoder('windows-1252').decode(b.subarray(start));
  }
}

/* Files people pick by mistake, with what to do instead. */
export function wrongKindOfFile(buffer, name = '') {
  const b = new Uint8Array(buffer.slice(0, 8));
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'zip') {
    return 'That\u2019s a zipped folder (LinkedIn sends one). Open it first \u2014 double-click it on a computer, or tap it in the Files app on an iPhone \u2014 then choose the Connections.csv file that was inside.';
  }
  if ((b[0] === 0x50 && b[1] === 0x4B) || ['xlsx', 'xls', 'numbers', 'ods'].includes(ext) || (b[0] === 0xD0 && b[1] === 0xCF)) {
    return 'That’s a spreadsheet file, which GoMichi can’t read directly. Open it in Excel (or Numbers or Google Sheets), choose File › Save As (or Export) › CSV, then choose the new .csv file here.';
  }
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) {
    return 'That’s a PDF. GoMichi needs a contacts export: a .csv file or a .vcf contact card file.';
  }
  return null;
}

// ----------------------------------------------------------------------- CSV

/* Comma in most of the world, semicolon where Excel uses a decimal comma
   (Quebec French settings), tab for "Unicode Text". Pick whichever appears
   most often outside quotes in the first few lines. */
function guessDelimiter(text) {
  const sample = text.slice(0, 20000);
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQ = false;
  for (const ch of sample) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  const [best, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return count ? best : ',';
}

export function parseCsv(text, delimiter = guessDelimiter(text)) {
  const rows = [];
  let row = [], field = '', i = 0, inQ = false;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === '') { inQ = true; i++; continue; }
    if (ch === delimiter) { row.push(field); field = ''; i++; continue; }
    if (ch === '\r' || ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
      if (ch === '\r' && text[i + 1] === '\n') i++;
      i++; continue;
    }
    field += ch; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// --------------------------------------------------------------------- vCard

const VCARD_HEADERS = ['First Name', 'Last Name', 'Company', 'Job Title', 'E-mail Address', 'Business Phone',
  'Mobile Phone', 'Notes', 'Street', 'City', 'Province', 'Postal Code', 'Country'];

function qpDecode(t, charset = 'utf-8') {
  const bytes = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(t.slice(i + 1, i + 3))) { bytes.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...new TextEncoder().encode(t[i]));
  }
  let dec;
  try { dec = new TextDecoder(charset); } catch { dec = new TextDecoder('utf-8'); }
  return dec.decode(new Uint8Array(bytes));
}
const unescapeV = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;:\\])/g, '$1');
/* Split on ; but not on an escaped \; (written out by hand: a regex
   lookbehind would do it in one line, but older iPhones can't run one and the
   whole app would fail to load). */
function splitV(s) {
  const out = []; let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; }
    else if (s[i] === ';') { out.push(unescapeV(cur)); cur = ''; }
    else cur += s[i];
  }
  out.push(unescapeV(cur));
  return out;
}

/* iPhone, Mac, Google and Outlook all write vCards slightly differently
   (versions 2.1, 3.0, 4.0). Only what a rep needs is read. */
export function parseVcards(text) {
  /* Put long values back on one line. Normally a continuation line starts
     with a space; vCard 2.1 (older Outlook) instead ends a quoted-printable
     line with "=" and carries straight on. */
  const raw = text.split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    if (/^[ \t]/.test(line) && lines.length) { lines[lines.length - 1] += line.slice(1); continue; }
    if (/^[^:]*QUOTED-PRINTABLE/i.test(line)) while (line.endsWith('=') && i + 1 < raw.length) line = line.slice(0, -1) + raw[++i];
    lines.push(line);
  }
  const cards = [];
  let cur = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD/i.test(line)) { cur = { tels: [], emails: [], adrs: [] }; continue; }
    if (/^END:VCARD/i.test(line)) { if (cur) cards.push(cur); cur = null; continue; }
    if (!cur) continue;
    const qp = /^[^:]*QUOTED-PRINTABLE/i.test(line);
    const m = line.match(/^(?:[\w-]+\.)?([A-Za-z-]+)((?:;[^:]*)?):(.*)$/);
    if (!m) continue;
    const name = m[1].toUpperCase();
    const params = m[2].toUpperCase().replace(/"/g, '');
    let value = m[3];
    if (qp) value = qpDecode(value, (params.match(/CHARSET=([\w-]+)/) || [])[1]?.toLowerCase() || 'utf-8');
    const types = params.replace(/TYPE=/g, '').split(/[;,]/).filter(Boolean);
    if (name === 'N') { const [last, first] = splitV(value); cur.last = last; cur.first = first; }
    else if (name === 'FN') cur.fn = unescapeV(value);
    else if (name === 'ORG') cur.org = splitV(value).filter(Boolean)[0];
    else if (name === 'TITLE') cur.title = unescapeV(value);
    else if (name === 'NOTE') cur.note = unescapeV(value);
    else if (name === 'EMAIL') cur.emails.push({ v: unescapeV(value).replace(/^mailto:/i, ''), types });
    else if (name === 'TEL') cur.tels.push({ v: unescapeV(value).replace(/^tel:/i, ''), types });
    else if (name === 'ADR') cur.adrs.push({ parts: splitV(value), types });
  }
  const rows = cards.map((c) => {
    let first = c.first, last = c.last;
    if (!first && !last && c.fn) ({ first, last } = splitFullName(c.fn));
    const cell = c.tels.find((t) => t.types.some((x) => ['CELL', 'MOBILE', 'IPHONE'].includes(x)));
    const work = c.tels.find((t) => t !== cell && t.types.some((x) => ['WORK', 'MAIN', 'PREF'].includes(x)))
      || c.tels.find((t) => t !== cell && !t.types.includes('FAX') && !t.types.includes('HOME'))
      || c.tels.find((t) => t !== cell && !t.types.includes('FAX'));
    const email = (c.emails.find((e) => e.types.includes('WORK') || e.types.includes('PREF')) || c.emails[0])?.v;
    const adr = (c.adrs.find((a) => a.types.includes('WORK')) || c.adrs[0])?.parts || [];
    // ADR: PO box; extended; street; city; region; postal code; country
    const street = [adr[2], adr[1]].filter(Boolean).join(', ');
    return [first, last, c.org, c.title, email, work?.v, cell?.v, c.note, street, adr[3], adr[4], adr[5], adr[6]]
      .map((v) => (v == null ? '' : String(v).trim()));
  });
  return [VCARD_HEADERS, ...rows];
}

// -------------------------------------------------------------- the columns

const norm = (h) => String(h || '').toLowerCase().replace(/[_\-.:/()]+/g, ' ').replace(/\s+/g, ' ').trim();

/* Header names each field answers to, best match first. Outlook's "Title" is
   Mr./Ms., so "Job Title" outranks it; plain "title" comes last and is then
   checked for honorifics. French headers too, for Quebec. */
const SYNONYMS = {
  first_name: ['first name', 'firstname', 'given name', 'first', 'prénom', 'prenom'],
  last_name: ['last name', 'lastname', 'surname', 'family name', 'last', 'nom de famille', 'nom'],
  company_name: ['company', 'company name', 'organization name', 'organization 1 name', 'organisation', 'organization',
    'account name', 'account', 'business name', 'customer', 'customer name', 'client', 'client name', 'employer', 'entreprise', 'société', 'societe', 'compagnie'],
  title: ['job title', 'organization title', 'organization 1 title', 'position', 'role', 'occupation', 'poste', 'fonction', 'titre', 'title'],
  email: ['e mail address', 'email address', 'e mail', 'email', 'e mail 1 value', 'email 1 value', 'primary email', 'work email',
    'business email', 'courriel', 'adresse courriel', 'adresse e mail'],
  phone: ['business phone', 'work phone', 'office phone', 'company main phone', 'primary phone', 'main phone', 'phone',
    'phone number', 'telephone', 'téléphone', 'téléphone bureau', 'telephone bureau', 'tel'],
  mobile: ['mobile phone', 'mobile', 'cell phone', 'cell', 'cellphone', 'mobile number', 'cell number',
    'téléphone mobile', 'cellulaire', 'portable'],
  notes: ['notes', 'note', 'comments', 'comment', 'description', 'remarques'],
  address: ['business street', 'street address', 'street', 'address 1 street', 'address', 'address line 1', 'adresse', 'rue'],
  city: ['business city', 'city', 'address 1 city', 'town', 'municipality', 'ville'],
  province: ['business state', 'province', 'state province', 'state', 'region', 'address 1 region', 'prov'],
  postal_code: ['business postal code', 'postal code', 'postalcode', 'zip', 'zip code', 'postcode', 'address 1 postal code', 'code postal'],
  country: ['business country region', 'country region', 'country', 'address 1 country', 'pays'],
};
const FULL_NAME = ['name', 'full name', 'display name', 'contact name', 'contact', 'nom complet'];
const HONORIFIC = /^(mr|mrs|ms|miss|mx|dr|prof|sir|madam|mme|mlle|m)\.?$/i;

/* LinkedIn puts a note above the real header row, and some exports have a
   title line. The header is whichever of the first rows names the most
   fields we know. */
function findHeaderRow(rows) {
  const known = new Set([...Object.values(SYNONYMS).flat(), ...FULL_NAME]);
  let best = 0, bestScore = 0;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const score = rows[i].filter((h) => known.has(norm(h))).length;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

export function splitFullName(full) {
  const s = String(full || '').replace(/\s+/g, ' ').trim();
  if (!s) return { first: '', last: '' };
  if (s.includes(',')) { const [last, first] = s.split(',').map((x) => x.trim()); return { first, last }; }  // "Lee, Ann"
  const parts = s.split(' ');
  return parts.length === 1 ? { first: parts[0], last: '' } : { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

const EMAIL = /[^\s<>()[\]"',;:]+@[^\s<>()[\]"',;:]+\.[a-z]{2,}/i;

/**
 * Turn the rows of a file into a table with some helper columns added where
 * the file spreads one thing over several columns:
 *   - "Best email": the first real address in any email column (Outlook's own
 *     column sometimes holds an internal Exchange code instead)
 *   - Google's "Phone 1 - Label / Phone 1 - Value" pairs, sorted into work and mobile
 *   - first and last name split out of a single "Name" column
 *   - LinkedIn's profile link, as a note
 */
export function buildTable(rows) {
  const h = findHeaderRow(rows);
  const headers = rows[h].map((x) => String(x).trim());
  const body = rows.slice(h + 1).map((r) => headers.map((_, i) => (r[i] ?? '').trim()));
  const keys = headers.map(norm);
  const extra = [];   // { header, get(row) }

  const mailCols = keys.map((k, i) => (k.includes('mail') ? i : -1)).filter((i) => i >= 0);
  if (mailCols.length) {
    extra.push({ header: 'Best email (from every email column)', key: 'email',
      get: (r) => { for (const i of mailCols) { const m = String(r[i]).match(EMAIL); if (m) return m[0]; } return ''; } });
  }

  const pairs = [];
  keys.forEach((k, i) => {
    const m = k.match(/^phone (\d+) (?:value)$/);
    if (m) {
      const label = keys.findIndex((x) => x === `phone ${m[1]} label` || x === `phone ${m[1]} type`);
      pairs.push({ value: i, label });
    }
  });
  if (pairs.length) {
    const pick = (r, wantMobile) => {
      for (const p of pairs) {
        const label = p.label >= 0 ? String(r[p.label]).toLowerCase() : '';
        const isMobile = /mobile|cell/.test(label);
        // Google keeps several numbers in one cell, separated by " ::: ".
        const v = String(r[p.value]).split(':::')[0].trim();
        if (v && isMobile === wantMobile && !/fax|home/.test(label)) return v;
      }
      if (!wantMobile) for (const p of pairs) { const v = String(r[p.value]).split(':::')[0].trim(); const l = p.label >= 0 ? String(r[p.label]).toLowerCase() : ''; if (v && !/mobile|cell|fax/.test(l)) return v; }
      return '';
    };
    extra.push({ header: 'Work phone (from Phone 1, 2, 3…)', key: 'phone', get: (r) => pick(r, false) });
    extra.push({ header: 'Mobile (from Phone 1, 2, 3…)', key: 'mobile', get: (r) => pick(r, true) });
  }

  const hasFirst = SYNONYMS.first_name.some((s) => keys.includes(s));
  const fullIdx = keys.findIndex((k) => FULL_NAME.includes(k));
  if (!hasFirst && fullIdx >= 0) {
    extra.push({ header: `First name (from ${headers[fullIdx]})`, key: 'first_name', get: (r) => splitFullName(r[fullIdx]).first });
    extra.push({ header: `Last name (from ${headers[fullIdx]})`, key: 'last_name', get: (r) => splitFullName(r[fullIdx]).last });
  }

  const urlIdx = keys.indexOf('url');
  const linkedIn = keys.includes('connected on') && urlIdx >= 0;
  if (linkedIn && !keys.some((k) => SYNONYMS.notes.includes(k))) {
    extra.push({ header: 'LinkedIn profile link', key: 'notes', get: (r) => (r[urlIdx] ? `LinkedIn: ${r[urlIdx]}` : '') });
  }

  const allHeaders = [...headers, ...extra.map((e) => e.header)];
  const table = body.map((r) => [...r, ...extra.map((e) => e.get(r))]);

  let source = 'spreadsheet';
  if (keys.includes('business phone') || keys.includes('e mail display name')) source = 'Outlook';
  else if (keys.some((k) => /^(e mail|phone) 1 (value|label|type)$/.test(k))) source = 'Google Contacts';
  else if (linkedIn) source = 'LinkedIn';

  return { headers: allHeaders, rows: table, extra, source };
}

/** Which column feeds each field: an index into table.headers, or -1. */
export function guessMapping(table) {
  const keys = table.headers.map(norm);
  const base = table.headers.length - table.extra.length;
  const map = {};
  for (const [field] of FIELDS) {
    // A helper column made for this field wins: it already did the hard part.
    const helper = table.extra.findIndex((e) => e.key === field);
    if (helper >= 0) { map[field] = base + helper; continue; }
    map[field] = -1;
    for (const syn of SYNONYMS[field]) {
      const i = keys.findIndex((k, idx) => idx < base && k === syn);
      if (i >= 0 && !Object.values(map).includes(i)) { map[field] = i; break; }
    }
  }
  // Mr./Ms. is not a job title.
  if (map.title >= 0) {
    const vals = table.rows.map((r) => r[map.title]).filter(Boolean);
    if (vals.length && vals.filter((v) => HONORIFIC.test(v)).length / vals.length >= 0.6) map.title = -1;
  }
  return map;
}

/** The rows, as contacts with GoMichi's field names. */
export function applyMapping(table, map) {
  return table.rows.map((r) => {
    const c = {};
    for (const [field] of FIELDS) {
      const v = map[field] >= 0 ? String(r[map[field]] ?? '').trim() : '';
      if (v) c[field] = v;
    }
    return c;
  }).filter((c) => Object.keys(c).length);
}

/** Read a picked file all the way to contacts. */
export function readContactsFile(buffer, fileName) {
  const problem = wrongKindOfFile(buffer, fileName);
  if (problem) return { error: problem };
  const text = decodeFile(buffer);
  if (!text.trim()) return { error: 'That file is empty.' };
  const isVcard = /^\s*BEGIN:VCARD/i.test(text) || /\.(vcf|vcard)$/i.test(fileName);
  const rows = isVcard ? parseVcards(text) : parseCsv(text);
  if (rows.length < 2) return { error: isVcard ? 'No contact cards were found in that file.' : 'That file has no rows of contacts under its column names.' };
  const table = buildTable(rows);
  if (isVcard) table.source = 'vCard';
  const mapping = guessMapping(table);
  return { table, mapping };
}
