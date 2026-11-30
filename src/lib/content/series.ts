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
  // The name said in full in the videos ("AI Decoded: From Zero to Agents");
  // titles use the short `name`.
  fullName?: string;
  // A course in levels, each episode with its cover words, what it must
  // teach and the part of the agent it adds (its `ideas` are the topics).
  levels?: CourseLevel[];
  parts?: string[];
  course?: CourseEpisode[];
};

export type CourseLevel = { name: string; short: string; goal: string };
export type CourseEpisode = {
  level: number;
  topic: string;
  // The words on the thumbnail (up to 7 words, 42 characters).
  cover: string;
  teach: string;
  // The part of the agent this episode adds to the running agent diagram.
  adds?: string;
  // An agent-diagram instruction of its own, instead of the usual one.
  diagram?: string;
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
    key: "ai-decoded",
    name: "AI Decoded",
    fullName: "AI Decoded: From Zero to Agents",
    promise: "A weekly long-video course that takes a complete beginner from zero to building AI agents: each episode adds one part of an AI agent (its brain, memory, senses, hands, thinking loop and guardrails) until the viewer can build one. Clear for beginners, deep enough for developers.",
    pillars: /\b(ai|tech|automation|productivity|tools?)\b/i,
    format: "long_video",
    perWeek: 1,
    opening: "Open with the one question this episode answers, then “This is AI Decoded: From Zero to Agents, episode <number>, level <level> of 5: <level name>.”, then a 30-second recap of the previous episode and how today's part builds on it.",
    closing: "End with the three things to remember, the agent so far, one small exercise the viewer can try today, then: “Next on AI Decoded: <next topic>. Subscribe so you don't miss it.”",
    hashtag: "AIDecoded",
    auto: true,
    levels: [
      { name: "Start from zero", short: "ZERO", goal: "what AI is and how a machine learns, with no jargon and no maths" },
      { name: "The brain", short: "THE BRAIN", goal: "the language model at the centre of every AI agent: how it thinks and how to talk to it" },
      { name: "Memory and senses", short: "MEMORY & SENSES", goal: "how an agent remembers your own information and takes in text, images and sound" },
      { name: "Hands and mind", short: "HANDS & MIND", goal: "how an AI stops only talking and starts doing things on its own" },
      { name: "Build agents", short: "BUILD AGENTS", goal: "building, combining and running AI agents for real" },
    ],
    // The agent the series builds, in the order it works: it takes a request
    // in (senses), recalls what it knows (memory), decides (brain), acts with
    // tools (hands), checks and repeats (loop), within limits (guardrails).
    parts: ["Senses", "Memory", "Brain", "Hands", "Loop", "Guardrails"],
    course: [
      {
        level: 1,
        topic: "What AI really is: the one map that makes everything click",
        cover: "AI explained in one map",
        teach: "Draw the map of AI as circles inside circles: AI, then machine learning, then deep learning, then generative AI, and show where AI agents sit on it. What AI can and cannot do today, with everyday examples (a maps app, a spam filter, ChatGPT). Show the finished agent this series builds and promise that by episode 16 the viewer will understand every part of it and can build one.",
      },
      {
        level: 1,
        topic: "How machines learn: the idea behind every AI, step by step",
        cover: "How machines actually learn",
        teach: "Learning from examples instead of hand-written rules: data, training, testing and prediction, walked through one simple example. Supervised, unsupervised and reinforcement learning, one everyday example each. Why the quality of the data decides how good the AI is.",
      },
      {
        level: 1,
        topic: "Neural networks: how AI's brain works, without a single equation",
        cover: "AI's brain, zero maths",
        teach: "Neurons as tiny decision-makers, layers, weights, and learning by correcting mistakes, shown with one picture-friendly example. Why deep learning took off (lots of data, fast chips). Where it is used today: faces, voice, translation. This is the material our agent's brain is made of.",
      },
      {
        level: 2,
        topic: "How ChatGPT really writes, and why it confidently makes things up",
        cover: "Why ChatGPT makes things up",
        adds: "Brain",
        teach: "Tokens, predicting the next word, training on huge amounts of text, the context window and temperature, each with an analogy. Why made-up answers (hallucinations) happen and three practical ways to reduce them. The language model is the agent's brain.",
      },
      {
        level: 2,
        topic: "Prompts that work: the 5-part structure for reliable AI answers",
        cover: "Prompts that actually work",
        teach: "The five parts of a strong prompt: role, task, context, examples and output format, with a weak prompt rebuilt part by part. Zero-shot versus few-shot prompting, asking for step-by-step reasoning, and the system prompt as the agent's standing instructions.",
      },
      {
        level: 2,
        topic: "Teaching AI new skills: fine-tuning, and when it is worth it",
        cover: "Teach AI new skills",
        teach: "Pre-training, fine-tuning and simply writing a better prompt, compared in a table on cost, effort and when to use each. What training examples look like. Where PyTorch and TensorFlow fit in. When a business should not fine-tune.",
      },
      {
        level: 3,
        topic: "How AI understands meaning: embeddings, made visual",
        cover: "How AI finds meaning",
        teach: "Words and documents turned into points on a map of meaning, where similar meanings sit close together. Similarity search, and what a vector database stores and why. This is how the agent's memory will find the right information.",
      },
      {
        level: 3,
        topic: "Give AI a memory: how RAG answers from your own documents",
        cover: "AI that knows your files",
        adds: "Memory",
        teach: "The RAG pipeline as a flow: load, chunk, embed, store, search, answer with sources. Why it cuts down made-up answers. RAG versus fine-tuning in a table. Common mistakes: badly cut chunks and out-of-date documents.",
      },
      {
        level: 3,
        topic: "Giving AI eyes and ears: how it reads, sees and listens",
        cover: "AI's eyes and ears",
        adds: "Senses",
        teach: "How AI understands text (natural language processing), how it sees images (computer vision) and how it turns speech into text and back. Multimodal models that combine all three, with everyday examples.",
      },
      {
        level: 4,
        topic: "Giving AI hands: how it uses tools, apps and APIs",
        cover: "AI that uses tools",
        adds: "Hands",
        teach: "Function calling as a flow: the model picks a tool, the app runs it, the result goes back to the model. Examples: a calendar, a web search, a calculator, sending an email. Why clear tool descriptions matter. What MCP is, in one line.",
      },
      {
        level: 4,
        topic: "Automation or AI agent? The one difference that matters",
        cover: "Automation vs AI agent",
        teach: "Workflow automation follows fixed steps a person designed (tools such as Zapier, Make and n8n); an AI agent is given a goal and decides the steps itself. Compare them in a table on cost, reliability, flexibility and when to use which. Brain plus hands plus fixed steps is automation; add a goal and a loop and it becomes an agent, which is the next episode.",
      },
      {
        level: 4,
        topic: "Inside an AI agent's mind: the plan, act, check loop",
        cover: "How an AI agent thinks",
        adds: "Loop",
        teach: "The loop as a flow: understand the goal, plan the steps, act with a tool, check the result, then repeat or finish. Short-term and long-term memory, and how an agent knows when to stop. One worked example from start to finish, such as researching a topic and writing a summary. With this part, our agent works.",
      },
      {
        level: 5,
        topic: "Build your first AI agent, step by step",
        cover: "Build your first AI agent",
        teach: "Plan one small, useful agent (for example a research assistant that searches the web and writes a summary): choose the brain, write its instructions, give it one tool and a memory, and run the loop. What frameworks such as LangChain and LangGraph do for you. What to test first.",
      },
      {
        level: 5,
        topic: "AI agents as a team: how multi-agent systems work",
        cover: "AI agents working as a team",
        teach: "Why work is split across several agents: roles such as planner, researcher, writer and checker, handing work from one to the next, and a manager agent. When one agent is enough. The extra cost and the ways teams of agents go wrong.",
        diagram: "After teaching today's idea, show our agent as one member of a team: include one short scene that says exactly: “Here is our agent team: Planner, Researcher, Writer, Checker.”, then one sentence on what each does.",
      },
      {
        level: 5,
        topic: "From demo to the real world: reliable, safe and affordable agents",
        cover: "AI agents that don't break",
        adds: "Guardrails",
        teach: "Guardrails: what the agent may and may not do, and a person's approval before risky steps. Testing with real examples, watching it once it is live, keeping the cost down and protecting private data. What MLOps and LLMOps mean, in plain words.",
      },
      {
        level: 5,
        topic: "Your roadmap from zero to building AI agents, with 5 projects to try",
        cover: "Your zero-to-agents roadmap",
        teach: "Recap the whole agent part by part, naming the episode that built each one. A learning path for beginners and one for developers. Five projects to try, from easiest to hardest. The skills that matter most for jobs in AI.",
        diagram: "Near the end, include one short scene that says exactly: “Here is the agent you can now build: Senses, Memory, Brain, Hands, Loop, Guardrails.”, naming the episode for each part.",
      },
    ],
    ideas: [],
  },
];

// A course's topics come from its episodes.
for (const s of SERIES) if (s.course) s.ideas = s.course.map((e) => e.topic);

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

// The small label on the cover and thumbnail: "AI IN 60 SECONDS · #4"; a
// course episode adds its level ("AI DECODED · #4 · THE BRAIN"), so the
// thumbnails show the path from zero to agents.
export function seriesLabel(title: string): string | null {
  const s = seriesOf(title);
  if (!s) return null;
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

// The thumbnail words planned for a course episode.
export const courseCover = (title: string | null | undefined): string | null => courseEpisodeOf(title)?.lesson.cover ?? null;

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
  const found = courseEpisodeOf(title);
  if (!found) return "";
  return `This is an episode of ${found.series.fullName ?? found.series.name}, a course that builds one AI agent part by part. A scene that says “Here is our agent so far”, “Here is the AI agent we will build”, “Here is our agent team” or “Here is the agent you can now build” gets a "flow" board with exactly the parts it names, in the order said.`;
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
    agent: agentDiagramNote(series, index),
  };
}
