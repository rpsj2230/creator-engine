// What each scene of a video shows, decided once per post from its words:
// - "board": a teacher-style explainer drawn in the brand's colours (a big
//   number, a term and its meaning, steps, a flow, a comparison, a sum), its
//   parts appearing one by one while the voice explains them;
// - "footage": a real stock video clip of something concrete (people,
//   places, objects), found with a short search phrase.
// Boards carry only what the narration says: no number or fact is added.
// Pure: the prompt and the checks on the answer are tested directly.
import { linesInCode } from "@/lib/content/course-companion-core";

export type Board =
  | { type: "stat"; value: string; label: string }
  | { type: "term"; term: string; meaning: string }
  | { type: "steps"; title?: string; items: string[] }
  | { type: "flow"; items: string[] }
  | { type: "compare"; left: { title: string; points: string[] }; right: { title: string; points: string[] } }
  | { type: "math"; expression: string; note?: string }
  // A small comparison table: 2-3 columns (the first header may be blank
  // when the first column names the rows), 2-4 rows, short cells.
  | { type: "table"; columns: string[]; rows: string[][] }
  // A few lines of a course episode's build-along code, copied exactly
  // (indentation kept), shown in a code panel while the voice explains them.
  | { type: "code"; title?: string; lines: string[] };

export type SceneVisual = { kind: "board"; board: Board } | { kind: "footage"; query: string };

export type VisualPlan = { version: 1; key: string; scenes: SceneVisual[] };

const clip = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (v: unknown, maxItems: number, maxLen: number): string[] => (Array.isArray(v) ? v.map((x) => clip(x, maxLen)).filter(Boolean).slice(0, maxItems) : []);

// A fingerprint of the scenes' words: the plan is made again only when they change.
export function planKey(narrations: string[]): string {
  let h = 2166136261;
  for (const ch of narrations.join("\u0001")) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${narrations.length}:${h.toString(36)}`;
}

// The boards a video can draw, the same for every writer: the app's AI plans
// them scene by scene, ChatGPT writes them with the script.
export const BOARD_TYPES: string[] = [
  '{"type":"stat","value":"90%","label":"of first drafts need editing"}  (a number the narration states)',
  '{"type":"term","term":"Vector database","meaning":"stores meaning as numbers"}',
  '{"type":"steps","title":"How RAG answers","items":["Search your notes","Pick the best parts","Answer from them"]}  (2-4 items)',
  '{"type":"flow","items":["Load","Clean","Chunk","Embed","Store"]}  (2-6 short items, drawn as boxes joined by arrows, with dots moving along them: use it whenever the narration walks through a process or pipeline, one box per step, in the order said)',
  '{"type":"compare","left":{"title":"Chatbot","points":["Answers"]},"right":{"title":"AI agent","points":["Acts"]}}  (1-3 points each)',
  '{"type":"math","expression":"1,000 tokens ≈ 750 words","note":"roughly"}',
  '{"type":"table","columns":["","RAG","CAG"],"rows":[["Best for","Changing data","Stable data"],["Speed","Search each time","Instant"]]}  (2-3 columns, 2-4 rows, cells up to 18 characters: to compare options on a few points; the rows appear as the voice reaches them)',
];

// The rules for choosing what each scene shows (shared by both writers).
export const BOARD_RULES: string[] = [
  "Boards use ONLY facts, numbers and names said in that scene's narration. Never add a number, a statistic or a claim.",
  "Keep board text short: values up to 12 characters, labels up to 40 characters, list items up to 30 characters (2 to 5 words), terms up to 28.",
  'A "steps", "flow" or "table" board goes on the scene that introduces it (for example "check these three things"). It stays on screen while the narration goes through its points, and each point is shown as it is said, so list the items in the order the narration says them, one item per point; the sentences that go through those points get no board of their own.',
  "The first scene is the hook: prefer footage, or a stat when it opens with a number.",
  "No two scenes in a row with the same board type, and no repeated footage phrase.",
  'Write "AI agent", never "chatbot".',
];

// The code board, offered only for a course episode with build-along code.
export const CODE_BOARD = '{"type":"code","title":"Ask the model","lines":["reply = client.chat.completions.create(","    model=MODEL, messages=messages)","print(reply.choices[0].message.content)"]}  (2-10 consecutive lines copied exactly from the episode\'s code below, with the same spelling and indentation; a title of 2-4 words)';
export const CODE_RULE = 'This episode walks through code. Give each scene that explains a piece of the code a "code" board with exactly those lines, in the order the narration goes through them, so the viewer sees each piece as it is explained. Never invent or change a line: copy them from the code below.';

export function visualPrompt(opts: { title: string; pillar: string; technical: boolean; scenes: string[]; language?: string; rules?: string; note?: string; code?: string }): string {
  const hindi = /hindi/i.test(opts.language ?? "") || /[\u0900-\u097F]/.test(opts.scenes.join(" "));
  return [
    `Plan the visuals of a short vertical video, scene by scene. Title: "${opts.title}". Topic area: ${opts.pillar || "general"}.`,
    ...(hindi ? ["The video is in Hindi: write board text in Devanagari Hindi, as the narration says it. Footage search phrases are always in English."] : []),
    "",
    "For each scene choose ONE:",
    '- a "board": a clean explainer drawn on screen, like a good teacher or a finance explainer channel. Types:',
    ...BOARD_TYPES.map((l) => `  ${l}`),
    ...(opts.code ? [`  ${CODE_BOARD}`] : []),
    '- "footage": real stock video of something concrete and filmable, with a 2-5 word search phrase, e.g. "woman typing laptop night", "singapore mrt train", "family video call phone". Never abstract words ("success", "AI", "technology concept").',
    "",
    "Rules:",
    `- ${opts.technical ? "This is a technical explainer: use boards for most scenes (about 2 in 3), footage for the human moments." : "This is about everyday life: use footage for most scenes (about 2 in 3), boards for numbers, steps and comparisons."}`,
    ...BOARD_RULES.map((r) => `- ${r}`),
    ...(opts.rules ? ["", opts.rules] : []),
    ...(opts.code ? ["", CODE_RULE, "The episode's code:", opts.code.slice(0, 8000)] : []),
    ...(opts.note ? ["", `The owner watched the last version and asks for this change in the visuals (follow it within the rules above): ${opts.note.replace(/\s+/g, " ").slice(0, 500)}`] : []),
    "",
    "Scenes (narration):",
    ...opts.scenes.map((s, i) => `${i + 1}. ${s}`),
    "",
    `Answer with JSON only: {"scenes":[...]} with exactly ${opts.scenes.length} items, each {"kind":"board","board":{...}} or {"kind":"footage","query":"..."}.`,
  ].join("\n");
}

export function parseBoard(raw: unknown): Board | null {
  const b = (raw ?? {}) as Record<string, unknown>;
  switch (b.type) {
    case "stat": {
      const value = clip(b.value, 14);
      const label = clip(b.label, 60);
      return value && label ? { type: "stat", value, label } : null;
    }
    case "term": {
      const term = clip(b.term, 32);
      const meaning = clip(b.meaning, 80);
      return term && meaning ? { type: "term", term, meaning } : null;
    }
    case "steps": {
      const items = list(b.items, 4, 48);
      const title = clip(b.title, 40);
      return items.length >= 2 ? { type: "steps", ...(title ? { title } : {}), items } : null;
    }
    case "flow": {
      const items = list(b.items, 6, 28);
      return items.length >= 2 ? { type: "flow", items } : null;
    }
    case "compare": {
      const side = (v: unknown) => {
        const s = (v ?? {}) as Record<string, unknown>;
        return { title: clip(s.title, 24), points: list(s.points, 3, 40) };
      };
      const left = side(b.left);
      const right = side(b.right);
      return left.title && right.title ? { type: "compare", left, right } : null;
    }
    case "math": {
      const expression = clip(b.expression, 40);
      const note = clip(b.note, 50);
      return expression ? { type: "math", expression, ...(note ? { note } : {}) } : null;
    }
    case "table": {
      const columns = Array.isArray(b.columns) ? b.columns.slice(0, 3).map((c) => clip(c, 20)) : [];
      if (columns.length < 2 || columns.every((c) => !c)) return null;
      const rows = (Array.isArray(b.rows) ? b.rows : [])
        .filter((r): r is unknown[] => Array.isArray(r))
        .map((r) => columns.map((_, j) => clip(r[j], 22)))
        .filter((r) => r.some(Boolean))
        .slice(0, 4);
      return rows.length >= 2 ? { type: "table", columns, rows } : null;
    }
    case "code": {
      // Indentation is part of the code: only the line ends are trimmed.
      const lines = (Array.isArray(b.lines) ? b.lines : [])
        .filter((l): l is string => typeof l === "string")
        .map((l) => l.replace(/\t/g, "    ").replace(/\s+$/, "").slice(0, 80))
        .filter((l) => l.trim().length > 0)
        .slice(0, 10);
      const title = clip(b.title, 30);
      return lines.length >= 1 ? { type: "code", ...(title ? { title } : {}), lines } : null;
    }
    default:
      return null;
  }
}

// Numbers on a board must come from the narration: a board showing a number
// the scene does not say is dropped (the scene gets footage instead).
const numbersIn = (text: string) => (text.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]$/, "").replace(/,/g, ""));
// Numbers the voice says in words count too ("six steps" may show 6).
const NUMBER_WORDS: Record<string, string> = { zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70", eighty: "80", ninety: "90", hundred: "100", thousand: "1000", first: "1", second: "2", third: "3", fourth: "4", fifth: "5" };
const spokenNumbers = (text: string) => (text.toLowerCase().match(/[a-z]+/g) ?? []).map((w) => NUMBER_WORDS[w]).filter((n): n is string => Boolean(n));
export function boardIsFaithful(board: Board, narration: string): boolean {
  if (board.type === "code") return true;
  const said = new Set([...numbersIn(narration), ...spokenNumbers(narration)]);
  const shown = JSON.stringify(board);
  return numbersIn(shown).every((n) => said.has(n));
}

// Footage phrases are kept concrete: abstract words alone find nothing useful.
const ABSTRACT = /^(ai|artificial intelligence|technology|tech|success|innovation|future|concept|data|digital|abstract|idea|ideas|business)$/i;

export function parseVisualPlan(text: string, narrations: string[], fallbackQuery: (i: number) => string, opts: { code?: string } = {}): SceneVisual[] {
  const json = text.match(/\{[\s\S]*\}/)?.[0] ?? "";
  let raw: unknown[] = [];
  try {
    raw = ((JSON.parse(json) as { scenes?: unknown[] }).scenes ?? []) as unknown[];
  } catch {
    raw = [];
  }
  const used = new Set<string>();
  return narrations.map((narration, i) => {
    const r = (raw[i] ?? {}) as { kind?: unknown; board?: unknown; query?: unknown };
    if (r.kind === "board") {
      const board = parseBoard(r.board);
      // A code board shows only lines that are in the episode's code.
      const fromCode = board?.type !== "code" || Boolean(opts.code && linesInCode(board.lines, opts.code));
      if (board && fromCode && boardIsFaithful(board, narration)) return { kind: "board" as const, board };
    }
    let query = clip(r.query, 60).toLowerCase();
    if (!query || ABSTRACT.test(query) || used.has(query)) query = fallbackQuery(i);
    used.add(query);
    return { kind: "footage" as const, query };
  });
}

// Pillars whose posts explain technology get mostly boards.
export const isTechnical = (pillar: string, title: string): boolean => /\b(ai|agent|agents|llm|rag|embedding|vector|token|automation|tech|prompt|model|langgraph|langchain|data)\b/i.test(`${pillar} ${title}`);

// The owner's media go to scenes that show footage, in order, each at most
// once; boards keep their drawing. Returns the media index for each scene.
export function placeMedia(plan: (SceneVisual | null)[], mediaCount: number): (number | null)[] {
  const out: (number | null)[] = plan.map(() => null);
  let next = 0;
  plan.forEach((v, i) => {
    if (next < mediaCount && (!v || v.kind === "footage")) out[i] = next++;
  });
  // Media left over (more media than footage scenes) take board scenes too.
  plan.forEach((v, i) => {
    if (next < mediaCount && out[i] === null) out[i] = next++;
  });
  return out;
}

// Boards without AI, for when no model answers the visual plan: a list the
// voice goes through ("check these three things" … "One: …", "Two: …")
// becomes a steps board on the scene that introduces it, and a scene that
// states a figure ("90%", "S$1,500", "5 minutes") a number board. Every
// other scene is footage searched by its own words. Only words and numbers
// the narration says are drawn. Pure.
const ORDINAL_START = /^(?:and\s+)?(?:(one|two|three|four|five|first|second|third|fourth|fifth|1|2|3|4|5)\b[\s:.,)-]+|step\s+(\d)\b[\s:.,)-]*)/i;
const LIST_INTRO = /\b(two|three|four|five|2|3|4|5)\s+(things|steps|questions|ways|tips|checks|mistakes|reasons|habits|rules|signs|points|tools|ideas)\b/i;
const FIGURE = /((?:S\$|\$|₹|Rs\.?\s?)\s?\d[\d,.]*\s?(?:k|lakh|crore|million)?|\d[\d,.]*\s?(?:%|percent|per cent|minutes?|hours?|days?|weeks?|months?|years?|lakh|crore))/i;

const shortPoint = (sentence: string): string => {
  const rest = sentence.replace(ORDINAL_START, "").replace(/^[\s:,-]+/, "");
  const clause = rest.split(/[,.;:!?]|\s(?:so|because|and then|which|that)\s/i)[0] ?? rest;
  const kept = clause.split(/\s+/).filter(Boolean).slice(0, 5);
  // Never end on a small word ("Treat any promise of a").
  while (kept.length > 2 && /^(a|an|the|of|to|for|on|in|at|by|with|and|or|as|your|my|any|is|are)$/i.test(kept[kept.length - 1])) kept.pop();
  const words = kept.join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1, 30);
};

export function rulePlan(narrations: string[], fallback: (i: number) => string): SceneVisual[] {
  const plan: SceneVisual[] = narrations.map((_, i) => ({ kind: "footage" as const, query: fallback(i) }));
  const used = new Set<number>();
  for (let i = 0; i < narrations.length; i++) {
    if (i === 0 || used.has(i)) continue;
    const intro = LIST_INTRO.exec(narrations[i]);
    if (!intro) continue;
    // The points: the sentences after the intro that start "One", "Two", …
    const points: string[] = [];
    for (let j = i + 1; j < narrations.length && points.length < 4; j++) {
      if (!ORDINAL_START.test(narrations[j].trim())) {
        if (points.length > 0) continue;
        break;
      }
      const p = shortPoint(narrations[j].trim());
      if (p) points.push(p);
    }
    if (points.length >= 2) {
      const title = intro[0].charAt(0).toUpperCase() + intro[0].slice(1);
      plan[i] = { kind: "board", board: { type: "steps", title: title.slice(0, 40), items: points } };
      used.add(i);
    }
  }
  // A figure the voice states, on a scene that is not already a board (not the opening).
  let lastStat = -3;
  for (let i = 1; i < narrations.length; i++) {
    if (plan[i].kind === "board" || i - lastStat < 3) continue;
    const m = FIGURE.exec(narrations[i]);
    if (!m) continue;
    const value = m[1].replace(/\s+/g, " ").trim().slice(0, 14);
    const after = narrations[i].slice((m.index ?? 0) + m[0].length).replace(/^[\s,:-]+/, "");
    const label = after.split(/[,.;:!?]/)[0].split(/\s+/).slice(0, 7).join(" ").slice(0, 60);
    if (value && label.length >= 6) {
      plan[i] = { kind: "board", board: { type: "stat", value, label } };
      lastStat = i;
    }
  }
  return plan;
}

// A plan from search phrases written with the script (ChatGPT gives 6 to 8
// with each post): every scene without a board gets the phrase that shares
// most words with what it says, each phrase used as few times as it can be;
// a scene that shares no word takes the next phrase in order (they follow
// the script). Boards come from the same rules as rulePlan. No AI. Pure.
const phraseWords = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9ऀ-ॿ]+/).filter((w) => w.length >= 3).map((w) => w.replace(/(ies)$/, "y").replace(/(es|s)$/, "")));

export function phrasePlan(narrations: string[], phrases: string[], fallback: (i: number) => string, opts: { ruleBoards?: boolean } = {}): SceneVisual[] {
  // Boards found by rules (lists, figures), unless the writer planned the boards.
  const finish = (pick: (i: number) => string) => (opts.ruleBoards === false ? narrations.map((_, i) => ({ kind: "footage" as const, query: pick(i) })) : rulePlan(narrations, pick));
  const pool = [...new Set(phrases.map((p) => p.replace(/\s+/g, " ").trim()).filter((p) => p.length >= 3))].slice(0, 12);
  if (pool.length === 0) return finish(fallback);
  const used = new Map<string, number>();
  let cursor = 0;
  const pick = (i: number): string => {
    const said = phraseWords(narrations[i] ?? "");
    let best: string | null = null;
    let bestScore = 0;
    for (const p of pool) {
      let shared = 0;
      for (const w of phraseWords(p)) if (said.has(w)) shared += 1;
      const score = shared - (used.get(p) ?? 0) * 0.75;
      if (shared > 0 && score > bestScore) {
        best = p;
        bestScore = score;
      }
    }
    if (!best) {
      // The least used phrase from the current place in the list.
      const fewest = Math.min(...pool.map((p) => used.get(p) ?? 0));
      for (let k = 0; k < pool.length; k++) {
        const p = pool[(cursor + k) % pool.length];
        if ((used.get(p) ?? 0) === fewest) {
          best = p;
          cursor = (cursor + k + 1) % pool.length;
          break;
        }
      }
    }
    const chosen = best ?? fallback(i);
    used.set(chosen, (used.get(chosen) ?? 0) + 1);
    return chosen;
  };
  return finish(pick);
}

// Diagrams written with the script (ChatGPT): each names the sentence where
// it appears ("at", its first words). It goes on the first scene that says
// it (not the opening hook), replacing what was planned there; numbers on it
// must be said in that scene or the few after it (a flow stays on screen
// while the voice goes through its steps). Pure.
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
export function placeDiagrams(plan: SceneVisual[], narrations: string[], diagrams: { at: string; board: Board }[]): SceneVisual[] {
  const out = plan.slice();
  const taken = new Set<number>();
  for (const d of diagrams.slice(0, 6)) {
    const at = norm(d.at).split(" ").slice(0, 8).join(" ");
    if (at.length < 6) continue;
    const atWords = new Set(at.split(" "));
    let best = -1;
    let bestScore = 0;
    for (let i = narrations.length > 1 ? 1 : 0; i < narrations.length; i++) {
      if (taken.has(i)) continue;
      const said = norm(narrations[i]);
      if (said.includes(at)) {
        best = i;
        bestScore = 1;
        break;
      }
      const words = said.split(" ");
      const shared = words.filter((w) => atWords.has(w)).length / Math.max(1, atWords.size);
      if (shared >= 0.7 && shared > bestScore) {
        best = i;
        bestScore = shared;
      }
    }
    if (best < 0) continue;
    const window = narrations.slice(best, best + 4).join(" ");
    if (d.board.type === "code" || !boardIsFaithful(d.board, window)) continue;
    out[best] = { kind: "board", board: d.board };
    taken.add(best);
  }
  return out;
}

// The scene plan written with the script (ChatGPT): for each sentence it
// names (by its first words), a board or a footage search, as the app's AI
// would plan it. Entries are matched in order, each to the next scene that
// says it; a board goes on only when the numbers on it are said in that scene
// (or, for a list or table, in the few scenes it stays on through); the
// opening scene takes footage or a number board only. Pure.
export type SceneSpec = { at: string; board?: Board; footage?: string };
export function placeScenes(plan: SceneVisual[], narrations: string[], specs: SceneSpec[], opts: { code?: string } = {}): SceneVisual[] {
  const out = plan.slice();
  const said = narrations.map(norm);
  // A scene shows one thing. When two of its sentences ask for something, a
  // board wins over footage, and a list, flow or table over a simpler board.
  const rank = (s: SceneSpec) => (s.board ? (s.board.type === "steps" || s.board.type === "flow" || s.board.type === "table" ? 2 : 1) : 0);
  const owner = new Map<number, number>();
  let cursor = 0;
  const find = (at: string): number => {
    const words = new Set(at.split(" "));
    const match = (i: number) => said[i].includes(at) || said[i].split(" ").filter((w) => words.has(w)).length / Math.max(1, words.size) >= 0.8;
    // From where the last entry landed (a scene's next sentence is in the same scene, just behind).
    for (let i = Math.max(0, cursor - 1); i < said.length; i++) if (match(i)) return i;
    for (let i = 0; i < Math.max(0, cursor - 1); i++) if (match(i)) return i;
    return -1;
  };
  for (const spec of specs.slice(0, 160)) {
    const at = norm(spec.at).split(" ").slice(0, 8).join(" ");
    if (at.length < 4) continue;
    const i = find(at);
    if (i < 0) continue;
    const held = owner.get(i);
    if (held !== undefined && held >= rank(spec)) {
      cursor = Math.max(cursor, i + 1);
      continue;
    }
    if (spec.board) {
      if (i === 0 && spec.board.type !== "stat") continue;
      // A code board only with lines that are in the episode's code.
      if (spec.board.type === "code" && !(opts.code && linesInCode(spec.board.lines, opts.code))) continue;
      const spans = spec.board.type === "steps" || spec.board.type === "flow" || spec.board.type === "table";
      if (!boardIsFaithful(spec.board, narrations.slice(i, i + (spans ? 5 : 1)).join(" "))) continue;
      out[i] = { kind: "board", board: spec.board };
    } else if (spec.footage) {
      const query = clip(spec.footage, 60).toLowerCase();
      if (!query || ABSTRACT.test(query)) continue;
      out[i] = { kind: "footage", query };
    } else continue;
    owner.set(i, rank(spec));
    cursor = Math.max(cursor, i + 1);
  }
  return out;
}

