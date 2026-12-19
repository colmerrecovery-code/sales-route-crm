/* CAD for Canadians, USD for US buyers. A first guess from the browser's
   time zone and language; the person can switch, and the choice is kept. */
const CA_ZONES = new Set(['America/Toronto', 'America/Vancouver', 'America/Edmonton', 'America/Winnipeg', 'America/Halifax',
  'America/St_Johns', 'America/Regina', 'America/Moncton', 'America/Montreal', 'America/Whitehorse', 'America/Yellowknife',
  'America/Iqaluit', 'America/Glace_Bay', 'America/Goose_Bay', 'America/Swift_Current', 'America/Dawson_Creek',
  'America/Fort_Nelson', 'America/Creston', 'America/Cambridge_Bay', 'America/Rankin_Inlet', 'America/Resolute',
  'America/Inuvik', 'America/Dawson', 'America/Atikokan', 'America/Blanc-Sablon', 'America/Thunder_Bay', 'America/Nipigon',
  'America/Rainy_River', 'America/Pangnirtung', 'America/Coral_Harbour']);
const KEY = 'gomichi_currency';

export function guessCurrency() {
  try { const saved = localStorage.getItem(KEY); if (saved === 'cad' || saved === 'usd') return saved; } catch {}
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const langs = (navigator.languages || [navigator.language || '']).join(',');
  if (CA_ZONES.has(tz) || /-CA\b/i.test(langs)) return 'cad';
  if (tz.startsWith('America/') || tz === 'Pacific/Honolulu' || /en-US/i.test(langs)) return 'usd';
  return 'cad';
}
export function saveCurrency(c) { try { localStorage.setItem(KEY, c); } catch {} }

export const PRICES = { solo: 29.99, team: 49.99 };
/* "$29.99 CAD" or "US$29.99" */
export const priceLabel = (amount, cur) => cur === 'usd' ? `US$${amount}` : `$${amount} CAD`;
export const taxNote = (cur) => cur === 'usd' ? 'plus sales tax where it applies' : 'plus GST/HST';
