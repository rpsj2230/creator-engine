import { describe, expect, it } from "vitest";
import { buildRoundup, pickLibraryPost, standIn } from "@/lib/content/fallback";
import { LIBRARY } from "@/lib/content/library";
import { lintDraft } from "@/lib/content/lint";
import { formatTarget, produceContent, type Brief, type RunAgent } from "@/lib/content/produce";
import { normalizeFormat } from "@/lib/content/templates";

describe("evergreen library", () => {
  it("has unique keys and titles, and enough short videos per category to cover a quiet stretch", () => {
    expect(new Set(LIBRARY.map((p) => p.key)).size).toBe(LIBRARY.length);
    expect(new Set(LIBRARY.map((p) => p.title.toLowerCase())).size).toBe(LIBRARY.length);
    for (const category of ["ai", "nri"] as const) {
      expect(LIBRARY.filter((p) => p.category === category && p.format === "short_video" && p.language === "English").length).toBeGreaterThanOrEqual(8);
    }
  });

  // Every ready-to-publish post is held to the same bar as generated content.
  it.each(LIBRARY.map((p) => [p.key, p] as const))("%s passes the quality linter with no issues", (_key, p) => {
    const r = lintDraft({ hook: p.hook, script: p.script, caption: p.caption, hashtags: p.hashtags, mediaIds: [] }, { format: p.format, language: p.language, hasSources: false });
    expect(r.issues).toEqual([]);
  });
});

describe("pickLibraryPost", () => {
  const base = { pillarName: "AI & Automation", format: "short_video", language: "English", usedTitles: [] as string[] };

  it("picks a post of the pillar's category, in the right format and language", () => {
    expect(pickLibraryPost(base)).toMatchObject({ category: "ai", format: "short_video", language: "English" });
    expect(pickLibraryPost({ ...base, pillarName: "NRI life in Singapore" })).toMatchObject({ category: "nri" });
    expect(pickLibraryPost({ ...base, language: "Hindi" })).toMatchObject({ language: "Hindi", category: "ai" });
  });
  it("accepts the 'short video' spelling used in briefs", () => {
    expect(pickLibraryPost({ ...base, format: "short video" })?.format).toBe("short_video");
  });
  it("never repeats a post the brand has already used", () => {
    const first = pickLibraryPost(base)!;
    const second = pickLibraryPost({ ...base, usedTitles: [first.title.toUpperCase()] })!;
    expect(second.key).not.toBe(first.key);
  });
  it("returns nothing once the category's posts are used up, rather than breaking the content mix", () => {
    const used = LIBRARY.filter((p) => p.category === "ai").map((p) => p.title);
    expect(pickLibraryPost({ ...base, usedTitles: used })).toBeNull();
  });
  it("lets an unrecognised pillar draw from any category", () => {
    expect(pickLibraryPost({ ...base, pillarName: "Gardening" })).not.toBeNull();
  });
});

describe("buildRoundup", () => {
  const links = [
    { title: "A guide to setting up your first automation", url: "https://example.com/a", summary: "A practical walkthrough. With more detail after." },
    { title: "What changes when you move abroad", url: "https://example.com/b", summary: null },
    { title: "How to review an AI answer", url: "https://example.com/c" },
  ];
  it("builds a linked reading-list carousel that clears the linter", () => {
    const r = buildRoundup({ research: links, pillarName: "AI & Automation", dateLabel: "12 Feb" })!;
    expect(r.title).toBe("Worth reading this week (12 Feb)");
    expect(r.draft.script.split("\n---\n").length).toBe(5);
    expect(r.draft.script).toContain("A practical walkthrough.");
    expect(r.draft.script).not.toContain("With more detail after");
    expect(r.draft.caption).toContain("https://example.com/a");
    expect(lintDraft(r.draft, { format: "carousel", language: "English", hasSources: true }).blocking).toBe(false);
  });
  it("needs at least three real links", () => {
    expect(buildRoundup({ research: links.slice(0, 2), pillarName: "AI", dateLabel: "x" })).toBeNull();
    expect(buildRoundup({ research: [{ title: "x", url: "http://insecure" }, ...links.slice(0, 2)], pillarName: "AI", dateLabel: "x" })).toBeNull();
  });
});

describe("standIn", () => {
  const base = { pillarName: "AI & Automation", format: "short_video", language: "English", usedTitles: [] as string[], research: [], dateLabel: "12 Feb" };

  it("prefers a polished library post and reports a full lint score", () => {
    const s = standIn(base)!;
    expect(s.kind).toBe("library");
    expect(s.lintScore).toBe(100);
    expect(s.note).toMatch(/without AI/);
  });
  it("falls back to a reading list for carousels once the library is used up", () => {
    const used = LIBRARY.filter((p) => p.format === "carousel").map((p) => p.title);
    const research = [
      { title: "A guide to setting up your first automation", url: "https://example.com/a" },
      { title: "What changes when you move abroad", url: "https://example.com/b" },
      { title: "How to review an AI answer", url: "https://example.com/c" },
    ];
    const s = standIn({ ...base, format: "carousel", usedTitles: used, research })!;
    expect(s.kind).toBe("roundup");
  });
  it("returns nothing rather than something weak when no good option exists", () => {
    const used = LIBRARY.map((p) => p.title);
    expect(standIn({ ...base, usedTitles: used })).toBeNull(); // video slot, library used up, no roundup for video
    expect(standIn({ ...base, format: "carousel", usedTitles: used, research: [] })).toBeNull();
  });
});

describe("format normalisation", () => {
  it("maps brief spellings to the keys the rules use", () => {
    expect(normalizeFormat("Short Video")).toBe("short_video");
    expect(normalizeFormat("short-video")).toBe("short_video");
  });
  it("gives a 'short video' brief the real short-video target and length rule", async () => {
    const calls: Parameters<RunAgent>[0][] = [];
    const run: RunAgent = async (request) => {
      calls.push(request);
      return { ok: false, reason: "no_model_available", detail: "No model", skipped: [] };
    };
    const brief: Brief = { title: "T", pillar: "AI", format: "short video", language: "English", angle: null, sources: [] };
    await produceContent(brief, run);
    expect(calls[0].input).toContain(formatTarget("short_video"));
  });
});
