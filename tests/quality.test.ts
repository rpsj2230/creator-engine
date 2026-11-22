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

describe("produceContent", () => {
  const script = (replies: Record<string, string[]>, calls: Parameters<RunAgent>[0][] = []): RunAgent => async (request) => {
    calls.push(request);
    const next = replies[request.agentKey]?.shift();
    return next === undefined ? { ok: false, reason: "no_model_available", detail: `No model for ${request.agentKey}`, skipped: [] } : ok(next, request.agentKey === "scriptwriter" ? "google" : "meta");
  };
  const clean = { fact_checker: JSON.stringify({ claims: [] }), brand_editor: JSON.stringify({ deviations: [] }) };

  it("passes good content on the first attempt and keeps reviewers off the writer's model family", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produceContent(brief, script({ scriptwriter: [draft()], critic: [critic()], fact_checker: [clean.fact_checker], brand_editor: [clean.brand_editor] }, calls));
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.score).toBe(91);
    expect(result.ok && result.attempts).toBe(1);
    expect(result.ok && result.draft.hashtags).toEqual(["ai", "agents"]);
    expect(calls.find((c) => c.agentKey === "critic")?.excludeFamilies).toEqual(["google"]);
    expect(calls.find((c) => c.agentKey === "fact_checker")?.excludeFamilies).toEqual(["google"]);
  });

  it("revises with the reviewers' feedback and stops when the content passes", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const result = await produceContent(
      brief,
      script({ scriptwriter: [draft("v1"), draft("v2")], critic: [critic(scores({ hook: 5 }), {}, ["Hook is weak"]), critic()], fact_checker: [clean.fact_checker, clean.fact_checker], brand_editor: [clean.brand_editor, clean.brand_editor] }, calls),
    );
    expect(result.ok && result.outcome).toBe("eligible");
    expect(result.ok && result.attempts).toBe(2);
    expect(result.ok && result.draft.script).toBe("v2");
    expect(calls.filter((c) => c.agentKey === "scriptwriter")[1].input).toContain("Hook is weak");
  });

  it("stops after three attempts and rejects content that stays under 70", async () => {
    const low = critic(scores({ originality: 5, audience_value: 5, hook: 5 }));
    const result = await produceContent(brief, script({ scriptwriter: [draft(), draft(), draft()], critic: [low, low, low], fact_checker: Array(3).fill(clean.fact_checker), brand_editor: Array(3).fill(clean.brand_editor) }));
    expect(result.ok && result.outcome).toBe("reject");
    expect(result.ok && result.attempts).toBe(3);
    expect(result.reviews.filter((r) => r.reviewer === "critic")).toHaveLength(3);
  });

  it("rejects high-scoring content that still has an unsupported claim after three attempts", async () => {
    const bad = JSON.stringify({ claims: [{ claim: "Average salary is S$9,000", status: "unsupported" }] });
    const result = await produceContent(brief, script({ scriptwriter: [draft(), draft(), draft()], critic: [critic(), critic(), critic()], fact_checker: [bad, bad, bad], brand_editor: Array(3).fill(clean.brand_editor) }));
    expect(result.ok && result.outcome).toBe("reject");
    expect(result.ok && result.blocking).toBe(true);
    expect(result.ok && result.summary).toContain("Unsupported claim");
  });

  it("rejects content flagged for a fabricated experience regardless of score", async () => {
    const flagged = critic(scores(), { fabricated_experience: true });
    const result = await produceContent(brief, script({ scriptwriter: [draft(), draft(), draft()], critic: [flagged, flagged, flagged], fact_checker: Array(3).fill(clean.fact_checker), brand_editor: Array(3).fill(clean.brand_editor) }));
    expect(result.ok && result.outcome).toBe("reject");
  });

  it("stops without a verdict when an agent cannot run, keeping the work so far", async () => {
    const result = await produceContent(brief, script({ scriptwriter: [draft()], critic: [] }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.stage).toBe("critic");
    expect(result.drafts).toHaveLength(1);
  });

  it("does not accept a reviewer reply it cannot read as a pass", async () => {
    const result = await produceContent(brief, script({ scriptwriter: [draft()], critic: ["Excellent work, 98 out of 100!"] }));
    expect(!result.ok && result.detail).toMatch(/not usable/);
  });
});
