// Series: recurring formats with a fixed name, promise, opening and sign-off,
// numbered episodes and a steady rhythm, so a viewer who liked one comes back
// for the next. An episode is a post whose title starts with the series name
// and its number ("AI in 60 Seconds #4: What is RAG?"); nothing else marks
// it, so planners, writers, ChatGPT and the owner all use the same form.
// The planners give each series its episodes every week or fortnight; the
// writer follows the series rules; the cover carries the series label; the
// caption the series hashtag. Pure and tested.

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
      "Chatbot vs agent", "What is a context window?", "What are tokens?", "What is fine-tuning?", "What is an AI hallucination?", "What is MCP?",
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
  {
    key: "ai-basics-to-advanced",
    name: "AI from Basics to Advanced",
    promise: "A complete course in weekly long videos: one AI topic each week, from what AI is to building agents and an AI career, explained from zero for beginners and deep enough for developers.",
    pillars: /\b(ai|tech|automation|productivity|tools?)\b/i,
    format: "long_video",
    perWeek: 1,
    opening: "Open with “Episode <number> of AI from Basics to Advanced” and the one question this episode answers, then a 30-second recap of the previous episode's key idea and how today's topic builds on it.",
    closing: "End with a recap of the three things to remember, one small exercise the viewer can try today, then: “Next episode: <next topic>. Subscribe so you don't miss it.”",
    hashtag: "AIBasicsToAdvanced",
    auto: true,
    // In learning order: each episode builds on the one before.
    ideas: [
      "What AI really is, and what it is not",
      "Machine learning: how computers learn from examples",
      "Deep learning and neural networks, without the maths",
      "Generative AI and LLMs: how ChatGPT writes",
      "Prompt engineering: getting reliable answers",
      "Embeddings and vector databases: how AI finds meaning",
      "RAG: giving AI your own documents",
      "NLP: how AI reads and understands text",
      "Computer vision: how AI sees images",
      "Training and fine-tuning a model",
      "The AI toolkit: LangChain, PyTorch and TensorFlow explained",
      "Function calling and workflow automation",
      "AI agents: from chatbot to assistant that acts",
      "Multi-agent systems: AI teams that work together",
      "MLOps and LLMOps: running AI in real products",
      "Your AI career roadmap, with real projects to build",
    ],
  },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Which series a title belongs to, and its episode number.
export function seriesOf(title: string | null | undefined): { key: string; name: string; episode: number } | null {
  const t = (title ?? "").trim();
  for (const s of SERIES) {
    const m = new RegExp(`^${escape(s.name)}\\s*#\\s*(\\d{1,4})\\b`, "i").exec(t);
    if (m) return { key: s.key, name: s.name, episode: Number(m[1]) };
  }
  return null;
}

export const seriesByKey = (key: string): Series | undefined => SERIES.find((s) => s.key === key);

// The title of an episode: "AI in 60 Seconds #4: What is RAG?"
export function episodeTitle(series: Series, episode: number, topic: string): string {
  const clean = topic.replace(new RegExp(`^${escape(series.name)}\\s*(#\\s*\\d+)?\\s*[:\\-–—]?\\s*`, "i"), "").trim();
  return `${series.name} #${episode}: ${clean}`;
}

// The topic of an episode, without the series name and number.
export const episodeTopic = (title: string): string => title.replace(/^[^:]*#\s*\d+\s*[:\-–—]\s*/, "").trim();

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

// The small label on the cover and thumbnail: "AI IN 60 SECONDS · #4".
export function seriesLabel(title: string): string | null {
  const s = seriesOf(title);
  return s ? `${s.name.toUpperCase()} · #${s.episode}` : null;
}

// The series hashtag, for the caption.
export function seriesHashtag(title: string): string | null {
  const found = seriesOf(title);
  return found ? (seriesByKey(found.key)?.hashtag ?? null) : null;
}

// The next episode of a course series (made in order by the weekly job): its
// number, topic, and the topics before and after it. Null when all are done.
export function nextCourseEpisode(series: Series, titles: readonly string[]): { episode: number; topic: string; previous: string | null; next: string | null } | null {
  const done = new Set(titles.filter((t) => seriesOf(t)?.key === series.key).map((t) => episodeTopic(t).toLowerCase()));
  const index = series.ideas.findIndex((idea) => !done.has(idea.toLowerCase()));
  if (index < 0) return null;
  const episode = nextEpisodes(titles).get(series.key) ?? index + 1;
  return { episode, topic: series.ideas[index], previous: index > 0 ? series.ideas[index - 1] : null, next: series.ideas[index + 1] ?? null };
}
