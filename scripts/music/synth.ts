// A small, dependency-free synthesizer used to compose the built-in background
// music. Everything here is deterministic, so the same code always produces the
// same track, and every sound "wraps around" the end of the buffer, so each
// track loops without a seam.
//
// Run through scripts/make-music.ts; the compositions live in ./tracks.ts.

export type Stereo = { left: Float32Array; right: Float32Array; sampleRate: number };

export function createBuffer(seconds: number, sampleRate = 44100): Stereo {
  const n = Math.round(seconds * sampleRate);
  return { left: new Float32Array(n), right: new Float32Array(n), sampleRate };
}

// ------------------------------------------------------------------ pitch
const SEMITONE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// "A4" -> 440, "C#3", "Bb2". Equal temperament.
export function hz(note: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(note);
  if (!m) throw new Error(`Bad note name: ${note}`);
  const midi = 12 * (Number(m[3]) + 1) + SEMITONE[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const cents = (c: number) => Math.pow(2, c / 1200);

// A seeded random source (mulberry32), so "random" choices never change.
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ timbres
// Amplitude of each harmonic (index 0 is the fundamental).
export const TIMBRE = {
  pad: [1, 0.32, 0.14, 0.06, 0.03],
  warmPad: [1, 0.2, 0.07],
  bass: [1, 0.45, 0.18, 0.06],
  keys: [1, 0.28, 0.1, 0.05, 0.02],
  bell: [1, 0, 0.22, 0, 0.08, 0, 0.03],
  pluck: [1, 0.5, 0.25, 0.14, 0.08, 0.04],
  marimba: [1, 0, 0, 0.3, 0, 0, 0, 0, 0, 0.08],
  flute: [1, 0.18, 0.05],
  drone: [1, 0.8, 0.62, 0.5, 0.4, 0.31, 0.24, 0.18, 0.13, 0.09, 0.06, 0.04],
} as const;

export type Note = {
  freq: number;
  start: number; // seconds
  duration: number; // seconds held at full level, before the release
  gain: number;
  attack?: number; // seconds
  release?: number; // seconds
  pan?: number; // -1 (left) .. 1 (right)
  partials?: readonly number[];
  // Exponential decay time-constant in seconds, for plucked and struck sounds.
  decay?: number;
  // Two voices tuned this many cents apart and spread left/right, for warmth.
  detune?: number;
  vibrato?: { rate: number; depth: number }; // depth in cents
  tremolo?: { rate: number; depth: number; phase?: number };
};

function voice(buf: Stereo, n: Note, freq: number, pan: number, gain: number): void {
  const sr = buf.sampleRate;
  const N = buf.left.length;
  const attack = Math.max(0.002, n.attack ?? 0.01);
  const release = Math.max(0.005, n.release ?? 0.05);
  const partials = (n.partials ?? TIMBRE.pad).map((a, i) => ((i + 1) * freq < sr * 0.45 ? a : 0));
  const weight = partials.reduce((s, a) => s + Math.abs(a), 0);
  if (weight === 0) return; // the whole note is above what this sample rate can carry
  const norm = 1 / weight;
  const total = Math.round((attack + n.duration + release) * sr);
  const start = Math.round(n.start * sr);
  const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4);
  const gr = gain * Math.sin(((pan + 1) * Math.PI) / 4);
  const step = (2 * Math.PI * freq) / sr;
  let phase = 0;
  for (let i = 0; i < total; i++) {
    const t = i / sr;
    let env: number;
    if (t < attack) env = 0.5 - 0.5 * Math.cos((Math.PI * t) / attack);
    else if (t < attack + n.duration) env = 1;
    else env = 0.5 + 0.5 * Math.cos((Math.PI * (t - attack - n.duration)) / release);
    if (n.decay) env *= Math.exp(-t / n.decay);
    if (n.tremolo) env *= 1 - n.tremolo.depth * (0.5 + 0.5 * Math.sin(2 * Math.PI * n.tremolo.rate * t + (n.tremolo.phase ?? 0)));
    phase += n.vibrato ? step * cents(n.vibrato.depth * Math.sin(2 * Math.PI * n.vibrato.rate * t)) : step;
    let s = 0;
    for (let h = 0; h < partials.length; h++) if (partials[h] !== 0) s += partials[h] * Math.sin((h + 1) * phase);
    s *= env * norm;
    // Wrap past the end back to the start, so the track loops seamlessly.
    const j = (((start + i) % N) + N) % N;
    buf.left[j] += s * gl;
    buf.right[j] += s * gr;
  }
}

export function addNote(buf: Stereo, n: Note): void {
  const pan = n.pan ?? 0;
  if (n.detune) {
    voice(buf, n, n.freq * cents(-n.detune / 2), Math.max(-1, pan - 0.45), n.gain * 0.7);
    voice(buf, n, n.freq * cents(n.detune / 2), Math.min(1, pan + 0.45), n.gain * 0.7);
  } else {
    voice(buf, n, n.freq, pan, n.gain);
  }
}

// A soft, low thump: a sine that drops in pitch and dies away quickly.
export function addKick(buf: Stereo, start: number, gain: number): void {
  const sr = buf.sampleRate;
  const N = buf.left.length;
  const total = Math.round(0.4 * sr);
  const s0 = Math.round(start * sr);
  let phase = 0;
  for (let i = 0; i < total; i++) {
    const t = i / sr;
    phase += (2 * Math.PI * (46 + 58 * Math.exp(-t / 0.035))) / sr;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / 0.11);
    const s = Math.sin(phase) * env * gain;
    const j = (s0 + i) % N;
    buf.left[j] += s * Math.SQRT1_2;
    buf.right[j] += s * Math.SQRT1_2;
  }
}

// A very quiet shaker: a short burst of brightened noise.
export function addShaker(buf: Stereo, start: number, gain: number, random: () => number, pan = 0): void {
  const sr = buf.sampleRate;
  const N = buf.left.length;
  const total = Math.round(0.09 * sr);
  const s0 = Math.round(start * sr);
  const gl = Math.cos(((pan + 1) * Math.PI) / 4);
  const gr = Math.sin(((pan + 1) * Math.PI) / 4);
  let prev = 0;
  for (let i = 0; i < total; i++) {
    const t = i / sr;
    const white = random() * 2 - 1;
    const bright = white - prev; // a first difference removes the low end
    prev = white;
    const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.022);
    const s = bright * env * gain * 0.5;
    const j = (s0 + i) % N;
    buf.left[j] += s * gl;
    buf.right[j] += s * gr;
  }
}

// ------------------------------------------------------------------ effects
// Runs a per-sample effect around the loop twice and keeps the second lap, so
// the effect's tail from the end of the track is already present at its start.
// `process` writes the left and right output samples into `out`.
function circular(buf: Stereo, process: (l: number, r: number, out: Float32Array) => void): void {
  const N = buf.left.length;
  const outL = new Float32Array(N);
  const outR = new Float32Array(N);
  const out = new Float32Array(2);
  for (let i = 0; i < N; i++) process(buf.left[i], buf.right[i], out); // warm-up lap
  for (let i = 0; i < N; i++) {
    process(buf.left[i], buf.right[i], out);
    outL[i] = out[0];
    outR[i] = out[1];
  }
  buf.left.set(outL);
  buf.right.set(outR);
}

// A gentle low-pass (two one-pole stages), to take the edge off.
export function lowpass(buf: Stereo, cutoff: number): void {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / buf.sampleRate);
  let l1 = 0, l2 = 0, r1 = 0, r2 = 0;
  circular(buf, (l, r, out) => {
    l1 += a * (l - l1);
    l2 += a * (l1 - l2);
    r1 += a * (r - r1);
    r2 += a * (r1 - r2);
    out[0] = l2;
    out[1] = r2;
  });
}

// Removes rumble below the cutoff.
export function highpass(buf: Stereo, cutoff: number): void {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / buf.sampleRate);
  let ll = 0, lr = 0;
  circular(buf, (l, r, out) => {
    ll += a * (l - ll);
    lr += a * (r - lr);
    out[0] = l - ll;
    out[1] = r - lr;
  });
}

// A ping-pong echo: repeats bounce from one side to the other and fade.
export function echo(buf: Stereo, opts: { time: number; feedback: number; mix: number }): void {
  const d = Math.max(1, Math.round(opts.time * buf.sampleRate));
  const dl = new Float32Array(d);
  const dr = new Float32Array(d);
  let p = 0;
  circular(buf, (l, r, out) => {
    const echoL = dl[p];
    const echoR = dr[p];
    dl[p] = (l + r) * 0.5 + echoR * opts.feedback;
    dr[p] = echoL * opts.feedback;
    p = (p + 1) % d;
    out[0] = l + echoL * opts.mix;
    out[1] = r + echoR * opts.mix;
  });
}

// A small plate-style reverb (parallel damped combs into two all-pass stages),
// with slightly different delay lengths per side for width.
export function reverb(buf: Stereo, opts: { mix: number; decay?: number; damp?: number }): void {
  const sr = buf.sampleRate;
  const decay = opts.decay ?? 0.84;
  const damp = opts.damp ?? 0.25;
  const scale = sr / 44100;
  const combLen = [1557, 1617, 1491, 1422, 1277, 1356];
  const apLen = [556, 441];
  const make = (offset: number) => ({
    combs: combLen.map((len) => ({ line: new Float32Array(Math.round((len + offset) * scale)), pos: 0, store: 0 })),
    aps: apLen.map((len) => ({ line: new Float32Array(Math.round((len + offset) * scale)), pos: 0 })),
  });
  const L = make(0);
  const R = make(23);
  const run = (side: ReturnType<typeof make>, input: number): number => {
    let out = 0;
    for (const c of side.combs) {
      const y = c.line[c.pos];
      c.store = y * (1 - damp) + c.store * damp;
      c.line[c.pos] = input + c.store * decay;
      c.pos = (c.pos + 1) % c.line.length;
      out += y;
    }
    out /= side.combs.length;
    for (const a of side.aps) {
      const y = a.line[a.pos];
      const x = out;
      a.line[a.pos] = x + y * 0.5;
      a.pos = (a.pos + 1) % a.line.length;
      out = y - x * 0.5;
    }
    return out;
  };
  circular(buf, (l, r, out) => {
    const send = (l + r) * 0.5;
    out[0] = l * (1 - opts.mix * 0.4) + run(L, send) * opts.mix;
    out[1] = r * (1 - opts.mix * 0.4) + run(R, send) * opts.mix;
  });
}

// ------------------------------------------------------------------ levels
export function peak(buf: Stereo): number {
  let p = 0;
  for (let i = 0; i < buf.left.length; i++) p = Math.max(p, Math.abs(buf.left[i]), Math.abs(buf.right[i]));
  return p;
}

export function rms(buf: Stereo): number {
  let s = 0;
  for (let i = 0; i < buf.left.length; i++) s += buf.left[i] * buf.left[i] + buf.right[i] * buf.right[i];
  return Math.sqrt(s / (2 * buf.left.length));
}

// Centres the stereo image: both sides end at the same overall level. (A
// reverb colours sustained notes slightly differently per side.)
export function balance(buf: Stereo): void {
  let l = 0;
  let r = 0;
  for (let i = 0; i < buf.left.length; i++) {
    l += buf.left[i] * buf.left[i];
    r += buf.right[i] * buf.right[i];
  }
  if (l === 0 || r === 0) return;
  const target = Math.sqrt((l + r) / 2);
  const gl = target / Math.sqrt(l);
  const gr = target / Math.sqrt(r);
  for (let i = 0; i < buf.left.length; i++) {
    buf.left[i] *= gl;
    buf.right[i] *= gr;
  }
}

// Adds one layer into another at the given level.
export function mixInto(dest: Stereo, src: Stereo, gain = 1): void {
  for (let i = 0; i < dest.left.length; i++) {
    dest.left[i] += src.left[i] * gain;
    dest.right[i] += src.right[i] * gain;
  }
}

export function scale(buf: Stereo, gain: number): void {
  for (let i = 0; i < buf.left.length; i++) {
    buf.left[i] *= gain;
    buf.right[i] *= gain;
  }
}

// 16-bit stereo WAV bytes.
export function toWav(buf: Stereo): Buffer {
  const n = buf.left.length;
  const out = Buffer.alloc(44 + n * 4);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + n * 4, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(buf.sampleRate, 24);
  out.writeUInt32LE(buf.sampleRate * 4, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(n * 4, 40);
  const clamp = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
  for (let i = 0; i < n; i++) {
    out.writeInt16LE(clamp(buf.left[i]), 44 + i * 4);
    out.writeInt16LE(clamp(buf.right[i]), 46 + i * 4);
  }
  return out;
}
