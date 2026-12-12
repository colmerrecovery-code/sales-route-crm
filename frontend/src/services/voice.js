import * as cloud from './cloudVoice.js';
/* Listening and talking, using the phone's own speech engines (no cost, no
   extra service). Listening uses the browser's speech recognition, which on an
   iPhone needs "Siri & Dictation" switched on. Talking uses the built-in voices. */

const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

const deviceCanListen = () => !!Recognition;
const deviceCanSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
export const canListen = () => cloud.ready() || deviceCanListen();
export const canSpeak = () => cloud.ready() || deviceCanSpeak();

let current = null;   // the recognition session in progress, so a second tap stops it
let micFree = Promise.resolve(); // settles once the iPhone has really let go of the microphone
let micBusy = false;             // true until it has

/* The iPhone kept the microphone open after GoMichi had finished listening (the
   orange dot stayed on). While it is open the phone mutes spoken answers and
   refuses to start listening again, so the first try worked, the answer was
   silent, and the second try heard nothing (Troy's iPhone 15, Dec 12 2026).
   So every session is ended with abort(), which releases the microphone, and
   nothing speaks or listens again until the phone reports it has ended. */
function release(r) {
  micBusy = true;
  return new Promise((done) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; micBusy = false; done(); } };
    r.addEventListener?.('end', finish);
    try { r.abort(); } catch { finish(); }
    setTimeout(finish, 800); // never wait forever
  });
}

/* Listen once. Resolves with what was said (lower-case, trimmed), or '' if
   nothing was heard. Rejects with a plain-English message on a real problem. */
function deviceListen({ onInterim } = {}) {
  if (!Recognition) return Promise.reject(new Error('Voice isn’t available here. On an iPhone, turn on Settings → Siri → Siri & Dictation, then open GoMichi in Safari or from your Home Screen.'));
  speechSynthesis?.cancel?.(); // never talk over the driver
  primeSpeech(); // must happen inside the Talk tap, see below
  if (current) { const old = current; current = null; micFree = release(old); }
  /* Start straight away when the microphone is free: the iPhone only shows
     its permission question if listening starts inside the tap itself. */
  const begin = () => new Promise((resolve, reject) => {
    const r = new Recognition();
    current = r;
    r.lang = navigator.language || 'en-CA';
    r.interimResults = true; // iPhones often never mark a result final, so keep the latest words
    r.maxAlternatives = 1;
    r.continuous = false;
    let heard = '';
    let done = false;
    let quiet = null;
    const finish = (fn, v) => {
      if (done) return;
      done = true; clearTimeout(quiet);
      if (current === r) current = null;
      micFree = release(r);              // let go of the microphone properly
      micFree.then(() => fn(v));         // and only then answer
    };
    r.onresult = (e) => {
      /* One utterance. iPhones repeat earlier words as extra results, so joining
         every result gave "read my follow-ups read my follow-ups" and no command
         matched. The latest result is the whole phrase so far. */
      const last = e.results[e.results.length - 1];
      heard = (last && last[0] && last[0].transcript) || heard;
      onInterim?.(heard);
      // iPhones keep listening long after you stop talking: 1.2 s of quiet ends it.
      clearTimeout(quiet);
      quiet = setTimeout(() => finish(resolve, heard.trim().toLowerCase()), 1200);
    };
    r.onerror = (e) => {
      /* An iPhone often reports "no-speech" or "aborted" AFTER it has shown the
         words. Keep them. */
      if (e.error === 'no-speech' || e.error === 'aborted') return finish(resolve, heard.trim().toLowerCase());
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        return finish(reject, new Error('GoMichi needs the microphone. Close GoMichi, reopen it, and tap Allow when your phone asks.'));
      }
      if (heard.trim()) return finish(resolve, heard.trim().toLowerCase());
      finish(reject, new Error('Sorry, I couldn’t hear that. Try again.'));
    };
    r.onend = () => finish(resolve, heard.trim().toLowerCase());
    try { r.start(); } catch (err) { finish(reject, err); }
  });
  return micBusy ? micFree.then(begin) : begin();
}

function deviceStopListening() {
  if (current) { const r = current; current = null; micFree = release(r); }
}

/* The most natural English voice the phone offers. The first pick was any
   en-CA voice, which on an iPhone is an old, robotic one (Troy, Dec 12 2026).
   iPhones also carry "Enhanced" and "Premium" voices once downloaded in
   Settings > Accessibility > Spoken Content > Voices; those sound far better,
   so they win whenever they're there. */
const GOOD = /premium|enhanced|natural|neural/i;
// Troy wants a female voice (Dec 12 2026): female names win, male names lose.
const NICE_NAMES = /^(ava|zoe|joelle|noelle|samantha|allison|susan|nicky|karen|moira|tessa|serena|kate|google us english)\b/i;
const MALE = /^(evan|nathan|tom|aaron|alex|daniel|arthur|oliver|fred|rishi|gordon|lee|reed|eddy|rocko|ralph|albert|junior|grandpa)\b/i;
const NOVELTY = /bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|fred|junior|ralph|kathy|grandma|grandpa|eddy|flo|reed|rocko|sandy|shelley/i;
let voicesCache = [];
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  voicesCache = speechSynthesis.getVoices() || [];
  speechSynthesis.addEventListener?.('voiceschanged', () => { voicesCache = speechSynthesis.getVoices() || []; });
}
function pickVoice() {
  const all = (voicesCache.length ? voicesCache : speechSynthesis.getVoices() || [])
    .filter((v) => v.lang?.toLowerCase().startsWith('en') && !NOVELTY.test(v.name));
  const score = (v) => (GOOD.test(v.name) ? 100 : 0) + (NICE_NAMES.test(v.name) ? 20 : 0) - (MALE.test(v.name) ? 60 : 0)
    + (/en[-_](us|ca)/i.test(v.lang) ? 10 : 0) + (v.localService ? 1 : 0);
  return all.sort((a, b) => score(b) - score(a))[0] || null;
}

/* An iPhone only lets a web page speak if speaking first starts inside a tap.
   GoMichi's answers come after listening and a trip to the server, long after
   the tap, so the phone silently refused and the answer only appeared on screen
   (Troy's iPhone 15, Dec 12 2026). A silent word during the Talk tap unlocks
   speech for the rest of the session. */
let primed = false;
export function primeSpeech() {
  if (primed || !deviceCanSpeak()) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
    primed = true;
  } catch { /* try again on the next tap */ }
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/* Say something. Resolves when finished (or straight away if speech is off). */
async function deviceSpeak(text) {
  if (!deviceCanSpeak() || !text) return;
  /* Straight after listening the iPhone is still switching the microphone off;
     speech started in that moment can come out silent. */
  await micFree;   // the phone mutes speech while the microphone is open
  await pause(300);
  return new Promise((resolve) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = 1.0; u.pitch = 1.0; u.volume = 1;
    // iPhones sometimes never report the end; don't leave the screen waiting.
    const guard = setTimeout(resolve, 2000 + text.length * 90);
    u.onend = () => { clearTimeout(guard); resolve(); };
    u.onerror = () => { clearTimeout(guard); resolve(); };
    speechSynthesis.speak(u);
  });
}

const deviceStopSpeaking = () => { if (deviceCanSpeak()) speechSynthesis.cancel(); };

/* ---------- What Driving Mode calls ----------
   Azure's voice when the server has it set up (see cloudVoice.js), the phone's
   own speech otherwise, and the phone's again for a minute after the signal
   drops. */

/** Call when Driving Mode opens, so the first tap knows which voice to use. */
export const prepareVoice = () => cloud.prepare();

export function listen(opts = {}) {
  if (cloud.ready()) {
    if (deviceCanSpeak()) speechSynthesis.cancel();
    cloud.unlock();          // inside the tap: the only moment an iPhone allows sound
    return cloud.listen({ onState: (s) => s === 'thinking' && opts.onInterim?.('…') }).then((t) => {
      if (t) opts.onInterim?.(t);
      return t;
    });
  }
  return deviceListen(opts);
}

export async function speak(text) {
  if (!text) return;
  if (cloud.ready()) {
    try { return await cloud.speak(text); } catch { /* fall back to the phone's voice */ }
  }
  return deviceSpeak(text);
}

export function stopListening() { cloud.stopListening(); deviceStopListening(); }
export function stopSpeaking() { cloud.stopSpeaking(); deviceStopSpeaking(); }
