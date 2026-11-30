// Series: recurring formats with a fixed name, promise, opening and sign-off,
// numbered episodes and a steady rhythm, so a viewer who liked one comes back
// for the next. An episode is a post whose title starts with the series name
// and its number ("AI in 60 Seconds #4: What is RAG?"); nothing else marks
// it, so planners, writers, ChatGPT and the owner all use the same form.
// The planners give each series its episodes every week or fortnight; the
// writer follows the series rules; the cover carries the series label; the
// caption the series hashtag. Pure and tested.

import { AI_DECODED } from "./course-ai-decoded";

export type Series = {
  key: string;
  name: string;
  // Who it is for and what each episode delivers, in one line.
  promise: string;
  // The topics it fits (matched against a pillar's name), for planners.
  pillars: RegExp;
  format: "short_video" | "carousel" | "long_video";
  // Episodes per week (0.5: one a fortnight).
  perWeek: number;
  // How every episode opens and ends, so the series is recognisable.
  opening: string;
  closing: string;
  hashtag: string;
  // Topics to draw on, in rough order (planners skip those already done).
  ideas: string[];
  // Made by the weekly long-video job, one episode a week in the order of
  // `ideas` (a course), not by the campaign planners.
  auto?: boolean;
  // The name said in full in the videos ("AI Decoded: From Zero to Agents");
  // titles use the short `name`.
  fullName?: string;
  // Where the series name and number go in a title: first ("AI in 60
  // Seconds #4: What is RAG?") or last, after what the episode teaches
  // ("RAG Explained: ... | AI Decoded #14").
  titleAt?: "start" | "end";
  // A course released on a calendar: a trailer on its launch day, then an
  // episode every `everyDays` days (course-launch-core.ts).
  everyDays?: number;
  trailer?: { topic: string; cover: string };
  // A course in levels, each episode with its cover words, what it must
  // teach and the part of the agent it adds (its `ideas` are the topics).
  levels?: CourseLevel[];
  parts?: string[];
  // The tools every episode uses, and the project the viewer builds.
  stack?: string;
  project?: string;
  course?: CourseEpisode[];
};

export type CourseLevel = { name: string; short: string; goal: string };
export type CourseEpisode = {
  level: number;
  topic: string;
  // The words on the thumbnail (up to 7 words, 42 characters).
  cover: string;
  // What the viewer can do after the episode ("By the end you can ...").
  outcome: string;
  // What the viewer does themselves: a no-code exercise ("try") or the next
  // step of the build-along project ("build"), with its code on the
  // episode's build-along page.
  practice: { kind: "try" | "build"; task: string };
  teach: string;
  // Its main subject in a few words, for the trailer's lists ("RAG").
  short: string;
  // The part of the agent this episode adds to the running agent diagram.
  adds?: string;
  // An agent-diagram instruction of its own, instead of the usual one.
  diagram?: string;
  // The key terms this episode introduces and explains in detail (each term
  // of the course is taught in exactly one episode), in plain words.
  terms: { term: string; meaning: string }[];
};

export const SERIES: Series[] = [
  {
    key: "ai-in-60",
    name: "AI in 60 Seconds",
    promise: "One AI idea or tool explained simply, with an everyday example, in under a minute.",
    pillars: /\b(ai|tech|automation|productivity|tools?)\b/i,
    format: "short_video",
    perWeek: 1,
    opening: "Open with the episode's question in plain words (for example “What is RAG, in 60 seconds?”), then an everyday analogy within the first two sentences.",
    closing: "End with a one-line recap, then: “Follow for the next AI in 60 Seconds.”",
    hashtag: "AIin60Seconds",
    ideas: [
      "What is an LLM?", "What is a prompt, really?", "What is RAG?", "What is a vector database?", "What are embeddings?", "What is an AI agent?",
      "Chat assistant vs AI agent", "What is a context window?", "What are tokens?", "What is fine-tuning?", "What is an AI hallucination?", "What is MCP?",
      "What is agentic AI?", "What is a workflow automation?", "What is multimodal AI?", "What is temperature in AI?",
    ],
  },
  {
    key: "nri-money-myths",
    name: "NRI Money Myths",
    promise: "One money belief NRIs commonly hold, tested against the facts, with what to do instead.",
    pillars: /\b(money|finance|nri|tax|savings?|invest\w*|remit\w*)\b/i,
    format: "short_video",
    perWeek: 1,
    opening: "Open with the myth exactly as people say it, in quotes, then “Myth.” and the one fact that breaks it.",
    closing: "End with what to do instead in one line, a reminder to check the official source for their own case, then: “Follow for the next NRI Money Myth.”",
    hashtag: "NRIMoneyMyths",
    ideas: [
      "“NRIs cannot keep a savings account in India”", "“Money sent home is always taxed”", "“NRE and NRO accounts are the same”",
      "“You must close your Indian accounts when you move abroad”", "“The cheapest remittance app is the one with no fee”", "“Fixed deposits in India are tax-free for NRIs”",
      "“You cannot invest in Indian mutual funds from abroad”", "“Gifts from parents abroad are always taxable”", "“You do not need to file an Indian tax return if you live abroad”",
      "“Buying property in India from abroad is not allowed”", "“Your Indian credit score does not matter once you leave”", "“Gold is the safest way to save for NRIs”",
    ],
  },
  AI_DECODED,
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Which series a title belongs to, and its episode number: the series name
// and number at the start ("AI in 60 Seconds #4: ...") or at the end
// ("... | AI Decoded #14").
export function seriesOf(title: string | null | undefined): { key: string; name: string; episode: number } | null {
  const t = (title ?? "").trim();
  for (const s of SERIES) {
    const m = new RegExp(`^${escape(s.name)}\\s*#\\s*(\\d{1,4})\\b`, "i").exec(t) ?? new RegExp(`[|–—-]\\s*${escape(s.name)}\\s*(?:#\\s*(\\d{1,4})|trailer)\\s*$`, "i").exec(t);
    // A course's trailer ("... | AI Decoded Trailer") is its episode 0.
    if (m) return { key: s.key, name: s.name, episode: m[1] === undefined ? 0 : Number(m[1]) };
  }
  return null;
}

// A pattern (for a database "ilike" search) that finds a series' episodes,
// or one episode; the results are checked with seriesOf.
export function seriesTitlePattern(series: Series, episode?: number): string {
  if (series.titleAt === "end") return episode === 0 ? `%| ${series.name} Trailer` : episode ? `%${series.name} #${episode}` : `%| ${series.name}%`;
  return episode ? `${series.name} #${episode}:%` : `${series.name} #%`;
}

export const seriesByKey = (key: string): Series | undefined => SERIES.find((s) => s.key === key);

// Whether a post belongs to a course released on its own calendar (a series
// with `everyDays`): its date is part of the course's rhythm, so campaign
// date tools (rebalance, re-spread) never move it.
export const onReleaseCalendar = (title: string | null | undefined): boolean => Boolean(seriesByKey(seriesOf(title ?? "")?.key ?? "")?.everyDays);

// The title of an episode: "AI in 60 Seconds #4: What is RAG?", or for a
// series named last, "RAG Explained: ... | AI Decoded #14".
export function episodeTitle(series: Series, episode: number, topic: string): string {
  const clean = episodeTopic(topic.replace(new RegExp(`^${escape(series.name)}\\s*(#\\s*\\d+)?\\s*[:\\-–—]?\\s*`, "i"), ""));
  if (series.titleAt === "end") return episode === 0 ? `${clean} | ${series.name} Trailer` : `${clean} | ${series.name} #${episode}`;
  return `${series.name} #${episode}: ${clean}`;
}

// The topic of an episode, without the series name and number.
export const episodeTopic = (title: string): string =>
  title
    .replace(/^[^:]*#\s*\d+\s*[:\-–—]\s*/, "")
    .replace(/\s*[|–—-]\s*[^|–—]*(#\s*\d+|\btrailer)\s*$/i, "")
    .trim();

// The next episode number of each series, from the titles made so far.
export function nextEpisodes(titles: readonly string[]): Map<string, number> {
  const out = new Map<string, number>(SERIES.map((s) => [s.key, 1]));
  for (const t of titles) {
    const s = seriesOf(t);
    if (s && s.episode + 1 > (out.get(s.key) ?? 1)) out.set(s.key, s.episode + 1);
  }
  return out;
}

// How many episodes of a series belong in a span of days.
export const episodesIn = (series: Series, days: number): number => Math.max(series.perWeek >= 1 ? 1 : 0, Math.round((days / 7) * series.perWeek));

// The series rules a planner is given: each series, its next numbers, how
// many episodes the span needs, the topics already done, and the title form.
export function seriesPlanRule(opts: { titles: readonly string[]; days: number; pillars?: readonly string[] }): string {
  const next = nextEpisodes(opts.titles);
  const done = new Set(opts.titles.map((t) => episodeTopic(t).toLowerCase()));
  const live = SERIES.filter((s) => !s.auto && (!opts.pillars || opts.pillars.length === 0 || opts.pillars.some((p) => s.pillars.test(p))));
  if (live.length === 0) return "";
  const lines = [
    "SERIES (recurring formats that bring viewers back): plan these episodes among the posts, spread through the dates, each titled exactly “<Series name> #<number>: <topic>”, numbers in order with no gaps:",
  ];
  for (const s of live) {
    const count = episodesIn(s, opts.days);
    if (count === 0) continue;
    const n = next.get(s.key) ?? 1;
    const fresh = s.ideas.filter((i) => !done.has(i.toLowerCase())).slice(0, 6);
    lines.push(`- ${s.name} (${s.format.replace("_", " ")}, ${s.perWeek >= 1 ? `${s.perWeek} a week` : "one a fortnight"}): ${count} episode${count === 1 ? "" : "s"}, numbered from #${n}. ${s.promise}${fresh.length ? ` Topics not done yet: ${fresh.join("; ")}.` : ""}`);
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

// The rules a writer follows for an episode.
export function seriesWriteRule(title: string): string {
  const found = seriesOf(title);
  const s = found ? seriesByKey(found.key) : undefined;
  if (!found || !s) return "";
  return [
    `SERIES EPISODE: this is ${s.name} #${found.episode}. ${s.promise}`,
    `Opening: ${s.opening}`,
    `Closing: ${s.closing}`,
    "Keep the series' shape the same every episode (viewers come back for it), and keep this episode to its one topic.",
  ].join("\n");
}

// The small label on the cover and thumbnail: "AI IN 60 SECONDS · #4"; a
// course episode adds its level ("AI DECODED · #4 · THE BRAIN"), so the
// thumbnails show the path from zero to agents.
export function seriesLabel(title: string): string | null {
  const s = seriesOf(title);
  if (!s) return null;
  if (s.episode === 0) return `${s.name.toUpperCase()} · TRAILER`;
  const base = `${s.name.toUpperCase()} · #${s.episode}`;
  const found = courseEpisodeOf(title);
  const level = found ? found.series.levels?.[found.lesson.level - 1] : undefined;
  return level ? `${base} · ${level.short}` : base;
}

// The course episode a title is (matched by its topic), if any.
export function courseEpisodeOf(title: string | null | undefined): { series: Series; lesson: CourseEpisode; index: number } | null {
  const found = seriesOf(title);
  const series = found ? seriesByKey(found.key) : undefined;
  if (!series?.course) return null;
  const topic = episodeTopic(title ?? "").toLowerCase();
  const index = series.course.findIndex((e) => e.topic.toLowerCase() === topic);
  return index >= 0 ? { series, lesson: series.course[index], index } : null;
}

// The address of a course's public pages (the course, or one episode's
// build-along page), relative to the app.
export const learnPath = (series: Series, episode?: number): string => `/learn/${series.key}${episode ? `/${episode}` : ""}`;

// The lines a course episode's YouTube description ends with: its
// build-along page and the whole course.
export function courseLinkLines(title: string | null | undefined, base: string | null): string {
  const trailer = courseTrailerOf(title);
  if (trailer && base) return [`The full free course, all ${trailer.course?.length ?? 0} episodes, with the code for every step: ${base}${learnPath(trailer)}`, `Every AI term explained simply: ${base}${learnPath(trailer)}/glossary`].join("\n");
  const found = courseEpisodeOf(title);
  const n = seriesOf(title)?.episode;
  if (!found || !n || !base) return "";
  return [`Build along: the steps, the complete code, a notebook and a quiz: ${base}${learnPath(found.series, n)}`, `The full free course, from zero to building AI agents: ${base}${learnPath(found.series)}`].join("\n");
}

// A course's trailer (its episode 0), if the title is one.
export function courseTrailerOf(title: string | null | undefined): Series | null {
  const found = seriesOf(title);
  const series = found?.episode === 0 ? seriesByKey(found.key) : undefined;
  return series?.trailer ? series : null;
}

// The thumbnail words planned for a course episode (or its trailer).
export const courseCover = (title: string | null | undefined): string | null => courseEpisodeOf(title)?.lesson.cover ?? courseTrailerOf(title)?.trailer?.cover ?? null;

// What a course episode shows of the agent the series builds: the parts
// added so far, in the order the agent uses them, said in one scene that
// the video draws as a flow (see courseVisualRule).
export function agentDiagramNote(series: Series, index: number): string {
  const course = series.course ?? [];
  const parts = series.parts ?? [];
  const lesson = course[index];
  if (!lesson || parts.length === 0) return "";
  if (lesson.diagram) return lesson.diagram;
  const addedAt = new Map<string, number>();
  course.forEach((e, i) => {
    if (e.adds) addedAt.set(e.adds, i);
  });
  const at = (p: string) => addedAt.get(p) ?? Number.POSITIVE_INFINITY;
  if (index === 0) return `Near the start, show where the series ends: include one short scene that says exactly: “Here is the AI agent we will build together: ${parts.join(", ")}.”, then one plain sentence on each part, and say each part gets its own episodes.`;
  const built = parts.filter((p) => at(p) <= index);
  const coming = parts.filter((p) => at(p) > index);
  if (built.length === 0) {
    const first = [...coming].sort((a, b) => at(a) - at(b))[0];
    return `Say our agent is still an empty outline: this episode lays the ground for its first part, the ${first.toLowerCase()}, which arrives in episode ${at(first) + 1}.`;
  }
  const today = lesson.adds ? ` (new today: ${lesson.adds})` : "";
  const next = coming.length > 0 ? ` Then say in one sentence what is still to come: ${coming.join(", ")}.` : " Then say every part is now in place.";
  return `After teaching today's idea, include one short scene that says exactly: “Here is our agent so far: ${built.join(", ")}.”${today}.${next}`;
}

// The extra rule for the visuals of a course episode: its agent scene is
// drawn as the same flow every week, one more box each time.
export function courseVisualRule(title: string | null | undefined): string {
  const trailer = courseTrailerOf(title);
  if (trailer) return `This is the trailer of ${trailer.fullName ?? trailer.name}. A scene that lists a level's episodes gets a "flow" board with exactly the episode names it says, in order (up to 6 boxes). A scene that says “Here is the AI agent we will build together” gets a "flow" board with exactly the parts it names. Use footage for the opening and the human moments.`;
  const found = courseEpisodeOf(title);
  if (!found) return "";
  const terms = found.lesson.terms.map((t) => t.term);
  return [
    `This is an episode of ${found.series.fullName ?? found.series.name}, a course that builds one AI agent part by part. A scene that says “Here is our agent so far”, “Here is the AI agent we will build”, “Here is our agent team” or “Here is the agent you can now build” gets a "flow" board with exactly the parts it names, in the order said; when it names only one part, a "term" board instead, with the term “Our agent so far” and that part as its meaning.`,
    ...(terms.length ? [`The episode teaches these key terms: ${terms.join("; ")}. The scene where the narration says what one of them means gets a "term" board with the term and its meaning in the narration's own words.`] : []),
  ].join("\n");
}

// Every key term of a course, with the episode (number) that teaches it.
export function courseGlossary(series: Series): { term: string; meaning: string; episode: number }[] {
  return (series.course ?? []).flatMap((e, i) => e.terms.map((t) => ({ ...t, episode: i + 1 })));
}

// The terms taught before an episode (by index): an episode that uses one
// explains it again in a line, for viewers who start there.
export function earlierTerms(series: Series, index: number): string[] {
  return (series.course ?? []).slice(0, Math.max(0, index)).flatMap((e) => e.terms.map((t) => t.term));
}

// The series hashtag, for the caption.
export function seriesHashtag(title: string): string | null {
  const found = seriesOf(title);
  return found ? (seriesByKey(found.key)?.hashtag ?? null) : null;
}

// The next episode of a course series (made in order by the weekly job): its
// number, topic, the topics before and after it, and (for a course in
// levels) its level, cover words, what it teaches and its agent scene. Null
// when all are done.
export type NextCourseEpisode = {
  episode: number;
  index: number;
  topic: string;
  previous: string | null;
  next: string | null;
  lesson: CourseEpisode | null;
  level: { number: number; total: number; name: string; goal: string } | null;
  // The last episode of its level (it ends with a level check).
  endsLevel: boolean;
  agent: string;
};
export function nextCourseEpisode(series: Series, titles: readonly string[]): NextCourseEpisode | null {
  const done = new Set(titles.filter((t) => seriesOf(t)?.key === series.key).map((t) => episodeTopic(t).toLowerCase()));
  const index = series.ideas.findIndex((idea) => !done.has(idea.toLowerCase()));
  if (index < 0) return null;
  const episode = nextEpisodes(titles).get(series.key) ?? index + 1;
  const lesson = series.course?.[index] ?? null;
  const lv = lesson && series.levels ? series.levels[lesson.level - 1] : undefined;
  return {
    episode,
    index,
    topic: series.ideas[index],
    previous: index > 0 ? series.ideas[index - 1] : null,
    next: series.ideas[index + 1] ?? null,
    lesson,
    level: lesson && lv ? { number: lesson.level, total: series.levels?.length ?? 0, name: lv.name, goal: lv.goal } : null,
    endsLevel: Boolean(lesson && series.course && (series.course[index + 1]?.level ?? Number.POSITIVE_INFINITY) !== lesson.level),
    agent: agentDiagramNote(series, index),
  };
}
