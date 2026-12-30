import { API_BASE, auth } from './api.js';

/* Driving Mode's voice through GoMichi's server and Microsoft Azure.

   The phone only records and plays sound. Apple's own speech for web apps was
   robotic and kept dropping the microphone (Troy's iPhone 15, Dec 12 2026), so:
     1. record with the microphone, ending after a pause in speech,
     2. let go of the microphone (the orange dot goes off),
     3. send the recording to /api/voice/listen and get the words back,
     4. answers come from /api/voice/speak as a natural female voice.
   Everything plays through one AudioContext that is unlocked inside the Talk
   tap, which is the only moment an iPhone allows sound to start. */

let status = null;        // null = not asked yet, true/false = cloud voice on/off
let downUntil = 0;        // after a network failure, use the phone's voice for a minute
let ctx = null;
let rec = null;           // the recording in progress
let playing = null;       // the answer being played

const authHeader = () => ({ Authorization: `Bearer ${auth.token()}` });

/** Ask the server once whether Azure is set up. */
export async function prepare() {
  if (status !== null) return status;
  try {
    const r = await fetch(`${API_BASE}/voice/status`, { headers: authHeader() });
    status = r.ok ? !!(await r.json()).cloud : false;
  } catch { status = false; }
  return status;
}

/** Use the cloud voice right now? (Synchronous, for use inside a tap.) */
export const ready = () => status === true && Date.now() > downUntil
  && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

const markDown = () => { downUntil = Date.now() + 60_000; };

function session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older iPhone */ } }

/** Must be called inside the tap. */
export function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  try {
    const b = ctx.createBuffer(1, 1, 22050);
    const s = ctx.createBufferSource();
    s.buffer = b; s.connect(ctx.destination); s.start(0);
  } catch { /* nothing to unlock */ }
  return ctx;
}

/* ---------- listening ---------- */

function toWav16k(chunks, rate) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  const ratio = rate / 16000;
  const len = Math.floor(total / ratio);
  const pcm = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const a = Math.floor(i * ratio), b = Math.min(total, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = a; j < b; j++) sum += all[j];
    const v = Math.max(-1, Math.min(1, b > a ? sum / (b - a) : all[a] || 0));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const d = new DataView(buf);
  const str = (p, s) => { for (let i = 0; i < s.length; i++) d.setUint8(p + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); d.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, 16000, true); d.setUint32(28, 32000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  str(36, 'data'); d.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return new Blob([buf], { type: 'audio/wav' });
}

/** Record until a pause, then return the words (lower-case), or '' for silence. */
export async function listen({ onState, path = '/voice/listen', keepCase = false, maxMs = 12000, button = 'Talk' } = {}) {
  stopSpeaking();
  const ac = ctx || unlock();
  if (!ac) throw Object.assign(new Error('Sound isn’t available here.'), { fallback: true });
  session('play-and-record');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) {
    session('playback');
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
      throw new Error(`GoMichi needs the microphone. Tap ${button} again and choose Allow.`);
    }
    throw Object.assign(new Error('The microphone isn’t available.'), { fallback: true });
  }
  if (ac.state === 'suspended') await ac.resume().catch(() => {});

  const words = await new Promise((resolve) => {
    const src = ac.createMediaStreamSource(stream);
    const proc = ac.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    const started = Date.now();
    let floor = 0, floorN = 0, spoke = false, lastVoice = 0, ended = false;

    const finish = (keep) => {
      if (ended) return; ended = true;
      try { proc.disconnect(); src.disconnect(); } catch { /* gone */ }
      stream.getTracks().forEach((t) => t.stop());   // lets go of the microphone
      session('playback');
      rec = null;
      resolve(keep && spoke ? toWav16k(chunks, ac.sampleRate) : null);
    };
    rec = { stop: () => finish(true), cancel: () => finish(false) };

    proc.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(input));
      let sq = 0;
      for (let i = 0; i < input.length; i++) sq += input[i] * input[i];
      const rms = Math.sqrt(sq / input.length);
      const now = Date.now();
      // The first ~0.3 s sets the background level (engine, fan, road).
      if (now - started < 300) { floor = (floor * floorN + rms) / (floorN + 1); floorN++; return; }
      const loud = rms > Math.max(0.012, floor * 2.5);
      if (loud) { spoke = true; lastVoice = now; }
      if (spoke && now - lastVoice > 1200) return finish(true);     // a pause: done
      if (!spoke && now - started > 7000) return finish(false);     // nothing said
      if (now - started > maxMs) return finish(true);                // long enough
    };
    src.connect(proc);
    proc.connect(ac.destination);   // a script processor only runs when connected; it outputs silence
  });

  if (!words) return '';
  onState?.('thinking');
  try {
    const r = await fetch(`${API_BASE}${path}`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'audio/wav' }, body: words });
    if (!r.ok) throw new Error(String(r.status));
    const { text } = await r.json();
    const said = String(text || '').trim();
    return keepCase ? said : said.replace(/[.!?]+$/, '').trim().toLowerCase();
  } catch {
    markDown();
    throw new Error(`No signal for the voice service. Tap ${button} to try again.`);
  }
}

export function stopListening() { if (rec) rec.cancel(); }
/** Stop now and use what was said so far. */
export function finishListening() { if (rec) rec.stop(); }

/* ---------- talking ---------- */

function decode(ac, data) {
  return new Promise((ok, bad) => {
    const p = ac.decodeAudioData(data, ok, bad);   // older Safari wants callbacks
    if (p && p.then) p.then(ok, bad);
  });
}

/** Say something in the Azure voice. Rejects so the caller can fall back. */
export async function speak(text) {
  const ac = ctx || unlock();
  if (!ac) throw new Error('no audio');
  const r = await fetch(`${API_BASE}/voice/speak`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
  if (!r.ok) { if (r.status >= 500 || r.status === 0) markDown(); throw new Error(String(r.status)); }
  const audio = await decode(ac, await r.arrayBuffer());
  stopSpeaking();
  session('playback');
  if (ac.state === 'suspended') await ac.resume().catch(() => {});
  return new Promise((resolve) => {
    const s = ac.createBufferSource();
    s.buffer = audio;
    s.connect(ac.destination);
    s.onended = () => { if (playing === s) playing = null; resolve(); };
    playing = s;
    s.start(0);
  });
}

export function stopSpeaking() {
  if (playing) { try { playing.stop(); } catch { /* done */ } playing = null; }
}
