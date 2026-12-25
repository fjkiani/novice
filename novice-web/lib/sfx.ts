/**
 * sfx.ts — ZERO-ASSET procedural game audio (pure Web Audio API).
 * Every sound is synthesized from oscillators + a noise buffer at play time:
 * zero external audio files, zero licensing risk. Mute is module state
 * (per-session; NOT persisted anywhere).
 */

let ctx: AudioContext | null = null;
let muted = false;
let noiseBuf: AudioBuffer | null = null;

export function setMuted(m: boolean): void {
  muted = m;
}
export function isMuted(): boolean {
  return muted;
}

function ac(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  const buf = c.createBuffer(1, c.sampleRate * 0.4, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

/** short filtered noise burst + click: wooden piece clack */
export function playMoveClack(): void {
  if (muted) return;
  const c = ac(), t = c.currentTime;
  const src = c.createBufferSource(); src.buffer = noise(c);
  const f = c.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1800; f.Q.value = 1.2;
  const g = c.createGain();
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t); src.stop(t + 0.1);
}

/** bright noise smash + low thud: capture shatter */
export function playCapture(): void {
  if (muted) return;
  const c = ac(), t = c.currentTime;
  const src = c.createBufferSource(); src.buffer = noise(c);
  const f = c.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 900;
  const g = c.createGain();
  g.gain.setValueAtTime(0.7, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t); src.stop(t + 0.3);
  const o = c.createOscillator(); o.type = "sine";
  o.frequency.setValueAtTime(160, t);
  o.frequency.exponentialRampToValueAtTime(55, t + 0.22);
  const og = c.createGain();
  og.gain.setValueAtTime(0.4, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  o.connect(og).connect(c.destination);
  o.start(t); o.stop(t + 0.26);
}

/** low square buzz: blunder alarm */
export function playBlunderBuzz(): void {
  if (muted) return;
  const c = ac(), t = c.currentTime;
  const o = c.createOscillator(); o.type = "square"; o.frequency.value = 110;
  const g = c.createGain();
  g.gain.setValueAtTime(0.18, t);
  g.gain.setValueAtTime(0.0, t + 0.06);
  g.gain.setValueAtTime(0.18, t + 0.12);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
  o.connect(g).connect(c.destination);
  o.start(t); o.stop(t + 0.32);
}

/** two-note coin chime (Mario-coin-shaped but synthesized) */
export function playCoinChime(): void {
  if (muted) return;
  const c = ac(), t = c.currentTime;
  for (const [freq, at] of [[988, 0], [1319, 0.08]] as const) {
    const o = c.createOscillator(); o.type = "square"; o.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(0.12, t + at);
    g.gain.exponentialRampToValueAtTime(0.001, t + at + 0.22);
    o.connect(g).connect(c.destination);
    o.start(t + at); o.stop(t + at + 0.24);
  }
}

/** rising major chord arpeggio: MISSION PASSED fanfare */
export function playMissionPassed(): void {
  if (muted) return;
  const c = ac(), t = c.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
  notes.forEach((freq, i) => {
    const o = c.createOscillator(); o.type = "triangle"; o.frequency.value = freq;
    const g = c.createGain();
    const at = t + i * 0.12;
    g.gain.setValueAtTime(0.16, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + (i === notes.length - 1 ? 0.9 : 0.4));
    o.connect(g).connect(c.destination);
    o.start(at); o.stop(at + 1);
  });
}
