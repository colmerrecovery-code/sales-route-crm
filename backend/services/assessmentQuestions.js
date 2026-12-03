import { z } from 'zod';

/* GoMichi's ready-made needs-assessment questions.
 *
 * Written to work for any rep selling to a business, whatever they sell:
 * what the customer wants to fix, what's in the way, how they cope today,
 * timing, who decides, budget, what success looks like. Every rep starts with
 * these and can change, remove or add to them.
 *
 * Every question is optional for the customer: a sheet half answered is
 * still worth having, and a required box is the quickest way to lose them. */
export const DEFAULT_QUESTIONS = [
  { id: 'improve', kind: 'text', text: 'What are you hoping to improve or fix right now?' },
  { id: 'obstacle', kind: 'text', text: 'What’s getting in the way today?' },
  { id: 'current', kind: 'text', text: 'How are you handling it at the moment?' },
  { id: 'timing', kind: 'choice', text: 'How soon do you need a solution?',
    options: ['Right away', 'Within 1 to 3 months', 'In 3 to 6 months', 'Just looking for now'] },
  { id: 'decide', kind: 'text', text: 'Who else is involved in the decision?' },
  { id: 'budget', kind: 'choice', text: 'Is there a budget set aside for this?',
    options: ['Yes', 'Not yet', 'Not sure'] },
  { id: 'success', kind: 'text', text: 'What would make this a success for you?' },
  { id: 'other', kind: 'text', text: 'Is there anything else you’d like me to know?' },
];

export const MAX_QUESTIONS = 15;

const question = z.object({
  id: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/),
  kind: z.enum(['text', 'choice']),
  text: z.string().trim().min(1, 'Each question needs some words').max(200),
  options: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
  multi: z.boolean().optional(),
}).transform((q) => (q.kind === 'text' ? { id: q.id, kind: 'text', text: q.text }
  : { id: q.id, kind: 'choice', text: q.text, options: q.options || [], ...(q.multi ? { multi: true } : {}) }))
  .refine((q) => q.kind !== 'choice' || q.options.length >= 2, 'A pick-from-a-list question needs at least two choices');

export const questionsSchema = z.array(question).min(1, 'Keep at least one question').max(MAX_QUESTIONS)
  .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, 'Two questions have the same id');

/* Check a customer's answers against the questions they were given: only
   known questions, only offered choices, text kept to a sensible length.
   Blank answers are dropped. Returns the cleaned answers. */
export function cleanAnswers(questions, raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const q of questions) {
    const v = raw[q.id];
    if (v == null) continue;
    if (q.kind === 'text') {
      const s = String(v).trim().slice(0, 3000);
      if (s) out[q.id] = s;
    } else {
      const picks = (Array.isArray(v) ? v : [v]).map(String).filter((x) => q.options.includes(x));
      const uniq = [...new Set(picks)];
      if (uniq.length) out[q.id] = q.multi ? uniq : uniq[0];
    }
  }
  return out;
}

/** Question-and-answer pairs, in order, for the summary and the CSV. */
export const pairs = (questions, answers) => questions
  .map((q) => ({ q: q.text, a: Array.isArray(answers?.[q.id]) ? answers[q.id].join(', ') : answers?.[q.id] || '' }));
