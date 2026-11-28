import { describe, expect, it } from "vitest";
import { CAROUSEL_MAX_SLIDES, EXPLAINERS, EXPLAINER_METHOD, explainerFormatNote, explainerNotes, explainerRule, explainersFor } from "@/lib/campaigns/explainers";
import { lintDraft } from "@/lib/content/lint";
import { chatStrategyPrompt, parseProposals, pillarMix, type StrategyContext } from "@/lib/campaigns/strategy";
import { OUTPUT_RULES, parseAnswers, parseDiagrams } from "@/lib/content/batch-core";
import { TEACHING } from "@/lib/content/produce";
import { BOARD_RULES, BOARD_TYPES, parseBoard, phrasePlan, placeDiagrams, placeScenes, visualPrompt, type SceneVisual } from "@/lib/media/visual-plan";
import { parseScenes } from "@/lib/content/batch-core";
import { listItems, spanListBoards } from "@/lib/media/board-timing";
import { boardEvents, flowPulses } from "@/lib/media/boards";
import { whiteboardEvents, whiteboardTheme } from "@/lib/media/whiteboard";
import { extractJson } from "@/lib/content/quality";

const ctx = (over: Partial<StrategyContext> = {}): StrategyContext => ({
  brandName: "The Channel",
  today: "2026-11-28",
  constitutionSummary: "Mission: plain-words AI and life abroad.",
  pillars: [
    { id: "p1", name: "AI agents", share: 50, parentName: null },
    { id: "p2", name: "NRI life", share: 50, parentName: null },
  ],
  research: [{ title: "New RAG benchmark released", source: "Tech: retrieval augmented generation", publishedAt: "2026-11-20" }],
  history: [
    { title: "What an AI agent does", status: "published", date: "2026-11-01", pillar: "AI agents", campaign: null },
    { title: "Embeddings in plain words", status: "published", date: "2026-11-02", pillar: "AI agents", campaign: null },
    { title: "Rent in Singapore", status: "approved", date: "2026-11-03", pillar: "NRI life", campaign: null },
  ],
  campaigns: [],
  media: [],
  ...over,
});

describe("concept explainers: the catalog and the plan", () => {
  it("has well-formed concepts: 2 to 6 short steps, an everyday picture", () => {
    expect(EXPLAINERS.length).toBeGreaterThanOrEqual(20);
    const keys = new Set<string>();
    for (const e of EXPLAINERS) {
      expect(keys.has(e.key)).toBe(false);
      keys.add(e.key);
      expect(e.flow.length).toBeGreaterThanOrEqual(2);
      expect(e.flow.length).toBeLessThanOrEqual(6);
      for (const step of e.flow) expect(step.length).toBeLessThanOrEqual(36);
      expect(e.analogy.length).toBeGreaterThan(10);
      expect(e.depth.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("skips concepts a post already covered and moves on each month", () => {
    const covered = ["Embeddings: how AI turns meaning into numbers", "Chunking explained"];
    const dec = explainersFor("2026-12", covered, 4);
    expect(dec).toHaveLength(4);
    expect(dec.map((e) => e.key)).not.toContain("embeddings");
    expect(dec.map((e) => e.key)).not.toContain("chunking");
    const jan = explainersFor("2027-01", covered, 4);
    expect(jan.map((e) => e.key)).not.toEqual(dec.map((e) => e.key));
  });

  it("asks the plan for the concepts with their flows, formats and no repeats", () => {
    const rule = explainerRule(explainersFor("2026-12", [], 2));
    expect(rule).toContain("Concept explainers (required)");
    expect(rule).toContain("flow:");
    expect(rule).toContain("→");
    expect(rule).toMatch(/carousel/);
    expect(rule).toMatch(/never repeat a concept/);
    expect(explainerRule([])).toBe("");
  });

  it("teaches every technical post the whole concept around a flow, per format", () => {
    expect(TEACHING).toBe(EXPLAINER_METHOD);
    expect(EXPLAINER_METHOD).toContain("everyday picture");
    expect(EXPLAINER_METHOD).toContain("3 to 6 named steps");
    expect(EXPLAINER_METHOD).toContain("moving arrows");
    expect(explainerFormatNote("carousel")).toContain("Load → Clean → Chunk → Embed → Store");
    expect(explainerFormatNote("short_video")).toContain("3 to 5 steps");
    expect(explainerFormatNote("long_video")).toContain("chapter");
    expect(explainerFormatNote("image")).toBe("");
  });

  it("goes expert-level, worth sharing, and gives the writer each concept's notes", () => {
    expect(EXPLAINER_METHOD).toContain("expert-level substance");
    expect(EXPLAINER_METHOD).toContain("why that step exists");
    expect(EXPLAINER_METHOD).toContain("one insider tip");
    expect(EXPLAINER_METHOD).toContain("send it to a friend");
    const notes = explainerNotes("Chunking: why AI cuts documents into pieces");
    expect(notes).toContain("flow: Long document → Splitter");
    expect(notes).toContain("256 to 1,024 tokens");
    expect(explainerNotes("Rent in Singapore")).toBe("");
    expect(explainerRule(explainersFor("2026-12", [], 1))).toContain("depth:");
  });

  it("finishes a carousel within 8 slides; videos take the length the concept needs", () => {
    expect(CAROUSEL_MAX_SLIDES).toBe(8);
    expect(explainerFormatNote("carousel")).toContain("at most 8 slides, never more");
    expect(explainerFormatNote("short_video")).toContain("length follows what the concept needs");
    expect(explainerFormatNote("long_video")).toContain("length follows the concept");
    const slides = (n: number) => Array.from({ length: n }, (_, i) => `Slide ${i + 1}: a short point about chunking documents well.`).join("\n---\n");
    const draft = (n: number) => ({ hook: "Why does your AI miss the answer?", script: slides(n), caption: "Save this for later.", hashtags: ["ai", "rag", "chunking"], mediaIds: [] });
    const opts = { format: "carousel", language: "English", hasSources: true };
    expect(lintDraft(draft(8), opts).issues.some((i) => i.rule === "carousel_too_many")).toBe(false);
    const ten = lintDraft(draft(10), opts);
    expect(ten.issues.find((i) => i.rule === "carousel_too_many")?.severity).toBe("block");
    expect(ten.score).toBeLessThan(85);
  });
});

describe("campaign suggestions: formats and ChatGPT", () => {
  it("reads each idea's format, and older plain titles", () => {
    const reply = JSON.stringify({
      campaigns: [
        { name: "RAG from zero", pillar: "AI agents", start_date: "2026-12-01", end_date: "2026-12-20", target_count: 6, ideas: [{ title: "RAG in plain words, step by step", format: "carousel", angle: "The open-book exam picture; why most wrong answers are search problems." }, { title: "Chunking in 50 seconds", format: "short" }, { title: "RAG deep dive for beginners", format: "long_video" }, "A plain title idea"] },
        { name: "Old style", pillar: "NRI life", idea_titles: ["First week in Singapore checklist"] },
      ],
    });
    const [a, b] = parseProposals(reply, ctx(), extractJson);
    expect(a.ideaTitles).toEqual(["RAG in plain words, step by step", "Chunking in 50 seconds", "RAG deep dive for beginners", "A plain title idea"]);
    expect(a.ideaFormats).toEqual(["carousel", "short_video", "long_video", null]);
    expect(a.ideaAngles?.[0]).toContain("open-book exam");
    expect(a.ideaAngles?.[1]).toBeNull();
    expect(b.ideaTitles).toEqual(["First week in Singapore checklist"]);
    expect(b.ideaFormats).toEqual([null]);
  });

  it("shows how each pillar is covered against its target", () => {
    const mix = pillarMix(ctx());
    expect(mix).toContain("AI agents: target 50%, made 67%");
    expect(mix).toContain("NRI life: target 50%, made 33%");
    expect(mix).toContain("furthest below their target");
  });

  it("gives ChatGPT the brand memory, the plan, the balance, a trend check and the reply format", () => {
    const prompt = chatStrategyPrompt(ctx({ explainers: explainerRule(explainersFor("2026-12", [], 2)) }), "VERIFIED: the creator works in IT in Singapore.");
    expect(prompt).toContain("You are the content strategist for The Channel");
    expect(prompt).toContain("VERIFIED: the creator works in IT in Singapore.");
    expect(prompt).toContain("New RAG benchmark released");
    expect(prompt).toContain("Embeddings in plain words");
    expect(prompt).toContain("Concept explainers (required)");
    expect(prompt).toContain("made 67%");
    expect(prompt).toContain("last 14 days");
    expect(prompt).toContain('"ideas": [{"title": string, "format"');
    expect(prompt).toContain('"angle": string');
    expect(prompt.indexOf("last 14 days")).toBeLessThan(prompt.indexOf("Reply with ONLY the JSON object"));
  });
});

describe("diagrams written with the script (ChatGPT)", () => {
  it("asks for diagrams tied to a sentence, and reads them", () => {
    expect(OUTPUT_RULES).toContain('"scenes"');
    const d = parseDiagrams([
      { at: "Here is how it works, in", type: "flow", items: ["Load", "Clean", "Chunk", "Embed", "Store", "Search", "Extra"] },
      { at: "x", type: "flow", items: ["A", "B"] },
      { at: "Keyword search versus vector search", type: "compare", left: { title: "Keyword", points: ["Exact words"] }, right: { title: "Vector", points: ["Meaning"] } },
      { at: "Some sentence with nothing", type: "nope" },
    ]);
    expect(d).toHaveLength(2);
    expect(d[0].board).toEqual({ type: "flow", items: ["Load", "Clean", "Chunk", "Embed", "Store", "Search"] });
    expect(d[1].board.type).toBe("compare");
    const [answer] = parseAnswers(JSON.stringify([{ id: "P-ABC123", hook: "Why does your AI miss the answer?", script: "Why does your AI miss the answer? Here is how it works, in five steps.", caption: "c", hashtags: ["ai"], diagrams: [{ at: "Here is how it works", type: "flow", items: ["Load", "Clean"] }] }]));
    expect(answer.diagrams).toHaveLength(1);
  });

  it("places a diagram on the sentence it names (never the hook), only with numbers the voice says", () => {
    const narrations = ["Why does your AI miss the answer?", "Think of a library.", "Here is how it works, in five steps.", "Step one, load.", "Step two, clean."];
    const plan: SceneVisual[] = narrations.map(() => ({ kind: "footage", query: "office" }));
    const flow = parseBoard({ type: "flow", items: ["Load", "Clean", "Chunk", "Embed", "Store"] })!;
    const placed = placeDiagrams(plan, narrations, [{ at: "Here is how it works, in five", board: flow }]);
    expect(placed[2]).toEqual({ kind: "board", board: flow });
    expect(placed.filter((v) => v.kind === "board")).toHaveLength(1);
    // A number nobody says is not drawn.
    const wrong = placeDiagrams(plan, narrations, [{ at: "Think of a library", board: { type: "flow", items: ["Chunk 1", "Chunk 9"] } }]);
    expect(wrong.every((v) => v.kind === "footage")).toBe(true);
    // The hook is never replaced.
    const hook = placeDiagrams(plan, narrations, [{ at: "Why does your AI miss the answer", board: flow }]);
    expect(hook[0].kind).toBe("footage");
  });
});

describe("animated flowcharts", () => {
  it("allows flows of up to six steps", () => {
    expect(parseBoard({ type: "flow", items: ["1a", "2b", "3c", "4d", "5e", "6f", "7g"] })).toEqual({ type: "flow", items: ["1a", "2b", "3c", "4d", "5e", "6f"] });
  });

  it("sends dots along each arrow until the scene ends", () => {
    expect(flowPulses(2, 4)).toEqual([[2, 2.7], [2.9, 3.6]]);
    expect(flowPulses(10, 9)).toEqual([]);
    expect(flowPulses(0, 1000).length).toBe(40);
    const flow = { type: "flow" as const, items: ["Load", "Clean", "Chunk", "Embed", "Store", "Search"] };
    const dark = boardEvents(flow, { start: 0, end: 12, frame: { width: 1080, height: 1920 }, theme: { accent: "#38bdf8", text: "#ffffff", font: "Inter" } });
    const moving = dark.filter((e) => e.includes("\\move("));
    expect(moving.length).toBeGreaterThan(10);
    // Every box stays inside the board area, above the captions.
    const ys = dark.filter((e) => e.includes("\\pos(540,")).map((e) => Number(/\\pos\(540,(\d+)\)/.exec(e)?.[1]));
    for (const y of ys) {
      expect(y).toBeGreaterThan(1920 * 0.13 - 1);
      expect(y).toBeLessThan(1920 * 0.565 + 1);
    }
    const board = whiteboardEvents(flow, { start: 0, end: 12, theme: whiteboardTheme({ accent: "#1E88E5" }) });
    expect(board.filter((e) => e.includes("\\move(") && e.startsWith("Dialogue: 3,")).length).toBeGreaterThan(10);
  });
});

describe("ChatGPT videos get the same visual plan as the app's AI", () => {
  it("asks ChatGPT for the same boards and rules the app's AI uses, sentence by sentence", () => {
    for (const t of BOARD_TYPES) expect(OUTPUT_RULES).toContain(t);
    for (const r of BOARD_RULES) expect(OUTPUT_RULES).toContain(r);
    const ai = visualPrompt({ title: "T", pillar: "AI agents", technical: true, scenes: ["One.", "Two."] });
    for (const t of BOARD_TYPES) expect(ai).toContain(t);
    expect(OUTPUT_RULES).toContain("2 in 3 sentences");
  });

  it("reads a scene plan: boards, footage, and older diagrams", () => {
    const scenes = parseScenes(
      [
        { at: "Why does your AI miss", footage: "woman frowning at laptop" },
        { at: "Here is how it works", board: { type: "flow", items: ["Load", "Clean", "Chunk"] } },
        { at: "RAG and CAG differ in", board: { type: "table", columns: ["", "RAG", "CAG"], rows: [["Best for", "Changing data", "Stable data"], ["Speed", "Search each time", "Instant"]] } },
        { at: "bad", footage: "x" },
        { at: "A term to know here", board: { type: "nope" } },
      ],
      [{ at: "An old diagram sentence", board: { type: "term", term: "RAG", meaning: "look it up first" } }],
    );
    expect(scenes.map((x) => ("board" in x && x.board ? x.board.type : "footage"))).toEqual(["footage", "flow", "table", "term"]);
  });

  it("places each entry on the scene that says it, in order, keeping the hook to footage or a number", () => {
    const narrations = ["Why does your AI miss the answer?", "Think of a library with no catalogue.", "Here is how it works, in three steps.", "Step one, load.", "Step two, clean.", "Step three, chunk.", "RAG and CAG differ in two ways."];
    const base: SceneVisual[] = narrations.map(() => ({ kind: "footage", query: "office" }));
    const flow = parseBoard({ type: "flow", items: ["Load", "Clean", "Chunk"] })!;
    const table = parseBoard({ type: "table", columns: ["", "RAG", "CAG"], rows: [["Best for", "Changing data", "Stable data"], ["Speed", "Search each time", "Instant"]] })!;
    const plan = placeScenes(base, narrations, [
      { at: "Why does your AI miss the", board: { type: "term", term: "AI", meaning: "x" } },
      { at: "Think of a library with no", footage: "old library shelves" },
      { at: "Here is how it works, in", board: flow },
      { at: "RAG and CAG differ in two", board: table },
    ]);
    expect(plan[0]).toEqual({ kind: "footage", query: "office" });
    expect(plan[1]).toEqual({ kind: "footage", query: "old library shelves" });
    expect(plan[2]).toEqual({ kind: "board", board: flow });
    expect(plan[6]).toEqual({ kind: "board", board: table });
    // Without rule boards when the writer planned them.
    const plain = phrasePlan(["Check these three things.", "One: rent.", "Two: food."], ["rent flat"], () => "city", { ruleBoards: false });
    expect(plain.every((v) => v.kind === "footage")).toBe(true);
    expect(phrasePlan(["Hello there.", "Check these three things.", "One: rent.", "Two: food."], ["rent flat"], () => "city").some((v) => v.kind === "board")).toBe(true);
  });

  it("draws a table: header, then rows as the voice reaches them", () => {
    const table = parseBoard({ type: "table", columns: ["", "RAG", "CAG", "KAG"], rows: [["Best for", "Changing data", "Stable data", "x"], ["Speed", "Search each time", "Instant"], [], ["Size", "Very large", "Fits in context"], ["Extra", "a", "b"], ["More", "c", "d"]] })!;
    expect(table.type).toBe("table");
    if (table.type !== "table") return;
    expect(table.columns).toEqual(["", "RAG", "CAG"]);
    expect(table.rows).toHaveLength(4);
    expect(table.rows[0]).toEqual(["Best for", "Changing data", "Stable data"]);
    expect(parseBoard({ type: "table", columns: ["", ""], rows: [["a", "b"], ["c", "d"]] })).toBeNull();
    expect(listItems(table)).toEqual(["Best for", "Speed", "Size", "Extra"]);
    const scenes = [
      { seconds: 3, narration: "Here is how they compare.", visual: { kind: "board", board: table } },
      { seconds: 3, narration: "Best for: RAG suits changing data." },
      { seconds: 3, narration: "Speed: CAG answers instantly." },
      { seconds: 3, narration: "Size: RAG handles very large sets." },
    ];
    const spanned = spanListBoards(scenes);
    expect(spanned.scenes).toHaveLength(1);
    const dark = boardEvents(table, { start: 0, end: 9, frame: { width: 1080, height: 1920 }, theme: { accent: "#38bdf8", text: "#ffffff", font: "Inter" }, cues: spanned.cues.get(0) });
    const text = dark.join("\n");
    for (const cell of ["RAG", "CAG", "Best for", "Changing data", "Fits in context"]) expect(text).toContain(cell);
    const white = whiteboardEvents(table, { start: 0, end: 9, theme: whiteboardTheme({ accent: "#1E88E5" }), cues: spanned.cues.get(0) }).join("\n");
    for (const cell of ["RAG", "Best for", "Search each time"]) expect(white).toContain(cell);
  });
});


describe("numbers said in words may be drawn as digits", () => {
  it("accepts a board's digits when the voice says them in words, and still refuses invented ones", async () => {
    const { boardIsFaithful } = await import("@/lib/media/visual-plan");
    expect(boardIsFaithful({ type: "stat", value: "6", label: "words each" }, "Six words each.")).toBe(true);
    expect(boardIsFaithful({ type: "math", expression: "1 word ≠ 1 token" }, "Thinking one word equals one token.")).toBe(true);
    expect(boardIsFaithful({ type: "stat", value: "7", label: "words each" }, "Six words each.")).toBe(false);
    expect(boardIsFaithful({ type: "stat", value: "90%", label: "of drafts" }, "Most drafts need editing.")).toBe(false);
  });
});

describe("two sentences in one scene", () => {
  it("lets a board replace footage, and a list or table a simpler board, in the same scene", () => {
    const narrations = ["Skip the atta in your suitcase.", "Atta is heavy here. Here are four places to know.", "One: Tekka Centre for vegetables.", "Insider tip: buy big packs. So: compare, then bulk-buy."];
    const base: SceneVisual[] = narrations.map(() => ({ kind: "footage", query: "base" }));
    const table = parseBoard({ type: "table", columns: ["Place", "Best for"], rows: [["Tekka Centre", "Vegetables"], ["Mustafa", "Bulk"]] })!;
    const term = parseBoard({ type: "term", term: "Insider tip", meaning: "buy big packs" })!;
    const flow = parseBoard({ type: "flow", items: ["Compare", "Bulk-buy"] })!;
    const plan = placeScenes(base, narrations, [
      { at: "Skip the atta in your", footage: "suitcase packing" },
      { at: "Atta is heavy here.", footage: "flour sack" },
      { at: "Here are four places to know.", board: table },
      { at: "One: Tekka Centre for vegetables.", footage: "vegetable market" },
      { at: "Insider tip: buy big packs.", board: term },
      { at: "So: compare, then bulk-buy.", board: flow },
      { at: "So: compare, then bulk-buy.", footage: "shopping basket" },
    ]);
    expect(plan[1]).toEqual({ kind: "board", board: table });
    expect(plan[2]).toEqual({ kind: "footage", query: "vegetable market" });
    expect(plan[3]).toEqual({ kind: "board", board: flow });
  });
});
