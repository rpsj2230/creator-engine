// A course released on a calendar (series.ts: `everyDays`, `trailer`): a
// trailer on the launch day that shows every episode, then one episode
// every `everyDays` days.
//
// The owner sets the launch day once. Before they approve the trailer (their
// go-ahead) only the trailer and the first PREVIEW_EPISODES episodes are
// written, so they can review the course before any money or time is spent
// on the rest. Once the trailer is approved, the app keeps AHEAD episodes
// written ahead of their dates, one new post at a time. Every post still
// goes through the usual approval: nothing is published without the owner.
// Pure: tested directly.

import { episodeTitle, nextCourseEpisode, seriesOf, type Series } from "./series";

export const COURSE_LAUNCH_ACTION = "course.launch";
export const PREVIEW_EPISODES = 2;
export const AHEAD = 4;

export type CourseLaunch = { series: string; start: string };
export type CoursePost = { title: string; status: string; date: string | null };
export type CourseStep = { kind: "trailer"; title: string; date: string } | { kind: "episode"; episode: number; index: number; title: string; date: string } | null;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function parseLaunch(details: unknown): CourseLaunch | null {
  const d = (details ?? {}) as { series?: unknown; start?: unknown };
  return typeof d.series === "string" && typeof d.start === "string" && DAY.test(d.start) ? { series: d.series, start: d.start } : null;
}

// The planned date of every part of the course: the trailer, then each
// episode (for the owner to review, and for the trailer's promise).
export function courseCalendar(series: Series, start: string): { episode: number; title: string; date: string }[] {
  const every = series.everyDays ?? 7;
  const out = series.trailer ? [{ episode: 0, title: episodeTitle(series, 0, series.trailer.topic), date: start }] : [];
  for (const [i, e] of (series.course ?? []).entries()) out.push({ episode: i + 1, title: episodeTitle(series, i + 1, e.topic), date: addDays(start, (i + 1) * every) });
  return out;
}

// Whether the owner has given the go-ahead: the trailer is approved.
export const launchConfirmed = (posts: readonly CoursePost[]): boolean => posts.some((p) => seriesOf(p.title)?.episode === 0 && ["approved", "published"].includes(p.status));

// The next post to create for a launched course, or null when nothing is
// due yet: the trailer first; then each episode in order, dated
// `everyDays` after the one before (or on its planned day, whichever is
// later), never in the past, while fewer than the allowed number of
// episodes wait to be published.
// With `all`, the limits are lifted: every remaining episode is planned
// (when the owner asks for the whole course to be prepared at once).
export function nextCourseStep(series: Series, launch: CourseLaunch, posts: readonly CoursePost[], today: string, opts: { all?: boolean } = {}): CourseStep {
  const every = series.everyDays ?? 7;
  const mine = posts.filter((p) => seriesOf(p.title)?.key === series.key);
  const trailer = mine.find((p) => seriesOf(p.title)?.episode === 0);
  if (!trailer && series.trailer) {
    return { kind: "trailer", title: episodeTitle(series, 0, series.trailer.topic), date: launch.start < today ? today : launch.start };
  }
  const confirmed = launchConfirmed(mine);
  const episodes = mine.filter((p) => (seriesOf(p.title)?.episode ?? 0) >= 1);
  const waiting = episodes.filter((p) => p.status !== "published").length;
  const next = nextCourseEpisode(series, mine.map((p) => p.title));
  if (!next) return null;
  if (!opts.all && !confirmed && next.episode > PREVIEW_EPISODES) return null;
  if (!opts.all && waiting >= (confirmed ? AHEAD : PREVIEW_EPISODES)) return null;
  const last = mine.map((p) => p.date).filter((d): d is string => Boolean(d && DAY.test(d))).sort().pop() ?? launch.start;
  const planned = addDays(launch.start, next.episode * every);
  let date = planned > addDays(last, every) ? planned : addDays(last, every);
  if (date <= today) date = addDays(today, 1);
  return { kind: "episode", episode: next.episode, index: next.index, title: episodeTitle(series, next.episode, next.topic), date };
}

// What the trailer's writer is asked for: the whole course in about six
// minutes, every episode named, so anyone who watches it knows what they
// will learn and why to subscribe.
export function courseTrailerNote(series: Series): string {
  const course = series.course ?? [];
  const levels = series.levels ?? [];
  const every = series.everyDays ?? 7;
  const rhythm = every === 1 ? "every day" : every === 2 ? "every other day" : `every ${every} days`;
  return [
    `Make the trailer of our free YouTube course "${series.fullName ?? series.name}" (about 6 minutes, 900 to 1,100 spoken words, landscape, in chapters). Its job: show everything the course teaches, so that anyone who watches it knows exactly what they will learn, believes they can do it from zero, and subscribes.`,
    "The first 60 seconds must work on their own (they are also posted as a vertical teaser on Instagram and Facebook): a strong hook about AI agents, the promise (from complete beginner to building your own AI agent, step by step, free), and the shape of the course (30 episodes in 7 levels, with a hands-on step and a free build-along page for each).",
    `Then one chapter per level. For each, say “Level <number>: <name>”, one line on what the viewer will be able to do after it, then name its episodes in order using exactly these short names (they are drawn as boxes on screen as you say them), each with a few words on why it matters:`,
    ...levels.map((level, li) => {
      const eps = course.map((e, i) => ({ e, n: i + 1 })).filter(({ e }) => e.level === li + 1);
      return `- Level ${li + 1}, ${level.name} (${level.goal}): ${eps.map(({ e, n }) => `#${n} ${e.short} (by the end you can ${e.outcome})`).join("; ")}.`;
    }),
    `Show the agent every viewer will build, with one short scene that says exactly: “Here is the AI agent we will build together: ${(series.parts ?? []).join(", ")}.”, one plain sentence on each part.`,
    "Say how to take the course: watch in order (or jump to any episode: each one teaches its topic completely on its own), do each hands-on step with the free build-along page (steps, complete code, a notebook and a quiz), and use the free glossary that explains every AI term in plain words. Everything runs free in the browser: no paid tools.",
    `End with the release plan: the first episode arrives two days after this trailer and a new episode comes ${rhythm}; then the call to action: subscribe, turn on notifications, and comment which episode they want most.`,
    "Energetic and clear, never hype: no promises of jobs or money, only what the course really teaches. Explain any term you use in a few words. Write it in your own words for our audience (Indians in Singapore and India, working professionals, students and developers).",
  ].join("\n");
}
