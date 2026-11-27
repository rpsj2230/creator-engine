// One long YouTube video a week (6 to 9 minutes, landscape, in chapters): a
// deep dive on the strongest recent Short, written, reviewed and approved
// like any post (script first, then the video). Pure: the rules are tested.

export const LONG_SETTING_ACTION = "brand.long_videos";
export const LONG_VIDEO_ACTION = "content.long_video_made";

// Long videos a week (0 switches them off). One by default, as the owner chose.
export function parseLongPerWeek(details: unknown): number {
  const n = Number((details as { perWeek?: unknown } | null)?.perWeek);
  return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 1;
}

// The writer's brief for the deep dive, from the Short it grows out of.
export function longVideoNote(source: { title: string; hook: string | null; script: string | null }): string {
  return [
    `Make a full long YouTube video (6 to 9 minutes, landscape, in chapters) that goes deeper on the topic of our Short "${source.title}".`,
    "Do not repeat the Short: open with a stronger hook, then teach the whole topic properly, with more examples, the common mistakes, and what to do step by step. End by pointing to the Short for the quick version.",
    source.script ? `The Short's script, for reference only: ${source.script.replace(/\s+/g, " ").slice(0, 1200)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// The first Saturday at least `minDays` from today (time to write, approve and build it).
export function longVideoDate(today: string, minDays = 4): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + minDays);
  while (d.getUTCDay() !== 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
