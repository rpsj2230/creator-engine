// The technical track: every month one of the suggested campaigns explains
// how modern AI systems are actually built, a few topics at a time, so the
// channel keeps a steady line of technical teaching beside the everyday
// posts. The owner can change the list in Settings. Pure and tested.

export const TECH_TOPICS_ACTION = "brand.tech_topics";
export const TECH_TOPICS_PER_MONTH = 3;

export const DEFAULT_TECH_TOPICS = [
  "How an AI agent is built: the model, its tools, its memory and the loop that ties them together",
  "RAG (retrieval-augmented generation): how it works and when to use it",
  "Embeddings: turning text into numbers that capture meaning",
  "Vector databases: storing and searching embeddings (for example pgvector, Qdrant, Pinecone)",
  "LLM basics: tokens, the context window, temperature and why models hallucinate",
  "LangGraph: building an agent as a graph of steps that share state",
  "Agentic patterns: ReAct, planner and executor, reflection, and teams of agents",
  "Tool use and MCP (Model Context Protocol): letting a model call APIs safely",
  "Evaluating AI systems: test sets, model judges and checking nothing got worse",
  "Prompting, RAG or fine-tuning: choosing the right approach",
  "Guardrails, safety and data privacy in AI apps",
  "Cost and speed: choosing models, caching and routing between them",
];

// The owner's list (one topic per line), or the default.
export function parseTechTopics(raw: unknown): string[] {
  const list = (raw as { topics?: unknown } | null)?.topics;
  if (!Array.isArray(list)) return DEFAULT_TECH_TOPICS;
  const clean = list.filter((t): t is string => typeof t === "string").map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => t.length >= 3).slice(0, 40);
  return clean.length > 0 ? clean : DEFAULT_TECH_TOPICS;
}

export function topicsFromText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((t) => t.replace(/^[\s\-•*\d.)]+/, "").replace(/\s+/g, " ").trim())
    .filter((t) => t.length >= 3)
    .slice(0, 40);
}

// This month's topics: the list taken a few at a time, moving on each month
// and starting again at the top when it runs out.
export function techTopicsFor(monthIso: string, topics: string[], count = TECH_TOPICS_PER_MONTH): string[] {
  if (topics.length === 0) return [];
  const [year, month] = monthIso.split("-").map(Number);
  const index = (year * 12 + (month - 1)) * count;
  return Array.from({ length: Math.min(count, topics.length) }, (_, i) => topics[(index + i) % topics.length]);
}

// The rule added to the monthly campaign plan.
export function techTrackRule(topics: string[]): string {
  if (topics.length === 0) return "";
  return [
    "Technical track (required): one of the campaigns must be a technical deep-dive that explains how modern AI systems are built, for working professionals in India and Singapore who use AI but have not built with it. This month it covers:",
    ...topics.map((t) => `- ${t}`),
    "Explain each idea plainly and accurately: what it is, how it works step by step, when to use it and when not to, and one small concrete example. No hype, no invented numbers, benchmarks or quotes; name only well-established tools. Use the approved pillar about AI, agents or automation (the closest one there is). Its idea titles should mix short explainer videos and carousels, and build from basics to more advanced. Do not repeat a technical topic already posted in the last six months; go one level deeper instead.",
  ].join("\n");
}

// The technical news the app follows by itself, so the technical campaign
// picks up what is new (techniques, frameworks, model changes) rather than
// only working through the list. Each is a news search read every day.
export const TECH_SOURCE_PREFIX = "Tech: ";
export const TECH_NEWS_TOPICS = [
  "AI agents",
  "large language models",
  "retrieval augmented generation",
  "vector database",
  "LangGraph",
  "Model Context Protocol",
  "AI engineering",
  "open source LLM",
];

// The rule added to the monthly campaign plan. `research` is recent technical
// news; the list of topics is a starting point, not a limit.
export function techTrackRuleWithResearch(topics: string[], research: string[]): string {
  const base = techTrackRule(topics);
  if (!base) return "";
  return [
    base.replace("This month it covers:", "Starting topics for this month (a starting point, not a limit):"),
    research.length > 0
      ? `Recent technical news to draw on (choose what is genuinely new or useful: a new technique, framework, model ability or common mistake; explain it, do not just report it):\n${research.slice(0, 20).map((r) => `- ${r}`).join("\n")}`
      : "",
    "Pick the three topics that will teach the audience the most this month: at least one should be new or in the news, and at most one may repeat a starting topic already covered (going one level deeper). Add new technical subjects freely when the news shows them.",
  ]
    .filter(Boolean)
    .join("\n");
}
