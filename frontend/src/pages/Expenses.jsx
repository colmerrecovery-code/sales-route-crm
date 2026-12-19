import { useEffect, useMemo, useRef, useState } from 'react';
import { api, fetchBlob, downloadBlob, localDay, fmtDate } from '../services/api.js';
import { Drawer } from '../components/Badges.jsx';
import { IconPlus, IconDownload, IconReceipt } from '../components/Icons.jsx';
import { OnTheRoadTabs } from './Mileage.jsx';

/* Expenses on the road (Dec 19 2026, Troy's design).
   Snap a receipt or type it in. Cost, tip and tax stay separate for
   accounting, and Cost + Tip + Tax = Total always. Two checkboxes follow the
   money: Submitted, then Paid; marking it paid deletes the photo from GoMichi
   (the rep's own copy on their phone stays). The report is any dates the rep
   picks, as an Excel file with the receipt photos inside. */

const FALLBACK_CATEGORIES = ['Meals & entertainment', 'Fuel', 'Parking', 'Tolls', 'Hotel / lodging', 'Airfare',
  'Car rental', 'Taxi / rideshare', 'Public transit', 'Office supplies', 'Phone & internet', 'Client gifts',
  'Conference / trade show'];
const TAX_TYPES = ['HST', 'GST', 'PST', 'QST', 'Tax'];
const PAID_WITH = ['Company card', 'Personal card', 'Cash', 'Other'];
const OTHER = '__other__';

const money = (n) => `$${(Number(n) || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const firstOfMonth = () => `${localDay().slice(0, 8)}01`;

/* Shrink a photo before it leaves the phone: receipts stay readable at
   1600 px, and a 4 MB photo becomes a few hundred KB. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.78));
    const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
    return { data, media_type: 'image/jpeg', blob };
  } finally { URL.revokeObjectURL(url); }
}

/* Keep a copy on the phone: the share sheet's "Save Image" on an iPhone,
   a plain download elsewhere. */
async function saveToPhone(blob, name = 'receipt.jpg') {
  const file = new File([blob], name, { type: blob.type || 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Receipt' }); return; } catch { /* closed the sheet */ }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const blank = () => ({
  spent_on: localDay(), category: '', categoryOther: '', vendor: '', location: '', purpose: '',
  attendees: '', paid_with: '', cost: '', tip: '', taxes: [{ type: 'HST', amount: '' }], currency: 'CAD',
});

function Editor({ expense, initialFile, categories, onClose, onSaved, onDeleted }) {
  const [f, setF] = useState(() => {
    if (!expense) return blank();
    const known = categories.includes(expense.category);
    return {
      ...blank(), ...expense,
      vendor: expense.vendor || '', location: expense.location || '', purpose: expense.purpose || '',
      attendees: expense.attendees || '', paid_with: expense.paid_with || '', currency: expense.currency || 'CAD',
      category: known ? expense.category : OTHER, categoryOther: known ? '' : expense.category,
      cost: expense.cost || '', tip: expense.tip || '',
      taxes: expense.taxes?.length ? expense.taxes.map((t) => ({ ...t, amount: t.amount })) : [{ type: 'HST', amount: '' }],
    };
  });
  const [photo, setPhoto] = useState(null);         // a new photo: { data, media_type, blob, url }
  const [savedUrl, setSavedUrl] = useState(null);   // the stored photo of an existing expense
  const [hasStored, setHasStored] = useState(!!expense?.has_receipt);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState(null);           // { kind: 'ok'|'warn', text }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const camera = useRef(null), library = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    if (!expense?.has_receipt) return undefined;
    let url = null;
    fetchBlob(`/expenses/${expense.id}/receipt`).then((b) => { url = URL.createObjectURL(b); setSavedUrl(url); }).catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [expense?.id, expense?.has_receipt]);
  useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url); }, [photo]);
  // Snap a receipt: the photo was taken from the list's own button (an iPhone only opens
  // the camera straight from a tap), and arrives here to be read.
  useEffect(() => { if (initialFile) handleFile(initialFile, true); }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  const taxTotal = f.taxes.reduce((s, t) => s + num(t.amount), 0);
  const total = Math.round((num(f.cost) + num(f.tip) + taxTotal) * 100) / 100;

  async function picked(e, fromCamera) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleFile(file, fromCamera);
  }

  async function handleFile(file, fromCamera) {
    setErr(null); setNote(null);
    let p;
    try { p = await shrink(file); } catch { setErr('That photo couldn\u2019t be opened. Please try another.'); return; }
    setPhoto({ ...p, url: URL.createObjectURL(p.blob), fromCamera });
    setReading(true);
    try {
      const r = await api.scanReceipt({ data: p.data, media_type: p.media_type });
      if (!r.readable) { setNote({ kind: 'warn', text: 'The receipt was hard to read. Please fill in the amounts yourself.' }); return; }
      setF((cur) => ({
        ...cur,
        spent_on: r.spent_on || cur.spent_on,
        vendor: r.vendor || cur.vendor,
        location: r.location || cur.location,
        category: cur.category || (r.category && categories.includes(r.category) ? r.category : cur.category),
        cost: r.cost ?? cur.cost,
        tip: r.tip ?? cur.tip,
        taxes: r.taxes?.length ? r.taxes : cur.taxes,
        currency: r.currency || cur.currency,
      }));
      setNote(r.mismatch
        ? { kind: 'warn', text: `The receipt's total is ${money(r.total)}, but cost + tip + tax doesn't match it. Please check the amounts.` }
        : { kind: 'ok', text: 'Filled in from the receipt. Please check it, then add the purpose and who attended.' });
    } catch (e2) {
      setNote({ kind: 'warn', text: e2.message || 'The receipt couldn\u2019t be read. Please fill it in yourself.' });
    } finally { setReading(false); }
  }

  async function save(e) {
    e.preventDefault();
    const category = f.category === OTHER ? f.categoryOther.trim() : f.category;
    if (!category) { setErr(f.category === OTHER ? 'Type your own category.' : 'Pick a category.'); return; }
    if (!f.spent_on) { setErr('Pick the date.'); return; }
    setBusy(true); setErr(null);
    const body = {
      spent_on: f.spent_on, category, vendor: f.vendor, location: f.location, purpose: f.purpose,
      attendees: f.attendees, paid_with: f.paid_with || null, cost: num(f.cost), tip: num(f.tip),
      taxes: f.taxes.filter((t) => num(t.amount) > 0).map((t) => ({ type: t.type, amount: num(t.amount) })),
      currency: (f.currency || 'CAD').toUpperCase().slice(0, 3),
    };
    try {
      let saved;
      if (expense) {
        saved = await api.updateExpense(expense.id, body);
        if (photo) saved = await api.setReceipt(expense.id, { data: photo.data, media_type: photo.media_type });
      } else {
        saved = await api.createExpense({ ...body, receipt: photo ? { data: photo.data, media_type: photo.media_type } : null });
      }
      onSaved(saved);
    } catch (e2) { setErr(e2.message); setBusy(false); }
  }

  async function removePhoto() {
    if (photo) { setPhoto(null); return; }
    if (!confirm('Delete the receipt photo from GoMichi? Any copy on your phone stays.')) return;
    try { await api.deleteReceipt(expense.id); setHasStored(false); setSavedUrl(null); } catch (e2) { setErr(e2.message); }
  }

  async function remove() {
    if (!confirm('Delete this expense and its receipt photo from GoMichi?')) return;
    try { await api.deleteExpense(expense.id); onDeleted(expense.id); } catch (e2) { setErr(e2.message); }
  }

  const shownUrl = photo?.url || (hasStored ? savedUrl : null);
  const setTax = (i, k, v) => setF({ ...f, taxes: f.taxes.map((t, j) => (j === i ? { ...t, [k]: v } : t)) });

  return (
    <Drawer title={expense ? 'Edit expense' : 'New expense'} sub="Expenses" onClose={onClose}>
      <form onSubmit={save} className="exp-form">
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => picked(e, true)} />
        <input ref={library} type="file" accept="image/*" hidden onChange={(e) => picked(e, false)} />

        <div className="exp-photo">
          {shownUrl ? (
            <>
              <img src={shownUrl} alt="Receipt" />
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {photo?.fromCamera && <button type="button" className="btn" onClick={() => saveToPhone(photo.blob)}>Save a copy to my phone</button>}
                <button type="button" className="btn ghost" onClick={() => camera.current?.click()}>Retake</button>
                <button type="button" className="btn ghost" onClick={removePhoto}>Delete photo</button>
              </div>
            </>
          ) : (
            <>
              <button type="button" className="btn primary block exp-big" onClick={() => camera.current?.click()}>
                <IconReceipt /> Take a photo of the receipt
              </button>
              <button type="button" className="btn block" onClick={() => library.current?.click()}>Choose a photo from my phone</button>
              {expense?.receipt_deleted_at && <p className="small muted">The receipt photo was deleted from GoMichi after this expense was paid.</p>}
            </>
          )}
          {reading && <p className="exp-note">Reading the receipt&hellip;</p>}
          {note && <p className={`exp-note ${note.kind}`}>{note.text}</p>}
        </div>

        <div className="exp-grid">
          <div className="field"><label>Date</label><input type="date" value={f.spent_on} onChange={set('spent_on')} required /></div>
          <div className="field">
            <label>Category</label>
            <select value={f.category} onChange={set('category')} required>
              <option value="">Pick a category</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value={OTHER}>Other (type your own)</option>
            </select>
          </div>
          {f.category === OTHER && (
            <div className="field"><label>Your category</label><input value={f.categoryOther} onChange={set('categoryOther')} placeholder="e.g. Trade magazine" maxLength={60} /></div>
          )}
          <div className="field"><label>Where (business name)</label><input value={f.vendor} onChange={set('vendor')} placeholder="e.g. The Keg" /></div>
          <div className="field"><label>Location</label><input value={f.location} onChange={set('location')} placeholder="e.g. Mississauga, ON" /></div>
          <div className="field"><label>Purpose</label><textarea rows={2} value={f.purpose} onChange={set('purpose')} placeholder="e.g. Lunch meeting to review the racking quote" /></div>
          <div className="field">
            <label>Who attended</label>
            <textarea rows={2} value={f.attendees} onChange={set('attendees')} placeholder="Names and companies, e.g. Mike Miceli (Metric Storage), me" />
          </div>
          <div className="field">
            <label>Paid with</label>
            <select value={f.paid_with || ''} onChange={set('paid_with')}>
              <option value="">Choose&hellip;</option>
              {PAID_WITH.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        </div>

        <div className="exp-money card">
          <div className="exp-line"><label>Cost (before tax)</label><input inputMode="decimal" value={f.cost} onChange={set('cost')} placeholder="0.00" /></div>
          <div className="exp-line"><label>Tip</label><input inputMode="decimal" value={f.tip} onChange={set('tip')} placeholder="0.00" /></div>
          {f.taxes.map((t, i) => (
            <div className="exp-line" key={i}>
              <select value={t.type} onChange={(e) => setTax(i, 'type', e.target.value)} aria-label="Tax type">
                {TAX_TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
              <input inputMode="decimal" value={t.amount} onChange={(e) => setTax(i, 'amount', e.target.value)} placeholder="0.00" />
              {f.taxes.length > 1 && <button type="button" className="btn sm ghost" onClick={() => setF({ ...f, taxes: f.taxes.filter((_, j) => j !== i) })} aria-label="Remove tax line">&times;</button>}
            </div>
          ))}
          {f.taxes.length < 4 && (
            <button type="button" className="link exp-addtax" onClick={() => setF({ ...f, taxes: [...f.taxes, { type: 'PST', amount: '' }] })}>+ Add another tax (e.g. GST + PST)</button>
          )}
          <div className="exp-sum">
            <span>{money(f.cost)} cost + {money(f.tip)} tip + {money(taxTotal)} tax</span>
            <b>= {money(total)}</b>
          </div>
          {f.currency && f.currency !== 'CAD' && <p className="small muted">Amounts are in {f.currency}.</p>}
        </div>

        {err && <p className="exp-note warn">{err}</p>}
        <button type="submit" className="btn primary block exp-big" disabled={busy || reading}>{busy ? 'Saving…' : 'Save expense'}</button>
        {expense && <button type="button" className="btn ghost block" onClick={remove} style={{ marginTop: 8 }}>Delete this expense</button>}
      </form>
    </Drawer>
  );
}

export default function Expenses() {
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(localDay);
  const [list, setList] = useState(null);
  const [categories, setCategories] = useState(FALLBACK_CATEGORIES);
  const [editing, setEditing] = useState(null);     // null | { expense?, photo? }
  const [err, setErr] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const snap = useRef(null);

  const load = () => api.expenses(from, to).then(setList).catch((e) => { setErr(e.message); setList([]); });
  useEffect(() => { load(); }, [from, to]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.expenseOptions().then((o) => o?.categories?.length && setCategories(o.categories)).catch(() => {}); }, []);

  const sums = useMemo(() => {
    const s = { total: 0, open: 0, submitted: 0, cost: 0, tip: 0, tax: 0 };
    for (const e of list || []) {
      s.total += e.total; s.cost += e.cost; s.tip += e.tip; s.tax += e.tax;
      if (!e.submitted_at) s.open += e.total; else if (!e.paid_at) s.submitted += e.total;
    }
    return s;
  }, [list]);

  function quick(which) {
    const today = localDay();
    if (which === 'month') { setFrom(firstOfMonth()); setTo(today); }
    if (which === 'last') {
      const d = new Date(); const y = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
      const m = d.getMonth() === 0 ? 12 : d.getMonth();
      const last = new Date(y, m, 0).getDate();
      setFrom(`${y}-${String(m).padStart(2, '0')}-01`); setTo(`${y}-${String(m).padStart(2, '0')}-${last}`);
    }
    if (which === 'year') { setFrom(`${today.slice(0, 4)}-01-01`); setTo(today); }
  }

  async function tick(e, field) {
    const turningOn = field === 'submitted' ? !e.submitted_at : !e.paid_at;
    if (field === 'paid' && turningOn && e.has_receipt
      && !confirm('Mark this expense as paid?\n\nThe receipt photo will be deleted from GoMichi. Any copy saved on your phone stays.')) return;
    if (field === 'submitted' && !turningOn && e.paid_at
      && !confirm('Un-submitting also clears "Paid". Continue?')) return;
    try {
      const saved = await api.updateExpense(e.id, { [field]: turningOn });
      setList((l) => l.map((x) => (x.id === saved.id ? saved : x)));
    } catch (e2) { alert(e2.message); }
  }

  async function report() {
    setDownloading(true);
    try { await downloadBlob(`/expenses/report.xlsx?from=${from}&to=${to}`, `GoMichi expenses ${from} to ${to}.xlsx`); }
    catch (e) { alert(e.message); }
    finally { setDownloading(false); }
  }

  const waitingPhotos = (list || []).filter((e) => e.paid_at && e.has_receipt).length;

  return (
    <div className="page exp-page">
      <div className="eyebrow">On the road</div>
      <h1>Expenses</h1>
      <OnTheRoadTabs active="expenses" />

      <div className="exp-actions">
        <input ref={snap} type="file" accept="image/*" capture="environment" hidden
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) setEditing({ file }); }} />
        <button className="btn primary block exp-big" onClick={() => snap.current?.click()}><IconReceipt /> Snap a receipt</button>
        <button className="btn block" onClick={() => setEditing({})}><IconPlus /> Add by hand</button>
      </div>

      <div className="card exp-range">
        <div className="chips">
          <button className="chip" onClick={() => quick('month')}>This month</button>
          <button className="chip" onClick={() => quick('last')}>Last month</button>
          <button className="chip" onClick={() => quick('year')}>This year</button>
        </div>
        <div className="exp-dates">
          <div className="field"><label>From</label><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field"><label>To</label><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <div className="exp-totals">
          <div><span className="small muted">Total</span><b>{money(sums.total)}</b></div>
          <div><span className="small muted">Not submitted</span><b>{money(sums.open)}</b></div>
          <div><span className="small muted">Waiting to be paid</span><b>{money(sums.submitted)}</b></div>
        </div>
        <button className="btn block" onClick={report} disabled={downloading || !list?.length}>
          <IconDownload /> {downloading ? 'Building the report…' : 'Download expense report (Excel)'}
        </button>
      </div>

      {waitingPhotos > 0 && <p className="exp-note warn">{waitingPhotos} paid expense{waitingPhotos > 1 ? 's still have' : ' still has'} a receipt photo. You can delete {waitingPhotos > 1 ? 'them' : 'it'} from the expense.</p>}
      {err && <p className="exp-note warn">{err}</p>}

      {list === null ? <p className="muted">Loading&hellip;</p>
        : !list.length ? (
          <div className="card exp-empty">
            <p><b>No expenses between {fmtDate(from)} and {fmtDate(to)}.</b></p>
            <p className="small muted">Tap <b>Snap a receipt</b> after a meal, fuel stop or parking, and GoMichi fills in the amounts for you.</p>
          </div>
        ) : (
          <div className="exp-list">
            {list.map((e) => (
              <div className="card exp-item" key={e.id}>
                <button className="exp-open" onClick={() => setEditing({ expense: e })}>
                  <div>
                    <div className="small muted">{fmtDate(e.spent_on)} &middot; {e.category}</div>
                    <b>{e.vendor || e.category}</b>
                    {e.purpose && <div className="small muted exp-purpose">{e.purpose}</div>}
                    <div className="small muted">{money(e.cost)} + {money(e.tip)} tip + {money(e.tax)} tax{e.has_receipt ? ' · 📷 receipt' : ''}</div>
                  </div>
                  <b className="exp-amt">{money(e.total)}{e.currency !== 'CAD' ? ` ${e.currency}` : ''}</b>
                </button>
                <div className="exp-ticks">
                  <label className="check-row"><input type="checkbox" checked={!!e.submitted_at} onChange={() => tick(e, 'submitted')} /><span>Submitted</span></label>
                  <label className={`check-row${e.submitted_at ? '' : ' off'}`}><input type="checkbox" checked={!!e.paid_at} disabled={!e.submitted_at} onChange={() => tick(e, 'paid')} /><span>Paid</span></label>
                  {e.approved_at && !e.paid_at && <span className="small good">&#10003; Approved by your manager</span>}
                </div>
              </div>
            ))}
          </div>
        )}

      {editing && (
        <Editor
          expense={editing.expense}
          initialFile={editing.file}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
          onDeleted={(id) => { setEditing(null); setList((l) => l.filter((x) => x.id !== id)); }}
        />
      )}
    </div>
  );
}
