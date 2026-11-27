// Near-repeats: two posts about the same thing in other words ("Three tasks
// you should not hand to AI yet" and "Three tasks you should not hand to an
// AI agent yet"). Several campaigns planned together do not see each other's
// new ideas, and an AI asked "not to repeat" does not always comply, so this
// check is made in code wherever an idea becomes a post. Pure: the rules are
// tested directly.
//
// Each title becomes the set of its meaningful words (small words dropped,
// plurals and -ing folded, numbers as digits, "AI agent"/"chatbot" as "ai").
// Words that appear in many of the brand's posts ("ai", "free") count for
// little, so two AI posts are not alike just for being about AI. Two titles
// are a repeat when most of the weight of the shorter one is shared.

const STOP = new Set(
  (
    "a an and or but of to in on for with at by from into onto about as is are was were be been being it its this that these those " +
    "how why what when where which who whom whose you your yours i me my mine we us our ours they them their he she his her " +
    "do does did done doing can could should would will shall may might must not no yes so if than then there here " +
    "yet just only also very really still even ever more most less least much many some any every each all both " +
    "get gets got make makes made making use uses used using one's own vs versus via per new now today"
  ).split(" "),
);
const NUMBER: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };
// Different words for one thing in this brand's posts.
const SAME: Record<string, string> = { agent: "ai", agents: "ai", agentic: "ai", chatbot: "ai", chatbots: "ai", assistant: "ai", llm: "ai", llms: "ai", gpt: "ai", chatgpt: "ai", gemini: "ai", claude: "ai", parent: "family", parents: "family", mum: "family", mom: "family", dad: "family", message: "text", messages: "text", whatsapp: "text" };

function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

export function topicWords(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().normalize("NFKC").split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || STOP.has(raw)) continue;
    const word = NUMBER[raw] ?? SAME[raw] ?? stem(raw);
    if (word.length < 2 && !/\d/.test(word)) continue;
    out.add(SAME[word] ?? word);
  }
  return [...out];
}

// How much each word counts: less the more of the brand's posts use it.
export function wordWeights(titles: string[]): Map<string, number> {
  const seen = new Map<string, number>();
  for (const t of titles) for (const w of topicWords(t)) seen.set(w, (seen.get(w) ?? 0) + 1);
  const n = Math.max(1, titles.length);
  const weights = new Map<string, number>();
  for (const [w, count] of seen) weights.set(w, Math.max(0.15, Math.log((n + 1) / count) / Math.log(n + 1)));
  return weights;
}

// 0 (nothing alike) to 1 (the shorter title's meaningful words all appear in the other).
export function topicSimilarity(a: string, b: string, weights?: Map<string, number>): number {
  const x = topicWords(a);
  const y = new Set(topicWords(b));
  if (x.length === 0 || y.size === 0) return 0;
  const weight = (w: string) => weights?.get(w) ?? 1;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += weight(w);
  const sum = (ws: Iterable<string>) => [...ws].reduce((s, w) => s + weight(w), 0);
  const smaller = Math.min(sum(x), sum(y));
  return smaller > 0 ? Math.min(1, shared / smaller) : 0;
}

// Calibrated on the brand's own titles: 0.62 and up are the same post in
// other words (left out when planning); 0.58 to 0.62 may be (shown to the
// owner under Possible repeats, never left out by themselves).
export const REPEAT_AT = 0.62;
export const MAYBE_REPEAT_AT = 0.58;

// Two titles about the same thing: most of the shorter one's weight shared,
// and at least two meaningful words in common (one shared word is a topic,
// not a repeat).
export function isRepeat(a: string, b: string, weights?: Map<string, number>, at = REPEAT_AT): boolean {
  const shared = topicWords(a).filter((w) => new Set(topicWords(b)).has(w)).length;
  return shared >= 2 && topicSimilarity(a, b, weights) >= at;
}

export type Titled = { id: string; title: string };

// The first earlier post this title repeats, or null.
export function repeatOf<T extends Titled>(title: string, others: T[], weights?: Map<string, number>): T | null {
  for (const o of others) if (isRepeat(title, o.title, weights)) return o;
  return null;
}

// Ideas that are not repeats of the brand's posts or of each other, in order,
// and the ones left out with the post they repeat.
export function withoutRepeats<I extends { id: string; title: string }, P extends Titled>(ideas: I[], posts: P[]): { keep: I[]; repeats: { idea: I; like: Titled }[] } {
  const weights = wordWeights([...posts.map((p) => p.title), ...ideas.map((i) => i.title)]);
  const keep: I[] = [];
  const repeats: { idea: I; like: Titled }[] = [];
  for (const idea of ideas) {
    const like = repeatOf(idea.title, posts, weights) ?? repeatOf(idea.title, keep, weights);
    if (like) repeats.push({ idea, like: { id: like.id, title: like.title } });
    else keep.push(idea);
  }
  return { keep, repeats };
}

// Pairs of upcoming posts that repeat each other (each pair once).
export function repeatPairs<P extends Titled>(posts: P[], weights?: Map<string, number>, at = REPEAT_AT): [P, P][] {
  const w = weights ?? wordWeights(posts.map((p) => p.title));
  const pairs: [P, P][] = [];
  for (let i = 0; i < posts.length; i++) {
    for (let j = i + 1; j < posts.length; j++) if (isRepeat(posts[i].title, posts[j].title, w, at)) pairs.push([posts[i], posts[j]]);
  }
  return pairs;
}

// The meaning check: one AI request per planning batch catches the repeats
// that use different words ("send it to your parents" / "before it goes to
// your family"). It lists the existing posts and the new ideas by number and
// asks which ideas make essentially the same post.
export function repeatCheckPrompt(ideas: Titled[], posts: Titled[]): string {
  return [
    "You check a content plan for repeats. Below are posts the brand already has (made or planned) and new ideas.",
    "List every new idea that would make essentially the same post as an existing post or as an earlier new idea: the same main point, advice or story, even in other words or a different format. A genuinely different angle on the same subject is NOT a repeat (for example, two posts about RAG: one explaining it, one on its limits).",
    "",
    "Existing posts:",
    ...posts.map((p, i) => `P${i + 1}. ${p.title}`),
    "",
    "New ideas:",
    ...ideas.map((p, i) => `N${i + 1}. ${p.title}`),
    "",
    'Answer with JSON only: {"repeats":[{"idea":"N3","like":"P12"}]} (like may also be an earlier N). Use {"repeats":[]} when there are none.',
  ].join("\n");
}

export function parseRepeatCheck(text: string, ideas: Titled[], posts: Titled[]): { idea: Titled; like: Titled }[] {
  const match = /\{[\s\S]*\}/.exec(text ?? "");
  if (!match) return [];
  let list: unknown[] = [];
  try {
    list = ((JSON.parse(match[0]) as { repeats?: unknown[] }).repeats ?? []) as unknown[];
  } catch {
    return [];
  }
  const pick = (ref: unknown): Titled | null => {
    const m = /^([NP])(\d+)$/i.exec(String(ref ?? "").trim());
    if (!m) return null;
    const n = Number(m[2]) - 1;
    return (m[1].toUpperCase() === "N" ? ideas[n] : posts[n]) ?? null;
  };
  const out: { idea: Titled; like: Titled }[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const r = (raw ?? {}) as { idea?: unknown; like?: unknown };
    const idea = /^N/i.test(String(r.idea ?? "")) ? pick(r.idea) : null;
    const like = pick(r.like);
    // An idea is never its own repeat, and an earlier idea it repeats must come before it.
    if (!idea || !like || like.id === idea.id || seen.has(idea.id)) continue;
    if (ideas.includes(like as never) && ideas.indexOf(like as never) > ideas.indexOf(idea as never)) continue;
    seen.add(idea.id);
    out.push({ idea, like });
  }
  return out;
}
