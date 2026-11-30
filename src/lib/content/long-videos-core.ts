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
  outcome?: string | null;
  practice?: { kind: "try" | "build"; task: string } | null;
  stack?: string | null;
  project?: string | null;
  endsLevel?: boolean;
  terms?: { term: string; meaning: string }[] | null;
  earlier?: string[] | null;
}): string {
  const build = opts.practice?.kind === "build";
  return [
    `Make episode ${opts.episode} of ${opts.total} of our long YouTube series "${opts.series}" (${build ? "8 to 11 minutes, up to about 1,600 spoken words" : "6 to 9 minutes"}, landscape, in chapters): ${opts.topic}.`,
    "The series is a complete free course: someone who watches every episode and does each hands-on step must truly understand the ideas and be able to build AI agents on their own.",
    "Many viewers will find only this episode (from search or a recommendation): it must teach its main idea completely on its own. Name the main idea in the first sentence. Early on, explain in one or two plain sentences each earlier idea it builds on, and say which episode covers it in depth. Never skip a step, and never use a term without explaining it.",
    ...(opts.level ? [`It is in level ${opts.level.number} of ${opts.level.total}, “${opts.level.name}”: ${opts.level.goal}. Say the level near the start, so viewers see how far along the path to building agents they are.`] : []),
    ...(opts.outcome ? [`By the end the viewer can ${opts.outcome}. Say this promise in the first 30 seconds, and make sure the episode really delivers it.`] : []),
    ...(opts.teach ? [`What this episode must teach: ${opts.teach}`] : []),
    ...(opts.terms && opts.terms.length
      ? [
          `Key terms this episode must introduce and explain in detail, each in its own moment: say the term, what it means in plain words, an everyday picture, a small concrete example, and why it matters for building AI agents (the screen shows each one as a term card while you explain it). Use these meanings, in your own words:\n${opts.terms.map((t) => `- ${t.term}: ${t.meaning}`).join("\n")}`,
        ]
      : []),
    ...(opts.earlier && opts.earlier.length ? [`Terms taught in earlier episodes: if you use any of them, explain it again in one plain line for viewers who start here: ${opts.earlier.join("; ")}.`] : []),
    "Teach it from zero for a beginner first (an everyday analogy, then the idea in plain words), then go deeper for developers (how it works inside, a worked example, the common mistakes, and the tools people use). Draw every process as a flow, compare options in a table, and explain each new term the first time it appears.",
    ...(opts.practice
      ? [
          build
            ? `Hands-on (build-along): ${opts.practice.task} Give it its own chapter. Walk through the code in small pieces, in order: for each piece say in plain words what it does and why, then what the viewer should see when it runs; never read symbols aloud (the code is shown on screen). Mention the one mistake beginners most often make here and how to fix it. Say that the complete code, the steps and a notebook to download are on the build-along page linked in the description.`
            : `Hands-on (try it, no code): ${opts.practice.task} Explain the steps clearly in the last chapter, so a viewer can do it straight after watching; say the steps are also on the build-along page linked in the description.`,
        ]
      : []),
    ...(build && opts.stack ? [`Tools used throughout the course (keep to them, so every episode continues the last): ${opts.stack}`] : []),
    ...(build && opts.project ? [`The project: ${opts.project}`] : []),
    ...(opts.agent ? [`The running thread of the series is one AI agent that gains a part every few episodes. ${opts.agent}`] : []),
    ...(opts.endsLevel && opts.level ? [`This episode ends level ${opts.level.number}: before the closing, add a short “Level check” with three quick questions on the level's key ideas (pause and answer, then the answers), and say what the viewer can now do that they could not before the level.`] : []),
    opts.previous ? `It follows the episode on “${opts.previous}”: recap that in 30 seconds at the start and build on it.` : "It is the first episode: say what the whole series will cover and that it is free, from zero, in one line.",
    opts.next ? `End by saying the next episode is “${opts.next}”, and why it matters for building an agent.` : "It is the last episode: end by summing up the whole series.",
    ...(opts.cover ? [`The thumbnail says “${opts.cover}”: the first 30 seconds must deliver on it.`] : []),
    "Write it in your own words and examples for our audience (Indians in Singapore and India, working professionals, students and developers); use only facts you can stand behind.",
  ].join("\n");
}
