import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, downloadBlob, localDay, fmtDate } from '../services/api.js';
import { Drawer } from '../components/Badges.jsx';
import { IconPlus, IconDownload, IconRoute } from '../components/Icons.jsx';

/* Mileage (Dec 19 2026, Troy's design).

   The odometer is the official number: start and end of each business day,
   typed or read from a photo of the dashboard. The day's road trip fills in
   where the rep went and why, and its planned kilometres sit beside the
   actual ones so a big gap stands out. Totals for today, this month and this
   year; a logbook for any dates as Excel. Several vehicles, one per day. */

const kmFmt = (n) => (n == null ? '—' : `${Math.round(n).toLocaleString('en-CA')} km`);
const money = (n) => `$${(Number(n) || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const firstOfMonth = () => `${localDay().slice(0, 8)}01`;
const toInt = (v) => { const n = parseInt(String(v ?? '').replace(/[^0-9]/g, ''), 10); return Number.isFinite(n) ? n : null; };

/* Shrink a dashboard photo before it leaves the phone. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8));
    const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
    return { data, media_type: 'image/jpeg' };
  } finally { URL.revokeObjectURL(url); }
}

export function OnTheRoadTabs({ active }) {
  return (
    <div className="otr-tabs" role="tablist">
      <Link to="/expenses" className={`otr-tab${active === 'expenses' ? ' on' : ''}`} role="tab" aria-selected={active === 'expenses'}>Expenses</Link>
      <Link to="/mileage" className={`otr-tab${active === 'mileage' ? ' on' : ''}`} role="tab" aria-selected={active === 'mileage'}>Mileage</Link>
    </div>
  );
}

/* One odometer reading: type it, or snap the dashboard. */
function Reading({ label, value, onChange, hint }) {
  const cam = useRef(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);

  async function picked(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setNote(null);
    try {
      const out = await api.readOdometer(await shrink(file));
      if (!out.readable) { setNote({ kind: 'warn', text: 'The odometer was hard to read. Please type it in.' }); return; }
      onChange(String(out.odometer));
      setNote({
        kind: out.confident && !out.converted_from_miles ? 'ok' : 'warn',
        text: out.converted_from_miles
          ? `Your dashboard shows miles, so it was changed to ${out.odometer.toLocaleString('en-CA')} km. Please check it.`
          : `Read ${out.odometer.toLocaleString('en-CA')} km. Please check it against the dashboard.`,
      });
    } catch (err) {
      setNote({ kind: 'warn', text: err.message || 'The odometer couldn\u2019t be read. Please type it in.' });
    } finally { setBusy(false); }
  }

  return (
    <div className="mil-reading">
      <label>{label}</label>
      <div className="mil-reading-row">
        <input inputMode="numeric" placeholder="e.g. 84,250" value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9,]/g, ''))} />
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={picked} />
        <button type="button" className="btn" onClick={() => cam.current?.click()} disabled={busy}>
          {busy ? 'Reading…' : '📷 Photo'}
        </button>
      </div>
      <div className="small muted mil-tip">📷 Tip: zoom in so the photo shows only the <b>ODO</b> number, not the trip meter or km to empty.</div>
      {hint && !note && <div className="small muted">{hint}</div>}
      {note && <p className={`exp-note ${note.kind}`}>{note.text}</p>}
    </div>
  );
}

function LogEditor({ log, vehicles, day, onClose, onSaved, onDeleted }) {
  const defaultVehicle = vehicles.find((v) => v.is_default) || vehicles[0];
  const [f, setF] = useState(() => ({
    log_date: log?.log_date || day || localDay(),
    vehicle_id: log?.vehicle_id || defaultVehicle?.id || '',
    start_km: log?.start_km != null ? String(log.start_km) : '',
    end_km: log?.end_km != null ? String(log.end_km) : '',
    personal_km: log?.personal_km ? String(log.personal_km) : '',
    destinations: log?.destinations || '',
    purpose: log?.purpose || '',
    notes: log?.notes || '',
  }));
  const [plan, setPlan] = useState(null);
  const [lastHint, setLastHint] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: typeof v === 'string' ? v : v.target.value }));

  // What the route planner had for that day.
  useEffect(() => { api.plannedDay(f.log_date).then(setPlan).catch(() => setPlan(null)); }, [f.log_date]);

  // A new log starts where this vehicle's last one ended.
  useEffect(() => {
    if (log || !f.vehicle_id) return;
    api.lastReading(f.vehicle_id).then((r) => {
      if (r?.odometer == null) { setLastHint(null); return; }
      setLastHint(`Last reading: ${r.odometer.toLocaleString('en-CA')} km on ${fmtDate(r.day)}`);
      setF((x) => (x.start_km ? x : { ...x, start_km: String(r.odometer) }));
    }).catch(() => {});
  }, [f.vehicle_id]);  // eslint-disable-line react-hooks/exhaustive-deps

  const start = toInt(f.start_km), end = toInt(f.end_km), personal = toInt(f.personal_km) || 0;
  const total = start != null && end != null ? end - start : null;
  const business = total != null ? Math.max(0, total - personal) : null;
  const vehicle = vehicles.find((v) => v.id === f.vehicle_id);
  const gap = business != null && plan?.planned_km != null
    && Math.abs(business - plan.planned_km) > Math.max(15, plan.planned_km * 0.2);

  async function save(e) {
    e.preventDefault();
    setErr(null);
    if (!f.vehicle_id) return setErr('Pick a vehicle.');
    if (start == null && end == null) return setErr('Enter at least the starting odometer.');
    if (total != null && total < 0) return setErr('The end reading is lower than the start. Please check both.');
    setBusy(true);
    const body = {
      vehicle_id: f.vehicle_id, log_date: f.log_date, start_km: start, end_km: end, personal_km: personal,
      destinations: f.destinations, purpose: f.purpose, notes: f.notes,
    };
    try {
      const saved = log ? await api.updateMileage(log.id, body) : await api.createMileage(body);
      onSaved(saved);
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }

  async function remove() {
    if (!confirm('Delete this day\u2019s mileage log?')) return;
    try { await api.deleteMileage(log.id); onDeleted(log.id); } catch (e2) { setErr(e2.message); }
  }

  return (
    <Drawer title={log ? 'Edit mileage' : 'Log mileage'} sub="Mileage" onClose={onClose}>
      <form onSubmit={save} className="exp-form">
        <div className="exp-grid">
          <div className="field"><label>Date</label><input type="date" value={f.log_date} onChange={set('log_date')} required /></div>
          <div className="field">
            <label>Vehicle</label>
            <select value={f.vehicle_id} onChange={set('vehicle_id')} required>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}{v.plate ? ` (${v.plate})` : ''}</option>)}
            </select>
          </div>
        </div>

        <Reading label="Odometer at the start of the day" value={f.start_km} onChange={set('start_km')} hint={lastHint} />
        <Reading label="Odometer at the end of the day" value={f.end_km} onChange={set('end_km')}
          hint="You can save now and add this when you're done driving." />

        <div className="mil-sum card">
          <div><span className="small muted">Total</span><b>{kmFmt(total)}</b></div>
          <div className="field"><label>Personal km</label>
            <input inputMode="numeric" placeholder="0" value={f.personal_km} onChange={(e) => set('personal_km')(e.target.value.replace(/[^0-9]/g, ''))} /></div>
          <div><span className="small muted">Business</span><b>{kmFmt(business)}</b></div>
        </div>
        {vehicle?.rate_per_km && business != null && (
          <p className="small muted" style={{ margin: 0 }}>At {money(vehicle.rate_per_km)}/km, about <b>{money(business * vehicle.rate_per_km)}</b> back.</p>
        )}

        {plan?.planned_km != null && (
          <p className={`exp-note ${gap ? 'warn' : ''}`}>
            Your route plan for this day was about <b>{kmFmt(plan.planned_km)}</b>.
            {gap ? ' That\u2019s quite different from your odometer. If some driving was personal, enter it above.' : ''}
          </p>
        )}

        <div className="field">
          <label>Where you went</label>
          <textarea rows={3} value={f.destinations} onChange={set('destinations')}
            placeholder={plan?.destinations ? 'Left blank, this fills in from your road trip' : 'Customers or places visited'} />
          {plan?.destinations && f.destinations !== plan.destinations && (
            <button type="button" className="link" onClick={() => setF((x) => ({ ...x, destinations: plan.destinations, purpose: x.purpose || 'Customer visits' }))}>
              Use my road trip&rsquo;s stops
            </button>
          )}
        </div>
        <div className="field"><label>Purpose</label><input value={f.purpose} onChange={set('purpose')} placeholder="e.g. Customer visits" maxLength={500} /></div>
        <div className="field"><label>Notes (optional)</label><input value={f.notes} onChange={set('notes')} maxLength={1000} /></div>

        {err && <p className="exp-note warn">{err}</p>}
        <button className="btn primary block exp-big" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        {log && <button type="button" className="btn ghost block" onClick={remove}>Delete this log</button>}
      </form>
    </Drawer>
  );
}

function VehicleEditor({ vehicle, onClose, onSaved, onRemoved }) {
  const [f, setF] = useState({
    name: vehicle?.name || '', plate: vehicle?.plate || '',
    rate: vehicle?.rate_per_km != null ? String(vehicle.rate_per_km) : '', is_default: !!vehicle?.is_default,
  });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  async function save(e) {
    e.preventDefault();
    if (!f.name.trim()) return setErr('Give the vehicle a name, e.g. "2022 RAV4".');
    setBusy(true); setErr(null);
    const rate = f.rate.trim() ? parseFloat(f.rate.replace(/[^0-9.]/g, '')) : null;
    const body = { name: f.name.trim(), plate: f.plate.trim() || null, rate_per_km: Number.isFinite(rate) ? rate : null, is_default: f.is_default };
    try { onSaved(vehicle ? await api.updateVehicle(vehicle.id, body) : await api.addVehicle(body)); }
    catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }

  async function remove() {
    if (!confirm(`Remove ${vehicle.name}? Its past mileage logs are kept.`)) return;
    try { await api.removeVehicle(vehicle.id); onRemoved(vehicle.id); } catch (e2) { setErr(e2.message); }
  }

  return (
    <Drawer title={vehicle ? 'Edit vehicle' : 'Add a vehicle'} sub="Mileage" onClose={onClose}>
      <form onSubmit={save} className="exp-form">
        <div className="field"><label>Name</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. 2022 RAV4" maxLength={60} autoFocus /></div>
        <div className="field"><label>Licence plate (optional)</label><input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} maxLength={20} /></div>
        <div className="field">
          <label>What you get back per km (optional)</label>
          <input inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} placeholder="e.g. 0.68" />
          <div className="small muted">Just so you can see what to expect. Your company works out the real amount.</div>
        </div>
        <label className="check-row"><input type="checkbox" checked={f.is_default} onChange={(e) => setF({ ...f, is_default: e.target.checked })} /><span>This is the vehicle I usually drive</span></label>
        {err && <p className="exp-note warn">{err}</p>}
        <button className="btn primary block exp-big" disabled={busy}>{busy ? 'Saving…' : 'Save vehicle'}</button>
        {vehicle && <button type="button" className="btn ghost block" onClick={remove}>Remove this vehicle</button>}
      </form>
    </Drawer>
  );
}

export default function Mileage() {
  const [vehicles, setVehicles] = useState(null);
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(localDay);
  const [list, setList] = useState(null);
  const [totals, setTotals] = useState(null);
  const [editing, setEditing] = useState(null);       // null | { log? }
  const [vEditing, setVEditing] = useState(null);     // null | { vehicle? }
  const [err, setErr] = useState(null);
  const [downloading, setDownloading] = useState(false);

  const loadVehicles = () => api.vehicles().then(setVehicles).catch((e) => { setErr(e.message); setVehicles([]); });
  const loadList = () => api.mileage(from, to).then(setList).catch((e) => { setErr(e.message); setList([]); });
  const loadTotals = () => api.mileageTotals(localDay()).then(setTotals).catch(() => {});
  useEffect(() => { loadVehicles(); loadTotals(); }, []);
  useEffect(() => { loadList(); }, [from, to]);  // eslint-disable-line react-hooks/exhaustive-deps

  const rate = useMemo(() => (vehicles || []).find((v) => v.is_default)?.rate_per_km || null, [vehicles]);
  const rangeKm = useMemo(() => (list || []).reduce((s, x) => s + (x.business_km || 0), 0), [list]);
  const rangeAmt = useMemo(() => (list || []).reduce((s, x) => s + (x.amount || 0), 0), [list]);

  // "Log today": open today's log for the usual vehicle if there is one.
  function logToday() {
    const v = (vehicles || []).find((x) => x.is_default) || vehicles?.[0];
    const existing = (list || []).find((x) => x.log_date === localDay() && x.vehicle_id === v?.id);
    setEditing(existing ? { log: existing } : {});
  }

  function quick(which) {
    const today = localDay();
    if (which === 'month') { setFrom(firstOfMonth()); setTo(today); }
    if (which === 'last') {
      const d = new Date(); const y = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
      const m = d.getMonth() === 0 ? 12 : d.getMonth();
      setFrom(`${y}-${String(m).padStart(2, '0')}-01`); setTo(`${y}-${String(m).padStart(2, '0')}-${new Date(y, m, 0).getDate()}`);
    }
    if (which === 'year') { setFrom(`${today.slice(0, 4)}-01-01`); setTo(today); }
  }

  async function tick(x, field) {
    const on = field === 'submitted' ? !x.submitted_at : !x.paid_at;
    if (field === 'submitted' && !on && x.paid_at && !confirm('Un-submitting also clears "Paid". Continue?')) return;
    try {
      const saved = await api.updateMileage(x.id, { [field]: on });
      setList((l) => l.map((y) => (y.id === saved.id ? saved : y)));
    } catch (e) { alert(e.message); }
  }

  async function report() {
    setDownloading(true);
    try { await downloadBlob(`/mileage/report.xlsx?from=${from}&to=${to}`, `GoMichi mileage ${from} to ${to}.xlsx`); }
    catch (e) { alert(e.message); } finally { setDownloading(false); }
  }

  const changed = () => { setEditing(null); loadList(); loadTotals(); };

  return (
    <div className="page exp-page">
      <div className="eyebrow">On the road</div>
      <h1>Mileage</h1>
      <OnTheRoadTabs active="mileage" />

      {vehicles === null ? <p className="muted">Loading&hellip;</p> : !vehicles.length ? (
        <div className="card exp-empty">
          <p><b>First, add the vehicle you drive for work.</b></p>
          <p className="small muted">You can add more than one and pick the one you&rsquo;re driving each day.</p>
          <button className="btn primary block exp-big" onClick={() => setVEditing({})}><IconPlus /> Add a vehicle</button>
        </div>
      ) : (
        <>
          <div className="exp-actions">
            <button className="btn primary block exp-big" onClick={logToday}><IconRoute /> Log today&rsquo;s kilometres</button>
            <button className="btn block" onClick={() => setEditing({})}><IconPlus /> Log another day</button>
          </div>

          <div className="card exp-totals mil-totals">
            <div><span className="small muted">Today</span><b>{kmFmt(totals?.today ?? 0)}</b></div>
            <div><span className="small muted">This month</span><b>{kmFmt(totals?.month ?? 0)}</b>{rate ? <span className="small muted">{money((totals?.month || 0) * rate)}</span> : null}</div>
            <div><span className="small muted">This year</span><b>{kmFmt(totals?.year ?? 0)}</b>{rate ? <span className="small muted">{money((totals?.year || 0) * rate)}</span> : null}</div>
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
            <div className="small muted" style={{ textAlign: 'center' }}>
              Business km in these dates: <b>{kmFmt(rangeKm)}</b>{rangeAmt ? <> &middot; about <b>{money(rangeAmt)}</b> back</> : null}
            </div>
            <button className="btn block" onClick={report} disabled={downloading || !list?.length}>
              <IconDownload /> {downloading ? 'Building the logbook…' : 'Download mileage log (Excel)'}
            </button>
          </div>

          {err && <p className="exp-note warn">{err}</p>}

          {list === null ? <p className="muted">Loading&hellip;</p> : !list.length ? (
            <div className="card exp-empty">
              <p><b>No mileage between {fmtDate(from)} and {fmtDate(to)}.</b></p>
              <p className="small muted">Tap <b>Log today&rsquo;s kilometres</b> before you set off, and again when you&rsquo;re done.</p>
            </div>
          ) : (
            <div className="exp-list">
              {list.map((x) => (
                <div className="card exp-item" key={x.id}>
                  <button className="exp-open" onClick={() => setEditing({ log: x })}>
                    <div>
                      <div className="small muted">{fmtDate(x.log_date)} &middot; {x.vehicle_name}</div>
                      <b>{x.end_km == null ? 'Day not finished' : `${kmFmt(x.business_km)} business`}</b>
                      {(x.destinations || x.planned_destinations) && <div className="small muted exp-purpose">{x.destinations || x.planned_destinations}</div>}
                      <div className="small muted">
                        {x.start_km != null ? x.start_km.toLocaleString('en-CA') : '—'} &rarr; {x.end_km != null ? x.end_km.toLocaleString('en-CA') : '…'}
                        {x.personal_km ? ` · ${kmFmt(x.personal_km)} personal` : ''}
                        {x.planned_km != null ? ` · route plan ${kmFmt(x.planned_km)}` : ''}
                      </div>
                    </div>
                    {x.amount != null && <b className="exp-amt">{money(x.amount)}</b>}
                  </button>
                  <div className="exp-ticks">
                    <label className="check-row"><input type="checkbox" checked={!!x.submitted_at} onChange={() => tick(x, 'submitted')} /><span>Submitted</span></label>
                    <label className={`check-row${x.submitted_at ? '' : ' off'}`}><input type="checkbox" checked={!!x.paid_at} disabled={!x.submitted_at} onChange={() => tick(x, 'paid')} /><span>Paid</span></label>
                    {x.approved_at && !x.paid_at && <span className="small good">&#10003; Approved by your manager</span>}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card mil-vehicles">
            <div className="card-head"><h2>Your vehicles</h2></div>
            {vehicles.map((v) => (
              <button key={v.id} className="exp-open" onClick={() => setVEditing({ vehicle: v })}>
                <div>
                  <b>{v.name}</b>
                  <div className="small muted">{[v.plate, v.is_default ? 'Usual vehicle' : null, v.rate_per_km ? `${money(v.rate_per_km)}/km` : null].filter(Boolean).join(' · ') || 'Tap to edit'}</div>
                </div>
              </button>
            ))}
            <button className="btn block" onClick={() => setVEditing({})}><IconPlus /> Add another vehicle</button>
          </div>
        </>
      )}

      {editing && vehicles?.length > 0 && (
        <LogEditor log={editing.log} vehicles={vehicles} onClose={() => setEditing(null)} onSaved={changed}
          onDeleted={(id) => { setEditing(null); setList((l) => l.filter((y) => y.id !== id)); loadTotals(); }} />
      )}
      {vEditing && (
        <VehicleEditor vehicle={vEditing.vehicle} onClose={() => setVEditing(null)}
          onSaved={() => { setVEditing(null); loadVehicles(); loadList(); }}
          onRemoved={() => { setVEditing(null); loadVehicles(); }} />
      )}
    </div>
  );
}
