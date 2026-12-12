/* Listening and talking, using the phone's own speech engines (no cost, no
   extra service). Listening uses the browser's speech recognition, which on an
   iPhone needs "Siri & Dictation" switched on. Talking uses the built-in voices. */

const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

export const canListen = () => !!Recognition;
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

let current = null; // the recognition session in progress, so a second tap stops it

/* Listen once. Resolves with what was said (lower-case, trimmed), or '' if
   nothing was heard. Rejects with a plain-English message on a real problem. */
export function listen({ onInterim } = {}) {
  if (!Recognition) return Promise.reject(new Error('Voice isn’t available here. On an iPhone, turn on Settings → Siri → Siri & Dictation, then open GoMichi in Safari or from your Home Screen.'));
  stopListening();
  speechSynthesis?.cancel?.(); // never talk over the driver
  return new Promise((resolve, reject) => {
    const r = new Recognition();
    current = r;
    r.lang = navigator.language || 'en-CA';
    r.interimResults = !!onInterim;
    r.maxAlternatives = 1;
    r.continuous = false;
    let heard = '';
    r.onresult = (e) => {
      const text = Array.from(e.results).map((x) => x[0].transcript).join(' ');
      heard = text;
      onInterim?.(text);
    };
    r.onerror = (e) => {
      current = null;
      if (e.error === 'no-speech' || e.error === 'aborted') return resolve('');
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        return reject(new Error('GoMichi needs the microphone. Allow it when your phone asks, or turn it on in Settings.'));
      }
      reject(new Error('Sorry, I couldn’t hear that. Try again.'));
    };
    r.onend = () => { current = null; resolve(heard.trim().toLowerCase()); };
    try { r.start(); } catch (err) { current = null; reject(err); }
  });
}

export function stopListening() {
  if (current) { try { current.stop(); } catch { /* already stopped */ } current = null; }
}

/* A clear Canadian or US English voice if the phone has one. */
function pickVoice() {
  const voices = speechSynthesis.getVoices() || [];
  return voices.find((v) => v.lang === 'en-CA') || voices.find((v) => v.lang === 'en-US' && /samantha|google|natural/i.test(v.name))
    || voices.find((v) => v.lang?.startsWith('en')) || null;
}

/* Say something. Resolves when finished (or straight away if speech is off). */
export function speak(text) {
  if (!canSpeak() || !text) return Promise.resolve();
  return new Promise((resolve) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = 1.0;
    u.onend = resolve; u.onerror = resolve;
    speechSynthesis.speak(u);
  });
}

export const stopSpeaking = () => { if (canSpeak()) speechSynthesis.cancel(); };
