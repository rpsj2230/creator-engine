import { describe, expect, it } from "vitest";
import { bestExamples, learn, normalizeIssue, recurringIssues } from "@/lib/content/lessons";

describe("normalizeIssue", () => {
  it("groups issues that differ only by numbers or punctuation", () => {
    expect(normalizeIssue("Script is 87 words; aim for 90-190.")).toBe(normalizeIssue("Script is 60 words; aim for 90-190"));
    expect(normalizeIssue("  Hook is WEAK!  ")).toBe("hook is weak");
  });
});

describe("recurringIssues", () => {
  const reviews = [
    { reviewer: "linter", issues: ["Script is 87 words; aim for 90-190.", "No clear call to action (ask a question, or say follow/save/comment)."] },
    { reviewer: "linter", issues: ["Script is 60 words; aim for 90-190.", "No clear call to action (ask a question, or say follow/save/comment)."] },
    { reviewer: "critic", issues: ["Hook is weak", "One-off remark that never repeats"] },
    { reviewer: "linter", issues: ["No clear call to action (ask a question, or say follow/save/comment)."] },
  ];
  it("returns problems seen at least twice, most frequent first", () => {
    const r = recurringIssues(reviews);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatch(/call to action/);
    expect(r[1]).toMatch(/Script is 87 words/); // first wording is kept
  });
  it("respects the limit and ignores junk", () => {
    expect(recurringIssues(reviews, 1)).toHaveLength(1);
    expect(recurringIssues([{ reviewer: "x", issues: ["ok", "ok", "ok"] }])).toEqual([]); // too short to be a lesson
  });
});

describe("bestExamples", () => {
  it("prefers the highest score, then the most recent approval", () => {
    const posts = [
      { script: "older high", quality_score: 95, approved_at: "2026-01-01" },
      { script: "newer high", quality_score: 95, approved_at: "2026-02-01" },
      { script: "low", quality_score: 86, approved_at: "2026-03-01" },
      { script: "  ", quality_score: 99, approved_at: "2026-03-02" },
    ];
    expect(bestExamples(posts)).toEqual(["newer high", "older high"]);
  });
  it("trims long scripts", () => {
    expect(bestExamples([{ script: "x".repeat(2000), quality_score: 90, approved_at: null }], 1, 100)[0]).toHaveLength(100);
  });
});

describe("learn", () => {
  it("combines style references, recurring problems and the owner's own rejection reasons", () => {
    const out = learn({
      approved: [{ script: "A good post", quality_score: 92, approved_at: "2026-02-01" }],
      reviews: [
        { reviewer: "critic", issues: ["Hook is weak and generic"] },
        { reviewer: "critic", issues: ["Hook is weak and generic"] },
      ],
      rejections: ["Too salesy for my audience", "Did not pass quality review after three attempts.", null, "Too salesy for my audience"],
    });
    expect(out.styleExamples).toEqual(["A good post"]);
    expect(out.lessons).toEqual([
      "A recurring problem in past drafts: Hook is weak and generic",
      "The owner rejected a past draft because: Too salesy for my audience",
    ]);
  });
  it("is empty for a brand with no history", () => {
    expect(learn({ approved: [], reviews: [], rejections: [] })).toEqual({ styleExamples: [], lessons: [] });
  });
});

describe("lessons in the brief", () => {
  it("passes the brand's lessons to the writer, and omits the section when there are none", async () => {
    const { produceContent } = await import("@/lib/content/produce");
    type Run = Parameters<typeof produceContent>[1];
    const inputs: string[] = [];
    const run: Run = async (request) => {
      inputs.push(request.input);
      return { ok: false, reason: "no_model_available", detail: "No model", skipped: [] };
    };
    const base = { title: "T", pillar: "AI", format: "short_video", language: "English", angle: null, sources: [] };
    await produceContent({ ...base, lessons: ["A recurring problem in past drafts: Hook is weak"] }, run);
    expect(inputs[0]).toContain("Lessons from this brand's past reviews");
    expect(inputs[0]).toContain("Hook is weak");
    await produceContent(base, run);
    expect(inputs[1]).not.toContain("Lessons from this brand's past reviews");
  });
});
