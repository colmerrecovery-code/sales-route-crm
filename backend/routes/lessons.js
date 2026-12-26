/* The pages behind the links in a lesson email: the three-question check-in
 * and unsubscribe. No sign-in; the secret token in the link is the key.
 * Nothing changes until a button is pressed, so email scanners that open
 * links can't answer or unsubscribe for anyone.
 */
import express, { Router } from 'express';
import { query } from '../config/db.js';
import { sendMail } from '../services/mail.js';
import { LESSONS } from '../services/lessons.js';
import { troyEmail } from '../services/beta.js';

const r = Router();
r.use(express.urlencoded({ extended: false, limit: '20kb' }));
r.use((req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); next(); });

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | GoMichi</title><style>
body{margin:0;background:#f3f6fa;font-family:Arial,Helvetica,sans-serif;font-size:19px;color:#0f1f2e}
main{max-width:520px;margin:0 auto;padding:24px}h1{font-size:25px;color:#05223F}
fieldset{border:0;padding:0;margin:0 0 22px}legend{font-weight:bold;margin-bottom:8px}
label{display:block;background:#fff;border:2px solid #c6d3de;border-radius:10px;padding:14px;margin-bottom:8px}
input[type=radio]{width:20px;height:20px;vertical-align:middle;margin-right:10px}
textarea{width:100%;box-sizing:border-box;font:inherit;padding:12px;border:2px solid #c6d3de;border-radius:10px}
button{width:100%;background:#FF7A1A;color:#fff;border:0;border-radius:10px;font-size:21px;font-weight:bold;padding:16px;margin-top:16px}
</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`;

const person = async (t) => (typeof t === 'string' && t.length >= 20)
  ? (await query('SELECT id, email, full_name FROM users WHERE tips_token=$1', [t])).rows[0] : null;
const gone = (res) => res.status(404).send(page('That link no longer works', '<p>Write to accounts@colmercorp.com and Troy will help.</p>'));
// Days 1 to 5 are the lessons; later days are the daily coaching emails.
const lessonNo = (n) => (Number.isInteger(Number(n)) && Number(n) >= 1 && Number(n) <= 60 ? Number(n) : null);
const dayTitle = (n) => LESSONS[n - 1]?.title || 'How is it going?';
const radios = (name, options, required) => options.map((o) =>
  `<label><input type="radio" name="${name}" value="${o}"${required ? ' required' : ''}>${o}</label>`).join('');

const TRIED = ['Yes', 'Not yet'];
const RESULT = ['It was easy', 'I got there, but it was confusing', 'I got stuck'];

r.get('/answer', async (req, res) => {
  const n = lessonNo(req.query.n);
  if (!n || !(await person(req.query.t))) return gone(res);
  res.send(page(`Day ${n}: ${dayTitle(n)}`,
    `<form method="post" action="/api/lessons/answer">
     <input type="hidden" name="t" value="${String(req.query.t).replace(/[^\w-]/g, '')}"><input type="hidden" name="n" value="${n}">
     <fieldset><legend>1. Did you try it?</legend>${radios('tried', TRIED, true)}</fieldset>
     <fieldset><legend>2. How did it go? (skip if not yet)</legend>${radios('result', RESULT)}</fieldset>
     <fieldset><legend>3. What should I fix or add?</legend><textarea name="note" rows="4" maxlength="2000"></textarea></fieldset>
     <button>Send to Troy</button></form>`));
});

r.post('/answer', async (req, res) => {
  const b = req.body || {};
  const u = await person(b.t);
  const n = lessonNo(b.n);
  if (!u || !n) return gone(res);
  if (!TRIED.includes(b.tried)) return res.status(400).send(page('One more thing', '<p>Go back and tell me if you tried it.</p>'));
  const result = RESULT.includes(b.result) ? b.result : null;
  const note = String(b.note || '').trim().slice(0, 2000);
  await query(
    `INSERT INTO lesson_answers (user_id, lesson, tried, result, note) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (user_id, lesson) DO UPDATE SET tried=EXCLUDED.tried, result=EXCLUDED.result, note=EXCLUDED.note, created_at=now()`,
    [u.id, n, b.tried, result, note]);
  sendMail({ to: troyEmail(), subject: `GoMichi day ${n}: ${result || b.tried} (${u.full_name})`,
    text: `${u.full_name} <${u.email}>\nDay ${n}: ${dayTitle(n)}\n\nTried it: ${b.tried}\nHow it went: ${result || '-'}\n\nFix or add:\n${note || '-'}` }).catch(() => {});
  res.send(page('Thank you!', '<p>Troy has your answer. You can close this page.</p>'));
});

r.get('/unsubscribe', async (req, res) => {
  if (!(await person(req.query.t))) return gone(res);
  res.send(page('Stop the tip emails?', `<form method="post" action="/api/lessons/unsubscribe">
    <input type="hidden" name="t" value="${String(req.query.t).replace(/[^\w-]/g, '')}"><button>Yes, unsubscribe me</button></form>`));
});

r.post('/unsubscribe', async (req, res) => {
  const u = await person(req.body?.t);
  if (!u) return gone(res);
  await query('UPDATE users SET tips_stopped_at=now() WHERE id=$1', [u.id]);
  res.send(page('You are unsubscribed', '<p>No more tip emails. Your GoMichi account and free test stay as they are.</p>'));
});

export default r;
