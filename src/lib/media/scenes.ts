// Turns a script into scenes for a short video: a line of narration, an on-screen
// caption, and a duration. Pure, so timing and chunking are tested directly.

export type Scene = { index: number; narration: string; caption: string; seconds: number };

// Natural narration pace for Indian English/Hindi neural voices, in words/second.
export const WORDS_PER_SECOND = 2.5;
const MIN_SCENE_SECONDS = 1.8;
const MAX_SCENE_SECONDS = 7;

export function estimateSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(MIN_SCENE_SECONDS, Math.round((words / WORDS_PER_SECOND) * 10) / 10);
}

// Splits text into sentences, keeping the terminator.
export function splitSentences(text: string): string[] {
  return (text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// An on-screen caption from a line: short, a few words at a time, so it is
// readable on a phone. Returns one joined string with line breaks.
export function toCaption(text: string, perLine = 24, maxLines = 3): string {
  const words = text.replace(/[.!?]+$/g, "").trim().split(/\s+/);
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

export function totalSeconds(scenes: Scene[]): number {
  return Math.round(scenes.reduce((sum, s) => sum + s.seconds, 0) * 10) / 10;
}
