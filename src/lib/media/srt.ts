// Builds SubRip (.srt) subtitles from a post's scene plan. Each scene's caption
// is shown for the scene's duration. Uploaded to YouTube, where viewers can
// auto-translate the track into Hindi (and any language) from the CC menu.

export type Cue = { index: number; start: number; end: number; text: string };

// A scene with no caption (a carousel slide, which shows its own words) is
// subtitled with what is said in it.
export function cuesFromScenes(scenes: { caption: string; narration?: string; seconds: number }[]): Cue[] {
  const cues: Cue[] = [];
  let t = 0;
  for (const scene of scenes) {
    const dur = Math.max(1, Number(scene.seconds) || 1);
    const text = (scene.caption || scene.narration || "").replace(/\s+/g, " ").trim();
    if (text) cues.push({ index: cues.length + 1, start: t, end: t + dur, text });
    t += dur;
  }
  return cues;
}

function stamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const p = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
}

export function buildSrt(cues: Cue[]): string {
  if (cues.length === 0) return "";
  return cues.map((c) => `${c.index}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}`).join("\n\n") + "\n";
}

export function srtFromScenes(scenes: { caption: string; narration?: string; seconds: number }[]): string {
  return buildSrt(cuesFromScenes(scenes));
}
