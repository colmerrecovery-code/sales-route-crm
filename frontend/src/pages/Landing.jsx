import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import './landing.css';
import { pixelPageView } from '../services/pixel.js';
import { guessCurrency, saveCurrency, PRICES, priceLabel, taxNote } from '../services/currency.js';

/* The public sales page at gomichi.app, for anyone who isn't signed in.
   Signed-in people, and the app opened from the Home Screen, never see it.
   Everything promised here must be something GoMichi does today; team
   accounts are offered as "coming", with a waiting list. */

const PRICE = PRICES.solo;

const FEATURES = [
  {
    id: 'route', title: 'Your day, planned in minutes',
    problem: 'Hours every week working out who to see, in what order, and whether it all fits before 5.',
    points: [
      'Tell GoMichi when you leave home and when you want your last call done.',
      'Tap your customers on the map, or pick them from a list.',
      'GoMichi puts them in the best driving order, with the drive time to every stop.',
      'Coffee, lunch, or a few minutes to regroup between calls are built in.',
      'Book too many calls, and you see it right away, not at 4:30.',
      'Plan one day, or a week on the road.',
    ],
    result: 'Less time planning, more time selling.',
    shot: '/landing/route.jpg', alt: 'A planned day with arrival times for each customer',
  },
  {
    id: 'maps', title: 'One tap, and Google Maps takes you there',
    problem: 'Typing every address into your maps app, one call at a time.',
    points: [
      'Start today\u2019s route sends your stops to Google Maps, in order.',
      'Or tap Go for directions to just the next customer.',
      'Tap Visited when you arrive. GoMichi logs it and moves on.',
    ],
    result: 'You drive. GoMichi keeps track.',
    shot: '/landing/maps.jpg', alt: 'Today\u2019s route with the Google Maps button',
  },
  {
    id: 'follow', title: 'Never forget a follow-up again',
    problem: 'Most lost deals aren\u2019t lost on price. They\u2019re lost on a follow-up nobody made.',
    points: [
      'Make your notes on the spot, before you leave the parking lot.',
      'GoMichi drafts your thank-you or next-steps email. You check it and send it.',
      'Set a date to call, email or visit again.',
      'Set a visit cycle, say every 3 months, and forget about it. GoMichi tells you when it\u2019s time.',
      'Open GoMichi each morning, and it shows you exactly who\u2019s due today.',
      'Send a customer a short needs assessment, and the answers come back to you.',
    ],
    result: 'Customers who feel looked after stay, even when a competitor is a few dollars cheaper.',
    shot: '/landing/follow.jpg', alt: 'Follow-ups due today with Write email, Done and Later',
  },
  {
    id: 'expenses', title: 'Receipts in, expense report out',
    problem: 'Crumpled receipts in the car, and an evening at the end of the month adding them up.',
    points: [
      'Snap the receipt. GoMichi reads the business, the cost, the tip and the taxes.',
      'Cost, tip and each tax are kept separate, the way accounting wants them.',
      'No receipt? Type it in by hand.',
      'Tick Submitted, then Paid, so you always know what\u2019s owed to you.',
      'Pick any dates and download your expense report for Excel.',
    ],
    result: 'No lost receipts. No math.',
    shot: '/landing/expenses.jpg', alt: 'A receipt read into cost, tip and tax',
  },
  {
    id: 'mileage', title: 'Your mileage log, done for you',
    problem: 'Guessing your business kilometres at tax time, or rebuilding them from an old calendar.',
    points: [
      'Snap your odometer in the morning and at the end of the day, or type it in.',
      'GoMichi works out your business kilometres and fills in where you went from your route.',
      'Totals for today, this month and this year, always up to date.',
      'Download your logbook for your company or your accountant.',
    ],
    result: 'A complete log, ready when you need it.',
    shot: '/landing/mileage.jpg', alt: 'Typing or snapping the odometer reading',
  },
  {
    id: 'contacts', title: 'Every customer and contact, in your pocket',
    problem: 'Customer details spread across your phone, your email and a notebook.',
    points: [
      'Every customer on a map, with the days since you last talked. Red means reach out.',
      'Bring in your contacts from your phone, Outlook, Google or a spreadsheet.',
      'Call, text, email or get directions in one tap.',
      'Your data is yours: download it any time.',
    ],
    result: 'Everything you need before you walk in the door.',
    shot: '/landing/customers.jpg', alt: 'The customer list with days since last contact',
  },
];

const audiences = (cur) => [
  {
    title: 'Sales reps', lead: 'More time selling. Less time on paperwork.',
    text: 'GoMichi plans your routes, reminds you who\u2019s due, writes your follow-up emails, and handles your receipts and kilometres. Sales is a numbers game: more visits and more follow-ups mean more closes, and more money in your pocket.',
  },
  {
    title: 'Sales managers', lead: 'A team that follows up, every time.',
    text: 'With the Team plan, see each rep\u2019s visits, calls, emails, follow-ups, routes and kilometres by day, week, month, quarter or year. Spot who\u2019s falling behind, coach where it\u2019s needed, and approve expenses and mileage in one place.',
  },
  {
    title: 'Business owners', lead: 'A sales system without the big CRM price.',
    text: `Big CRMs cost a fortune and take months to set up. The GoMichi Team plan is ${priceLabel(PRICES.team, cur)} per person a month, on the phone your people already carry, and your customers stay with the company when a rep leaves. If it helps each rep close one extra deal a month, it pays for itself many times over.`,
  },
  {
    title: 'Service techs and drivers', lead: 'Electricians, HVAC, plumbers, appliance repair, delivery.',
    text: 'If your day is spent driving from one customer to the next, GoMichi plans the route, reminds you who\u2019s due for service, and tracks your receipts and your kilometres.',
  },
];

const faq = (cur) => [
  ['What does it cost?', `Solo is ${priceLabel(PRICES.solo, cur)} a month; the Team plan is ${priceLabel(PRICES.team, cur)} per person a month (3 people minimum), ${taxNote(cur)}. Canadians pay in Canadian dollars, US customers in US dollars. Plans renew monthly, and you can cancel any time: GoMichi stays on to the end of the month you've paid for.`],
  ['What does a manager see on the Team plan?', 'Each person\u2019s routes, visits, calls, emails, notes, follow-ups, expenses and mileage, for any day, week, month, quarter or year. Personal kilometres show only as a total. Reps are told exactly what their team can see before they join.'],
  ['Do I need to download anything?', 'No. GoMichi works in your phone\u2019s browser, and you add it to your Home Screen in about a minute, so it opens like any app. It works on a computer too.'],
  ['My company won\u2019t pay for it. Can I get it myself?', 'Yes. Many reps pay for GoMichi themselves, because it saves them hours every week and helps them close more. Your customers and contacts are private to you.'],
  ['Who can see my customers?', 'On Solo, only you. On a Team plan, your team\u2019s owner and managers can see the team\u2019s work, and the customers belong to the company.'],
  ['Can I get my data out?', 'Yes, any time, even after you cancel. Download your contacts, customers, history and trips as spreadsheet files.'],
  ['Is there help if I get stuck?', 'Yes: a short how-to video, written instructions you can download, and email support at accounts@colmercorp.com.'],
];

/* ---------- Hours-saved calculator ---------- */

const QUESTIONS = [
  { k: 'people', label: 'How many people are on the road, including you?', min: 1, max: 500, step: 1, def: 1 },
  { k: 'routeHrs', label: 'Hours a week each person spends planning routes and schedules', min: 0, max: 20, step: 0.5, def: 2 },
  { k: 'expenseHrs', label: 'Hours a month each person spends on expense reports and finding receipts', min: 0, max: 20, step: 0.5, def: 3 },
  { k: 'mileageHrs', label: 'Hours a month each person spends on mileage logs', min: 0, max: 20, step: 0.5, def: 2 },
  { k: 'slips', label: 'Follow-ups that slip through the cracks each month, per person', min: 0, max: 50, step: 1, def: 3 },
  { k: 'sale', label: 'What is an average sale worth? ($)', min: 0, max: 1000000, step: 50, def: 1000 },
  { k: 'rate', label: 'What is an hour of your time worth? ($)', min: 0, max: 1000, step: 5, def: 40 },
];

/* The share of each job GoMichi takes off a person's plate. Estimates, shown
   to the visitor under the results. */
const SAVE = { route: 0.75, expense: 0.7, mileage: 0.8, recovered: 0.5, close: 0.2, visitHrs: 1.5 };

function calc(a) {
  const perPerson = a.routeHrs * 4.33 * SAVE.route + a.expenseHrs * SAVE.expense + a.mileageHrs * SAVE.mileage;
  const hours = perPerson * a.people;
  const recovered = a.slips * SAVE.recovered * a.people;
  return {
    hours,
    timeValue: hours * a.rate,
    visits: hours / SAVE.visitHrs,
    followups: recovered,
    salesValue: recovered * SAVE.close * a.sale,
    // 1 or 2 people: Solo each. 3 or more: the Team plan.
    cost: a.people >= 3 ? PRICES.team * Math.round(a.people) : PRICE * Math.max(1, Math.round(a.people)),
    plan: a.people >= 3 ? 'Team' : 'Solo',
  };
}

const money = (n) => '$' + Math.round(n).toLocaleString('en-CA');

function Calculator() {
  const [a, setA] = useState(() => Object.fromEntries(QUESTIONS.map(q => [q.k, q.def])));
  const [lead, setLead] = useState({ name: '', email: '', company: '', updates_ok: false });
  const [sent, setSent] = useState(null);
  const [busy, setBusy] = useState(false);
  const r = useMemo(() => calc(a), [a]);
  const set = (k) => (e) => {
    const v = e.target.value === '' ? 0 : Number(e.target.value);
    setA({ ...a, [k]: Number.isFinite(v) ? Math.max(0, v) : 0 });
  };
  const back = r.timeValue + r.salesValue;

  async function send(e) {
    e.preventDefault(); setBusy(true); setSent(null);
    try {
      await api.sendLead({
        kind: 'savings', name: lead.name || undefined, email: lead.email, company: lead.company || undefined,
        team_size: Math.max(1, Math.round(a.people)), updates_ok: lead.updates_ok, answers: a,
        results: { hours: r.hours, timeValue: r.timeValue, visits: r.visits, followups: r.followups, salesValue: r.salesValue, cost: r.cost },
      });
      setSent({ ok: true });
    } catch (err) {
      setSent({ ok: false, msg: (err.issues && Object.values(err.issues).flat()[0]) || err.message });
    } finally { setBusy(false); }
  }

  return (
    <div className="lp-calc">
      <div className="lp-calc-q">
        {QUESTIONS.map((q, i) => (
          <label key={q.k} className="lp-q">
            <span className="lp-q-n">{i + 1}</span>
            <span className="lp-q-t">{q.label}</span>
            <input type="number" inputMode="decimal" min={q.min} max={q.max} step={q.step}
              value={a[q.k]} onChange={set(q.k)} />
          </label>
        ))}
      </div>
      <div className="lp-calc-r" aria-live="polite">
        <div className="lp-big"><b>{Math.round(r.hours)}</b> hours saved a month</div>
        <ul className="lp-res">
          <li><b>{money(r.timeValue)}</b> a month in time given back</li>
          <li>Room for about <b>{Math.round(r.visits)}</b> more customer visits a month</li>
          <li>About <b>{Math.round(r.followups)}</b> follow-ups a month that no longer slip</li>
          {r.salesValue > 0 && <li>If 1 in 5 of those turns into a sale: <b>{money(r.salesValue)}</b> a month</li>}
        </ul>
        <div className="lp-vs">GoMichi {r.plan} costs <b>{money(r.cost)}</b> a month{a.people > 1 ? ` for ${Math.round(a.people)} people` : ''}.
          {back > r.cost && <> That&rsquo;s about <b>{Math.max(1, Math.round(back / r.cost))}&times;</b> back for every dollar.</>}
        </div>
        <p className="lp-fine">Estimates from your answers, assuming GoMichi saves about 75% of route planning, 70% of expense work and 80% of mileage logging, half of missed follow-ups are caught, and a visit takes about 1.5 hours with driving. Your results will vary.</p>
        {sent?.ok ? (
          <div className="lp-thanks">Thanks! Your results are on their way to {lead.email}. Check your junk folder if you don&rsquo;t see them.</div>
        ) : (
          <form className="lp-lead" onSubmit={send}>
            <div className="lp-lead-h">Email me my results</div>
            <input placeholder="Your name (optional)" value={lead.name} onChange={e => setLead({ ...lead, name: e.target.value })} autoComplete="name" />
            <input placeholder="Your email" type="email" required value={lead.email} onChange={e => setLead({ ...lead, email: e.target.value })} autoComplete="email" />
            <input placeholder="Company (optional)" value={lead.company} onChange={e => setLead({ ...lead, company: e.target.value })} autoComplete="organization" />
            <label className="lp-check"><input type="checkbox" checked={lead.updates_ok} onChange={e => setLead({ ...lead, updates_ok: e.target.checked })} /> Also send me GoMichi news now and then. Unsubscribe any time.</label>
            <button className="lp-btn" disabled={busy}>{busy ? 'Sending\u2026' : 'Email me my results'}</button>
            {sent && !sent.ok && <div className="lp-err">{sent.msg}</div>}
          </form>
        )}
      </div>
    </div>
  );
}

function TeamsWaitlist() {
  const [f, setF] = useState({ name: '', email: '', company: '', team: '' });
  const [state, setState] = useState(null);
  async function send(e) {
    e.preventDefault(); setState({ busy: true });
    try {
      await api.sendLead({ kind: 'teams', name: f.name || undefined, email: f.email, company: f.company || undefined,
        role: 'Team walkthrough request', team_size: f.team ? Math.max(1, Math.round(Number(f.team))) : undefined, updates_ok: true });
      setState({ ok: true });
    } catch (err) { setState({ msg: (err.issues && Object.values(err.issues).flat()[0]) || err.message }); }
  }
  if (state?.ok) return <div className="lp-thanks">Thanks! Troy will be in touch soon to set up a walkthrough.</div>;
  return (
    <form className="lp-lead lp-wait" onSubmit={send}>
      <input placeholder="Your name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete="name" />
      <input placeholder="Work email" type="email" required value={f.email} onChange={e => setF({ ...f, email: e.target.value })} autoComplete="email" />
      <input placeholder="Company" value={f.company} onChange={e => setF({ ...f, company: e.target.value })} autoComplete="organization" />
      <input placeholder="People on the road" type="number" inputMode="numeric" min="1" value={f.team} onChange={e => setF({ ...f, team: e.target.value })} />
      <button className="lp-btn" disabled={state?.busy}>{state?.busy ? 'Sending\u2026' : 'Request a walkthrough'}</button>
      {state?.msg && <div className="lp-err">{state.msg}</div>}
    </form>
  );
}

/* gomichi.app/us and gomichi.app/ca (for ads and posts) fix the currency. */
export default function Landing({ currency }) {
  const [cur, setCurState] = useState(() => { if (currency) saveCurrency(currency); return currency || guessCurrency(); });
  const setCur = (c) => { setCurState(c); saveCurrency(c); };
  const solo = priceLabel(PRICES.solo, cur), team = priceLabel(PRICES.team, cur);
  /* Free-beta wording while the beta is open; prices once it fills up. */
  const [beta, setBeta] = useState(true);
  useEffect(() => { pixelPageView(); }, []);
  useEffect(() => { api.betaStatus().then((r) => setBeta(!!r.open)).catch(() => {}); }, []);
  /* Christmas Special: shown through December 31 (Toronto) while spots remain. */
  const xmas = beta && Date.now() < Date.parse('2027-01-01T00:00:00-05:00');
  /* Phones: keep the sign-up button in reach once the top one has scrolled away. */
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 520);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <div className="lp">
      <header className="lp-top">
        <img src="/brand/gomichi-logo-reverse.svg" alt="GoMichi" className="lp-logo" />
        <Link to="/login" className="lp-signin">Sign in</Link>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-txt">
          {xmas && <div className="lp-offer">20 free tester spots &middot; Sign up by December 31</div>}
          <h1>The app that plans your day on the road, so you can sell more.</h1>
          <p>Routes, follow-ups, receipts and mileage, all on your phone. Built by someone who spent most of his career in sales, for everyone who makes a living driving from one customer to the next.</p>
          {xmas && <p className="lp-now"><b>Start using it today.</b> Your 30 free days don&rsquo;t begin until January 4.</p>}
          <div className="lp-ctas">
            <Link to="/signup" className="lp-btn lp-btn-big">{xmas ? 'Claim your free 30 days' : beta ? 'Try it free: beta testers wanted' : `Start now: ${solo} a month`}</Link>
            <a href="#savings" className="lp-btn lp-btn-ghost">How many hours will I save?</a>
          </div>
          <p className="lp-small">{xmas ? 'No credit card needed.' : beta ? 'Free during the beta. No credit card needed.' : 'Cancel any time.'} Works on any phone, no app store needed.</p>
        </div>
        <img className="lp-hero-shot" src="/landing/today.jpg" alt="The GoMichi Today page on a phone" />
      </section>

      {xmas && (
        <section className="lp-xmas">
          <h2>Christmas Special: 20 spots</h2>
          <p><b>Sign up by December 31.</b> Your 30 free days start Monday, January 4, and you can use GoMichi as soon as you join.</p>
          <p><b>Then 3 more months free</b> when you send me your feedback and subscribe.</p>
          <Link to="/signup" className="lp-btn lp-btn-big">Claim your spot</Link>
          <p className="lp-small">No card needed to start, and no commitment after your free 30 days. The extra 3 months need your feedback, including a comment I may quote with your name. After that, {solo} a month, {taxNote(cur)}; cancel any time.</p>
        </section>
      )}

      <section className="lp-band">
        <h2>We didn&rsquo;t get into sales to do paperwork.</h2>
        <p>Building routes. Chasing receipts. Adding up kilometres. Trying to remember who you promised to call back. Every hour spent on that is an hour not spent with a customer. GoMichi takes care of it, so you can make more calls, more visits and more follow-ups than ever before.</p>
      </section>

      <section className="lp-features">
        {FEATURES.map((f, i) => (
          <article key={f.id} className={'lp-feat' + (i % 2 ? ' flip' : '')}>
            <div className="lp-feat-txt">
              <h2>{f.title}</h2>
              <p className="lp-problem"><b>The problem:</b> {f.problem}</p>
              <ul>{f.points.map(p => <li key={p}>{p}</li>)}</ul>
              <p className="lp-result">{f.result}</p>
            </div>
            <img src={f.shot} alt={f.alt} loading="lazy" />
          </article>
        ))}
      </section>

      <section className="lp-who">
        <h2>Everyone on the team wins</h2>
        <div className="lp-cards">
          {audiences(cur).map(c => (
            <div key={c.title} className="lp-card">
              <h3>{c.title}</h3>
              <div className="lp-card-lead">{c.lead}</div>
              <p>{c.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-calc-wrap" id="savings">
        <h2>How many hours will GoMichi save you?</h2>
        <p>Answer 7 quick questions. Your results update as you type.</p>
        <Calculator />
      </section>

      <section className="lp-self">
        <h2>Your company won&rsquo;t pay for it? Get it for yourself.</h2>
        <p>GoMichi Solo is {solo} a month, less than a tank of gas. If it helps you close one more deal a month, it&rsquo;s paid for itself, and the extra commission is yours. Your customers, contacts and notes stay private to you.</p>
        <Link to="/signup" className="lp-btn lp-btn-big">{beta ? 'Try it free during the beta' : 'Start now'}</Link>
      </section>

      <section className="lp-plans" id="plans">
        <h2>Two simple plans</h2>
        <div className="lp-cur" role="radiogroup" aria-label="Currency">
          {[['cad', 'Canadian dollars'], ['usd', 'US dollars']].map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={cur === k} className={'lp-cur-b' + (cur === k ? ' on' : '')} onClick={() => setCur(k)}>{l}</button>
          ))}
        </div>
        <div className="lp-plan-row">
          <div className="lp-plan">
            <h3>Solo</h3>
            <div className="lp-plan-price">{solo}<span> a month</span></div>
            <div className="lp-plan-tax">{taxNote(cur)}</div>
            <ul>
              <li>Route planning with Google Maps</li>
              <li>Follow-up reminders and AI-written emails</li>
              <li>Receipts read for you, and expense reports</li>
              <li>Mileage log from your odometer</li>
              <li>Your private customers and contacts</li>
            </ul>
            <Link to="/signup" className="lp-btn lp-btn-big">{beta ? 'Try Solo free during the beta' : 'Start Solo'}</Link>
          </div>
          <div className="lp-plan lp-plan-team">
            <div className="lp-plan-tag">For businesses</div>
            <h3>Team</h3>
            <div className="lp-plan-price">{team}<span> per person a month</span></div>
            <div className="lp-plan-tax">{taxNote(cur)} &middot; 3 people minimum</div>
            <ul>
              <li>Everything in Solo, for every rep</li>
              <li>Manager and owner dashboard: visits, calls, emails, follow-ups, routes and km</li>
              <li>See anyone&rsquo;s activity and notes, and coach where it&rsquo;s needed</li>
              <li>Approve expenses and mileage in GoMichi</li>
              <li>Customers stay with the company when a rep leaves</li>
              <li>One bill for the whole team</li>
            </ul>
            <Link to="/signup?next=team" className="lp-btn lp-btn-big">{beta ? 'Ask for a team test' : 'Start a team'}</Link>
          </div>
        </div>
        <div className="lp-teams">
          <h3>Want a walkthrough for your team first?</h3>
          <p>Leave your details, and Troy will get in touch to show your managers how it works.</p>
          <TeamsWaitlist />
        </div>
      </section>

      <section className="lp-help">
        <h2>See it in action</h2>
        <video controls preload="none" poster="/landing/video-poster.jpg" src="/GoMichi-how-to.mp4" />
        <p>Prefer to read? <a href="/GoMichi-written-instructions.pdf" target="_blank" rel="noreferrer">Download the written instructions (PDF)</a>.</p>
      </section>

      <section className="lp-faq">
        <h2>Questions</h2>
        {faq(cur).map(([q, a]) => (
          <details key={q}><summary>{q}</summary><p>{a}</p></details>
        ))}
      </section>

      <section className="lp-final">
        <h2>Plan. Visit. Grow.</h2>
        <p>{beta ? <>GoMichi is free during the beta, no credit card needed. After that, Solo is {solo} a month and Team is {team} per person.</>
          : <>Start using GoMichi today: Solo is {solo} a month, Team is {team} per person.</>}</p>
        <Link to="/signup" className="lp-btn lp-btn-big">{beta ? 'Try it free' : 'Start now'}</Link>
        <p className="lp-small"><Link to="/login">Already have an account? Sign in</Link></p>
      </section>

      {scrolled && (
        <div className="lp-sticky">
          <Link to="/signup" className="lp-btn lp-btn-big">{xmas ? 'Claim your free 30 days' : beta ? 'Try it free' : 'Start now'}</Link>
        </div>
      )}

      <footer className="lp-foot">
        <a href="/legal/terms">Terms</a> · <a href="/legal/privacy">Privacy</a> · accounts@colmercorp.com
        {new URLSearchParams(window.location.search).get('ads') === 'off'
          ? <div role="status"><b>Ad measurement is now off on this browser.</b></div>
          : <div>We use the Meta Pixel to measure our ads. <a href="/?ads=off">Turn it off</a></div>}
        <div>GoMichi is a business name of Colmer Corporation Inc. (Ontario).</div>
      </footer>
    </div>
  );
}
