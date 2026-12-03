/* AI-written follow-up emails, through Anthropic's Claude API.
 *
 * GoMichi only ever writes a DRAFT: the rep reads it, changes it and sends it
 * from their own email. Nothing is sent from here.
 *
 * Needs ANTHROPIC_API_KEY in Render's environment. Billed per use from the
 * account's API credits; a draft costs well under one cent. ANTHROPIC_MODEL
 * can switch models without a code change.
 *
 * Only what the email needs is sent: names, job title, company, city, the
 * rep's notes and recent visit notes. Never email addresses or phone numbers.
 */

const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
export const aiReady = () => !!process.env.ANTHROPIC_API_KEY;

export class AiError extends Error {
  constructor(message, status = 503) { super(message); this.status = status; }
}

const SYSTEM = `You write short follow-up emails for a field sales rep in Canada, to send to a business customer or prospect.

Rules:
- Plain, warm, professional Canadian English. Sound like a real person, not a marketer. No hype, no exclamation marks unless the rep's notes call for one.
- Short: 60 to 140 words in the body. Short paragraphs.
- Use only facts in the details given. Never invent prices, dates, product names, quantities, promises or anything that happened.
- The email must be ready to send as written. Don't leave blanks to fill in, and no bullet lists. When you have few details, write a short, general email that still reads naturally, rather than asking the rep to supply details. Only if one specific detail is truly essential, use a single short placeholder in square brackets, like [delivery date]. Never more than one.
- Greet the person by first name if you have it, otherwise "Hello".
- End with one clear, easy next step, then sign off with the rep's name only.
- No subject line inside the body.

Reply with only a JSON object, no other text: {"subject": "...", "body": "..."}`;

const PURPOSES = {
  thanks: 'Thank them for their time at the visit or call, and recap what was discussed.',
  checkin: 'A friendly check-in to see how things are going and whether they need anything.',
  quote: 'Follow up on a quote or proposal that was sent, and offer to answer questions.',
  promised: 'Send or confirm something the rep promised them (information, samples, a price, a catalogue).',
  meeting: 'Ask for a short meeting or visit, and suggest they reply with a time that suits them.',
  winback: 'Reconnect with a customer who has not ordered in a while, without being pushy.',
};
export const PURPOSE_KEYS = Object.keys(PURPOSES);

function describe({ rep, person, company, purpose, notes, reminder, history }) {
  const lines = [`Rep's name: ${rep}`];
  if (person?.name) lines.push(`Writing to: ${person.name}${person.title ? `, ${person.title}` : ''}`);
  if (company?.name) lines.push(`Company: ${company.name}${company.city ? ` (${company.city})` : ''}`);
  lines.push(`What the email is for: ${PURPOSES[purpose] || PURPOSES.checkin}`);
  if (reminder) lines.push(`The rep's reminder for this follow-up: ${reminder}`);
  if (notes) lines.push(`The rep's notes for this email: ${notes}`);
  if (!notes && !reminder && !history?.length) {
    lines.push('No notes or history were given: keep it short, friendly and general, with no placeholders.');
  }
  if (history?.length) {
    lines.push('Recent history with this customer (newest first):');
    for (const h of history) lines.push(`- ${h.when} ${h.kind}${h.summary ? `: ${h.summary}` : ''}`);
  }
  return lines.join('\n');
}

/* Pull {subject, body} out of the reply, even if the model wrapped it in a
   code fence or added a stray sentence. */
export function parseDraft(text) {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const o = JSON.parse(text.slice(start, end + 1));
      if (o && typeof o.body === 'string' && o.body.trim()) {
        return { subject: String(o.subject || '').trim() || 'Following up', body: o.body.trim() };
      }
    } catch { /* fall through */ }
  }
  if (text.trim()) return { subject: 'Following up', body: text.trim() };
  return null;
}

export async function draftFollowUp(details) {
  if (!aiReady()) throw new AiError('AI emails are not switched on yet.');
  let res;
  try {
    // ANTHROPIC_BASE_URL is only for testing against a stand-in server.
    res = await fetch(`${process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com'}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL(),
        max_tokens: 700,
        system: SYSTEM,
        messages: [{ role: 'user', content: describe(details) }],
      }),
      signal: AbortSignal.timeout(45000),
    });
  } catch (e) {
    console.error('AI draft: request failed -', e.message);
    throw new AiError('The email writer didn’t answer. Please try again in a minute.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    // Logged for Troy in Render's log; reps get a plain message.
    console.error(`AI draft: Anthropic said ${res.status} - ${msg}`);
    if (/credit balance/i.test(msg)) {
      throw new AiError('The email writer is paused for now. You can still write the email yourself.');
    }
    if (res.status === 429 || res.status === 529) throw new AiError('The email writer is busy. Please try again in a minute.');
    throw new AiError('The email writer couldn’t write that one. Please try again.');
  }
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const draft = parseDraft(text);
  if (!draft) throw new AiError('The email writer came back empty. Please try again.');
  return draft;
}
