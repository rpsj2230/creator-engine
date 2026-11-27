// Organising Personal knowledge so it scales. Every fact carries topic tags
// from a fixed list ("topic:housing", "topic:food" ...), and the facts that
// say who the owner is carry "core". While there are few facts, every post
// sees all of them (best quality, cached cheaply). Past a threshold, each
// post is sent only its core profile, the owner's boundaries and the facts
// whose topics or words match the post, so 100,000 facts cost what 60 do.
// Pure: no network or database, so the rules are tested directly.

export const CORE_TAG = "core";
export const TOPIC_PREFIX = "topic:";
// Facts whose topics the AI has worked out (others get keyword topics).
export const TAGGED_MARK = "tagged";
// Above this many verified facts, posts get a selection instead of all.
export const RETRIEVAL_THRESHOLD = 300;
// How many facts a post gets besides its core profile and boundaries.
export const RELEVANT_LIMIT = 50;
export const CORE_LIMIT = 40;

// The topics, with the words that point to each. Kept short and broad so a
// fact and a post on the same subject land on the same topic.
export const TOPICS: Record<string, string[]> = {
  move: ["move", "moved", "moving", "relocat", "arrive", "arrived", "abroad", "nri", "emigrat", "first week", "first month", "newcomer", "settl"],
  housing: ["rent", "room", "flat", "hdb", "condo", "landlord", "lease", "deposit", "housemate", "agent fee", "listing", "apartment"],
  food: ["food", "eat", "lunch", "dinner", "breakfast", "hawker", "cook", "meal", "tiffin", "restaurant", "grocer", "spice", "vegetarian"],
  commute: ["commute", "mrt", "bus", "train", "transport", "travel to work", "ez-link", "grab", "taxi", "walk to"],
  work: ["office", "manager", "team", "colleague", "meeting", "workplace", "work culture", "boss", "hours", "work-life", "standup"],
  career: ["job", "career", "cv", "resume", "interview", "offer", "hiring", "recruit", "salary", "switch", "promotion", "linkedin", "skills"],
  workpass: ["work pass", "employment pass", "ep ", "s pass", "work permit", "visa", "mom", "compass", "dependant", "pr "],
  money: ["money", "budget", "save", "saving", "cost", "price", "expense", "bank", "deposit", "remit", "transfer", "tax", "cpf", "invest", "s$", "₹"],
  family: ["family", "parents", "mother", "father", "mom", "dad", "wife", "husband", "kids", "children", "sibling", "relatives", "video call", "home in india"],
  festivals: ["festival", "diwali", "holi", "eid", "christmas", "new year", "year-end", "pongal", "onam", "navratri", "rakhi", "celebrat"],
  community: ["friend", "circle", "community", "meetup", "lonely", "alone", "network", "neighbour", "colleagues outside"],
  culture: ["culture", "queue", "polite", "language", "singlish", "manners", "rule-following", "clean", "quiet", "differen"],
  language: ["hindi", "english", "hinglish", "translat", "accent", "tamil", "language"],
  health: ["health", "doctor", "clinic", "insurance", "gym", "sleep", "stress", "weather", "heat", "rain"],
  ai_tools: ["chatgpt", "claude", "gemini", "chatbot", "free ai", "ai tool", "prompt", "llm", "ai app", "copilot"],
  ai_building: ["agent", "rag", "vector", "embedding", "langgraph", "mcp", "pipeline", "automation", "model", "api"],
  studio: ["studio", "my agents", "reviewer", "review", "approve", "approval", "publish", "post", "content", "video", "script", "creator"],
  values: ["honest", "trust", "privacy", "never", "always", "boundary", "rule", "principle", "believe", "opinion"],
  daily_life: ["weekday", "weekend", "routine", "habit", "morning", "evening", "errand", "shopping", "daily"],
};
export const TOPIC_NAMES = Object.keys(TOPICS);

// The topics a piece of text is about, by its words.
export function topicsOf(text: string): string[] {
  const t = ` ${text.toLowerCase()} `;
  return TOPIC_NAMES.filter((topic) => TOPICS[topic].some((word) => t.includes(word)));
}

export const topicTag = (topic: string) => `${TOPIC_PREFIX}${topic}`;
export const topicsInTags = (tags: string[] | null | undefined) => (tags ?? []).filter((t) => t.startsWith(TOPIC_PREFIX)).map((t) => t.slice(TOPIC_PREFIX.length));

// The request to the AI to tag a batch of facts. Facts are numbered; the
// reply gives each its topics (from the list only) and whether it is core.
export function tagPrompt(facts: { title: string; body: string }[]): string {
  return [
    "Tag each of the creator's personal facts below so the right ones can be found for each post.",
    `Topics (use only these names, 1 to 4 per fact): ${TOPIC_NAMES.join(", ")}.`,
    "Mark a fact core when it says who the creator is in a way most posts may need: where they came from and when they moved, their work and field, their family situation, the languages they use, the purpose of their channel, and lasting values or boundaries. At most about one fact in six is core.",
    `Facts:\n${facts.map((f, i) => `${i + 1}. ${f.title}: ${f.body.slice(0, 400)}`).join("\n")}`,
    'Reply with only a JSON object: {"facts": [{"n": number, "topics": [string], "core": boolean}]}',
  ].join("\n\n");
}

export function parseTagReply(text: string, count: number): { topics: string[]; core: boolean }[] | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let data: unknown = null;
  for (let end = text.lastIndexOf("}"); end > start && data === null; end = text.lastIndexOf("}", end - 1)) {
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      data = null;
    }
  }
  const facts = (data as { facts?: unknown } | null)?.facts;
  if (!Array.isArray(facts)) return null;
  const out: { topics: string[]; core: boolean }[] = Array.from({ length: count }, () => ({ topics: [], core: false }));
  for (const f of facts as { n?: unknown; topics?: unknown; core?: unknown }[]) {
    const n = Number(f?.n);
    if (!Number.isInteger(n) || n < 1 || n > count) continue;
    const topics = Array.isArray(f.topics) ? [...new Set(f.topics.filter((t): t is string => typeof t === "string" && TOPIC_NAMES.includes(t)))].slice(0, 4) : [];
    out[n - 1] = { topics, core: f.core === true };
  }
  return out;
}

// A fact's tags after tagging: its own non-topic tags kept, the new topics
// (or, when the AI gave none, the topics its words point to), "core" when
// chosen, and the mark that it has been tagged.
export function retag(tags: string[] | null | undefined, fact: { title: string; body: string }, result: { topics: string[]; core: boolean } | null, keepCore: boolean): string[] {
  const own = (tags ?? []).filter((t) => !t.startsWith(TOPIC_PREFIX) && t !== TAGGED_MARK && t !== CORE_TAG);
  const topics = result && result.topics.length > 0 ? result.topics : topicsOf(`${fact.title} ${fact.body}`);
  const core = keepCore || Boolean(result?.core);
  return [...own, ...topics.map(topicTag), ...(core ? [CORE_TAG] : []), ...(result ? [TAGGED_MARK] : [])];
}

export type ScoredFact = { id: string; kind: string; title: string; body: string; tags: string[] | null };

// The facts a post gets once there are many: the core profile and every
// boundary, then the facts that share most with the post (its topics count
// most, then shared words), best first.
export function selectFacts<T extends ScoredFact>(facts: T[], focus: string, limits = { core: CORE_LIMIT, relevant: RELEVANT_LIMIT }): T[] {
  const always = facts.filter((f) => f.kind === "boundary" || (f.tags ?? []).includes(CORE_TAG)).slice(0, limits.core + 40);
  const chosen = new Set(always.map((f) => f.id));
  const postTopics = new Set(topicsOf(focus));
  const postWords = new Set(words(focus));
  const scored = facts
    .filter((f) => !chosen.has(f.id))
    .map((f) => {
      const topics = topicsInTags(f.tags);
      const own = topics.length > 0 ? topics : topicsOf(`${f.title} ${f.body}`);
      const topicHits = own.filter((t) => postTopics.has(t)).length;
      const wordHits = words(`${f.title} ${f.body}`).filter((w) => postWords.has(w)).length;
      return { f, score: topicHits * 3 + Math.min(wordHits, 6) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return [...always, ...scored.slice(0, limits.relevant).map((x) => x.f)];
}

const STOP = new Set("the and for with from that this your you are was were have has had what which when where who how about into over under after before their there them they then than just also very more most some any been being does did doing can could would should will not but our out all one two three".split(" "));
function words(text: string): string[] {
  return [...new Set(text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)))];
}

// When a fact's words were last recorded by the owner. Kept as a tag
// ("recorded:2026-11-25") because the row's own updated_at also moves when
// the app tags or indexes it, which must not make an old price look new.
export const RECORDED_PREFIX = "recorded:";
export function recordedOn(fact: { tags?: string[] | null; created_at?: string | null }): string {
  const tag = (fact.tags ?? []).find((t) => t.startsWith(RECORDED_PREFIX));
  return tag ? tag.slice(RECORDED_PREFIX.length) : (fact.created_at ?? "").slice(0, 10);
}
// The tags of a fact whose words the owner has just changed: recorded today,
// to be tagged again.
export function afterWordsChanged(tags: string[] | null | undefined, extra: string[] = [], now = new Date()): string[] {
  const kept = (tags ?? []).filter((t) => !t.startsWith(RECORDED_PREFIX) && t !== TAGGED_MARK);
  return [...new Set([...kept, ...extra, `${RECORDED_PREFIX}${now.toISOString().slice(0, 10)}`])];
}
