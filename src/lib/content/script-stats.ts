// How long a script is when spoken, for the post page and list previews, so
// a long video's script reads as what it is (about 1,600 words, 10 to 11
// minutes, in chapters) even inside a small box. An estimate at a calm
// teaching pace; the finished voiceover gives the exact time.
// Pure: tested directly.

export const SPOKEN_WORDS_PER_MINUTE = 150;

export type ScriptStats = { words: number; seconds: number; chapters: number };

export function scriptStats(script: string | null | undefined): ScriptStats {
  const text = String(script ?? "");
  const chapters = (text.match(/^\s*Chapter:/gim) ?? []).length;
  // Chapter lines are shown on screen, not spoken.
  const spoken = text.replace(/^\s*Chapter:.*$/gim, " ");
  const words = spoken.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { words, seconds: Math.round((words / SPOKEN_WORDS_PER_MINUTE) * 60), chapters };
}

// "1,612 words · about 11 minutes spoken · 5 chapters" ("" for no script).
export function scriptStatsText(script: string | null | undefined): string {
  const s = scriptStats(script);
  if (s.words === 0) return "";
  const time = s.seconds < 120 ? `about ${Math.max(5, Math.round(s.seconds / 5) * 5)} seconds` : `about ${Math.round(s.seconds / 60)} minutes`;
  return [`${s.words.toLocaleString("en-US")} word${s.words === 1 ? "" : "s"}`, `${time} spoken`, s.chapters > 0 ? `${s.chapters} chapter${s.chapters === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
}
