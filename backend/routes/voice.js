import express, { Router } from 'express';
import { driveAnswer, aiReady, AiError } from '../services/ai.js';

/* Driving Mode's voice, done by Microsoft Azure instead of the phone.

   Apple gives web apps a poor, unreliable version of its speech: a robotic
   voice, a microphone that switched itself off, a permission question on every
   tap (Troy's iPhone 15, Dec 12 2026). So the phone now only records, and Azure
   does both halves:
     POST /api/voice/listen  a short WAV recording in, the words out
     POST /api/voice/speak   text in, a natural female voice (MP3) out

   Settings, all in Render's Environment tab (never in this public repo):
     AZURE_SPEECH_KEY     the Speech resource's key
     AZURE_SPEECH_REGION  its region, e.g. canadacentral
     AZURE_SPEECH_VOICE   optional; default en-US-AvaMultilingualNeural
     VOICE_DAILY_LIMIT    optional; requests per rep per day, default 400
   Without a key, /status says so and the phone falls back to its own voice. */

const r = Router();
// Trimmed: a key pasted into Render with a trailing space or line break is rejected by Azure (401).
const KEY = () => (process.env.AZURE_SPEECH_KEY || '').replace(/\s+/g, '');
const REGION = () => (process.env.AZURE_SPEECH_REGION || 'canadacentral').trim().toLowerCase();
const VOICE = () => process.env.AZURE_SPEECH_VOICE || 'en-US-AvaMultilingualNeural';
const LIMIT = () => Number(process.env.VOICE_DAILY_LIMIT || 400);

/* A per-rep daily cap, so one stuck phone can't run up a bill. Kept in memory:
   a restart resets it, which is fine for a safety net. */
const used = new Map();
function allowed(userId) {
  const day = new Date().toISOString().slice(0, 10);
  const k = `${userId}|${day}`;
  const n = (used.get(k) || 0) + 1;
  if (used.size > 5000) used.clear();
  used.set(k, n);
  return n <= LIMIT();
}

const xml = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

r.get('/status', (_req, res) => res.json({ cloud: !!KEY() }));

r.post('/speak', express.json({ limit: '16kb' }), async (req, res, next) => {
  try {
    if (!KEY()) return res.status(503).json({ error: 'Cloud voice is not set up.' });
    if (!allowed(req.user.id)) return res.status(429).json({ error: 'Daily voice limit reached.' });
    const text = String(req.body?.text || '').replace(/\s+/g, ' ').trim().slice(0, 800);
    if (!text) return res.status(400).json({ error: 'Nothing to say.' });
    const ssml = `<speak version="1.0" xml:lang="en-US" xmlns="http://www.w3.org/2001/10/synthesis"><voice name="${xml(VOICE())}">${xml(text)}</voice></speak>`;
    const az = await fetch(`https://${REGION()}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': KEY(),
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'GoMichi',
      },
      body: ssml,
    });
    if (!az.ok) {
      console.error('Azure speak failed', az.status, `region=${REGION()} keyLength=${KEY().length}`, (await az.text()).slice(0, 300));
      return res.status(502).json({ error: 'Voice service unavailable.' });
    }
    const audio = Buffer.from(await az.arrayBuffer());
    res.set('Content-Type', 'audio/mpeg').set('Cache-Control', 'no-store').send(audio);
  } catch (e) { next(e); }
});

r.post('/listen', express.raw({ type: () => true, limit: '3mb' }), async (req, res, next) => {
  try {
    if (!KEY()) return res.status(503).json({ error: 'Cloud voice is not set up.' });
    if (!allowed(req.user.id)) return res.status(429).json({ error: 'Daily voice limit reached.' });
    if (!req.body?.length) return res.json({ text: '' });
    const url = `https://${REGION()}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-CA&format=simple&profanity=raw`;
    const az = await fetch(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': KEY(),
        'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
        Accept: 'application/json',
      },
      body: req.body,
    });
    if (!az.ok) {
      console.error('Azure listen failed', az.status, `region=${REGION()} keyLength=${KEY().length}`, (await az.text()).slice(0, 300));
      return res.status(502).json({ error: 'Voice service unavailable.' });
    }
    const out = await az.json();
    res.json({ text: out.RecognitionStatus === 'Success' ? (out.DisplayText || '') : '' });
  } catch (e) { next(e); }
});

/* Anything Driving Mode's built-in commands don't cover: the rep's words go
   to Claude with today's route and follow-ups, and a spoken answer comes back. */
r.post('/ask', express.json({ limit: '32kb' }), async (req, res, next) => {
  try {
    if (!aiReady()) return res.status(503).json({ error: 'The assistant is not switched on.' });
    if (!allowed(req.user.id)) return res.status(429).json({ error: 'Daily voice limit reached.' });
    const question = String(req.body?.text || '').trim().slice(0, 500);
    const today = String(req.body?.today || '').slice(0, 6000);
    if (!question) return res.json({ reply: '' });
    const reply = await driveAnswer({ rep: req.user.name, question, today });
    res.json({ reply });
  } catch (e) {
    if (e instanceof AiError) return res.status(e.status || 503).json({ error: e.message });
    next(e);
  }
});

export default r;
