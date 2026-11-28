// Instagram Stories take a video of at most 60 seconds, so a longer Reel goes
// to the Story in parts, one after another, as Instagram's own app does: each
// part at most STORY_PART_SECONDS long, cut where one scene ends and the next
// begins (never mid-sentence when a boundary is near), each at least
// STORY_MIN_SECONDS (Instagram's minimum). Pure and tested.

export const STORY_PART_SECONDS = 58.5;
export const STORY_MIN_SECONDS = 3;
export const STORY_MAX_PARTS = 4;
// A video this short goes to the Story whole.
export const STORY_WHOLE_SECONDS = 59;

// The parts [start, end] (in seconds) of a video `total` seconds long whose
// scenes end at `boundaries` (seconds from the start). Empty when the video
// fits in one Story, or would need more than STORY_MAX_PARTS.
export function storyCuts(total: number, boundaries: number[], max = STORY_PART_SECONDS): [number, number][] {
  if (!(total > STORY_WHOLE_SECONDS)) return [];
  const ends = [...new Set(boundaries.filter((b) => b > 0 && b < total).map((b) => Math.round(b * 100) / 100))].sort((a, b) => a - b);
  const parts: [number, number][] = [];
  let start = 0;
  while (total - start > max) {
    // The last scene boundary that keeps this part within the limit, and not
    // so early that the part is very short (at least a third of the limit).
    const fits = ends.filter((b) => b > start + max / 3 && b <= start + max);
    const cut = fits.length > 0 ? fits[fits.length - 1] : start + max;
    parts.push([start, cut]);
    start = cut;
    if (parts.length > STORY_MAX_PARTS) return [];
  }
  parts.push([start, total]);
  // A last part shorter than Instagram allows takes a few seconds from the one before.
  const last = parts[parts.length - 1];
  if (parts.length >= 2 && last[1] - last[0] < STORY_MIN_SECONDS) {
    const moved = Math.round((last[1] - STORY_MIN_SECONDS) * 100) / 100;
    parts[parts.length - 2][1] = moved;
    last[0] = moved;
  }
  if (parts.length > STORY_MAX_PARTS) return [];
  return parts.map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]);
}

// The tags a Story part carries: what it is, the post it belongs to, and its
// place ("part:2/3"), so the publisher posts them in order.
export const STORY_TAG = "story-part";
export const storyOf = (contentId: string): string => `story-of:${contentId}`;
export const storyPartTag = (n: number, of: number): string => `part:${n}/${of}`;
export function storyPartOrder(tags: readonly string[] | null | undefined): { n: number; of: number } | null {
  for (const t of tags ?? []) {
    const m = /^part:(\d+)\/(\d+)$/.exec(t);
    if (m) return { n: Number(m[1]), of: Number(m[2]) };
  }
  return null;
}

// The parts to post, in order, only when the set is complete (a Story never
// shows part 1 of 2 alone).
export function completeStoryParts<T extends { tags: string[] | null }>(assets: T[]): T[] {
  const ordered = assets
    .map((a) => ({ a, o: storyPartOrder(a.tags) }))
    .filter((x): x is { a: T; o: { n: number; of: number } } => x.o !== null)
    .sort((x, y) => x.o.n - y.o.n);
  if (ordered.length < 2) return [];
  const of = ordered[0].o.of;
  if (ordered.length !== of || ordered.some((x, i) => x.o.of !== of || x.o.n !== i + 1)) return [];
  return ordered.map((x) => x.a);
}

// FFmpeg arguments that cut one part out of the finished video, re-encoded
// so it starts exactly where the scene does.
export function storyPartArgs(input: string, start: number, end: number, output: string): string[] {
  return ["-y", "-hide_banner", "-loglevel", "error", "-ss", start.toFixed(2), "-i", input, "-t", Math.max(STORY_MIN_SECONDS, end - start).toFixed(2), "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", output];
}

