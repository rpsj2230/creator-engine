import { describe, expect, it } from "vitest";
import { lintDraft } from "@/lib/content/lint";
import {
  categoryFor,
  EXEMPLARS,
  exemplarsFor,
  exemplarText,
  HOOK_FORMULAS,
  hookFormulasFor,
  scaffoldText,
  STRUCTURES,
} from "@/lib/content/templates";

describe("seeded examples", () => {
  it("covers both categories, every format, and both languages", () => {
    for (const category of ["ai", "nri"] as const) {
      for (const format of ["short_video", "carousel", "text", "image"] as const) {
        expect(EXEMPLARS.some((e) => e.category === category && e.format === format)).toBe(true);
      }
    }
    expect(EXEMPLARS.some((e) => e.language === "Hindi")).toBe(true);
    expect(new Set(EXEMPLARS.map((e) => e.key)).size).toBe(EXEMPLARS.length); // unique keys
  });

  // The seed content is held to the same bar as generated content.
  it.each(EXEMPLARS.map((e) => [e.key, e] as const))("%s passes the quality linter with no issues", (_key, e) => {
    const r = lintDraft(
      { hook: e.hook, script: e.script, caption: e.caption, hashtags: e.hashtags, mediaIds: [] },
      { format: e.format, language: e.language, hasSources: false },
    );
    expect(r.issues).toEqual([]);
    expect(r.blocking).toBe(false);
  });
});

describe("categoryFor", () => {
  it("maps pillar names to a seeded category", () => {
    expect(categoryFor("AI & Automation")).toBe("ai");
    expect(categoryFor("Tech tools")).toBe("ai");
    expect(categoryFor("NRI life in Singapore")).toBe("nri");
    expect(categoryFor("Money and career abroad")).toBe("nri");
    expect(categoryFor("Gardening")).toBe("general");
  });
});

describe("exemplarsFor", () => {
  it("prefers the same language, then category, then format", () => {
    const [first] = exemplarsFor("AI & Automation", "short_video", "English", 1);
    expect(first).toMatchObject({ category: "ai", format: "short_video", language: "English" });
    const [hindi] = exemplarsFor("NRI life", "short_video", "Hindi", 1);
    expect(hindi).toMatchObject({ category: "nri", language: "Hindi" });
  });
  it("returns the requested number and never throws for unknown pillars", () => {
    expect(exemplarsFor("Gardening", "text", "English", 3)).toHaveLength(3);
    expect(exemplarsFor("x", "short_video", "English", 0)).toEqual([]);
  });
});

describe("scaffolds", () => {
  it("has a structure for every format and renders hooks + beats", () => {
    for (const f of ["short_video", "carousel", "text", "image"]) expect(STRUCTURES[f].length).toBeGreaterThan(2);
    const text = scaffoldText("short_video", "How to brief an AI agent");
    expect(text).toContain("Proven structure to follow");
    expect(text).toContain("Hook formulas that work");
  });
  it("rotates hook formulas by topic but stays deterministic", () => {
    const a = hookFormulasFor("topic one").map((h) => h.key);
    expect(hookFormulasFor("topic one").map((h) => h.key)).toEqual(a);
    expect(a).toHaveLength(4);
    expect(HOOK_FORMULAS.length).toBeGreaterThanOrEqual(10);
  });
  it("renders an example as a style reference", () => {
    expect(exemplarText(EXEMPLARS[0])).toContain("HOOK: ");
  });
});
