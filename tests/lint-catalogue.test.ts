import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLICHES, LINT_PENALTY, LINT_RULES, lintDraft, PLACEHOLDERS, wordRange } from "@/lib/content/lint";
import { EXEMPLARS, HOOK_FORMULAS, STRUCTURES } from "@/lib/content/templates";

// The Playbook page shows these lists to the owner, so they must describe
// exactly what the linter enforces.
describe("linter rule catalogue", () => {
  const source = readFileSync(path.resolve(import.meta.dirname, "../src/lib/content/lint.ts"), "utf8");
  const raised = [...new Set([...source.matchAll(/\badd\("([a-z_]+)"/g)].map((m) => m[1]))].sort();

  it("lists every rule the linter can raise, and no rule it cannot", () => {
    expect(raised.length).toBeGreaterThan(10);
    expect(LINT_RULES.map((r) => r.rule).sort()).toEqual(raised);
  });

  it("describes each rule in plain words", () => {
    for (const r of LINT_RULES) {
      expect(r.title.length).toBeGreaterThan(5);
      expect(r.detail.length).toBeGreaterThan(15);
      expect(["block", "warn", "either"]).toContain(r.severity);
    }
  });

  it("states a rule's severity as the linter applies it", () => {
    const base = { hook: "A short hook.", script: `${"This is a practical step you can act on today. ".repeat(12)}Tell me in the comments.`, caption: "Save this.", hashtags: ["a", "b", "c"], mediaIds: [] };
    const opts = { format: "short_video", language: "English", hasSources: false };
    const severity = (rule: string, draft: typeof base) => lintDraft(draft, opts).issues.find((i) => i.rule === rule)?.severity;
    const listed = (rule: string) => LINT_RULES.find((r) => r.rule === rule)?.severity;

    expect(severity("hook_missing", { ...base, hook: "" })).toBe("block");
    expect(listed("hook_missing")).toBe("block");
    expect(severity("placeholder", { ...base, caption: "lorem ipsum" })).toBe("block");
    expect(listed("placeholder")).toBe("block");
    expect(severity("unverified_stat", { ...base, caption: "About 40% of people agree." })).toBe("block");
    expect(listed("unverified_stat")).toBe("block");
    expect(severity("hashtags_few", { ...base, hashtags: ["a"] })).toBe("warn");
    expect(listed("hashtags_few")).toBe("warn");
    // A rule marked "either" really does both.
    expect(severity("cliche", { ...base, caption: "A game-changer." })).toBe("warn");
    expect(severity("cliche", { ...base, caption: "A game-changer. Buckle up and unleash it." })).toBe("block");
    expect(listed("cliche")).toBe("either");
  });

  it("scores with the published penalties", () => {
    const clean = { hook: "A short hook.", script: `${"This is a practical step you can act on today. ".repeat(12)}Tell me in the comments.`, caption: "Save this.", hashtags: ["a", "b", "c"], mediaIds: [] };
    const opts = { format: "short_video", language: "English", hasSources: false };
    expect(lintDraft(clean, opts).score).toBe(100);
    expect(lintDraft({ ...clean, hashtags: ["a"] }, opts).score).toBe(100 - LINT_PENALTY.warn);
    expect(lintDraft({ ...clean, hook: "" }, opts).score).toBe(100 - LINT_PENALTY.block);
  });

  it("exposes the lists and lengths the page displays", () => {
    expect(CLICHES.length).toBeGreaterThan(30);
    expect(PLACEHOLDERS).toContain("lorem ipsum");
    for (const format of ["short_video", "carousel", "text", "image"]) {
      const [min, max] = wordRange(format);
      expect(min).toBeLessThan(max);
      expect(STRUCTURES[format]?.length).toBeGreaterThan(2);
    }
    expect(HOOK_FORMULAS.length).toBe(12);
    expect(EXEMPLARS.length).toBe(12);
  });
});
