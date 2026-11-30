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

// The writer's brief for an episode of a long-video course series.
export function courseEpisodeNote(opts: {
  series: string;
  episode: number;
  total: number;
  topic: string;
  previous: string | null;
  next: string | null;
  level?: { number: number; total: number; name: string; goal: string } | null;
  teach?: string | null;
  agent?: string | null;
  cover?: string | null;
}): string {
  return [
    `Make episode ${opts.episode} of ${opts.total} of our long YouTube series "${opts.series}" (6 to 9 minutes, landscape, in chapters): ${opts.topic}.`,
    ...(opts.level ? [`It is in level ${opts.level.number} of ${opts.level.total}, “${opts.level.name}”: ${opts.level.goal}. Say the level near the start, so viewers see how far along the path to building agents they are.`] : []),
    ...(opts.teach ? [`What this episode must teach: ${opts.teach}`] : []),
    "Teach it from zero for a beginner first (an everyday analogy, then the idea in plain words), then go deeper for developers (how it works inside, a worked example, the common mistakes, and the tools people use). Draw every process as a flow, compare options in a table, and explain each new term the first time it appears.",
    ...(opts.agent ? [`The running thread of the series is one AI agent that gains a part every few episodes. ${opts.agent}`] : []),
    opts.previous ? `It follows the episode on “${opts.previous}”: recap that in 30 seconds at the start and build on it.` : "It is the first episode: say what the whole series will cover, in one line.",
    opts.next ? `End by saying the next episode is “${opts.next}”, and why it matters for building an agent.` : "It is the last episode: end by summing up the whole series.",
    ...(opts.cover ? [`The thumbnail says “${opts.cover}”: the first 30 seconds must deliver on it.`] : []),
    "Write it in your own words and examples for our audience (Indians in Singapore and India, working professionals, students and developers); use only facts you can stand behind.",
  ].join("\n");
}
