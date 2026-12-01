// Faster editing, as the best explainer channels do it:
//   - shorter cuts: a long footage or picture scene is cut into shots of about
//     three seconds, each a later moment of the clip (or a new move over the
//     picture), every other one framed tighter, joined by hard cuts;
//   - punch-ins: the picture zooms in quickly as the voice says a key word (a
//     number, an amount, the topic's own words, a strong word) and eases back;
//   - soft transition sounds: a quiet whoosh as one scene gives way to the next.
// Boards and whiteboards are never cut or zoomed (their drawing is timed to
// the voice and fills the frame), and neither are carousel slides.
// Pure and tested: ffmpeg.ts turns these into the filter graph.
import type { TimedWord } from "./captions";

export const PACE = {
  // Longest shot before a cut, in seconds: Shorts and Reels, and long
  // (landscape) videos, which cut less often.
  maxShot: 3.2,
  maxShotWide: 5,
  // No shot shorter than this: a flash of picture is noise, not pace.
  minShot: 1.6,
  // Every other shot is framed this much tighter.
  shotZoom: 1.12,
  // Punch-ins: how much closer, how fast in and out, how long held after the
  // word, how far apart at least, and how many in one video.
  punchZoom: 0.1,
  punchIn: 0.12,
  punchOut: 0.2,
  punchHold: 1.1,
  punchGap: 3.5,
  maxPunches: 14,
  // Nothing in the opening seconds, where the title card is.
  punchFrom: 2.2,
  // The whoosh: its length, where its peak sits (seconds from its start, on
  // the cut) and how loud it is against the voice.
  whooshSeconds: 0.5,
  whooshPeak: 0.22,
  whooshVolume: 0.5,
  // The transition between scenes: a quick push, shorter than a dissolve.
  transition: "smoothleft",
  transitionSeconds: 0.25,
} as const;

export type Shot = { offset: number; seconds: number; zoom: number; drift: 1 | -1 };

const r3 = (n: number) => Math.round(n * 1000) / 1000;

// The lengths of the shots a scene `seconds` long is cut into: as few as keep
// each within maxShot, none shorter than minShot. They add up exactly.
export function shotLengths(seconds: number, maxShot: number, minShot: number = PACE.minShot): number[] {
  if (!(seconds > 0)) return [];
  const k = Math.max(1, Math.min(Math.ceil(seconds / maxShot - 1e-9), Math.floor(seconds / minShot)));
  const each = r3(seconds / k);
  return Array.from({ length: k }, (_, j) => (j < k - 1 ? each : r3(seconds - each * (k - 1))));
}

// The shots of one scene: where in the clip each starts (later moments while
// the clip lasts; a short clip is entered at another point), and the framing
// (every other shot tighter, the camera drifting the other way).
export function sceneShots(seconds: number, opts: { maxShot: number; kind: "image" | "video"; mediaSeconds?: number | null }): Shot[] {
  const lengths = shotLengths(seconds, opts.maxShot);
  if (lengths.length <= 1) return [{ offset: 0, seconds: r3(seconds), zoom: 1, drift: 1 }];
  const clip = opts.kind === "video" ? Math.max(0, opts.mediaSeconds ?? 0) : 0;
  let at = 0;
  return lengths.map((len, j) => {
    let offset = 0;
    if (clip > 0) offset = clip >= at + len ? at : clip > len ? ((j * 1.7) % (clip - len)) : 0;
    const shot: Shot = { offset: r3(offset), seconds: len, zoom: j % 2 === 1 ? PACE.shotZoom : 1, drift: j % 2 === 0 ? 1 : -1 };
    at += len;
    return shot;
  });
}

// Words that earn a punch-in besides numbers, amounts and the topic's words.
const STRONG = new Set([
  "never", "always", "free", "only", "secret", "mistake", "mistakes", "stop", "wrong", "biggest", "worst", "best",
  "nobody", "everyone", "everything", "nothing", "double", "half", "zero", "instantly", "illegal", "fine", "penalty",
  "scam", "warning", "danger", "important", "remember", "key", "rule", "truth", "myth", "fact", "save", "lose", "lost",
  "faster", "cheaper", "hidden", "exactly", "must", "don't", "dont", "avoid",
]);

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}'%$₹€£]/gu, "").replace(/^'+|'+$/g, "");

// The topic's own words (from the cover line's key words or the title):
// three letters or more, lower case.
export function topicWords(keys: readonly string[]): Set<string> {
  return new Set(keys.flatMap((k) => k.split(/\s+/)).map(bare).filter((w) => w.length >= 3 && !/^(the|and|for|you|your|with|this|that|what|how|why)$/.test(w)));
}

export function isKeyWord(word: string, topic: Set<string> = new Set()): boolean {
  const w = bare(word);
  if (!w) return false;
  if (/\d/.test(w) || /[%$₹€£]/.test(word)) return true;
  return topic.has(w) || STRONG.has(w);
}

export type PunchIn = { start: number; end: number };

// The moments to punch in: each key word in a scene that may be zoomed, at
// least punchGap apart, held a little past the word but never past its
// scene, at most maxPunches in the video.
export function punchIns(words: readonly TimedWord[], opts: { sceneStarts: number[]; sceneSeconds: number[]; allowed: (scene: number) => boolean; topic?: Set<string>; from?: number }): PunchIn[] {
  const out: PunchIn[] = [];
  const from = opts.from ?? PACE.punchFrom;
  for (const word of words) {
    if (out.length >= PACE.maxPunches) break;
    if (word.start < from || !opts.allowed(word.scene) || !isKeyWord(word.text, opts.topic)) continue;
    const last = out[out.length - 1];
    if (last && word.start - last.start < PACE.punchGap) continue;
    const sceneEnd = (opts.sceneStarts[word.scene] ?? 0) + (opts.sceneSeconds[word.scene] ?? 0);
    const end = Math.min(word.end + PACE.punchHold, sceneEnd - 0.05);
    if (end - word.start < 0.5) continue;
    out.push({ start: r3(word.start), end: r3(end) });
  }
  return out;
}

// The zoom over time for FFmpeg's zoompan (`it` is the time in seconds): 1
// normally, easing up to 1 + punchZoom at each punch-in and back down.
export function punchZoomExpr(moments: readonly PunchIn[]): string | null {
  if (moments.length === 0) return null;
  const terms = moments.map(({ start: a, end: b }) => `between(it,${a},${b})*min(1,(it-${a})/${PACE.punchIn})*min(1,(${b}-it)/${PACE.punchOut})`);
  return `1+${PACE.punchZoom}*(${terms.join("+")})`;
}

// When each scene change happens (seconds from the start of the video).
export function sceneChanges(seconds: readonly number[]): number[] {
  const out: number[] = [];
  let at = 0;
  for (let i = 0; i < seconds.length - 1; i++) {
    at += Math.max(1, seconds[i]);
    out.push(r3(at));
  }
  return out;
}

// FFmpeg arguments for the light preview watched in the app: 360 pixels on
// the short side, capped at 0.45 Mbit/s (about 3 MB for a 50-second Short),
// sound at 64 kbit/s, index first so it plays at once.
export function previewArgs(input: string, output: string, wide: boolean): string[] {
  const scale = wide ? "scale=-2:360" : "scale=360:-2";
  return ["-y", "-hide_banner", "-loglevel", "error", "-i", input, "-vf", `${scale},fps=30`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-maxrate", "450k", "-bufsize", "900k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "64k", "-ac", "2", "-movflags", "+faststart", output];
}
