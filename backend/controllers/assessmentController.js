import { z } from 'zod';
import * as A from '../models/assessments.js';
import * as FollowUps from '../models/followUps.js';
import { query } from '../config/db.js';
import { questionsSchema, cleanAnswers, pairs } from '../services/assessmentQuestions.js';
import { summarizeNeeds, aiReady, AiError } from '../services/ai.js';
import { sendMail } from '../services/mail.js';

const id = z.string().uuid().nullish();
export const createSchema = z.object({ company_id: id, client_id: id, mode: z.enum(['link', 'in_person']).optional() });
export const questionsBody = z.object({ questions: questionsSchema.nullable() });
// Answers are checked against the assessment's own questions by cleanAnswers.
export const answersSchema = z.object({ answers: z.record(z.union([z.string().max(3000), z.array(z.string().max(80)).max(8)])) });

const appUrl = (req) => process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
const todayToronto = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date());
const who = (a) => a.client_name || a.company_name || 'Your customer';

/* What the rep's screens get: the link to send, and an at-a-glance status. */
const shape = (req, a) => a && ({
  ...a, token: undefined,
  link: `${appUrl(req)}/a/${a.token}`,
  status: a.completed_at ? 'answered' : new Date(a.expires_at) < new Date() ? 'expired' : a.opened_at ? 'opened' : 'sent',
});

// ------------------------------------------------------------------- questions

export async function getQuestions(req, res) { res.json(await A.questionsFor(req.user.id)); }
export async function putQuestions(req, res) { res.json(await A.saveQuestions(req.user.id, req.body.questions)); }

// ------------------------------------------------------------------- the rep's side

export async function list(req, res) {
  const rows = await A.list(req.user.id, req.query);
  res.json(rows.map((a) => shape(req, a)));
}

export async function get(req, res) {
  const a = await A.get(req.user.id, req.params.id);
  if (!a) return res.status(404).json({ error: 'Assessment not found' });
  res.json(shape(req, a));
}

export async function create(req, res) {
  const a = await A.create(req.user.id, req.body);
  if (a?.error) return res.status(400).json({ error: a.error });
  res.status(201).json(shape(req, a));
}

export async function remove(req, res) {
  if (!(await A.remove(req.user.id, req.params.id))) return res.status(404).json({ error: 'Assessment not found' });
  res.status(204).end();
}

/* Filled in together at a visit. The summary is written before answering, so
   the rep sees it straight away. */
export async function answerInPerson(req, res) {
  const a = await A.get(req.user.id, req.params.id);
  if (!a) return res.status(404).json({ error: 'Assessment not found' });
  if (a.completed_at) return res.status(409).json({ error: 'These answers are already saved.' });
  const answers = cleanAnswers(a.questions, req.body.answers);
  if (!Object.keys(answers).length) return res.status(400).json({ error: 'Answer at least one question first.' });
  await A.complete(a.id, answers);
  await summarize(a.id, a, answers);
  res.json(shape(req, await A.get(req.user.id, a.id)));
}

/* Write the summary again, e.g. after the AI was busy the first time. Counts
   toward the rep's daily AI limit, like an email draft. */
export async function resummarize(req, res) {
  const a = await A.get(req.user.id, req.params.id);
  if (!a) return res.status(404).json({ error: 'Assessment not found' });
  if (!a.completed_at) return res.status(400).json({ error: 'No answers yet.' });
  if (!aiReady()) return res.status(503).json({ error: 'AI features are not switched on yet.' });
  const limit = Number(process.env.AI_DAILY_LIMIT || 40);
  const { rows: [use] } = await query(
    `INSERT INTO ai_usage (user_id, day, drafts) VALUES ($1, CURRENT_DATE, 1)
     ON CONFLICT (user_id, day) DO UPDATE SET drafts = ai_usage.drafts + 1 RETURNING drafts`, [req.user.id]);
  if (use.drafts > limit) {
    await query('UPDATE ai_usage SET drafts = drafts - 1 WHERE user_id = $1 AND day = CURRENT_DATE', [req.user.id]);
    return res.status(429).json({ error: 'That’s the daily AI limit. It resets tomorrow.' });
  }
  const ok = await summarize(a.id, a, a.answers, { quiet: false }).catch((e) => e);
  if (ok instanceof Error) {
    await query('UPDATE ai_usage SET drafts = GREATEST(drafts - 1, 0) WHERE user_id = $1 AND day = CURRENT_DATE', [req.user.id]);
    if (!(ok instanceof AiError)) console.error('assessment summary failed -', ok.message);
    return res.status(ok instanceof AiError ? ok.status : 503).json({ error: ok instanceof AiError ? ok.message : 'The summary couldn\u2019t be written. Please try again.' });
  }
  res.json(shape(req, await A.get(req.user.id, a.id)));
}

/* The summary is a convenience: if the AI is off, busy or out of credit, the
   answers are still saved and shown, just without the summary. */
async function summarize(assessmentId, a, answers, { quiet = true } = {}) {
  if (!aiReady()) return false;
  try {
    const summary = await summarizeNeeds({
      person: a.client_name || null, company: a.company_name || null, qa: pairs(a.questions, answers),
    });
    await A.setSummary(assessmentId, summary);
    return true;
  } catch (e) {
    if (!quiet) throw e;
    console.error('assessment summary failed -', e.message);
    return false;
  }
}

// ------------------------------------------------------------------- the customer's side

export async function publicGet(req, res) {
  const a = await A.byToken(req.params.token);
  if (!a) return res.status(404).json({ error: 'This link isn’t working. Please ask for a new one.' });
  if (!a.completed_at && !a.expired) await A.markOpened(a.id);
  res.json({
    rep_name: a.rep_name,
    rep_first_name: (a.rep_name || '').split(' ')[0] || a.rep_name,
    client_first_name: a.client_first_name || null,
    company_name: a.company_name || null,
    questions: a.completed_at || a.expired ? [] : a.questions,
    answered: !!a.completed_at,
    expired: !a.completed_at && a.expired,
  });
}

export async function publicAnswer(req, res) {
  const a = await A.byToken(req.params.token);
  if (!a) return res.status(404).json({ error: 'This link isn’t working. Please ask for a new one.' });
  if (a.completed_at) return res.status(409).json({ error: 'Your answers were already sent. Thank you!' });
  if (a.expired) return res.status(410).json({ error: 'This link has expired. Please ask for a new one.' });
  const answers = cleanAnswers(a.questions, req.body.answers);
  if (!Object.keys(answers).length) return res.status(400).json({ error: 'Please answer at least one question.' });
  if (!(await A.complete(a.id, answers))) return res.status(409).json({ error: 'Your answers were already sent. Thank you!' });
  res.status(201).json({ ok: true });

  /* After the customer has their thank-you: the summary, a reminder on the
     rep's Today page, and an email to the rep. None of it can fail the
     customer's submission. */
  const url = `${appUrl(req)}/assessments/${a.id}`;
  (async () => {
    await summarize(a.id, a, answers);
    await FollowUps.create(a.owner_id, {
      company_id: a.company_id, client_id: a.client_id, due_on: todayToronto(),
      note: `Read ${who(a)}’s needs-assessment answers`,
    }).catch((e) => console.error('assessment follow-up failed -', e.message));
    const { rows: [rep] } = await query('SELECT email FROM users WHERE id = $1', [a.owner_id]);
    if (rep?.email) {
      const name = who(a);
      await sendMail({
        to: rep.email,
        subject: `${name} answered your questions`,
        text: `${name}${a.client_name && a.company_name ? ` at ${a.company_name}` : ''} just answered your needs-assessment questions.\n\nSee their answers in GoMichi:\n${url}\n\nGoMichi`,
      });
    }
  })().catch((e) => console.error('after-answer tasks failed -', e.message));
}
