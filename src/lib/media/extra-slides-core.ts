// "Also make carousel slides" for a video post: besides its narrated video,
// the post gets carousel slide images, posted as a carousel on Instagram and
// Facebook next to the video. The slides' words come from the script's main
// points, without AI; the owner can edit them. Pure, so it can be tested.

export const EXTRA_SLIDES_ACTION = "content.extra_slides";
export const VIDEO_FORMATS = ["short_video", "long_video"];
export const MAX_EXTRA_SLIDES = 8;

export type ExtraSlides = { on: boolean; text: string | null };

export function parseExtraSlides(details: unknown): ExtraSlides {
  const d = (details ?? {}) as { on?: unknown; text?: unknown };
  const text = typeof d.text === "string" && d.text.trim() ? d.text.replace(/\r/g, "").trim().slice(0, 4000) : null;
  return { on: d.on === true, text };
}

export const isVideoFormat = (format: string | null | undefined) => VIDEO_FORMATS.includes(String(format ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_"));

const sentencesOf = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“‘(])/)
    .map((s) => s.trim())
    .filter(Boolean);
const same = (a: string, b: string) => a.replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase() === b.replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
const DISCLAIMER = /views are my own|not (financial|legal|customs|tax|immigration|investment|medical)( or [a-z]+)* advice|not (?:\w+ )?advice|consult (a|your) /i;
const CALL = /\b(tag|follow|save|share|comment|subscribe|send this|tell me|let me know)\b/i;
const STEP = /^(?:step\s+)?(one|two|three|four|five|six|seven|eight|first|second|third|fourth|fifth|next|finally|\d{1,2})\b[\s:,.)-]*/i;

// The carousel's words, one slide per block, separated by lines of "---":
// the hook as the cover, the script's points (its steps when it has them),
// and its call to action (or a simple one) to close.
export function slidesFromScript(input: { title: string; hook: string; script: string }, max = MAX_EXTRA_SLIDES): string {
  const cover = (input.hook.trim() || input.title.trim()).replace(/\s+/g, " ");
  let body = sentencesOf(input.script);
  if (body.length > 0 && cover && (same(body[0], cover) || cover.includes(body[0]))) body = body.slice(1);
  // A hook of two sentences: both stay on the cover, not in the points.
  if (body.length > 0 && cover.includes(body[0])) body = body.slice(1);
  const calls = body.filter((s) => CALL.test(s) && !DISCLAIMER.test(s));
  const closing = calls.at(-1) ?? "Save this for later, and share it with someone who needs it.";
  const content = body.filter((s) => !DISCLAIMER.test(s) && !calls.includes(s));

  const room = Math.max(1, max - 2);
  const steps = content.filter((s) => STEP.test(s));
  let points: string[];
  if (steps.length >= 2) {
    // Its steps, numbered, each with the sentence after it when it explains it.
    points = steps.slice(0, room).map((s, i) => `${i + 1}. ${s.replace(STEP, "").replace(/^[a-z]/, (c) => c.toUpperCase())}`);
  } else {
    // Its sentences, grouped into short slides (one or two sentences each).
    points = [];
    let current = "";
    for (const s of content) {
      if (current && `${current} ${s}`.length > 150) {
        points.push(current);
        current = s;
      } else current = current ? `${current} ${s}` : s;
    }
    if (current) points.push(current);
    if (points.length > room) {
      // Too many: keep the first ones, which carry the post's main points.
      points = points.slice(0, room);
    }
  }
  return [cover, ...points, closing].filter(Boolean).join("\n---\n");
}
