/* What the driver meant. Plain word matching, no AI: it is instant, free, works
   with a weak signal, and behaves the same way every time. Anything it does not
   recognise falls to "unknown" (later: the AI Assistant on Premium). */

const has = (t, re) => re.test(t);

export function understand(raw) {
  const t = ` ${String(raw || '').toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  if (!t.trim()) return { intent: 'nothing' };

  if (has(t, / (yes|yeah|yep|yup|correct|sure|okay|ok|do it|go ahead|please do|confirm) /)) {
    if (!has(t, / (visited|remind|follow|call|direction)/)) return { intent: 'yes' };
  }
  if (has(t, / (no|nope|cancel|never mind|nevermind|don't|do not|stop that) /) && t.trim().split(' ').length <= 4) return { intent: 'no' };

  if (has(t, / (help|what can (i|you) (say|do)|commands|options) /)) return { intent: 'help' };
  if (has(t, / (exit|leave|close|end|stop) driving| (i'm|i am|we're|we are) parked | exit /)) return { intent: 'exit' };

  // Hearing the list comes before setting one: "read my follow-ups" is not a new reminder.
  if (has(t, / (read|what are|what's|tell me|any) (my )?follow[ -]?ups?|follow[ -]?ups? (today|due)/)) return { intent: 'followups' };
  if (has(t, /(remind|follow[ -]?up)/)) return { intent: 'followup', when: whenFrom(t), note: noteFrom(raw) };

  if (has(t, /(visited|we're done|i'm done|done here|finished here|check (it )?off|mark (it|this|that)? ?(as )?(done|complete))/)) return { intent: 'visited' };
  if (has(t, /(direction|navigate|take me|drive me|route me|get me there|map)/)) return { intent: 'directions' };
  if (has(t, / (call|phone|ring|dial) /)) return { intent: 'call' };

  if (has(t, /(how many|left|remaining|my day|rest of (the|my) day|schedule|what's on|summary)/)) return { intent: 'summary' };
  if (has(t, /(next|where am i going|where to|who's next|who is next|what's next|where's my next)/)) return { intent: 'next' };

  return { intent: 'unknown', text: raw };
}

/* "Remind me to follow up Friday about the quote" -> the note after "about"/"to",
   so the reminder says what it is for. */
function noteFrom(raw) {
  const m = String(raw || '').match(/\b(?:about|regarding|re|on the|for the)\s+(.{3,})$/i);
  return m ? m[1].replace(/[.!?]+$/, '').trim() : null;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/* The date a spoken reminder means, as YYYY-MM-DD, or null if none was said.
   "today", "tomorrow", a weekday (the next one; never today), "next week"
   (next Monday), "in 3 days", "in two weeks". */
export function whenFrom(t, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (n) => { const x = new Date(d); x.setDate(x.getDate() + n); return iso(x); };
  if (/\btomorrow\b/.test(t)) return plus(1);
  if (/\btoday\b|\bthis afternoon\b|\btonight\b/.test(t)) return plus(0);
  if (/\bnext week\b/.test(t)) return plus(((8 - d.getDay()) % 7) || 7);
  const words = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, couple: 2, few: 3 };
  const m = t.match(/\bin (?:a )?(\d+|a|an|one|two|three|four|five|six|seven|ten|couple|few)(?: of)? (day|days|week|weeks|month|months)\b/);
  if (m) {
    const n = Number(m[1]) || words[m[1]] || 1;
    return plus(/week/.test(m[2]) ? n * 7 : /month/.test(m[2]) ? n * 30 : n);
  }
  for (let i = 0; i < 7; i++) {
    if (new RegExp(`\\b${DAYS[i]}\\b`).test(t)) return plus(((i - d.getDay() + 7) % 7) || 7);
  }
  return null;
}

/* "2026-12-18" -> "Friday, December 18" for saying out loud. */
export const sayDate = (isoDay) => new Date(`${isoDay}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
