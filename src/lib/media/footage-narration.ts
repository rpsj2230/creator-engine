// Footage that is narrated rather than heard: the worker cuts the recording
// into clips and takes a frame from each, an AI model that can see says what
// each frame shows, and the brand's writer turns that, with whatever the owner
// said about the footage, into a voiceover of one line per clip. The original
// sound is not used. Everything here is pure, so the choices are tested
// directly; the worker and the routes only run them.

import { FOOTAGE_MAX_SECONDS } from "./footage";

// How the owner wants a piece of footage edited.
export type FootageMode = "auto" | "narrate" | "talk" | "montage";
export const FOOTAGE_MODES: { key: FootageMode; label: string; note: string }[] = [
  { key: "auto", label: "Decide for me", note: "If you are speaking, your voice is kept and the talk is cut down. If nobody speaks, the AI watches the video and narrates it." },
  { key: "narrate", label: "Watch it and narrate (ignore the sound)", note: "The AI looks at the video, writes a voiceover from what it sees and what you tell it below, and the chosen voice reads it. The original sound is not used." },
  { key: "talk", label: "Keep my voice", note: "Your own words, with pauses, false starts and repeats cut out." },
  { key: "montage", label: "Clips and music only", note: "No words: the best shots joined to music." },
];
export const footageMode = (value: unknown): FootageMode => (FOOTAGE_MODES.some((m) => m.key === value) ? (value as FootageMode) : "auto");

// What the owner says about the footage: what it is and why it was recorded.
export const FOOTAGE_CONTEXT_MAX = 1500;
export const cleanContext = (value: unknown): string => String(value ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, FOOTAGE_CONTEXT_MAX);

export type FootageBrief = { mode: FootageMode; context: string };

// Which editor a recording gets, given the owner's wish and whether anyone
// speaks in it. Asking to keep a voice that is not there gets a narration.
export function chooseEdit(mode: FootageMode, talk: boolean): "talk" | "narrate" | "montage" {
  if (mode === "montage") return "montage";
  if (mode === "narrate") return "narrate";
  return talk ? "talk" : "narrate";
}

// One clip of the footage: how long it lasts and what a frame from it shows
// ("" when no model could look at it).
export type SeenClip = { index: number; seconds: number; seen: string };
export type NarrationLine = { clip: number; text: string };
export type Narration = { title: string; caption: string; hashtags: string[]; lines: NarrationLine[] };

// The pace of the built-in voices, a little under the planner's estimate so a
// line fits its clip rather than running past it.
export const NARRATION_WORDS_PER_SECOND = 2.3;
// A line never runs longer than this, whatever the writer returns.
export const NARRATION_MAX_LINE_WORDS = 30;
// Clips are cut a little longer for narration than for a montage.
export const NARRATION_CLIP_SECONDS = 8;
export const wordsFor = (seconds: number): number => Math.max(6, Math.min(NARRATION_MAX_LINE_WORDS, Math.round(seconds * NARRATION_WORDS_PER_SECOND)));

const countWords = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

// What the writer is asked.
export function narrationPrompt(opts: { clips: SeenClip[]; context: string; language: string; brandName: string; sourceTitle?: string; brandVoice?: string; narratorNote?: string }): string {
  const seenAny = opts.clips.some((c) => c.seen.trim());
  const clips = opts.clips.map((c) => `${c.index}. (${c.seconds.toFixed(1)}s, at most ${wordsFor(c.seconds)} words) ${c.seen.trim() || "[this clip could not be looked at]"}`);
  const least = Math.min(opts.clips.length, Math.max(2, Math.ceil(opts.clips.length / 2)));
  return [
    `You are writing the voiceover for a short vertical video for ${opts.brandName}, made from the owner's own footage.`,
    "The original sound is not used: a narrator reads your words while the clips play, and the words appear on screen as captions.",
    "",
    `What the owner says about this footage: ${opts.context.trim() || "(nothing was given: rely on what the clips show)"}`,
    opts.sourceTitle ? `File name: ${opts.sourceTitle}` : "",
    "",
    seenAny ? "The footage was cut into these clips. For each: its length, the most words that fit it, and what a frame from it shows." : "The footage was cut into these clips. None could be looked at, so write from what the owner said and keep to it.",
    ...clips,
    "",
    "Write one line of narration for each clip you use:",
    `- Use the clips in the order that tells the clearest story, usually the order given. Leave out a clip that adds nothing, but use at least ${least}. Use a clip once only.`,
    "- A line is what the narrator says while that clip is on screen, so it must suit what the clip shows and stay within its word limit.",
    "- The first line is the hook: it must make someone stop scrolling. The last line finishes the thought or tells the viewer what to do next.",
    "- Say what the pictures mean for the viewer, in the light of what the owner said. Do not merely list what is visible (“we see a laptop”).",
    "- Never state as fact anything that neither the owner's words nor the clips support: no invented names, places, prices, numbers or results.",
    "- Spoken style: short sentences, plain words, complete sentences. No hashtags, emojis, stage directions or speaker labels.",
    `- Language: ${opts.language || "English"}.`,
    opts.narratorNote ? `- ${opts.narratorNote}` : "",
    opts.brandVoice ? `\n${opts.brandVoice}` : "",
    "",
    `Also write, in ${opts.language || "English"}: a title of at most 8 words, a caption of 1 to 3 sentences for the post, and 4 to 6 hashtags without the # sign.`,
    "",
    'Reply with only a JSON object: {"title": string, "caption": string, "hashtags": string[], "lines": [{"clip": number, "text": string}]}.',
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

// Reads the writer's reply. Anything that is not the object asked for is no narration.
export function parseNarration(text: string): Narration | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    if (!Array.isArray(raw.lines)) return null;
    const lines: NarrationLine[] = raw.lines
      .map((entry, index) => {
        // A bare list of sentences is taken as one per clip, in order.
        if (typeof entry === "string") return { clip: index + 1, text: entry };
        const row = (entry ?? {}) as Record<string, unknown>;
        return { clip: Number(row.clip ?? row.index ?? index + 1), text: String(row.text ?? row.line ?? row.narration ?? "") };
      })
      .filter((line) => Number.isInteger(line.clip) && line.text.trim() !== "");
    if (lines.length === 0) return null;
    const hashtags = Array.isArray(raw.hashtags) ? raw.hashtags.map((h) => String(h).replace(/^#+/, "").replace(/\s+/g, "").trim()).filter(Boolean).slice(0, 8) : [];
    return { title: String(raw.title ?? "").trim().slice(0, 120), caption: String(raw.caption ?? "").trim().slice(0, 600), hashtags, lines };
  } catch {
    return null;
  }
}

// A line as it will be spoken: no stage directions, labels, emojis or quotes.
export function cleanLine(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/^\s*(?:narrator|voice ?over|vo|line \d+|clip \d+)\s*[:\-–]\s*/i, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
    .replace(/#\w+/g, "")
    .replace(/^["“”'‘’\s]+|["“”'‘’\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Cuts a line that is too long at the end of its last whole sentence within
// the limit, or at the limit when it is one long sentence.
export function trimWords(text: string, max: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= max) return words.join(" ");
  const kept = words.slice(0, max);
  // At least half of what fits must remain for a sentence end to be worth cutting at.
  for (let i = kept.length - 1; i >= Math.ceil(max / 2) - 1; i--) {
    if (/[.!?।]["”']?$/.test(kept[i])) return kept.slice(0, i + 1).join(" ");
  }
  return `${kept.join(" ").replace(/[,;:\-–]+$/, "")}${/[ऀ-ॿ]/.test(text) ? "।" : "."}`;
}

// Makes a narration safe to record. Whatever the writer returned, the result
// uses real clips, each once, with clean lines that are not too long, and is
// within the longest a short may run. Too little to make a video is no narration.
export function settleNarration(reply: Narration | null, clips: SeenClip[], opts: { maxSeconds?: number } = {}): Narration | null {
  if (!reply) return null;
  const byIndex = new Map(clips.map((c) => [c.index, c]));
  const budget = Math.round((opts.maxSeconds ?? FOOTAGE_MAX_SECONDS) * NARRATION_WORDS_PER_SECOND);
  const used = new Set<number>();
  const lines: NarrationLine[] = [];
  let words = 0;
  for (const line of reply.lines) {
    const clip = byIndex.get(line.clip);
    if (!clip || used.has(clip.index)) continue;
    // Up to half as much again as fits is allowed: the clip is slowed a little to cover it.
    const text = trimWords(cleanLine(line.text), Math.min(NARRATION_MAX_LINE_WORDS, Math.round(wordsFor(clip.seconds) * 1.5)));
    const count = countWords(text);
    if (count < 2) continue;
    if (words + count > budget && lines.length > 0) break;
    used.add(clip.index);
    lines.push({ clip: clip.index, text });
    words += count;
  }
  if (lines.length < Math.min(2, clips.length)) return null;
  return { title: reply.title, caption: reply.caption, hashtags: reply.hashtags, lines };
}

// The narration as the post's script: one paragraph per clip.
export const narrationScript = (lines: NarrationLine[]): string => lines.map((line) => line.text).join("\n\n");

// When the owner has rewritten a narrated post's script and asks for the video
// again, their words are used as they are, on the same clips. Returns null
// when the script is unchanged or no longer lines up with the clips, in which
// case the writer is asked afresh.
export function ownerNarration(script: string, previous: { clip?: unknown; narration?: unknown }[]): NarrationLine[] | null {
  const before = previous.filter((p) => Number.isInteger(p.clip) && typeof p.narration === "string") as { clip: number; narration: string }[];
  if (before.length === 0 || before.length !== previous.length) return null;
  const parts = script.split(/\n\s*\n/).map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (parts.length !== before.length) return null;
  if (parts.every((part, index) => part === before[index].narration.replace(/\s+/g, " ").trim())) return null;
  return parts.map((text, index) => ({ clip: before[index].clip, text: trimWords(cleanLine(text), NARRATION_MAX_LINE_WORDS * 2) })).filter((line) => line.text !== "");
}

// How a clip is made to last as long as its line. A clip that is long enough
// is simply cut; a shorter one is slowed (never to less than about two-thirds
// speed, which still looks natural) and, if that is not enough, its last frame
// is held.
export const MAX_SLOW = 1.5;
export function fitClip(length: number, need: number): { slow: number; hold: number } {
  if (!(length > 0) || !(need > 0) || length >= need) return { slow: 1, hold: 0 };
  const slow = Math.min(MAX_SLOW, need / length);
  return { slow: Math.round(slow * 1000) / 1000, hold: Math.max(0, Math.round((need - length * slow) * 1000) / 1000) };
}

// FFmpeg arguments that turn a saved clip into one that lasts as long as its
// line (plus room for the dissolve into the next clip).
export function narratedClipArgs(opts: { input: string; length: number; need: number; fps: number; out: string; overlap?: number }): string[] {
  const total = opts.need + (opts.overlap ?? 0.6);
  const { slow, hold } = fitClip(opts.length, total);
  const filters = [slow > 1 ? `setpts=${slow}*PTS` : "", `fps=${opts.fps}`, hold > 0 ? `tpad=stop_mode=clone:stop_duration=${(hold + 0.2).toFixed(3)}` : "", "format=yuv420p"].filter(Boolean);
  return ["-y", "-hide_banner", "-i", opts.input, "-an", "-vf", filters.join(","), "-t", total.toFixed(3), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", opts.out];
}
