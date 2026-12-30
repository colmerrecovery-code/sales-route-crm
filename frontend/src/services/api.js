/* Work out where the API lives at RUN time, not build time.
   A production build bakes in whatever it can see when it is compiled, so a
   hard-coded localhost would break the moment the page is opened from a phone.

   Three situations, and the app has to get all three right from one build:
     hosted      - the server serves the app AND the API, so /api is same-origin
     local dev   - Vite serves the app on 5173, the API is a separate 4000
     override    - VITE_API_URL, if anyone ever splits them apart again
   The dev case is the odd one out, so it is the one that gets detected. */
const DEV_PORT = '5173';
const API_PORT = import.meta.env.VITE_API_PORT || '4000';
const BASE = import.meta.env.VITE_API_URL || (() => {
  if (typeof window === 'undefined') return 'http://localhost:4000/api';
  const { protocol, hostname, port } = window.location;
  if (port === DEV_PORT) return `${protocol}//${hostname}:${API_PORT}/api`;
  return '/api';   // served by the same server that serves this page
})();
export const API_BASE = BASE;
export const TOKEN_KEY = 'srcrm_token';

/* Where the sign-in is kept.
   "Keep me signed in" (the default): localStorage, which survives closing the
   app, so GoMichi opened from a phone's home screen goes straight in.
   Unticked, for a shared computer: sessionStorage, gone when the tab closes.
   Every read and write is guarded: a private window or a full phone can
   refuse storage, and that must never stop someone signing in. */
const box = (name) => { try { return window[name]; } catch { return null; } };
const read = (name) => { try { return box(name)?.getItem(TOKEN_KEY) || null; } catch { return null; } };
const write = (name, v) => { try { box(name).setItem(TOKEN_KEY, v); return true; } catch { return false; } };
const drop = (name) => { try { box(name)?.removeItem(TOKEN_KEY); } catch { /* nothing to drop */ } };

export const auth = {
  token: () => read('localStorage') || read('sessionStorage'),
  remembered: () => !!read('localStorage'),
  /** Store a sign-in. Without `remember`, it stays wherever the current one is. */
  set: (t, remember = auth.remembered()) => {
    if (remember && write('localStorage', t)) { drop('sessionStorage'); return; }
    write('sessionStorage', t);
    drop('localStorage');
  },
  clear: () => { drop('localStorage'); drop('sessionStorage'); },
  /** The account a sign-in belongs to, read from the token itself (no request). */
  userId: (t = auth.token()) => {
    try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).id; } catch { return null; }
  },
};

async function request(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth.token() ? { Authorization: `Bearer ${auth.token()}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) { auth.clear(); window.dispatchEvent(new Event('srcrm:unauthorized')); }
    if (res.status === 402) window.dispatchEvent(new Event('srcrm:subscription'));
    throw Object.assign(new Error(data.error || 'Request failed'), { issues: data.issues, status: res.status });
  }
  return data;
}

/* Download one of the CSV exports. The sign-in lives in this tab (not in a
   cookie), so a plain link can't carry it: fetch the file, then hand it to
   the browser as a download. Works on iPhone Safari too, which asks where
   to save it. */
export async function downloadExport(kind) {
  const res = await fetch(`${BASE}/export/${kind}.csv`, { headers: { Authorization: `Bearer ${auth.token()}` } });
  if (!res.ok) {
    if (res.status === 401) { auth.clear(); window.dispatchEvent(new Event('srcrm:unauthorized')); }
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'The download didn\u2019t work. Please try again.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gomichi-${kind === 'trips' ? 'road-trips' : kind === 'assessments' ? 'needs-assessments' : kind}-${new Date().toLocaleDateString('en-CA')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* A signed-in file from the API (a receipt photo, the expense report), as a
   Blob. Like downloadExport: the sign-in can't ride on a plain link. */
export async function fetchBlob(path) {
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${auth.token()}` } });
  if (!res.ok) {
    if (res.status === 401) { auth.clear(); window.dispatchEvent(new Event('srcrm:unauthorized')); }
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'That didn\u2019t load. Please try again.');
  }
  return res.blob();
}
export async function downloadBlob(path, filename) {
  const url = URL.createObjectURL(await fetchBlob(path));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const qs = (o = {}) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)); const s = p.toString(); return s ? `?${s}` : ''; };

let cfgOnce = null;   // map settings don't change mid-session; fetch once

export const api = {
  login: (email, password, remember = true) => request('POST', '/auth/login', { email, password, remember }),
  register: (d) => request('POST', '/auth/register', d),
  me: () => request('GET', '/auth/me'),
  refreshSignIn: () => request('POST', '/auth/refresh'),
  signOutEverywhere: () => request('POST', '/auth/signout-all'),
  changePassword: (current_password, new_password) => request('PUT', '/auth/me/password', { current_password, new_password }),
  forgotPassword: (email) => request('POST', '/auth/forgot', { email }),
  sendLead: (lead) => request('POST', '/leads', lead),
  resetPassword: (token, new_password) => request('POST', '/auth/reset', { token, new_password }),
  billingStatus: () => request('GET', '/billing/status'),
  expenses: (from, to) => request('GET', `/expenses${qs({ from, to })}`),
  expenseOptions: () => request('GET', '/expenses/categories'),
  createExpense: (d) => request('POST', '/expenses', d),
  updateExpense: (id, d) => request('PATCH', `/expenses/${id}`, d),
  deleteExpense: (id) => request('DELETE', `/expenses/${id}`),
  setReceipt: (id, photo) => request('PUT', `/expenses/${id}/receipt`, photo),
  deleteReceipt: (id) => request('DELETE', `/expenses/${id}/receipt`),
  scanReceipt: (photo) => request('POST', '/expenses/scan', photo),
  vehicles: () => request('GET', '/mileage/vehicles'),
  addVehicle: (d) => request('POST', '/mileage/vehicles', d),
  updateVehicle: (id, d) => request('PATCH', `/mileage/vehicles/${id}`, d),
  removeVehicle: (id) => request('DELETE', `/mileage/vehicles/${id}`),
  mileage: (from, to) => request('GET', `/mileage${qs({ from, to })}`),
  mileageTotals: (today) => request('GET', `/mileage/totals${qs({ today })}`),
  plannedDay: (day) => request('GET', `/mileage/planned${qs({ day })}`),
  lastReading: (vehicle_id) => request('GET', `/mileage/last-reading${qs({ vehicle_id })}`),
  createMileage: (d) => request('POST', '/mileage', d),
  updateMileage: (id, d) => request('PATCH', `/mileage/${id}`, d),
  deleteMileage: (id) => request('DELETE', `/mileage/${id}`),
  readOdometer: (photo) => request('POST', '/mileage/read-odometer', photo),
  assistantStatus: () => request('GET', '/assistant'),
  askGoMichi: (d) => request('POST', '/assistant/ask', d),
  voiceAsk: (text, today) => request('POST', '/voice/ask', { text, today }),
  startCheckout: (currency, offer) => request('POST', '/billing/checkout', { currency, offer }),
  // Beta program
  betaStatus: () => request('GET', '/beta/status'),
  betaFeedback: () => request('GET', '/beta/feedback'),
  sendBetaFeedback: (d) => request('POST', '/beta/feedback', d),
  betaAdmin: () => request('GET', '/beta/admin'),
  decideTeamRequest: (id, yes) => request('POST', `/beta/admin/team-requests/${id}/${yes ? 'approve' : 'decline'}`),
  requestTeam: (d) => request('POST', '/team/requests', d),
  openBillingPortal: () => request('POST', '/billing/portal'),
  // Team plan
  team: () => request('GET', '/team'),
  createTeam: (name, currency) => request('POST', '/team', { name, currency }),
  renameTeam: (name) => request('PATCH', '/team', { name }),
  inviteToTeam: (email, role) => request('POST', '/team/invites', { email, role }),
  cancelInvite: (id) => request('DELETE', `/team/invites/${id}`),
  inviteInfo: (t) => request('GET', `/team-invite/invite?t=${encodeURIComponent(t)}`),
  joinTeam: (token) => request('POST', '/team/join', { token }),
  setTeamRole: (id, role) => request('PATCH', `/team/members/${id}`, { role }),
  removeFromTeam: (id, transferTo) => request('DELETE', `/team/members/${id}?transfer_to=${encodeURIComponent(transferTo)}`),
  teamOverview: (from, to, today) => request('GET', `/team/overview?from=${from}&to=${to}&today=${today}`),
  teamActivity: (id, from, to) => request('GET', `/team/members/${id}/activity?from=${from}&to=${to}`),
  teamApprovals: () => request('GET', '/team/approvals'),
  approve: (kind, id) => request('POST', `/team/approvals/${kind}/${id}`),
  teamCheckout: (currency) => request('POST', '/team/billing/checkout', { currency }),
  teamPortal: () => request('POST', '/team/billing/portal'),
  config: () => (cfgOnce ||= request('GET', '/auth/config')),
  setHome: (d) => request('PUT', '/auth/me/home', d),
  setCadence: (d) => request('PUT', '/auth/me/cadence', d),
  emailPhoneSteps: () => request('POST', '/auth/me/phone-steps'),
  setup: () => request('GET', '/auth/me/setup'),
  saveSetup: (d) => request('PUT', '/auth/me/setup', d),
  dismissPhoneTip: () => request('PUT', '/auth/me/phone-tip'),
  acceptDriveTerms: () => request('PUT', '/auth/me/drive-terms'),

  companies: (filters) => request('GET', `/companies${qs(filters)}`),
  companiesPage: (filters, limit, offset) => request('GET', `/companies${qs({ ...filters, limit, offset })}`),
  companiesForMap: (filters) => request('GET', `/companies${qs({ ...filters, fields: 'map' })}`),
  companyStats: (filters) => request('GET', `/companies/stats${qs(filters || {})}`),
  company: (id) => request('GET', `/companies/${id}`),
  createCompany: (d) => request('POST', '/companies', d),
  updateCompany: (id, d) => request('PATCH', `/companies/${id}`, d),
  deleteCompany: (id) => request('DELETE', `/companies/${id}`),
  createClient: (companyId, d) => request('POST', `/companies/${companyId}/clients`, d),
  deleteClient: (companyId, id) => request('DELETE', `/companies/${companyId}/clients/${id}`),

  // The rep's own contact book.
  contacts: (q, limit, offset) => request('GET', `/contacts${qs({ q, limit, offset })}`),
  contact: (id) => request('GET', `/contacts/${id}`),
  createContact: (d) => request('POST', '/contacts', d),
  updateContact: (id, d) => request('PATCH', `/contacts/${id}`, d),
  deleteContact: (id) => request('DELETE', `/contacts/${id}`),
  importContacts: (body) => request('POST', '/contacts/import', body),
  logInteraction: (companyId, d) => request('POST', `/companies/${companyId}/interactions`, d),

  // Follow-up reminders, and AI-written follow-up emails (drafts only; the rep sends them).
  followUps: (f) => request('GET', `/follow-ups${qs(f || {})}`),
  createFollowUp: (d) => request('POST', '/follow-ups', d),
  updateFollowUp: (id, d) => request('PATCH', `/follow-ups/${id}`, d),
  deleteFollowUp: (id) => request('DELETE', `/follow-ups/${id}`),
  aiStatus: () => request('GET', '/follow-ups/ai'),
  draftEmail: (d) => request('POST', '/follow-ups/draft-email', d),

  // Needs assessments: the rep's questions, and each customer's answers.
  assessmentQuestions: () => request('GET', '/assessments/questions'),
  saveAssessmentQuestions: (questions) => request('PUT', '/assessments/questions', { questions }),
  assessments: (f) => request('GET', `/assessments${qs(f || {})}`),
  assessment: (id) => request('GET', `/assessments/${id}`),
  createAssessment: (d) => request('POST', '/assessments', d),
  answerAssessment: (id, answers) => request('POST', `/assessments/${id}/answers`, { answers }),
  resummarizeAssessment: (id) => request('POST', `/assessments/${id}/summary`),
  deleteAssessment: (id) => request('DELETE', `/assessments/${id}`),

  nearby: (q) => request('GET', `/nearby${qs(q)}`),
  nearbyPlan: (body) => request('POST', '/nearby/plan', body),
  nearbyAdd: (body) => request('POST', '/nearby/add', body),
  teamUncovered: (today) => request('GET', `/team/uncovered?today=${today}`),
  trips: () => request('GET', '/trips'),
  trip: (id) => request('GET', `/trips/${id}`),
  createTrip: (d) => request('POST', '/trips', d),
  updateTrip: (id, d) => request('PATCH', `/trips/${id}`, d),
  deleteTrip: (id) => request('DELETE', `/trips/${id}`),
  addStops: (id, company_ids, duration_min, day) => request('POST', `/trips/${id}/stops`, { company_ids, duration_min, day }),
  updateStop: (id, stopId, d) => request('PATCH', `/trips/${id}/stops/${stopId}`, d),
  removeStop: (id, stopId) => request('DELETE', `/trips/${id}/stops/${stopId}`),
  addBreak: (id, d) => request('POST', `/trips/${id}/breaks`, d),
  removeBreak: (id, breakId) => request('DELETE', `/trips/${id}/breaks/${breakId}`),
  optimize: (id, round_trip = true, home_each_night = true) => request('POST', `/trips/${id}/optimize`, { round_trip, home_each_night }),
  replan: (id, body) => request('POST', `/trips/${id}/replan`, body),
  setVisitLength: (id, minutes) => request('PATCH', `/trips/${id}/visit-length`, { minutes }),
  setTripDates: (id, d) => request('PATCH', `/trips/${id}/dates`, d),
  // Where a day starts. Day N's base is also where day N-1 finishes.
  setDayBase: (id, day, d) => request('PUT', `/trips/${id}/days/${day}/base`, d),
  clearDayBase: (id, day) => request('DELETE', `/trips/${id}/days/${day}/base`),
  directions: (id, day) => request('GET', `/trips/${id}/directions${qs({ day })}`),
};

export const TIERS = {
  tier1: { label: 'Current', short: 'T1', hint: 'Buys regularly' },
  tier2: { label: 'Lead', short: 'T2', hint: 'Warm or hot prospect' },
  tier3: { label: 'Inactive', short: 'T3', hint: 'No purchase in 365+ days' },
  tier4: { label: 'Cold lead', short: 'T4', hint: 'Met cold-calling · low priority' },
};
/* The rep's territory.
 *
 * The customer list is national -- 956 locations from Victoria to St John's --
 * but a rep is responsible for a slice of it. Everything defaults to that
 * slice so the screens show the customers he can actually visit; "All
 * provinces" is always one tap away for the times somebody asks about an
 * account out west.
 *
 * Hard-coded for now because there is one rep using this. When GoMichi is
 * sold to somebody else this belongs on the user record, set once when they
 * sign up -- the API already takes any list of provinces.
 */
export const TERRITORY = ['Ontario', 'Quebec', 'New Brunswick', 'Nova Scotia', 'Prince Edward Island', 'Newfoundland and Labrador'];

export const PROVINCES = [
  'Ontario', 'Quebec', 'New Brunswick', 'Nova Scotia', 'Prince Edward Island', 'Newfoundland and Labrador',
  'Manitoba', 'Saskatchewan', 'Alberta', 'British Columbia', 'Yukon', 'Northwest Territories', 'Nunavut',
];

/* What the filter sends to the API for a given choice. */
export const provinceParam = (choice) =>
  choice === 'all' ? 'all' : choice === 'territory' ? TERRITORY.join(',') : choice;

export const fmtKm = (m) => m == null ? '—' : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
export const fmtDur = (s) => { if (s == null) return '—'; const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
/* 12-hour everywhere, by preference. Built by hand rather than left to
   toLocaleTimeString: en-CA renders "03:34 p.m." — zero-padded, with periods —
   and the padding reads wrong after noon. Times are stored as UTC wall-clock,
   so read them with the UTC getters, exactly as the old formatter did. */
const ampm = (h, m) => `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;

export const fmtTime = (iso) => { if (!iso) return ''; const d = new Date(iso); return ampm(d.getUTCHours(), d.getUTCMinutes()); };

/** A bare "HH:MM" or "HH:MM:SS" straight from the database — work hours, breaks. */
export const fmtClock = (t) => {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  return Number.isFinite(h) ? ampm(h, m || 0) : '';
};
/* Trip dates are calendar dates, stored at midnight UTC. Formatting them in
   local time renders Sep 8 as "Sep 7" anywhere west of Greenwich, which is why
   the trip header disagreed with its own day labels. Read them as UTC. */
export const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—';
/* Calendar dates for follow-ups, as YYYY-MM-DD on the rep's own calendar. */
export const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const plusDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + n));
};
/** "Overdue · Mon Dec 1", "Today", "Tomorrow", "Thu Dec 11". */
export const dueLabel = (iso, today = localDay()) => {
  const day = String(iso).slice(0, 10);
  const [y, m, d] = day.split('-').map(Number);
  const nice = new Date(y, m - 1, d).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
  if (day < today) return { text: `Overdue \u00b7 ${nice}`, tone: 'red' };
  if (day === today) return { text: 'Today', tone: 'amber' };
  if (day === plusDays(today, 1)) return { text: 'Tomorrow', tone: 'cyan' };
  return { text: nice, tone: 'cyan' };
};
export const daysAgo = (iso) => iso ? Math.floor((Date.now() - new Date(iso)) / 86400000) : null;
