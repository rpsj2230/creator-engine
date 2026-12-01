// Turns a script into scenes for a short video: a line of narration, an on-screen
// caption, and a duration. Pure, so timing and chunking are tested directly.

// chapter: the title of the chapter this scene opens (long videos): it is
// spoken as its own short scene, shown as a chapter card, and becomes a
// chapter timestamp in the YouTube description.
export type Scene = { index: number; narration: string; caption: string; seconds: number; chapter?: string };

// "Chapter: Why RAG fails" (also "Chapter 2 - ...", "## Chapter: ..."), on its own line.
const CHAPTER_LINE = /^\s*(?:#+\s*)?chapter(?:\s+\d+)?\s*[:\-–—.]\s*(.+?)\s*$/i;

// The script's chapter titles, in order.
export function chapterTitles(script: string): string[] {
  return script.split(/\r?\n/).map((line) => CHAPTER_LINE.exec(line)?.[1]?.replace(/[.:;]+$/, "").trim() ?? "").filter(Boolean);
}

// Natural narration pace for Indian English/Hindi neural voices, in words/second.
export const WORDS_PER_SECOND = 2.5;
const MIN_SCENE_SECONDS = 1.8;
const MAX_SCENE_SECONDS = 7;

export function estimateSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(MIN_SCENE_SECONDS, Math.round((words / WORDS_PER_SECOND) * 10) / 10);
}

// A full stop that does not end a sentence — the dot in "2.5" or after a list
// number ("1. Open an account") — is hidden while splitting, then put back.
const DOT = "\uE000";

// Splits text into sentences, keeping the terminator. Sentences end at . ! ?
// and at the Hindi full stop । (without it a Hindi script is one long sentence,
// which would make a single minute-long scene).
export function splitSentences(text: string): string[] {
  const guarded = text
    .replace(/\s+/g, " ")
    .replace(/(\d)\.(?=\d)/g, `$1${DOT}`)
    .replace(/(^|\s)(\d{1,2})\.(?=\s)/g, `$1$2${DOT}`);
  return (guarded.match(/[^.!?।॥]+[.!?।॥]+|\S[^.!?।॥]*$/g) ?? [])
    .map((s) => s.split(DOT).join(".").trim())
    .filter((s) => s.length > 0);
}

// The script as it should be spoken. A carousel is written as slides separated
// by lines of ---; those lines are not words, and a slide's lines often have no
// full stop, so each line is closed as a sentence and the separators dropped.
// Anything else is returned unchanged.
export function spokenScript(script: string): string {
  // A chapter line is read as its title, a sentence of its own.
  if (CHAPTER_LINE.test(script.split(/\r?\n/).find((l) => CHAPTER_LINE.test(l)) ?? "")) {
    script = script
      .split(/\r?\n/)
      .map((line) => {
        const title = CHAPTER_LINE.exec(line)?.[1]?.replace(/[.:;]+$/, "").trim();
        return title ? `${title}${/[\u0900-\u097F]/.test(title) ? "।" : "."}` : line;
      })
      .join("\n");
  }
  // A flow written with arrows ("Load → Clean → Chunk") is read as "Load, then Clean, then Chunk".
  script = script.replace(/\s*(?:→|->|⟶|➜|➔)\s*/g, ", then ");
  if (!/^\s*-{3,}\s*$/m.test(script)) return script;
  const close = (line: string) => (/[.!?।॥:]$/.test(line) ? line.replace(/:$/, ".") : `${line}${/[\u0900-\u097F]/.test(line) ? "।" : "."}`);
  return script
    .split(/^\s*-{3,}\s*$/m)
    .flatMap((slide) => slide.split(/\n+/).map((line) => line.trim()).filter(Boolean).map(close))
    .join(" ");
}

// An on-screen caption from a line: short, a few words at a time, so it is
// readable on a phone. Returns one joined string with line breaks.
export function toCaption(text: string, perLine = 24, maxLines = 3): string {
  const words = text.replace(/[.!?।॥]+$/g, "").trim().split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if ((line + " " + word).trim().length > perLine && line) {
      lines.push(line.trim());
      line = word;
    } else {
      line = (line + " " + word).trim();
    }
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line.trim());
  return lines.join("\n");
}

// Groups sentences into scenes, each at most ~7 seconds, so no caption lingers
// too long. The hook (first sentence) always stands alone.
export function planScenes(script: string): Scene[] {
  // A long video's chapters: each title is its own scene, then its sentences.
  if (script.split(/\r?\n/).some((line) => CHAPTER_LINE.test(line))) {
    const scenes: Scene[] = [];
    let part: string[] = [];
    const flushPart = () => {
      const text = part.join("\n").trim();
      if (text) scenes.push(...planScenes(text));
      part = [];
    };
    for (const line of script.split(/\r?\n/)) {
      const title = CHAPTER_LINE.exec(line)?.[1]?.replace(/[.:;]+$/, "").trim();
      if (!title) {
        part.push(line);
        continue;
      }
      flushPart();
      const narration = `${title}${/[\u0900-\u097F]/.test(title) ? "।" : "."}`;
      scenes.push({ index: 0, narration, caption: toCaption(narration), seconds: Math.max(2.5, estimateSeconds(narration)), chapter: title });
    }
    flushPart();
    return scenes.map((scene, index) => ({ ...scene, index }));
  }
  const sentences = splitSentences(script);
  const scenes: Scene[] = [];
  let buffer = "";
  const flush = () => {
    if (!buffer.trim()) return;
    scenes.push({ index: scenes.length, narration: buffer.trim(), caption: toCaption(buffer), seconds: estimateSeconds(buffer) });
    buffer = "";
  };
  for (const [i, sentence] of sentences.entries()) {
    if (i === 0) {
      buffer = sentence;
      flush();
      continue;
    }
    const combined = (buffer + " " + sentence).trim();
    if (buffer && estimateSeconds(combined) > MAX_SCENE_SECONDS) {
      flush();
      buffer = sentence;
    } else {
      buffer = combined;
    }
  }
  flush();
  return scenes.map((s, index) => ({ ...s, index }));
}

// The text of each carousel slide: split at "---" lines, or at blank lines
// when the writer used none. The slide images, the voiceover and the video
// all use this one split, so slide 3 is always read while slide 3 is shown.
export function carouselChunks(script: string): string[] {
  const separated = /^\s*-{3,}\s*$/m.test(script);
  return (separated ? script.split(/^\s*-{3,}\s*$/m) : script.split(/\n{2,}/)).map((chunk) => chunk.trim()).filter(Boolean);
}

// A carousel's video shows its slides one by one: one scene per slide, read
// aloud, with no caption (the slide carries its own words). Each slide stays
// on screen at least a few seconds so it can be read.
const MIN_SLIDE_SECONDS = 3;
export function carouselScenes(script: string): Scene[] {
  return carouselChunks(script).map((chunk, index) => {
    // Each line is closed with a full stop, so a heading is read as one.
    const narration = spokenScript(`${chunk}\n---\n`).trim() || chunk;
    return { index, narration, caption: "", seconds: Math.max(MIN_SLIDE_SECONDS, estimateSeconds(narration)) };
  });
}

// The scenes a post is voiced and built in: a carousel slide by slide, any
// other post sentence by sentence.
export function voiceScenes(format: string | null | undefined, script: string): Scene[] {
  const kind = String(format ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (kind === "carousel") {
    const slides = carouselScenes(script);
    if (slides.length > 0) return slides;
  }
  // A long video's chapter lines are read by planScenes itself (each becomes a
  // chapter scene); spokenScript would turn them into plain sentences.
  if (chapterTitles(script).length > 0) return planScenes(script);
  return planScenes(spokenScript(script));
}

// A short breath after the last word before the video ends.
export const VOICE_TAIL_SECONDS = 0.8;

// Stretches or squeezes the planned scene lengths so that together they last
// as long as the recorded voice. The plan is only an estimate from word
// counts: a voice that reads faster or slower would otherwise leave the
// captions drifting away from the words, and the video running on in silence
// (or cutting the narration short). Each scene keeps its share of the time;
// the short pause after the last word is added to the last scene alone, so it
// does not push the earlier scenes out of step.
export function fitScenesToAudio<T extends { seconds: number }>(scenes: T[], audioSeconds: number, tail: number = VOICE_TAIL_SECONDS): T[] {
  const planned = scenes.reduce((sum, s) => sum + Math.max(1, s.seconds), 0);
  if (scenes.length === 0 || !(audioSeconds > 0) || !(planned > 0)) return scenes;
  const factor = audioSeconds / planned;
  return scenes.map((s, i) => ({ ...s, seconds: Math.round((Math.max(1, Math.max(1, s.seconds) * factor) + (i === scenes.length - 1 ? tail : 0)) * 100) / 100 }));
}

export function totalSeconds(scenes: Scene[]): number {
  return Math.round(scenes.reduce((sum, s) => sum + s.seconds, 0) * 10) / 10;
}
