import { useEffect, useMemo, useState } from 'react';
import { api, TIERS } from '../services/api.js';
import { FIELDS, readContactsFile, applyMapping } from '../services/contactFile.js';
import { Drawer } from './Badges.jsx';
import { IconUpload, IconCheck, IconLink } from './Icons.jsx';

const MAX = 10000;
const n = (x) => Number(x || 0).toLocaleString('en-CA');
const plural = (x, one, many) => `${n(x)} ${x === 1 ? one : many}`;
const ACCEPT = '.csv,.txt,.vcf,.vcard,.zip,text/csv,text/plain,text/vcard,text/x-vcard';

/* Where each kind of rep gets the file. Kept short and in the order of the
   menus they will actually see. */
const HOW = [
  ['Outlook', <>
    <p><b>New Outlook or Outlook on the web:</b> open <b>People</b>, choose <b>Manage contacts</b> (on the Home tab), then <b>Export contacts</b>, pick <b>All contacts</b> and <b>Export</b>. The file goes to your Downloads folder.</p>
    <p><b>Classic Outlook on Windows:</b> <b>File</b> &rsaquo; <b>Open &amp; Export</b> &rsaquo; <b>Import/Export</b> &rsaquo; <b>Export to a file</b> &rsaquo; <b>Comma Separated Values</b>, choose your <b>Contacts</b> folder, then save.</p>
  </>],
  ['Google or Gmail', <p>Go to <b>contacts.google.com</b> on a computer, choose <b>Export</b>, pick <b>Google CSV</b> and select <b>Export</b>.</p>],
  ['iPhone', <>
    <p>In the <b>Contacts</b> app, tap <b>Lists</b> (top left). Touch and hold <b>All Contacts</b> (or <b>All iCloud</b>), tap <b>Export</b>, then save the file to <b>Files</b>. Choose that file here.</p>
    <p>On a computer you can also go to <b>icloud.com/contacts</b>, select all, and choose <b>Export vCard</b>.</p>
  </>],
  ['LinkedIn', <>
    <p>On a computer: <b>Me</b> &rsaquo; <b>Settings &amp; Privacy</b> &rsaquo; <b>Data privacy</b> &rsaquo; <b>Get a copy of your data</b>. Choose <b>Want something in particular?</b>, tick <b>Connections</b> and <b>Request archive</b>.</p>
    <p>LinkedIn emails you a download link, usually within minutes. Open the download and choose <b>Connections.csv</b> here. LinkedIn only includes email addresses for people who allow it.</p>
  </>],
  ['Excel or another spreadsheet', <p>Open it, then <b>File</b> &rsaquo; <b>Save As</b> (or <b>Export</b>) and choose <b>CSV UTF-8</b>. Make sure the first row has headings like First name, Last name, Company, Email, Phone.</p>],
];

function Person({ c }) {
  const person = [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email;
  const name = person || c.company_name || '(no name)';
  return (
    <div className="list-item" style={{ display: 'block' }}>
      <div className="name">{name}</div>
      {(person || c.title) && <div className="small muted">{[c.title, c.company_name].filter(Boolean).join(' · ') || 'No company'}</div>}
      <div className="small muted">{[c.email, c.mobile && `Mobile ${c.mobile}`, c.phone && `Work ${c.phone}`].filter(Boolean).join(' · ')}</div>
      {(c.city || c.address) && <div className="small muted">{[c.address, c.city, c.province].filter(Boolean).join(', ')}</div>}
    </div>
  );
}

export default function ImportContacts({ onClose, onImported }) {
  const [step, setStep] = useState('pick');
  const [fileName, setFileName] = useState('');
  const [table, setTable] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [report, setReport] = useState(null);
  const [addCompanies, setAddCompanies] = useState(false);
  const [tier, setTier] = useState('tier2');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const contacts = useMemo(() => (table && mapping ? applyMapping(table, mapping) : []), [table, mapping]);
  const tooMany = contacts.length > MAX;

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null); setBusy(true);
    try {
      const res = readContactsFile(await file.arrayBuffer(), file.name);
      if (res.error) { setError(res.error); return; }
      setFileName(file.name); setTable(res.table); setMapping(res.mapping);
      setAddCompanies(false); setTier('tier2'); setStep('check');
    } catch {
      setError('That file couldn’t be read. Make sure it’s a contacts export (.csv or .vcf) and try again.');
    } finally { setBusy(false); }
  }

  /* Ask the server what would happen, without saving anything, so the counts
     on screen are the real ones: who is new, who is already there, who will be
     linked to a customer. Asked again whenever the columns change. */
  useEffect(() => {
    if (step !== 'check' || !contacts.length || tooMany) { setReport(null); return undefined; }
    let live = true;
    setReport(null);
    const t = setTimeout(() => {
      api.importContacts({ rows: contacts, dry_run: true })
        .then((r) => {
          if (!live) return;
          setReport(r); setError(null);
          // A list of companies with nobody named: adding them is the point.
          if (r.company_only > 0 && r.imported === 0) { setAddCompanies(true); setTier('tier1'); }  // a customer list
        })
        .catch((err) => { if (live) setError(err.message); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [contacts, step, tooMany]);

  async function go() {
    setBusy(true); setError(null);
    try {
      const r = await api.importContacts({ rows: contacts, add_companies: addCompanies && report.companies_new > 0, tier });
      setResult(r); setStep('done'); onImported?.(r);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  if (step === 'pick') {
    return (
      <Drawer title="Import contacts" sub="Step 1 of 2 · Choose your file" onClose={onClose}>
        <p style={{ marginTop: 0 }}>Bring in your contacts in one go from Outlook, Google, your iPhone or LinkedIn. Only you can see them.</p>
        {error && <div className="alert" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
        <label className="btn primary block pick-file">
          <IconUpload />{busy ? 'Reading the file…' : 'Choose your contacts file'}
          <input type="file" accept={ACCEPT} onChange={pick} disabled={busy} />
        </label>
        <p className="small muted">A .csv or .vcf file. Nothing is added until you check it on the next screen.</p>
        <div className="section">
          <h3>How to get the file</h3>
          <div className="list how-to">
            {HOW.map(([title, body]) => (
              <details key={title} className="card">
                <summary><b>{title}</b></summary>
                <div className="small" style={{ marginTop: 6 }}>{body}</div>
              </details>
            ))}
          </div>
        </div>
      </Drawer>
    );
  }

  if (step === 'done') {
    return (
      <Drawer title={result.imported === 0 && result.companies_created > 0 ? 'Customers added' : 'Contacts imported'} sub="All done" onClose={onClose}>
        <div className="alert ok" role="status"><IconCheck className="inline-icon" /> {result.imported === 0 && result.companies_created > 0
          ? `${plural(result.companies_created, 'company', 'companies')} added to your Customers.`
          : `${plural(result.imported, 'contact', 'contacts')} added to your contact book.`}</div>
        <ul className="import-summary">
          {result.linked > 0 && <li>{plural(result.linked, 'person is', 'people are')} linked to customers you already had.</li>}
          {result.companies_created > 0 && result.imported > 0 && <li>{plural(result.companies_created, 'company was', 'companies were')} added to your Customers{result.linked_new ? `, with ${plural(result.linked_new, 'contact', 'contacts')}` : ''}.</li>}
          {result.placing_on_map > 0 && <li>We&rsquo;re putting {plural(result.placing_on_map, 'new customer', 'new customers')} on your map now. It takes a few minutes; you can keep working.</li>}
          {result.companies_created > result.placing_on_map && <li>{plural(result.companies_created - result.placing_on_map, 'new customer has', 'new customers have')} no street address or postal code, so {result.companies_created - result.placing_on_map === 1 ? 'it isn\u2019t' : 'they aren\u2019t'} on the map yet. Open {result.companies_created - result.placing_on_map === 1 ? 'it' : 'one'} in Customers and add the address to place it.</li>}
          {result.duplicates > 0 && <li>{plural(result.duplicates, 'contact was', 'contacts were')} already in your book and left as they were.</li>}
        </ul>
        <button className="btn primary block" onClick={onClose}>{result.imported === 0 ? 'Done' : 'See my contacts'}</button>
      </Drawer>
    );
  }

  const base = table.headers;
  const newCompanies = addCompanies ? report?.companies_new || 0 : 0;
  const ready = report && !tooMany && (report.imported > 0 || newCompanies > 0);
  const companyList = report && report.imported === 0 && report.company_only > 0;
  return (
    <Drawer title={companyList ? 'Check your list' : 'Check your contacts'} sub="Step 2 of 2 · Nothing is saved yet" onClose={onClose}>
      <p style={{ marginTop: 0 }}>
        <b>{companyList ? plural(contacts.length, 'row', 'rows') : plural(contacts.length, 'contact', 'contacts')}</b> found in <span className="name">{fileName}</span>
        {table.source !== 'spreadsheet' && <span className="muted"> ({table.source})</span>}.
      </p>
      {table.source === 'LinkedIn' && <p className="small muted">LinkedIn only shares email addresses for people who allow it, so some will have none.</p>}
      {error && <div className="alert" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      {tooMany && <div className="alert" role="alert">GoMichi can bring in up to {n(MAX)} contacts at a time. Split this file into smaller ones and import each.</div>}

      <h3>The first few, as GoMichi reads them</h3>
      <div className="list">{contacts.slice(0, 3).map((c, i) => <Person key={i} c={c} />)}</div>

      <details className="card section">
        <summary><b>Something in the wrong place? Change which column goes where</b></summary>
        <div className="list" style={{ marginTop: 10 }}>
          {FIELDS.map(([field, label]) => (
            <label key={field} className="map-row">
              <span>{label}</span>
              <select value={mapping[field]} onChange={(e) => setMapping({ ...mapping, [field]: Number(e.target.value) })}>
                <option value={-1}>&mdash; leave blank &mdash;</option>
                {base.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
              </select>
            </label>
          ))}
        </div>
      </details>

      <div className="section">
        <h3>What will happen</h3>
        {!report && !tooMany && !error && <p className="muted">Checking against your contacts&hellip;</p>}
        {report && (
          <ul className="import-summary">
            {companyList
              ? <li>This looks like a <b>company list</b> with no people named. {report.companies_new > 0 ? <><b>{plural(report.companies_new, 'company', 'companies')}</b> can be added to your Customers.</> : 'You already have all of them in Customers.'}</li>
              : <li><b>{plural(report.imported, 'new contact', 'new contacts')}</b> will be added.</li>}
            {report.linked > 0 && <li><IconLink className="inline-icon" /> {plural(report.linked, 'works', 'work')} at your customers and will be linked to them.</li>}
            {report.duplicates > 0 && <li>{plural(report.duplicates, 'is', 'are')} already in your contacts and will be skipped. Nothing you&rsquo;ve entered is changed.</li>}
            {report.empty > 0 && <li>{plural(report.empty, 'row has', 'rows have')} no name, email or phone and will be skipped.</li>}
            {report.ambiguous > 0 && <li>{plural(report.ambiguous, 'person works', 'people work')} at a company you have several locations for. Open them afterwards to pick the right one.</li>}
          </ul>
        )}
        {report?.companies_new > 0 && (
          <div className="card" style={{ marginTop: 10 }}>
            <label className="agree">
              <input type="checkbox" checked={addCompanies} onChange={(e) => setAddCompanies(e.target.checked)} />
              <span>{companyList ? 'Add these' : 'Also add their'} <b>{plural(report.companies_new, 'company', 'companies')}</b> to my Customers</span>
            </label>
            {addCompanies && (
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="import-tier">Add them to Customers as</label>
                <select id="import-tier" value={tier} onChange={(e) => setTier(e.target.value)}>
                  {Object.entries(TIERS).map(([k, t]) => <option key={k} value={k}>{t.label} &mdash; {t.hint}</option>)}
                </select>
              </div>
            )}
            <p className="small muted" style={{ marginBottom: 0 }}>
              {companyList ? '' : 'Leave this off to keep them in Contacts only. '}Companies with a street address or postal code go on your map.
            </p>
          </div>
        )}
      </div>

      <div className="list" style={{ marginTop: 16 }}>
        <button className="btn primary block" disabled={!ready || busy} onClick={go}>
          {busy ? 'Importing…' : !report ? 'Import'
            : companyList ? `Add ${plural(report.companies_new, 'company', 'companies')}`
            : `Import ${plural(report.imported, 'contact', 'contacts')}`}
        </button>
        <button className="btn ghost block" disabled={busy} onClick={() => { setStep('pick'); setError(null); }}>Choose a different file</button>
      </div>
    </Drawer>
  );
}
