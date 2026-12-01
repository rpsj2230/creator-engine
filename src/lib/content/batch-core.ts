// Writing batches: the posts that still need words, written outside the app,
// by any free chat app (ChatGPT, Gemini, Claude, Copilot), copied and pasted
// by the owner, or by the open model on the video worker. The app gives the
// same brief its own writer gets, reads the answers back, checks them with
// the rules, and the posts go on as usual (approval, video, schedule).
// Pure: the rules are tested directly.

import { seriesWriteRule } from "./series";
import { formatTarget, parseDraft, TEACHING, type Draft } from "./produce";
import { normalizeFormat } from "./templates";
import { BOARD_RULES, BOARD_TYPES, isTechnical, parseBoard, type Board, type SceneSpec } from "@/lib/media/visual-plan";
import { explainerFormatNote, explainerNotes } from "@/lib/campaigns/explainers";
import { narratorNote } from "@/lib/media/hindi-gender";

export const WRITING_MODE_ACTION = "brand.writing_mode";
export const BATCH_CLAIM_ACTION = "content.batch_claimed";
// A part copied into a chat app is kept for the owner this long: nothing
// else writes those posts meanwhile.
export const CLAIM_HOURS = 72;

export type WritingMode = {
  // "app": the app's AI writes each post as soon as it is planned.
  // "batch": posts wait to be written in batches.
  mode: "app" | "batch";
  // The open model on the video worker writes unwritten posts due within a week.
  worker: boolean;
  // In batch mode, a post still unwritten this many days before its date is
  // written by the app's AI after all (0: never).
  appWithinDays: number;
};

export function parseWritingMode(raw: unknown): WritingMode {
  const d = (raw ?? {}) as { mode?: unknown; worker?: unknown; appWithinDays?: unknown };
  const days = typeof d.appWithinDays === "number" && Number.isFinite(d.appWithinDays) ? Math.max(0, Math.min(14, Math.round(d.appWithinDays))) : 2;
  return { mode: d.mode === "batch" ? "batch" : "app", worker: d.worker === true, appWithinDays: days };
}

// Whether the app's own AI should leave this post for a batch now.
export function holdForBatch(mode: WritingMode, date: string | null, today: string, claimed: boolean): boolean {
  if (claimed) return true;
  if (mode.mode !== "batch") return false;
  if (mode.appWithinDays === 0 || !date) return true;
  const daysLeft = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return daysLeft > mode.appWithinDays;
}

// A short, stable name for a post in a batch ("P-3F9A1C").
export const postCode = (id: string) => `P-${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
export const normalizeCode = (code: string) => {
  const hex = String(code).toUpperCase().replace(/[^0-9A-F]/g, "");
  return hex.length >= 6 ? `P-${hex.slice(-6)}` : "";
};

export type BatchPost = {
  id: string;
  code: string;
  title: string;
  format: string;
  language: string;
  date: string | null;
  pillar: string;
  angle: string | null;
  sources: { title: string; url: string; date: string | null }[];
  campaign: { name: string; objective?: string | null; audience?: string | null; brief?: string | null; keyPoints?: string | null; examples?: string | null; avoid?: string | null; callToAction?: string | null } | null;
  narrator?: "male" | "female" | null;
  note?: string | null;
  // A rewrite: the words it has now, revised as the owner's note asks.
  current?: string | null;
};

// One post's brief, short: the facts the writer needs and nothing repeated.
export function postBrief(p: BatchPost, today: string): string {
  const fmt = normalizeFormat(p.format.replace("_", " "));
  const c = p.campaign;
  const lines = [
    `### ${p.code}`,
    `Topic: ${p.title}`,
    `Pillar: ${p.pillar}`,
    `Format: ${fmt.replace("_", " ")} — ${formatTarget(fmt)}`,
    `Language: ${p.language}`,
    `To be published: ${p.date ?? "no date yet"} (today is ${today})`,
    narratorNote(p.narrator ?? null, p.language) || "",
    isTechnical(p.pillar, p.title) && fmt !== "image" ? [TEACHING, explainerFormatNote(fmt), explainerNotes(p.title, p.angle)].filter(Boolean).join("\n") : "",
    p.angle ? `Angle: ${p.angle}` : "",
    seriesWriteRule(p.title),
    c ? `Campaign: ${c.name}` : "",
    c?.objective ? `Objective: ${c.objective}` : "",
    c?.audience ? `Who it is for: ${c.audience}` : "",
    c?.brief ? `Campaign brief: ${c.brief}` : "",
    c?.keyPoints ? `Must cover: ${c.keyPoints}` : "",
    c?.examples ? `Examples and local details to use: ${c.examples}` : "",
    c?.avoid ? `Avoid: ${c.avoid}` : "",
    c?.callToAction ? `Call to action: ${c.callToAction}` : "",
    p.sources.length
      ? `Sources:\n${p.sources.map((s) => `- ${s.title} | ${s.url}${s.date ? ` | ${s.date}` : ""}`).join("\n")}`
      : "Sources: none. Make no factual claim that would need a source (no specific number, price, date, rule or statistic).",
    p.current ? `Current script (revise it as the owner's note asks; keep what works):\n${p.current.slice(0, 2500)}` : "",
    p.note ? `The owner's note for this post: ${p.note}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

// What makes people watch: the hook (the same tests the app's own hook
// contest uses), the words on the cover, and a script built to be watched to
// the end. Given to ChatGPT with every prompt.
export const CRAFT_RULES = [
  "## What makes people watch (apply to every post)",
  "THE HOOK is the first sentence, spoken in the first two seconds; it decides whether anyone watches. For each post, write five different hooks in your head, each with a different formula, and use the strongest:",
  "- a surprising fact or number the script proves;",
  '- a common mistake ("Most NRIs get this wrong");',
  "- the question the viewer is already asking;",
  "- a bold, specific promise of what they will be able to do;",
  "- before and after, in one line;",
  "- myth versus truth.",
  'Pick the one that best passes these tests: (1) it would stop a scrolling viewer within two seconds; (2) it is specific: a number, a named thing or a concrete situation, not a vague promise; (3) it opens a question the script really answers; (4) it is honest: every number in it is also in the script; (5) it is short and natural to say aloud: at most 14 words; (6) it speaks to the viewer ("you", "your"), never "guys" or "everyone".',
  'Never open with a source, company or date ("Google DeepMind tested…", "A new report says…", "On 24 November…": the source belongs in the second or third sentence); with a greeting or "In this video"; with "Did you know"; with a vague claim ("AI is changing everything"); or by reading out the title. Lead with what it means for the viewer: their problem, their risk or their gain.',
  'THE COVER ("cover") is the big text on the thumbnail and the opening title card, read in one second by someone scrolling. 3 to 6 words, at most 38 characters. Say plainly what it is about (keep the place, product or group the title names, such as Singapore, NRI, CPF or AI agent) and make the viewer want the answer: a clear promise, a number, or a short question. Numbers as digits. Not the same words as the hook: the cover names the topic, the hook pulls the viewer in. True to the video: no clickbait, no emojis, hashtags or quotation marks. Shapes that work (other topics): "UPI abroad? 3 ways that work" · "Your CPF in 60 seconds" · "Same prompt, 2 answers: why".',
  'THE SCRIPT is written to be spoken. Right after the hook, one line on why it matters to the viewer; pay off the hook\'s promise within the first ten seconds; then the points, each with one concrete detail (a real place, a number with its unit and date, a step, a common mistake); then the payoff (what to do today); the call to action last. Short sentences (mostly under 15 words), one idea per sentence, "you" and contractions, plain words (explain any technical term the first time). Keep viewers to the end with a small turn every few sentences ("Here\'s the catch.", "The second one surprises most people."). No filler, no repeating the hook, no news-report tone.',
  "BEFORE YOU REPLY, check each post: would this exact viewer stop on the hook? Is the cover clear in one second? Does the script pay off the hook within ten seconds? Rewrite anything weak.",
].join("\n");

export const OUTPUT_RULES = [
  "Reply with ONLY a JSON array, no other words and no code fences. One object per post, in the same order:",
  '[{"id": "P-XXXXXX", "hook": "the first sentence (the strongest of your five)", "cover": "3 to 6 words for the thumbnail", "script": "the full spoken script (it starts with the hook)", "caption": "the post caption", "hashtags": ["5 to 8 tags without #"], "visuals": ["6 to 8 stock-video search phrases"], "scenes": [{"at": "first 6 words of a script sentence", "footage": "stock clip search words"}, {"at": "first 6 words of another sentence", "board": {"type": "flow", "items": ["Step", "Step", "Step"]}}], "checks": [{"claim": "a factual statement in the script", "verify": "where to check it"}], "title": "only if you give the post a better title"}]',
  '"visuals": 6 to 8 search phrases for stock video clips that show what the script says, in the order the script needs them, 2 to 5 words each, concrete and filmable (people, places, objects, actions), for example "singapore mrt train crowd", "indian family video call", "hawker centre lunch". Never abstract words ("success", "technology", "AI concept"), and nothing the brand\'s visual rules exclude.',
  '"checks": every statement in the script that a viewer could check (a number, price, salary, date, rule, law, visa or tax fact, company or product fact), each with where to verify it, naming an official source (for example "MOM website, Employment Pass page" or "the product\'s pricing page"). Include anything you are not sure is current. An empty list [] only if the script states no such fact.',
  `"scenes" (videos only; [] for a carousel): what the screen shows, planned like a good explainer channel, sentence by sentence, in script order, exactly as the app plans its own videos. Each entry is {"at": "the first 6 words of a script sentence, exactly as written", "board": {…}} or {"at": "…", "footage": "2 to 5 concrete words for a stock video clip"}. Boards: ${BOARD_TYPES.join(" · ")}. Rules: ${BOARD_RULES.join(" ")} For technology, AI or any process, use boards for about 2 in 3 sentences (a flow whenever the script walks through steps, a table to compare options, a term for each new word explained); for everyday life, footage for about 2 in 3, boards for numbers, steps and comparisons. Cover every sentence of a short video; for a long video, at least one entry every two or three sentences. Sentences you leave out get footage from "visuals".`,
  "For a carousel, put each slide in \"script\" on its own line, with a line containing only --- between slides.",
  "Keep each post's id exactly as given.",
].join("\n");

// The rules every post follows, sent once at the top of a part.
export function batchGuide(input: { brandName: string; context: string; voice?: string; avoidWords?: string[]; structures?: string[]; examples?: string[]; personalRule?: string; results?: string }): string {
  return [
    `You are the scriptwriter for ${input.brandName}. Write the social media posts briefed below, exactly in this brand's voice.`,
    input.context,
    input.voice ?? "",
    input.avoidWords && input.avoidWords.length ? `Never use these words: ${input.avoidWords.join(", ")}.` : "",
    input.structures && input.structures.length ? `Structures that work for this brand:\n${input.structures.join("\n\n")}` : "",
    input.examples && input.examples.length ? `Style references (match the voice and rhythm; do not copy wording or topics):\n${input.examples.map((e, i) => `Reference ${i + 1}:\n${e}`).join("\n\n")}` : "",
    "Quality rules: use specific, verifiable details rather than generic phrases; never invent personal experiences, prices or statistics; no filler such as \"in today's fast-paced world\" or \"unlock the power of\"; every point must help the viewer act or understand something new; the call to action comes last.",
    CRAFT_RULES,
    input.results ?? "",
    input.personalRule ?? "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// One part's own text: its posts and the reply format (the guide goes before it).
export function partBody(posts: BatchPost[], today: string, part: number, parts: number): string {
  return [
    `## Posts to write (part ${part} of ${parts}: ${posts.length} post${posts.length === 1 ? "" : "s"})`,
    ...posts.map((p) => postBrief(p, today)),
    "## Reply format",
    OUTPUT_RULES,
  ].join("\n\n");
}

// One part to paste into a chat app: the guide, the posts, the reply format.
export function partPrompt(guide: string, posts: BatchPost[], today: string, part: number, parts: number): string {
  return `${guide}\n\n${partBody(posts, today, part, parts)}`;
}

// Parts of at most `size` posts; a long video goes alone (its script is
// ten times longer than a Short's, and chat replies have a length limit).
export function splitParts<T extends { format: string }>(posts: T[], size = 5): T[][] {
  const parts: T[][] = [];
  let current: T[] = [];
  for (const post of posts) {
    if (post.format === "long_video") {
      parts.push([post]);
      continue;
    }
    current.push(post);
    if (current.length >= Math.max(1, size)) {
      parts.push(current);
      current = [];
    }
  }
  if (current.length) parts.push(current);
  return parts;
}

// Every JSON value in a pasted text: the whole text, or each [...] / {...}
// block in it (several answers pasted together, code fences, words around).
function jsonValues(text: string): unknown[] {
  const cleaned = String(text ?? "").replace(/```(?:json)?/gi, "");
  try {
    return [JSON.parse(cleaned)];
  } catch {
    // Look for balanced blocks.
  }
  const out: unknown[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      if (depth > 0) inString = true;
      continue;
    }
    if (ch === "[" || ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if ((ch === "]" || ch === "}") && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        try {
          out.push(JSON.parse(cleaned.slice(start, i + 1)));
        } catch {
          // Not JSON after all; skip it.
        }
        start = -1;
      }
    }
  }
  return out;
}

// The posts in a pasted answer: each with its code and a usable draft.
export type Diagram = { at: string; board: Board };

// Diagrams in a reply: each needs the words of the sentence it goes with and
// a board the video can draw (at most three per post).
export function parseDiagrams(raw: unknown): Diagram[] {
  if (!Array.isArray(raw)) return [];
  const out: Diagram[] = [];
  for (const d of raw) {
    const o = (d ?? {}) as Record<string, unknown>;
    const at = typeof o.at === "string" ? o.at.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    const board = parseBoard(o.board && typeof o.board === "object" ? o.board : o);
    if (at.length >= 6 && board) out.push({ at, board });
    if (out.length >= 3) break;
  }
  return out;
}

// The scene plan in a reply: each entry names its sentence and gives a board
// or a footage search (older replies' "diagrams" count as boards).
export function parseScenes(raw: unknown, diagrams: Diagram[] = []): SceneSpec[] {
  const out: SceneSpec[] = [];
  for (const d of Array.isArray(raw) ? raw.slice(0, 160) : []) {
    const o = (d ?? {}) as Record<string, unknown>;
    const at = typeof o.at === "string" ? o.at.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    if (at.length < 4) continue;
    const boardRaw = o.board && typeof o.board === "object" ? o.board : typeof o.type === "string" ? o : null;
    const board = boardRaw ? parseBoard(boardRaw) : null;
    const footage = typeof o.footage === "string" ? o.footage.replace(/\s+/g, " ").trim().slice(0, 60) : typeof o.query === "string" ? o.query.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    if (board) out.push({ at, board });
    else if (footage.length >= 3) out.push({ at, footage });
  }
  for (const d of diagrams) if (!out.some((x) => x.at === d.at)) out.push({ at: d.at, board: d.board });
  return out;
}

export function parseAnswers(text: string): { code: string; draft: Draft; visuals: string[]; checks: ClaimCheck[]; cover: string | null; diagrams: Diagram[]; scenes: SceneSpec[]; companion?: unknown }[] {
  const objects: Record<string, unknown>[] = [];
  const collect = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (Array.isArray(o.posts)) collect(o.posts);
      else objects.push(o);
    }
  };
  jsonValues(text).forEach(collect);
  const seen = new Set<string>();
  const out: { code: string; draft: Draft; visuals: string[]; checks: ClaimCheck[]; cover: string | null; diagrams: Diagram[]; scenes: SceneSpec[]; companion?: unknown }[] = [];
  for (const o of objects) {
    const code = normalizeCode(String(o.id ?? o.code ?? ""));
    if (!code || seen.has(code)) continue;
    const draft = parseDraft(JSON.stringify(o));
    if (!draft) continue;
    if (!draft.hook) draft.hook = draft.script.split(/(?<=[.!?])\s/)[0]?.slice(0, 200) ?? "";
    seen.add(code);
    const coverText = [o.cover, o.cover_words, o.thumbnail, o.thumbnail_text].find((v) => typeof v === "string" && v.trim());
    const diagrams = parseDiagrams(o.diagrams ?? o.diagram);
    out.push({ code, draft, visuals: parseVisuals(o.visuals ?? o.visual ?? o.footage), checks: parseChecks(o.checks ?? o.claims ?? o.fact_checks), cover: typeof coverText === "string" ? coverText.trim().slice(0, 120) : null, diagrams, scenes: parseScenes(o.scenes ?? o.scene_plan, diagrams), ...(o.companion && typeof o.companion === "object" ? { companion: o.companion } : {}) });
  }
  return out;
}

// Where an imported post goes: the rule check decides, the owner approves.
export function importStatus(score: number, blocking: boolean): "ready_for_approval" | "needs_revision" {
  return !blocking && score >= 85 ? "ready_for_approval" : "needs_revision";
}

// Who writes a post, in the order they are asked, for the AI Gateway page.
// The AI providers answer at once when asked; the GitHub worker cannot be
// called (it is a computer that runs on a schedule), so it writes once a
// night whatever is still unwritten. Pure.
export type WriterStep = { key: "owner" | "providers" | "worker" | "evergreen" | "reserve"; title: string; detail: string; on: boolean };
export function writerOrder(mode: WritingMode, providers: string[]): WriterStep[] {
  const providerStep: WriterStep = {
    key: "providers",
    title: "AI providers (instant, in order)",
    detail: providers.length
      ? `${providers.join(" → ")}. Each agent tries its own order first, then every other provider switched on; one that fails, is slow or has used its free limit is skipped in seconds.${mode.mode === "batch" ? (mode.appWithinDays > 0 ? ` With ChatGPT chosen, they write only posts still without a script ${mode.appWithinDays} day${mode.appWithinDays === 1 ? "" : "s"} before their date.` : " With ChatGPT chosen, they never write posts." ) : ""}`
      : "None ready: save a key and switch on a model under Providers below.",
    on: providers.length > 0 && !(mode.mode === "batch" && mode.appWithinDays === 0),
  };
  const worker: WriterStep = {
    key: "worker",
    title: "GitHub worker (open model, once a night)",
    detail: mode.worker
      ? "Free, no key, no limit. Each night it writes English posts due within 7 days that still have no words."
      : "Off. Free, no key, no limit; switch it on in its row under Providers below.",
    on: mode.worker,
  };
  const owner: WriterStep = {
    key: "owner",
    title: "You, with ChatGPT (copy and paste, free)",
    detail: mode.mode === "batch" ? "On: planned posts wait for you (Needs me → Scripts to get from ChatGPT)." : "Off for most posts: the AI providers write each one as soon as it is planned (Settings → How posts are written). Campaigns set to “You, with ChatGPT” wait for you.",
    on: mode.mode === "batch",
  };
  const tail: WriterStep[] = [
    { key: "evergreen", title: "Evergreen bank (no AI)", detail: "Close to the date, a post nobody could write is replaced by a ready-written timeless post.", on: true },
    { key: "reserve", title: "Reserve shelf (no AI)", detail: "A posting time about to go empty is filled with an approved post from the shelf.", on: true },
  ];
  return mode.mode === "batch" ? [owner, worker, providerStep, ...tail] : [providerStep, worker, owner, ...tail];
}

// The search phrases a post's script came with (for its video's scenes).
export const VISUAL_PHRASES_ACTION = "content.visual_phrases";
export function parseVisuals(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((v): v is string => typeof v === "string").map((v) => v.replace(/\s+/g, " ").trim().slice(0, 60)).filter((v) => v.length >= 3))].slice(0, 10);
}

// What the script states that should be checked before approving, each with
// where to check it: written by ChatGPT with the script, shown in the post's
// preview. The app cannot tell whether a statement is true; the owner can.
export const CLAIMS_ACTION = "content.claims_to_check";
export type ClaimCheck = { claim: string; verify: string };
export function parseChecks(raw: unknown): ClaimCheck[] {
  if (!Array.isArray(raw)) return [];
  const out: ClaimCheck[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let claim = "";
    let verify = "";
    if (typeof item === "string") claim = item;
    else if (item && typeof item === "object") {
      const o = item as Record<string, unknown>;
      claim = String(o.claim ?? o.statement ?? o.fact ?? "");
      verify = String(o.verify ?? o.source ?? o.where ?? o.check ?? "");
    }
    claim = claim.replace(/\s+/g, " ").trim().slice(0, 240);
    verify = verify.replace(/\s+/g, " ").trim().slice(0, 200);
    if (claim.length < 4 || seen.has(claim.toLowerCase())) continue;
    seen.add(claim.toLowerCase());
    out.push({ claim, verify });
  }
  return out.slice(0, 10);
}

// The owner's phrase list, typed one per line (or separated by commas).
export function phrasesFromText(text: string): string[] {
  return parseVisuals(String(text ?? "").split(/\n|,|;/));
}

// What ChatGPT is told about a rejected post: why it was rejected and the
// reviewers' open points, to fix them all.
export function rejectedNote(reason: string | null | undefined, summary: string | null | undefined): string {
  const why = String(reason ?? "").trim();
  const points = String(summary ?? "")
    .replace(/^Score \d+\/100 after \d+ attempts?\.\s*(Open points:\s*)?/i, "")
    .trim();
  return [
    "This post was rejected; rewrite it so it can be approved.",
    why ? `Why it was rejected: ${why}` : "",
    points ? `The reviewers' points to fix: ${points}` : "",
    /repeats another post/i.test(why) ? "Give it a clearly different angle from that post, not the same points in other words." : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 1800);
}
