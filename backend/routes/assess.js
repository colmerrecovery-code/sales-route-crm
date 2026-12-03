import { Router } from 'express';
import * as c from '../controllers/assessmentController.js';
import { validate } from '../middleware/validate.js';

/* Needs assessments, the customer's side. No account: the secret link is the
   only key, and it opens exactly one assessment. A light brake on abuse:
   60 requests an hour from one address is far more than any customer needs. */
const hits = new Map();
function rateLimit(req, res, next) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now(), recent = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  if (recent.length >= 60) return res.status(429).json({ error: 'Too many tries. Please wait a little and try again.' });
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  next();
}

const r = Router();
r.get('/:token', rateLimit, c.publicGet);
r.post('/:token', rateLimit, validate(c.answersSchema), c.publicAnswer);
export default r;
