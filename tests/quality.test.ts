import { describe, expect, it } from "vitest";
import type { GatewayResult } from "@/lib/ai/gateway";
import { produceContent, type Brief, type RunAgent } from "@/lib/content/produce";
import { decide, extractJson, parseBrandCheck, parseCriticReview, parseFactCheck } from "@/lib/content/quality";

const scores = (o: Partial<Record<string, number>> = {}) => ({ originality: 18, hook: 14, audience_value: 18, accuracy: 14, natural_voice: 13, brand_alignment: 9, platform_fit: 5, ...o });
const critic = (s = scores(), critical = {}, issues: string[] = []) => JSON.stringify({ scores: s, issues, critical });
const ok = (text: string, family = "meta", model = "m"): GatewayResult => ({ ok: true, text, provider: "P", model, family, degraded: false, attempts: 1, constitutionVersion: 1 });
const draft = (script = "A script.") => JSON.stringify({ hook: "Hook", script, caption: "Cap", hashtags: ["#ai", "agents"] });
const brief: Brief = { title: "What is an AI agent?", pillar: "AI agents", format: "short_video", language: "English", angle: null, sources: [] };

describe("extractJson", () => {
  it("finds JSON inside prose and code fences", () => {
    expect(extractJson('Sure!\n```json\n{"a": {"b": "x}y"}}\n```')).toEqual({ a: { b: "x}y" } });
    expect(extractJson("no json here")).toBeNull();
    expect(extractJson('{"broken": ')).toBeNull();
  });
});

describe("parseCriticReview", () => {
  it("clamps inflated scores and counts missing dimensions as zero", () => {
    const review = parseCriticReview(JSON.stringify({ scores: { originality: 99, hook: 15, audience_value: -4 }, issues: ["weak ending", 3], critical: { factual_error: true, other: true } }));
    expect(review?.breakdown).toEqual({ originality: 20, hook: 15, audience_value: 0, accuracy: 0, natural_voice: 0, brand_alignment: 0, platform_fit: 0 });
    expect(review?.score).toBe(35);
    expect(review?.issues).toEqual(["weak ending"]);
    expect(review?.critical).toEqual(["factual_error"]);
  });
  it("rejects replies without scores", () => {
    expect(parseCriticReview("looks great, 95/100")).toBeNull();
  });
});

describe("fact and brand checks", () => {
  it("blocks on any claim that is not supported", () => {
    const facts = parseFactCheck(JSON.stringify({ claims: [{ claim: "Rent is S$3,000", status: "unsupported" }, { claim: "MRT exists", status: "Supported" }] }));
    expect(facts).toEqual({ unsupported: ["Rent is S$3,000 (unsupported)"], blocking: true });
    expect(parseFactCheck(JSON.stringify({ claims: [] }))).toEqual({ unsupported: [], blocking: false });
  });
  it("lets well-established general knowledge pass, but not a specific claim without a source", () => {
    const facts = parseFactCheck(
      JSON.stringify({
        claims: [
          { claim: "RAG looks up relevant documents before the model answers", status: "common_knowledge" },
          { claim: "An embedding turns text into numbers", status: "Common knowledge" },
          { claim: "90% of companies use RAG", status: "unsupported" },
          { claim: "The old rule still applies", status: "outdated" },
        ],
      }),
    );
    expect(facts).toEqual({ unsupported: ["90% of companies use RAG (unsupported)", "The old rule still applies (outdated)"], blocking: true });
    expect(parseFactCheck(JSON.stringify({ claims: [{ claim: "A vector database stores embeddings", status: "common_knowledge" }] }))).toEqual({ unsupported: [], blocking: false });
  });
  it("blocks only on deviations marked blocking", () => {
    expect(parseBrandCheck(JSON.stringify({ deviations: [{ issue: "Too formal", blocking: false }] }))).toEqual({ deviations: ["Too formal"], blocking: false });
    expect(parseBrandCheck(JSON.stringify({ deviations: [{ issue: "Invented story", blocking: true }] }))?.blocking).toBe(true);
  });
});

describe("decide", () => {
  it("applies the thresholds", () => {
    expect(decide(90, false, 1)).toBe("eligible");
    expect(decide(85, false, 3)).toBe("eligible");
    expect(decide(84, false, 1)).toBe("revise");
    expect(decide(84, false, 3)).toBe("revise");
    expect(decide(69, false, 3)).toBe("reject");
  });
  it("never passes content with a critical problem, whatever the score", () => {
    expect(decide(100, true, 1)).toBe("revise");
    expect(decide(100, true, 3)).toBe("reject");
  });
});

describe("produceContent review loop", () => {
  // These tests exercise the reviewer loop with tiny synthetic drafts, so the
  // deterministic linter and extra candidates are switched off here; the
  // quality system has its own tests below.
  const produce = (b: Brief, run: RunAgent) => produceContent(b, run, { lint: false, candidates: 1, hookContest: false });
  const script = (replies: Record<string, string[]>, calls: Parameters<RunAgent>[0][] = []): RunAgent => async (request) => {
    // The hook contest has its own tests; here it never takes a scripted reply.
    if (request.task === "hook_contest") return { ok: false, reason: "no_model_available", detail: "not in this test", skipped: [] };
    calls.push(request);
    const next = replies[request.agentKey]?.shift();
    return next === undefined ? { ok: false, reason: "no_model_available", detail: `No model for ${request.agentKey}`, skipped: [] } : ok(next, request.agentKey === "scriptwriter" ? "google" : "meta");
  };
  const clean = { fact_checker: JSON.stringify({ claims: [] }), brand_editor: JSON.stringify({ deviations: [] }) };

  it("passes good content on the first attempt and keeps reviewers off the writer's model family", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produce(brief, script({ scriptwriter: [draft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.score).toBe(91);
    expect(result.ok && result.attempts).toBe(1);
    expect(result.ok && result.draft.hashtags).toEqual(["ai", "agents"]);
    expect(calls.find((c) => c.agentKey === "critic")?.excludeFamilies).toEqual(["google"]);
    expect(calls.find((c) => c.agentKey === "fact_checker")?.excludeFamilies).toEqual(["google"]);
  });

  it("revises with the reviewers' feedback and stops when the content passes", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produce(
      brief,
      script({ scriptwriter: [draft("v1"), draft("v2")], critic: [critic(scores({ hook: 5 }), {}, ["Hook is weak"]), critic()], fact_checker: [clean.fact_checker, clean.fact_checker], brand_editor: [clean.brand_editor, clean.brand_editor] }, calls),
    );
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.attempts).toBe(2);
    expect(result.ok && result.draft.script).toBe("v2");
    expect(calls.filter((c) => c.agentKey === "scriptwriter")[1].input).toContain("Hook is weak");
  });

  it("stops revising when there is no time for another round, and keeps the reviewed draft", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const weakHook = critic(scores({ hook: 5 }), {}, ["Hook is weak"]);
    // The time allowed has already run out: a second round must not be started.
    const result = await produceContent(
      brief,
      script({ scriptwriter: [draft("v1"), draft("v2")], critic: [weakHook, critic()], fact_checker: [clean.fact_checker, clean.fact_checker], brand_editor: [clean.brand_editor, clean.brand_editor] }, calls),
      { lint: false, candidates: 1, deadline: Date.now() - 1 },
    );
    expect(result.ok && result.attempts).toBe(1);
    expect(result.ok && result.draft.script).toBe("v1");
    expect(result.ok && result.outcome).toBe("revise");
    expect(calls.filter((c) => c.agentKey === "scriptwriter")).toHaveLength(1);
  });

  it("still revises when there is plenty of time", async () => {
    const result = await produceContent(
      brief,
      script({ scriptwriter: [draft("v1"), draft("v2")], critic: [critic(scores({ hook: 5 }), {}, ["Hook is weak"]), critic()], fact_checker: [clean.fact_checker, clean.fact_checker], brand_editor: [clean.brand_editor, clean.brand_editor] }),
      { lint: false, candidates: 1, deadline: Date.now() + 600_000 },
    );
    expect(result.ok && result.attempts).toBe(2);
    expect(result.ok && result.outcome).toBe("eligible");
  });

  it("stops after three attempts and rejects content that stays under 70", async () => {
    const low = critic(scores({ originality: 5, audience_value: 5, hook: 5 }));
    const result = await produce(brief, script({ scriptwriter: [draft(), draft(), draft()], critic: [low, low, low], fact_checker: Array(3).fill(clean.fact_checker), brand_editor: Array(3).fill(clean.brand_editor) }));
    expect(result.ok && result.outcome).toBe("reject");
    expect(result.ok && result.attempts).toBe(3);
    expect(result.reviews.filter((r) => r.reviewer === "critic")).toHaveLength(3);
  });

  it("rejects high-scoring content that still has an unsupported claim after three attempts", async () => {
    const bad = JSON.stringify({ claims: [{ claim: "Average salary is S$9,000", status: "unsupported" }] });
    const result = await produce(brief, script({ scriptwriter: [draft(), draft(), draft()], critic: [critic(), critic(), critic()], fact_checker: [bad, bad, bad], brand_editor: Array(3).fill(clean.brand_editor) }));
    expect(result.ok && result.outcome).toBe("reject");
    expect(result.ok && result.blocking).toBe(true);
    expect(result.ok && result.summary).toContain("Unsupported claim");
  });

  it("asks the owner instead of reviewing a draft with blanks only they can fill", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const withBlanks = JSON.stringify({ hook: "I tested a free AI tool", script: "I used [TOOL NAME] on a notice. It got [OBSERVED RESULT] right.", caption: "c", hashtags: [], media: [] });
    const tested = { ...brief, title: "Photo to text: I tested a free AI tool" };
    const result = await produce(tested, script({ scriptwriter: [withBlanks], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    expect(result.ok && result.outcome).toBe("needs_owner");
    expect(result.ok && result.score).toBeNull();
    expect(result.ok && result.summary).toContain("TOOL NAME");
    // No reviewer and no rewrite was paid for.
    expect(calls.map((c) => c.agentKey)).toEqual(["scriptwriter"]);
  });

  it("stops after the first review when the reviewers ask for the owner's real test", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const wantsTest = critic(scores({ audience_value: 8 }), {}, ["The script never reports an observed test result; it should not run until a real test has been recorded."]);
    const tested = { ...brief, title: "Notes to slides: what I got when I tested a free tool" };
    const result = await produce(tested, script({ scriptwriter: [draft(), draft(), draft()], critic: [wantsTest, wantsTest, wantsTest], fact_checker: Array(3).fill(clean.fact_checker), brand_editor: Array(3).fill(clean.brand_editor) }, calls));
    expect(result.ok && result.outcome).toBe("needs_owner");
    expect(result.ok && result.attempts).toBe(1);
    expect(calls.filter((c) => c.agentKey === "scriptwriter")).toHaveLength(1);
  });

  it("never asks the owner about a general topic: blanks and 'needs a real test' go back to the writer", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const withBlanks = JSON.stringify({ hook: "Vector databases", script: "In my test, [TOOL NAME] found it.", caption: "c", hashtags: [], media: [] });
    const wantsTest = critic(scores({ audience_value: 8 }), {}, ["No real test result is reported."]);
    const result = await produce(brief, script({ scriptwriter: [withBlanks, draft("v2"), draft("v3")], critic: [wantsTest, critic()], fact_checker: [clean.fact_checker, clean.fact_checker], brand_editor: [clean.brand_editor, clean.brand_editor] }, calls));
    expect(result.ok && result.outcome).toBe("eligible");
    expect(calls.filter((c) => c.agentKey === "scriptwriter")[1].input).toContain("Remove every blank");
  });

  it("tells the reviewers that a general post is general on purpose", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    await produce(brief, script({ scriptwriter: [draft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    for (const key of ["critic", "fact_checker", "brand_editor"]) expect(calls.find((c) => c.agentKey === key)?.input).toContain("written as a general post on purpose");
    expect(calls.find((c) => c.agentKey === "fact_checker")?.input).toContain("verified personal knowledge (in your context) states");
  });

  it("sends the brief for caching and asks the checkers to think less than the writer", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    await produce(brief, script({ scriptwriter: [draft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    const writer = calls.find((c) => c.agentKey === "scriptwriter")!;
    expect(writer.cachePrefix && writer.input.startsWith(writer.cachePrefix)).toBe(true);
    expect(writer.effort).toBeUndefined();
    for (const key of ["critic", "fact_checker", "brand_editor"]) {
      const call = calls.find((c) => c.agentKey === key)!;
      expect(call.cachePrefix).toBe(writer.cachePrefix);
      expect(call.input.startsWith(call.cachePrefix!)).toBe(true);
    }
    expect(calls.find((c) => c.agentKey === "fact_checker")?.effort).toBe("low");
    expect(calls.find((c) => c.agentKey === "brand_editor")?.effort).toBe("low");
  });

  it("with questions switched off, sends blanks back to the writer instead of asking", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const withBlanks = JSON.stringify({ hook: "I tested a free AI tool", script: "I used [TOOL NAME] on a notice.", caption: "c", hashtags: [], media: [] });
    const general = JSON.stringify({ hook: "How to test a free AI tool", script: "Pick one task and compare.", caption: "c", hashtags: ["ai"], media: [], title: "How to test a free AI tool on your own notices" });
    const result = await produce({ ...brief, personalQuestions: "never" }, script({ scriptwriter: [withBlanks, general], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.draft.title).toBe("How to test a free AI tool on your own notices");
    expect(calls.filter((c) => c.agentKey === "scriptwriter")[1].input).toContain("Remove every blank");
    // The reviewers judge the post under its new title.
    expect(calls.find((c) => c.agentKey === "critic")?.input).toContain("Topic: How to test a free AI tool on your own notices");
  });

  it("with questions switched off, keeps rewriting instead of stopping for the owner's story", async () => {
    const wantsTest = critic(scores({ audience_value: 8 }), {}, ["No test result is reported; it should not run until a real test has been recorded."]);
    const result = await produce({ ...brief, personalQuestions: "never" }, script({ scriptwriter: [draft("v1"), draft("v2")], critic: [wantsTest, critic()], fact_checker: [clean.fact_checker, clean.fact_checker], brand_editor: [clean.brand_editor, clean.brand_editor] }));
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.attempts).toBe(2);
  });

  it("tells the writer how to handle details only the owner could give", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    await produce(brief, script({ scriptwriter: [draft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    expect(calls[0].input).toContain("do not leave blanks or questions");
    expect(calls[0].input).toContain("Only when the post's own title is about the creator");
  });

  it("rejects content flagged for a fabricated experience regardless of score", async () => {
    const flagged = critic(scores(), { fabricated_experience: true });
    const result = await produce(brief, script({ scriptwriter: [draft(), draft(), draft()], critic: [flagged, flagged, flagged], fact_checker: Array(3).fill(clean.fact_checker), brand_editor: Array(3).fill(clean.brand_editor) }));
    expect(result.ok && result.outcome).toBe("reject");
  });

  it("stops without a verdict when an agent cannot run, keeping the work so far", async () => {
    const result = await produce(brief, script({ scriptwriter: [draft()], critic: [] }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.stage).toBe("critic");
    expect(result.drafts).toHaveLength(1);
  });

  it("does not accept a reviewer reply it cannot read as a pass", async () => {
    const result = await produce(brief, script({ scriptwriter: [draft()], critic: ["Excellent work, 98 out of 100!"] }));
    expect(!result.ok && result.detail).toMatch(/not usable/);
  });
});

describe("produceContent quality system", () => {
  const GOOD =
    "Most people set up an AI agent wrong on day one. They give it a vague goal and hope for the best. Here is the fix. " +
    "First, write down one clear task, like sorting your inbox each morning. Second, give it the exact steps a human would follow. " +
    "Third, tell it what a good result looks like. The mistake to avoid is asking it to do everything at once. " +
    "Start small, check the output, then add more. An agent is only as clear as the instructions you give it, so be specific. " +
    "Which task would you hand to an agent first? Comment below and follow for the next tip.";
  const goodDraft = (script = GOOD) =>
    JSON.stringify({ hook: "Most people set up an AI agent wrong.", script, caption: "Three steps to a useful agent. Save this.", hashtags: ["ai", "automation", "productivity", "aitips"] });
  const clean = { fact_checker: JSON.stringify({ claims: [] }), brand_editor: JSON.stringify({ deviations: [] }) };
  const script = (replies: Record<string, string[]>, calls: Parameters<RunAgent>[0][] = []): RunAgent => async (request) => {
    // The hook contest has its own tests; here it never takes a scripted reply.
    if (request.task === "hook_contest") return { ok: false, reason: "no_model_available", detail: "not in this test", skipped: [] };
    calls.push(request);
    const next = replies[request.agentKey]?.shift();
    return next === undefined ? { ok: false, reason: "no_model_available", detail: `No model for ${request.agentKey}`, skipped: [] } : ok(next, request.agentKey === "scriptwriter" ? "google" : "meta");
  };
  const writerCalls = (calls: Parameters<RunAgent>[0][]) => calls.filter((c) => c.agentKey === "scriptwriter");

  it("feeds the seeded structure and examples into the brief until the brand has its own", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    await produceContent(brief, script({ scriptwriter: [goodDraft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    const input = writerCalls(calls)[0].input;
    expect(input).toContain("Proven structure to follow");
    expect(input).toContain("Hook formulas that work");
    expect(input).toContain("Style references (examples of the quality");

    const own: Parameters<RunAgent>[0][] = [];
    await produceContent({ ...brief, styleExamples: ["HOOK: mine"] }, script({ scriptwriter: [goodDraft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, own));
    expect(writerCalls(own)[0].input).toContain("this brand's approved posts");
  });

  it("passes a clean draft first time without asking for a second candidate", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produceContent(brief, script({ scriptwriter: [goodDraft(), goodDraft("unused")], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    expect(result.ok && result.outcome).toBe("eligible");
    expect(writerCalls(calls)).toHaveLength(1);
    const linter = result.reviews.find((r) => r.reviewer === "linter");
    expect(linter).toMatchObject({ score: 100, blocking: false, model: "rules" });
  });

  it("sends a mechanically broken draft straight back without spending reviewer calls", async () => {
    const broken = JSON.stringify({ hook: "", script: "Too short.", caption: "x", hashtags: [] });
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produceContent(
      brief,
      script({ scriptwriter: [broken, goodDraft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls),
      { candidates: 1 },
    );
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.attempts).toBe(2);
    expect(calls.filter((c) => c.agentKey === "critic")).toHaveLength(1); // only the good draft was reviewed
    expect(writerCalls(calls)[1].input).toContain("Must fix");
    expect(result.reviews.find((r) => r.reviewer === "linter" && r.attempt === 1)?.blocking).toBe(true);
  });

  it("asks for a second candidate when the first has lint issues, and keeps the better one", async () => {
    const cliche = goodDraft(`${GOOD} This is a game-changer.`);
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produceContent(brief, script({ scriptwriter: [cliche, goodDraft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    expect(writerCalls(calls)).toHaveLength(2);
    expect(result.ok && result.draft.script).toBe(GOOD);
  });

  it("carries on with the first draft when a second candidate cannot be had", async () => {
    const cliche = goodDraft(`${GOOD} This is a game-changer.`);
    const result = await produceContent(brief, script({ scriptwriter: [cliche], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }));
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.draft.script).toContain("game-changer");
  });

  it("repairs a reply that is not valid JSON instead of failing", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produceContent(
      brief,
      script({ scriptwriter: ["Sure! Here is your script: hook - Most people...", goodDraft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls),
    );
    expect(result.ok && result.outcome).toBe("eligible");
    expect(calls.some((c) => c.task === "repair_json")).toBe(true);
  });

  it("returns the best reviewed draft when attempts run out, not merely the last", async () => {
    const eighty = critic(scores({ originality: 7 }));
    const sixty = critic(scores({ originality: 0, audience_value: 5 }));
    const result = await produceContent(
      brief,
      script({ scriptwriter: [draft("v1"), draft("v2"), draft("v3")], critic: [eighty, sixty, sixty], fact_checker: Array(3).fill(clean.fact_checker), brand_editor: Array(3).fill(clean.brand_editor) }),
      { lint: false, candidates: 1 },
    );
    expect(result.ok && result.attempts).toBe(3);
    expect(result.ok && result.draft.script).toBe("v1");
    expect(result.ok && result.score).toBe(80);
    expect(result.ok && result.outcome).toBe("revise");
  });
});

describe("parseDraft leniency", () => {
  it("accepts hashtags as a single string and a mediaIds key", async () => {
    const { parseDraft } = await import("@/lib/content/produce");
    const d = parseDraft(JSON.stringify({ hook: "h", script: "s", caption: "c", hashtags: "ai, agents #tech", mediaIds: ["m1"] }));
    expect(d?.hashtags).toEqual(["ai", "agents", "tech"]);
    expect(d?.mediaIds).toEqual(["m1"]);
  });
});
