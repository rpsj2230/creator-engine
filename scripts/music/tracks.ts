// The compositions behind the built-in background music. Each one is a short
// chord cycle written to sit *under* a voice: slow harmony, no busy melody, a
// soft top end, and a loop that returns to its first chord without a seam.
//
// These are original pieces generated from the notes below — nothing is sampled
// or copied — so they carry no licence or attribution requirement.
import {
  addKick,
  addNote,
  addShaker,
  balance,
  createBuffer,
  echo,
  highpass,
  hz,
  lowpass,
  mixInto,
  reverb,
  rng,
  TIMBRE,
  type Stereo,
} from "./synth";

type Chord = { pad: string[]; bass: string };

// A sustained chord that cross-fades into the next one.
function padChord(buf: Stereo, notes: string[], start: number, length: number, gain: number, fade = 2.5, partials: readonly number[] = TIMBRE.pad): void {
  notes.forEach((name, i) => {
    addNote(buf, {
      freq: hz(name),
      start,
      attack: fade,
      duration: length - fade,
      release: fade,
      gain: gain / Math.sqrt(notes.length),
      partials,
      detune: 9,
      pan: notes.length > 1 ? -0.3 + (0.6 * i) / (notes.length - 1) : 0,
      tremolo: { rate: 0.09 + 0.027 * i, depth: 0.16, phase: i * 1.9 },
    });
  });
}

function bassNote(buf: Stereo, name: string, start: number, length: number, gain: number): void {
  addNote(buf, { freq: hz(name), start, attack: 0.35, duration: length - 0.9, release: 1.1, gain, partials: TIMBRE.bass });
}

// The shared finishing chain: remove rumble, soften the top, add space.
function finish(buf: Stereo, tone: number, space: number, decay = 0.84): Stereo {
  highpass(buf, 38);
  lowpass(buf, tone);
  reverb(buf, { mix: space, decay });
  balance(buf);
  return buf;
}

// ------------------------------------------------------------- Calm Focus
// C major, one chord every 8 seconds: soft pads and occasional bell notes.
function calmFocus(sr: number): Stereo {
  const bar = 8;
  const chords: (Chord & { bells: string[] })[] = [
    { pad: ["G3", "B3", "E4"], bass: "C2", bells: ["E5", "G5", "B4", "D5"] },
    { pad: ["G3", "C4", "E4"], bass: "A2", bells: ["E5", "G5", "C5", "A4"] },
    { pad: ["A3", "C4", "E4"], bass: "F2", bells: ["E5", "A4", "C5", "G5"] },
    { pad: ["G3", "B3", "D4"], bass: "G2", bells: ["D5", "B4", "G5", "A4"] },
    { pad: ["G3", "D4", "E4"], bass: "C2", bells: ["D5", "E5", "G5", "C5"] },
    { pad: ["E3", "G3", "C4"], bass: "A2", bells: ["C5", "E5", "A4", "G5"] },
    { pad: ["F3", "A3", "E4"], bass: "F2", bells: ["A4", "C5", "E5", "F5"] },
    { pad: ["G3", "C4", "D4"], bass: "G2", bells: ["D5", "C5", "G5", "A4"] },
  ];
  const seconds = bar * chords.length;
  const body = createBuffer(seconds, sr);
  const bells = createBuffer(seconds, sr);
  const random = rng(11);
  chords.forEach((c, i) => {
    const t = i * bar;
    padChord(body, c.pad, t, bar, 0.5);
    bassNote(body, c.bass, t, bar, 0.2);
    for (let k = 0; k < 4; k++) {
      const note = c.bells[Math.floor(random() * c.bells.length)];
      const rest = random() < 0.35;
      if (rest) continue;
      addNote(bells, { freq: hz(note), start: t + k * 2 + 0.5, attack: 0.006, duration: 0.05, release: 2.6, decay: 1.5, gain: 0.1 + random() * 0.03, partials: TIMBRE.bell, pan: random() * 1.2 - 0.6 });
    }
  });
  echo(bells, { time: 0.5, feedback: 0.36, mix: 0.4 });
  mixInto(body, bells);
  return finish(body, 5200, 0.32);
}

// ----------------------------------------------------------- Warm Evening
// F major at 72 bpm: a slow electric-piano arpeggio over warm pads.
function warmEvening(sr: number): Stereo {
  const beat = 60 / 72;
  const bar = beat * 8;
  const chords: (Chord & { keys: string[] })[] = [
    { pad: ["A3", "C4", "E4"], bass: "F2", keys: ["F3", "C4", "E4", "A4", "C5", "A4", "E4", "C4"] },
    { pad: ["A3", "C4", "F4"], bass: "D3", keys: ["D3", "A3", "C4", "F4", "A4", "F4", "C4", "A3"] },
    { pad: ["A3", "D4", "F4"], bass: "Bb2", keys: ["Bb2", "F3", "A3", "D4", "F4", "D4", "A3", "F3"] },
    { pad: ["G3", "Bb3", "F4"], bass: "C3", keys: ["C3", "G3", "Bb3", "F4", "G4", "F4", "Bb3", "G3"] },
    { pad: ["A3", "C4", "E4"], bass: "A2", keys: ["A2", "F3", "C4", "E4", "A4", "E4", "C4", "F3"] },
    { pad: ["F3", "C4", "E4"], bass: "D3", keys: ["D3", "A3", "C4", "E4", "F4", "E4", "C4", "A3"] },
    { pad: ["F3", "Bb3", "D4"], bass: "G2", keys: ["G2", "D3", "F3", "Bb3", "D4", "Bb3", "F3", "D3"] },
    { pad: ["G3", "Bb3", "F4"], bass: "C3", keys: ["C3", "G3", "Bb3", "D4", "F4", "D4", "Bb3", "G3"] },
  ];
  const seconds = bar * chords.length;
  const body = createBuffer(seconds, sr);
  const keys = createBuffer(seconds, sr);
  const random = rng(23);
  chords.forEach((c, i) => {
    const t = i * bar;
    padChord(body, c.pad, t, bar, 0.36, 2.2, TIMBRE.warmPad);
    bassNote(body, c.bass, t, bar, 0.2);
    c.keys.forEach((note, k) => {
      const accent = k === 0 || k === 4 ? 1 : 0.74;
      addNote(keys, {
        freq: hz(note),
        start: t + k * beat,
        attack: 0.008,
        duration: 0.06,
        release: 2.2,
        decay: 1.15,
        gain: 0.2 * accent * (0.94 + random() * 0.12),
        partials: TIMBRE.keys,
        pan: k % 2 === 0 ? -0.22 : 0.22,
        tremolo: { rate: 4.2, depth: 0.1 },
      });
    });
  });
  echo(keys, { time: beat * 0.75, feedback: 0.24, mix: 0.22 });
  mixInto(body, keys);
  return finish(body, 4600, 0.3);
}

// --------------------------------------------------------- Bright Morning
// D major at 96 bpm: a plucked pattern that thickens over three cycles.
function brightMorning(sr: number): Stereo {
  const beat = 60 / 96;
  const eighth = beat / 2;
  const bar = beat * 8;
  const cycle: (Chord & { arp: string[] })[] = [
    { pad: ["A3", "D4", "F#4"], bass: "D3", arp: ["D4", "A4", "D5", "A4", "F#4", "A4", "D5", "A4", "D4", "A4", "F#5", "A4", "F#4", "A4", "D5", "A4"] },
    { pad: ["A3", "C#4", "E4"], bass: "C#3", arp: ["C#4", "A4", "C#5", "A4", "E4", "A4", "C#5", "A4", "C#4", "A4", "E5", "A4", "E4", "A4", "C#5", "A4"] },
    { pad: ["A3", "D4", "F#4"], bass: "B2", arp: ["B3", "F#4", "B4", "F#4", "D4", "F#4", "A4", "F#4", "B3", "F#4", "D5", "F#4", "D4", "F#4", "B4", "F#4"] },
    { pad: ["A3", "B3", "D4"], bass: "G2", arp: ["G3", "D4", "B4", "D4", "B3", "D4", "A4", "D4", "G3", "D4", "D5", "D4", "B3", "D4", "B4", "D4"] },
  ];
  const seconds = bar * cycle.length * 3;
  const body = createBuffer(seconds, sr);
  const plucks = createBuffer(seconds, sr);
  const random = rng(37);
  for (let rep = 0; rep < 3; rep++) {
    cycle.forEach((c, i) => {
      const t = (rep * cycle.length + i) * bar;
      padChord(body, c.pad, t, bar, 0.4, 1.8);
      bassNote(body, c.bass, t, bar, 0.2);
      c.arp.forEach((note, k) => {
        // First cycle: only the notes on the beat, so the pattern starts sparse.
        if (rep === 0 && k % 2 === 1) return;
        const accent = k % 4 === 0 ? 1 : k % 2 === 0 ? 0.8 : 0.62;
        addNote(plucks, {
          freq: hz(note),
          start: t + k * eighth,
          attack: 0.004,
          duration: 0.03,
          release: 1.1,
          decay: 0.42,
          gain: 0.17 * accent * (0.93 + random() * 0.14),
          partials: TIMBRE.pluck,
          pan: k % 2 === 0 ? -0.3 : 0.3,
        });
      });
      // Final cycle: a quiet high bell on the first and fifth beats.
      if (rep === 2) {
        [0, 4].forEach((b) => {
          const top = c.arp[b === 0 ? 2 : 10];
          addNote(plucks, { freq: hz(top) * 2, start: t + b * beat, attack: 0.005, duration: 0.04, release: 2, decay: 1.1, gain: 0.05, partials: TIMBRE.bell, pan: b === 0 ? 0.4 : -0.4 });
        });
      }
    });
  }
  echo(plucks, { time: eighth * 3, feedback: 0.34, mix: 0.3 });
  mixInto(body, plucks);
  return finish(body, 5600, 0.26);
}

// ------------------------------------------------------------- Deep Think
// A minor, one chord every 8 seconds: darker pads and rare, distant bells.
function deepThink(sr: number): Stereo {
  const bar = 8;
  const chords: (Chord & { bells: string[] })[] = [
    { pad: ["E3", "B3", "C4", "E4"], bass: "A2", bells: ["E5", "B4", "A4"] },
    { pad: ["E3", "A3", "C4", "E4"], bass: "F2", bells: ["C5", "A4", "E5"] },
    { pad: ["E3", "G3", "B3", "E4"], bass: "C3", bells: ["G4", "B4", "E5"] },
    { pad: ["D3", "G3", "B3", "E4"], bass: "E2", bells: ["B4", "G4", "D5"] },
    { pad: ["E3", "B3", "C4", "E4"], bass: "A2", bells: ["A4", "C5", "E5"] },
    { pad: ["A3", "C4", "E4", "G4"], bass: "F2", bells: ["G4", "C5", "A4"] },
    { pad: ["F3", "A3", "C4", "E4"], bass: "D3", bells: ["A4", "F4", "E5"] },
    { pad: ["E3", "A3", "B3", "E4"], bass: "E2", bells: ["B4", "E5", "A4"] },
  ];
  const seconds = bar * chords.length;
  const body = createBuffer(seconds, sr);
  const bells = createBuffer(seconds, sr);
  const random = rng(53);
  chords.forEach((c, i) => {
    const t = i * bar;
    padChord(body, c.pad, t, bar, 0.52, 3, TIMBRE.warmPad);
    bassNote(body, c.bass, t, bar, 0.24);
    [2, 6].forEach((offset) => {
      if (random() < 0.4) return;
      const note = c.bells[Math.floor(random() * c.bells.length)];
      addNote(bells, { freq: hz(note), start: t + offset, attack: 0.01, duration: 0.05, release: 3.4, decay: 2.1, gain: 0.07, partials: TIMBRE.bell, pan: random() * 1.4 - 0.7 });
    });
  });
  echo(bells, { time: 0.75, feedback: 0.42, mix: 0.5 });
  mixInto(body, bells);
  return finish(body, 2600, 0.42, 0.88);
}

// ------------------------------------------------------------- Soft Pulse
// E minor at 100 bpm: a pulsing bass, a soft kick and a marimba figure.
function softPulse(sr: number): Stereo {
  const beat = 60 / 100;
  const eighth = beat / 2;
  const bar = beat * 8;
  // null = a rest; numbers index into the chord's marimba notes.
  const figure = [0, null, 2, 1, null, 3, null, 2, 0, null, 2, 3, null, 1, 2, null];
  const cycle: (Chord & { tones: string[] })[] = [
    { pad: ["G3", "B3", "D4"], bass: "E2", tones: ["E4", "G4", "B4", "D5"] },
    { pad: ["G3", "B3", "E4"], bass: "C3", tones: ["E4", "G4", "B4", "C5"] },
    { pad: ["G3", "B3", "D4"], bass: "G2", tones: ["D4", "G4", "B4", "D5"] },
    { pad: ["F#3", "A3", "D4"], bass: "D3", tones: ["D4", "F#4", "A4", "D5"] },
  ];
  const seconds = bar * cycle.length * 3;
  const body = createBuffer(seconds, sr);
  const dry = createBuffer(seconds, sr);
  const marimba = createBuffer(seconds, sr);
  const random = rng(71);
  for (let rep = 0; rep < 3; rep++) {
    cycle.forEach((c, i) => {
      const t = (rep * cycle.length + i) * bar;
      padChord(body, c.pad, t, bar, 0.38, 1.6);
      for (let k = 0; k < 16; k++) {
        const onBeat = k % 2 === 0;
        // The pulsing bass: short notes on every eighth, the beat a little louder.
        addNote(dry, { freq: hz(c.bass), start: t + k * eighth, attack: 0.008, duration: 0.1, release: 0.14, decay: 0.3, gain: onBeat ? 0.2 : 0.12, partials: TIMBRE.bass });
        if (k % 4 === 0) addKick(dry, t + k * eighth, 0.22);
        if (rep > 0 && !onBeat) addShaker(dry, t + k * eighth, 0.035, random, k % 4 === 1 ? -0.3 : 0.3);
        const step = figure[k];
        if (step !== null) {
          addNote(marimba, {
            freq: hz(c.tones[step]),
            start: t + k * eighth,
            attack: 0.003,
            duration: 0.02,
            release: 0.8,
            decay: 0.3,
            gain: (rep === 0 ? 0.11 : 0.15) * (0.92 + random() * 0.16),
            partials: TIMBRE.marimba,
            pan: step % 2 === 0 ? -0.35 : 0.35,
          });
        }
      }
    });
  }
  echo(marimba, { time: eighth * 3, feedback: 0.3, mix: 0.28 });
  mixInto(body, marimba);
  finish(body, 5400, 0.24);
  // The bass and kick stay dry and centred so the low end is tight.
  highpass(dry, 38);
  lowpass(dry, 6500);
  mixInto(body, dry);
  balance(body);
  return body;
}

// --------------------------------------------------------------- Homeward
// A drone on D with a slow five-note melody (D E F# A B), in the spirit of a
// tanpura and flute. No recording is used; every sound is synthesized.
function homeward(sr: number): Stereo {
  const beat = 0.8;
  const seconds = 64;
  const body = createBuffer(seconds, sr);
  const lead = createBuffer(seconds, sr);

  // A constant, very soft bed of the tonic and fifth.
  ["D3", "A3", "D4"].forEach((name, i) => {
    addNote(body, { freq: hz(name), start: 0, attack: 4, duration: seconds - 4, release: 4, gain: 0.13, partials: TIMBRE.warmPad, detune: 8, pan: -0.3 + 0.3 * i, tremolo: { rate: 0.07 + 0.02 * i, depth: 0.2, phase: i * 2.1 } });
  });
  // The drone strings, plucked in turn: fifth, tonic, tonic, low tonic.
  const strings = ["A2", "D3", "D3", "D2"];
  for (let k = 0; k * (beat * 2) < seconds; k++) {
    addNote(body, { freq: hz(strings[k % 4]), start: k * beat * 2, attack: 0.14, duration: 0.25, release: 4.2, decay: 2.4, gain: k % 4 === 3 ? 0.2 : 0.17, partials: TIMBRE.drone, pan: [-0.25, 0.1, -0.1, 0.25][k % 4] });
  }

  // The melody, as [note or null for a rest, length in beats]. It starts after
  // one turn of the drone and ends with space before the loop comes round.
  const phrase: [string | null, number][] = [
    [null, 8],
    ["F#4", 2], ["A4", 2], ["B4", 4],
    ["A4", 2], ["F#4", 2], ["E4", 4],
    [null, 4],
    ["D4", 2], ["E4", 2], ["F#4", 2], ["A4", 2],
    ["F#4", 5], [null, 3],
    ["B4", 2], ["D5", 4], ["B4", 2], ["A4", 4],
    [null, 4],
    ["A4", 2], ["F#4", 2], ["E4", 2], ["D4", 6],
    [null, 8],
  ];
  let at = 0;
  for (const [note, beats] of phrase) {
    if (note) {
      addNote(lead, {
        freq: hz(note),
        start: at * beat,
        attack: 0.16,
        duration: Math.max(0.2, beats * beat - 0.5),
        release: 0.55,
        gain: 0.2,
        partials: TIMBRE.flute,
        vibrato: { rate: 4.8, depth: 11 },
        tremolo: { rate: 4.8, depth: 0.08, phase: 1.2 },
        pan: 0.08,
      });
    }
    at += beats;
  }
  echo(lead, { time: beat * 0.75, feedback: 0.22, mix: 0.2 });
  mixInto(body, lead);
  return finish(body, 4200, 0.42, 0.87);
}

export const COMPOSITIONS: Record<string, (sampleRate: number) => Stereo> = {
  "calm-focus": calmFocus,
  "soft-pulse": softPulse,
  "bright-morning": brightMorning,
  "deep-think": deepThink,
  "warm-evening": warmEvening,
  homeward,
};
