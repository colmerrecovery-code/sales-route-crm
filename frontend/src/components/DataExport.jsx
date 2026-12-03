import { useState } from 'react';
import { downloadExport } from '../services/api.js';
import { IconDownload } from './Icons.jsx';

const FILES = [
  ['contacts', 'Contacts'],
  ['customers', 'Customers'],
  ['history', 'Visit & call history'],
  ['trips', 'Road trips'],
  ['follow-ups', 'Follow-ups'],
  ['assessments', 'Needs assessments'],
];

/**
 * "Your data is yours." One tap per file, each a spreadsheet the rep can open
 * in Excel, Numbers or Google Sheets, or load into another CRM. Shown on Plan
 * & billing, including the screen a rep sees when their subscription has
 * lapsed: that is exactly when someone needs to take their data with them.
 */
export default function DataExport({ style }) {
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);

  async function get(kind, label) {
    setBusy(kind); setMsg(null);
    try {
      await downloadExport(kind);
      setMsg({ ok: true, text: `${label} downloaded. Check your Downloads folder (on an iPhone: the Files app).` });
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally { setBusy(null); }
  }

  return (
    <div className="card" id="data" style={{ maxWidth: 520, ...style }}>
      <h2>Download your data</h2>
      <p className="small muted" style={{ marginTop: 4 }}>
        Your data belongs to you. Each file is a spreadsheet (CSV) that opens in Excel, Numbers or Google Sheets.
      </p>
      <div className="grid-2">
        {FILES.map(([kind, label]) => (
          <button key={kind} className="btn" disabled={!!busy} onClick={() => get(kind, label)}>
            <IconDownload />{busy === kind ? 'Preparing…' : label}
          </button>
        ))}
      </div>
      {msg && <div className={`small ${msg.ok ? 'good' : 'bad'}`} role="status" style={{ marginTop: 10 }}>{msg.text}</div>}
    </div>
  );
}
