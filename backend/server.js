import 'dotenv/config';
import nearbyRoutes from './routes/nearby.js';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import authRoutes from './routes/auth.js';
import companyRoutes from './routes/companies.js';
import tripRoutes from './routes/trips.js';
import contactRoutes from './routes/contacts.js';
import followUpRoutes from './routes/followUps.js';
import assessmentRoutes from './routes/assessments.js';
import assessRoutes from './routes/assess.js';
import exportRoutes from './routes/export.js';
import surveyRoutes from './routes/survey.js';
import leadRoutes from './routes/leads.js';
import teamRoutes, { publicTeam } from './routes/team.js';
import betaRoutes from './routes/beta.js';
import { startBetaJobs } from './services/beta.js';
import lessonRoutes from './routes/lessons.js';
import { startLessonJobs } from './services/lessons.js';
import expenseRoutes from './routes/expenses.js';
import mileageRoutes from './routes/mileage.js';
import voiceRoutes from './routes/voice.js';
import assistantRoutes from './routes/assistant.js';
import billingRoutes, { webhook as stripeWebhook, requireActive } from './routes/billing.js';
import { fileURLToPath } from 'node:url';
import { requireAuth } from './middleware/auth.js';
import { notFound, errorHandler } from './middleware/errors.js';
import { pool } from './config/db.js';
import { runMigrations } from './scripts/migrate.js';

const app = express();
// Render sits in front of the app; trust it so links built from the request
// (password-reset emails) use https and the real host name.
app.set('trust proxy', 1);

/* Helmet's default Content-Security-Policy is img-src 'self' data: and
   default-src 'self'. Map tiles are images fetched from api.mapbox.com, so the
   browser refused every one of them and the map rendered as an empty background
   with only our own pins on it. It never showed up locally because the Vite dev
   server hands out the page there and never sees this header - only the Render
   build, where Express serves the front end too, is affected.

   So: keep every other Helmet default, and name Mapbox explicitly. */
const MAPBOX = ['https://api.mapbox.com', 'https://events.mapbox.com'];
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:', 'blob:', ...MAPBOX, 'https://www.facebook.com'],
      'connect-src': ["'self'", ...MAPBOX, 'https://www.facebook.com', 'https://connect.facebook.net'],
      // Meta Pixel (public pages only, see frontend/src/services/pixel.js).
      'script-src': ["'self'", 'https://connect.facebook.net'],
      'worker-src': ["'self'", 'blob:'],
    },
  },
}));
app.use(cors({ origin: (process.env.CORS_ORIGIN || '*').split(',') }));
// Stripe's webhook must see the body exactly as Stripe sent it to check the
// signature, so it is read raw, before the JSON parser below.
app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), stripeWebhook);
// A whole address book arrives in one request; 10,000 contacts is a few MB.
// Read here, the general 1 MB limit below sees the body already parsed.
app.post('/api/contacts/import', express.json({ limit: '20mb' }));
// Expenses read their own larger body (receipt photos), so they go before the 1 MB parser.
app.use('/api/expenses', requireAuth, requireActive, expenseRoutes);
// Mileage reads its own body too (dashboard photos).
app.use('/api/mileage', requireAuth, requireActive, mileageRoutes);
app.use(express.json({ limit: '1mb' }));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true }); }
  catch { res.status(503).json({ ok: false, error: 'Database unreachable' }); }
});

app.use('/api/auth', authRoutes);
app.use('/api/billing', requireAuth, billingRoutes);
app.use('/api/companies', requireAuth, requireActive, companyRoutes);
app.use('/api/trips', requireAuth, requireActive, tripRoutes);
app.use('/api/contacts', requireAuth, requireActive, contactRoutes);
app.use('/api/nearby', requireAuth, requireActive, nearbyRoutes);
app.use('/api/follow-ups', requireAuth, requireActive, followUpRoutes);
app.use('/api/assessments', requireAuth, requireActive, assessmentRoutes);
// Ask GoMichi: typed questions to the AI assistant (no voice).
app.use('/api/assistant', requireAuth, requireActive, assistantRoutes);
// Driving Mode's voice (Azure). Raw audio in, so it reads its own body.
// Hidden for now (Dec 19 2026): only served when DRIVING_MODE=on in Render.
if (process.env.DRIVING_MODE === 'on') app.use('/api/voice', requireAuth, requireActive, voiceRoutes);
// The customer's answer page: no account, the secret link is the key.
app.use('/api/assess', assessRoutes);
// Sign-in only, no subscription check: the Terms promise people can always
// take their data with them, including after they stop paying.
app.use('/api/export', requireAuth, exportRoutes);
// Public survey: submitting needs no account; reading the answers does.
app.use('/api/survey', surveyRoutes);
// Public sales page: the hours-saved calculator and the team accounts waiting list.
app.use('/api/leads', leadRoutes);
// Team plan. What an invitation link is for needs no sign-in; the rest does.
// No subscription check: an unpaid team's owner must reach the page to pay.
app.use('/api/team-invite', publicTeam);
app.use('/api/team', requireAuth, teamRoutes);
// Beta program: public status, the end-of-test survey, Troy's admin page (each route signs in as needed).
app.use('/api/beta', betaRoutes);
// Check-in and unsubscribe pages linked from the lesson emails.
app.use('/api/lessons', lessonRoutes);

/* The survey pages are plain files, not part of the React app, so a salesperson
   opening the link never meets GoMichi's sign-in screen. Served before the
   front end's catch-all, which would otherwise answer /survey with the app. */
const SURVEY = fileURLToPath(new URL('./public/survey', import.meta.url));
app.use('/survey', express.static(SURVEY));
const POLL = fileURLToPath(new URL('./public/poll', import.meta.url));
app.use('/poll', express.static(POLL));
/* A customer answering a rep's needs-assessment questions: /a/<secret>. A
   plain page like the survey, so the customer never meets a sign-in screen. */
const ASSESS = fileURLToPath(new URL('./public/assess', import.meta.url));
app.use('/a', express.static(ASSESS, { index: false }));
app.get('/a/:token', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  // Keep the secret link out of anything the page loads from elsewhere.
  res.set('Referrer-Policy', 'no-referrer');
  res.sendFile(path.join(ASSESS, 'index.html'));
});
const LEGAL = fileURLToPath(new URL('./public/legal', import.meta.url));
app.use('/legal', express.static(LEGAL, { extensions: ['html'] }));

/* In production the API also serves the built front end, so the whole app lives
   at one address. That removes the cross-origin setup entirely and gives a
   single URL to hand someone — worth more than the few dollars a second service
   would cost. Locally this directory does not exist and the block is skipped,
   leaving the Vite dev server in charge as before. */
const CLIENT = path.resolve(process.env.CLIENT_DIR || '../frontend/dist');
if (fs.existsSync(CLIENT)) {
  app.use(express.static(CLIENT));
  // Anything that is not an API call is a front-end route: hand back index.html
  // and let the browser router work out the rest.
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(CLIENT, 'index.html')));
  console.log(`Serving the app from ${CLIENT}`);
}

app.use(notFound);
app.use(errorHandler);

const port = process.env.PORT || 4000;

/* Bring the schema up to date before serving. schema.sql only runs on a brand
   new volume, so without this an existing database never sees a new table.
   A failure here is logged, not fatal: a missing table breaks one feature,
   whereas refusing to boot breaks somebody's working day. */
try {
  const { applied } = await runMigrations({ log: (m) => process.stdout.write(m) });
  if (applied.length) console.log(`Schema updated: ${applied.join(', ')}`);
} catch (e) {
  console.error(`WARNING: could not apply migrations - ${e.message}`);
  console.error('The app is starting anyway. Features needing the new schema will fail.');
}

startBetaJobs();   // beta state, the 5-days-left and test-is-over emails (hourly)
startLessonJobs(); // first-week lesson emails to testers who opted in
app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
