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
    promise: "A free weekly course in long videos that takes a complete beginner from zero to building AI agents on their own: each episode teaches one idea from scratch and ends with something the viewer does themselves, and together they build one working AI agent, part by part.",
    pillars: /\b(ai|tech|automation|productivity|tools?)\b/i,
    format: "long_video",
    perWeek: 1,
    opening: "Open with the one question this episode answers and what the viewer will be able to do by the end, then “This is AI Decoded: From Zero to Agents, episode <number>, level <level> of 7: <level name>.”, then a 30-second recap of the previous episode and how today's part builds on it.",
    closing: "End with the three things to remember, the agent so far, today's hands-on step (the build-along page is linked in the description), then: “Next on AI Decoded: <next topic>. Subscribe so you don't miss it.”",
    hashtag: "AIDecoded",
    auto: true,
    levels: [
      { name: "Start from zero", short: "ZERO", goal: "what AI is and how a machine learns, with no jargon, no maths and no code" },
      { name: "The brain", short: "THE BRAIN", goal: "the language model at the centre of every AI agent: how it thinks and how to talk to it" },
      { name: "Your workshop", short: "YOUR WORKSHOP", goal: "the few tools needed to build: just enough Python, a free notebook and a first AI program" },
      { name: "Memory and senses", short: "MEMORY & SENSES", goal: "how an agent remembers your own information and takes in text, images and sound" },
      { name: "Hands and mind", short: "HANDS & MIND", goal: "how an AI stops only talking and starts doing things on its own" },
      { name: "Build agents", short: "BUILD AGENTS", goal: "putting every part together into a working agent, then building faster and with a team" },
      { name: "Real-world agents", short: "REAL WORLD", goal: "making agents reliable, safe and affordable, and putting them in front of real people" },
    ],
    // The agent the series builds, in the order it works: it takes a request
    // in (senses), recalls what it knows (memory), decides (brain), acts with
    // tools (hands), checks and repeats (loop), within limits (guardrails).
    parts: ["Senses", "Memory", "Brain", "Hands", "Loop", "Guardrails"],
    // The same tools all the way through, so every episode's code continues
    // the last one and nothing has to be bought.
    stack: "Python in Google Colab (free, in the browser, nothing to install). One AI model through the openai Python package pointed at a free OpenAI-compatible provider (for example Google AI Studio or Groq), so the same code works with any of them by changing the address, the model name and the key; the key is kept in Colab's Secrets panel and read with google.colab.userdata, never typed into the code. Embeddings run inside the notebook with sentence-transformers; the vector database is Chroma; the web page is Gradio. No paid service is needed.",
    project: "Every viewer builds one project through the series: a personal research assistant that answers from their own notes, looks things up, reads pictures and documents, plans its own steps, works in a team, passes tests, stays within safe limits and runs on a web page others can use. Each build episode adds one ability to the same notebook.",
    course: [
      {
        level: 1,
        topic: "What AI really is: the one map that makes everything click",
        cover: "AI explained in one map",
        outcome: "explain how AI, machine learning, deep learning, generative AI and AI agents fit together, and what the agent built in this series will do",
        practice: { kind: "try", task: "Pause and place six everyday apps on the map (a maps app, a spam filter, film recommendations, face unlock, ChatGPT, a voice assistant), then check against the answers shown on screen." },
        teach: "Draw the map of AI as circles inside circles: AI, then machine learning, then deep learning, then generative AI, and show where AI agents sit on it. What AI can and cannot do today, with everyday examples. Show the path of the series (seven levels, from zero to building agents) and the agent every viewer will build, and promise that by the last episode they can build one on their own.",
      },
      {
        level: 1,
        topic: "How machines learn: the idea behind every AI, step by step",
        cover: "How machines actually learn",
        outcome: "explain how a machine learns from examples, and train a small model of their own in the browser",
        practice: { kind: "try", task: "Train an image model in a few minutes with Google's free Teachable Machine in the browser (no code): two classes, a few examples each, test it, then show it something unlike its examples and see it get confused." },
        teach: "Learning from examples instead of hand-written rules: data, training, testing and prediction, walked through one simple example. Supervised, unsupervised and reinforcement learning, one everyday example each. Why the quality of the data decides how good the AI is.",
      },
      {
        level: 1,
        topic: "Neural networks: how AI's brain works, without a single equation",
        cover: "AI's brain, zero maths",
        outcome: "describe what neurons, layers and weights do, and watch a neural network learn",
        practice: { kind: "try", task: "Open TensorFlow Playground in the browser (free, no sign-up): train a network, add a layer, change the learning rate, and watch the picture it draws change." },
        teach: "Neurons as tiny decision-makers, layers, weights, and learning by correcting mistakes, shown with one picture-friendly example. Why deep learning took off (lots of data, fast chips). Where it is used today: faces, voice, translation. This is the material our agent's brain is made of.",
      },
      {
        level: 2,
        topic: "How ChatGPT really writes, and why it confidently makes things up",
        cover: "Why ChatGPT makes things up",
        outcome: "explain tokens, next-word prediction, the context window and temperature, and spot when an answer may be made up",
        practice: { kind: "try", task: "Paste a sentence into a free online tokenizer to see how it is split into tokens; then ask any free AI chatbot about something it cannot know (such as yesterday's local news) and notice how it answers." },
        teach: "Tokens, predicting the next word, training on huge amounts of text, the context window and temperature, each with an analogy. Why made-up answers (hallucinations) happen and three practical ways to reduce them. The language model is the agent's brain.",
        adds: "Brain",
      },
      {
        level: 2,
        topic: "Prompts that work: the 5-part structure for reliable AI answers",
        cover: "Prompts that actually work",
        outcome: "write prompts with a role, task, context, examples and output format that give consistent answers",
        practice: { kind: "try", task: "In any free AI chatbot, rebuild one weak prompt with the five parts and compare the answers. Save your best prompt: it becomes your assistant's instructions in episode 8." },
        teach: "The five parts of a strong prompt: role, task, context, examples and output format, with a weak prompt rebuilt part by part. Zero-shot versus few-shot prompting, asking for step-by-step reasoning, and the system prompt as the agent's standing instructions.",
      },
      {
        level: 2,
        topic: "Teaching AI new skills: fine-tuning, and when it is worth it",
        cover: "Teach AI new skills",
        outcome: "choose between a better prompt, looking things up and fine-tuning for a task, and recognise what training data looks like",
        practice: { kind: "try", task: "Write ten example question-and-answer pairs for a task you care about, in the format fine-tuning uses, then decide whether a prompt with three of them would already be enough." },
        teach: "Pre-training, fine-tuning and simply writing a better prompt, compared in a table on cost, effort and when to use each. What training examples look like. Where PyTorch and TensorFlow fit in. When a business should not fine-tune.",
      },
      {
        level: 3,
        topic: "Just enough Python to build AI agents, in one video",
        cover: "Just enough Python for AI",
        outcome: "read and change short Python programs: variables, lists, dictionaries, functions, loops, if, and JSON",
        practice: { kind: "build", task: "In a free Google Colab notebook, run and change small exercises: a list of notes, a dictionary that describes a tool, a function, a loop that stops on a condition, and reading JSON. Each is a piece the agent uses later." },
        teach: "Only the Python an agent needs, each idea shown with the agent job it does later: variables and text, lists (a list of notes), dictionaries (a tool call), functions (a tool), loops and if (the agent loop and its stop rule), and JSON (how models and tools exchange data). How to run a cell in Google Colab and read an error message without fear.",
      },
      {
        level: 3,
        topic: "Your first AI program: talk to an AI model in 10 lines of Python",
        cover: "Your first AI program",
        outcome: "send messages to an AI model from code, keep an API key safe, use a system prompt and get answers back as JSON",
        practice: { kind: "build", task: "Start the build-along notebook: get a free API key, store it in Colab's Secrets, send a first message, add your system prompt from episode 5 and ask for the answer as JSON. Your assistant can now answer questions, following your instructions." },
        teach: "What an API is, in plain words. Getting a free API key and keeping it secret. The parts of a request: model, messages (system, user, assistant), temperature. Reading the reply. Asking for JSON so a program can use the answer. Why the model forgets between calls unless you send the conversation again.",
      },
      {
        level: 4,
        topic: "How AI understands meaning: embeddings, made visual",
        cover: "How AI finds meaning",
        outcome: "turn text into embeddings and find the notes closest in meaning to a question",
        practice: { kind: "build", task: "Turn ten of your own notes into embeddings with a free model that runs inside the notebook, and write a search that returns the three notes closest in meaning to any question. Your assistant can now find the right note." },
        teach: "Words and documents turned into points on a map of meaning, where similar meanings sit close together. Measuring closeness (cosine similarity) in plain words. Similarity search, and what a vector database stores and why. This is how the agent's memory finds the right information.",
      },
      {
        level: 4,
        topic: "Give AI a memory: build RAG over your own documents",
        cover: "AI that knows your files",
        outcome: "build a RAG pipeline that answers from their own documents and shows its sources",
        practice: { kind: "build", task: "Store your notes in Chroma, fetch the best pieces for a question, and have the model answer only from them, naming the note it used and saying so when the notes do not cover the question." },
        teach: "The RAG pipeline as a flow: load, chunk, embed, store, search, answer with sources. Why it cuts down made-up answers. RAG versus fine-tuning in a table. Common mistakes: badly cut chunks, out-of-date documents, and answering when nothing relevant was found.",
        adds: "Memory",
      },
      {
        level: 4,
        topic: "Giving AI eyes and ears: how it reads, sees and listens",
        cover: "AI's eyes and ears",
        outcome: "send images and documents to a model that can see, and turn speech into text",
        practice: { kind: "build", task: "Give your assistant a picture to read (a receipt or a slide) and a PDF page, and turn a short voice note into text it can work with." },
        teach: "How AI understands text (natural language processing), how it sees images (computer vision) and how it turns speech into text and back. Models that take several kinds of input at once (multimodal), with everyday examples, and their limits.",
        adds: "Senses",
      },
      {
        level: 5,
        topic: "Giving AI hands: how it uses tools, apps and APIs",
        cover: "AI that uses tools",
        outcome: "describe tools to a model, let it choose them, run them and send back the results",
        practice: { kind: "build", task: "Give your assistant two tools, a calculator and a Wikipedia lookup (free, no key), describe each one clearly, and handle the model's requests to use them." },
        teach: "Function calling as a flow: the model picks a tool and its inputs, your program runs it, the result goes back to the model. Why clear tool names and descriptions matter. What happens when a tool fails. What MCP is, in one line, as a standard way to plug tools in.",
        adds: "Hands",
      },
      {
        level: 5,
        topic: "Automation or AI agent? The one difference that matters",
        cover: "Automation vs AI agent",
        outcome: "tell when a fixed workflow is the better choice and when an agent is",
        practice: { kind: "build", task: "Build one task twice: first as a fixed three-step workflow, then as a model that chooses its own steps, and compare the results, the cost and what can go wrong." },
        teach: "Workflow automation follows fixed steps a person designed (tools such as Zapier, Make and n8n); an AI agent is given a goal and decides the steps itself. Compare them in a table on cost, reliability, flexibility and when to use which. Brain plus hands plus fixed steps is automation; add a goal and a loop and it becomes an agent, which is the next episode.",
      },
      {
        level: 5,
        topic: "Inside an AI agent's mind: build the plan, act, check loop from scratch",
        cover: "How an AI agent thinks",
        outcome: "write the agent loop themselves: plan, act with a tool, check the result, repeat, and stop",
        practice: { kind: "build", task: "Write the loop in about forty lines with no framework: the model plans, calls tools, reads the results, decides whether the task is done, and stops at a step limit. Your assistant now works on its own." },
        teach: "The loop as a flow: understand the goal, plan the steps, act with a tool, check the result, then repeat or finish. Keeping track of the steps so far (short-term memory). How an agent knows when to stop, and why every loop needs a step limit. One worked example from start to finish.",
        adds: "Loop",
      },
      {
        level: 6,
        topic: "Build your first complete AI agent, step by step",
        cover: "Build your first AI agent",
        outcome: "connect memory, senses, tools and the loop into one working agent",
        practice: { kind: "build", task: "Connect everything into one research assistant: given a question, it searches your notes and Wikipedia, does any maths, and writes a short report with its sources." },
        teach: "Planning an agent before coding it: its goal, its tools, its memory and its stop rule. Connecting the parts built so far, one at a time, testing after each. Reading the agent's steps to see why it did what it did. The three most common bugs and how to find them.",
      },
      {
        level: 6,
        topic: "Agent frameworks explained: rebuild your agent with LangGraph",
        cover: "Your agent, with LangGraph",
        outcome: "explain what frameworks such as LangChain and LangGraph do for you, and when not to use one",
        practice: { kind: "build", task: "Rebuild the assistant from episode 15 as a LangGraph graph, and compare the two versions side by side." },
        teach: "What a framework gives you (ready-made loops, memory, tool handling, retries) and what it costs (more to learn, less control). LangChain and LangGraph in plain words: a graph of steps with a shared state. When building it yourself is the better choice.",
      },
      {
        level: 6,
        topic: "AI agents as a team: build a multi-agent system",
        cover: "AI agents working as a team",
        outcome: "split a task across a planner, a researcher and a writer, and pass work between them",
        practice: { kind: "build", task: "Turn your assistant into a team of three: a planner that breaks the question down, a researcher that uses the tools, and a writer that produces the report." },
        teach: "Why work is split across several agents: roles, handing work from one to the next, and a manager agent. When one agent is enough. The extra cost and the ways teams of agents go wrong, such as agents repeating each other or going round in circles.",
        diagram: "After teaching today's idea, show our agent as one member of a team: include one short scene that says exactly: “Here is our agent team: Planner, Researcher, Writer.”, then one sentence on what each does.",
      },
      {
        level: 7,
        topic: "Is your AI agent any good? How to test and improve it",
        cover: "Test your AI agent",
        outcome: "build a test set, score their agent's answers and fix its weakest point",
        practice: { kind: "build", task: "Write ten test questions with the answers you expect, run your assistant on them, score the results automatically, and improve one weak spot." },
        teach: "Why agents need tests: the same question can get different answers. Building a small test set, scoring answers (exact checks, and a model as the judge), tracking the score as you change things, and reading failures to find the cause.",
      },
      {
        level: 7,
        topic: "Guardrails: make your AI agent safe, reliable and affordable",
        cover: "AI agents that don't break",
        outcome: "add limits, human approval and cost control to an agent, and protect private data",
        practice: { kind: "build", task: "Add a step and cost limit, ask for your approval before any risky action, refuse requests it must not carry out, and log every step it takes." },
        teach: "Guardrails: what the agent may and may not do, a person's approval before risky steps, limits on steps and spending, protecting private data and keys, and keeping a log. What MLOps and LLMOps mean, in plain words.",
        adds: "Guardrails",
      },
      {
        level: 7,
        topic: "Ship it: put your AI agent online for anyone to use",
        cover: "Put your AI agent online",
        outcome: "turn their agent into a web page and host it for free",
        practice: { kind: "build", task: "Wrap your assistant in a Gradio web page, keep the key secret, and publish it on free hosting such as Hugging Face Spaces so others can try it." },
        teach: "From notebook to app: a simple web page around the agent, keeping the key secret on the server, free hosting, and what to watch once real people use it (cost, errors, abuse).",
      },
      {
        level: 7,
        topic: "Your own agent from a blank page, and your roadmap from here",
        cover: "Your zero-to-agents roadmap",
        outcome: "design and build an agent for their own problem without following a tutorial",
        practice: { kind: "build", task: "Use the agent design canvas (problem, users, tools, memory, loop, guardrails, tests) to plan your own agent, then build its first version." },
        teach: "Recap the whole agent part by part, naming the episode that built each one. The agent design canvas, filled in live for a new problem. Five project ideas from easiest to hardest, a learning path for beginners and one for developers, and the skills that matter most for jobs in AI.",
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

// The address of a course's public pages (the course, or one episode's
// build-along page), relative to the app.
export const learnPath = (series: Series, episode?: number): string => `/learn/${series.key}${episode ? `/${episode}` : ""}`;

// The lines a course episode's YouTube description ends with: its
// build-along page and the whole course.
export function courseLinkLines(title: string | null | undefined, base: string | null): string {
  const found = courseEpisodeOf(title);
  const n = seriesOf(title)?.episode;
  if (!found || !n || !base) return "";
  return [`Build along: the steps, the complete code, a notebook and a quiz: ${base}${learnPath(found.series, n)}`, `The full free course, from zero to building AI agents: ${base}${learnPath(found.series)}`].join("\n");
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
