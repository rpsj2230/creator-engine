import { describe, expect, it } from "vitest";
import { lintDraft, lintFeedback } from "@/lib/content/lint";
import type { Draft } from "@/lib/content/produce";

const GOOD_SCRIPT =
  "Most people set up an AI agent wrong on day one. They give it a vague goal and hope for the best. Here is the fix. " +
  "First, write down one clear task, like sorting your inbox each morning. Second, give it the exact steps a human would follow. " +
  "Third, tell it what a good result looks like. I tested this with a simple email helper, and it saved me about twenty minutes a day. " +
  "The mistake to avoid is asking it to do everything at once. Start small, check the output, then add more. " +
  "Which task would you hand to an agent first? Comment below and follow for the next tip.";

const good = (over: Partial<Draft> = {}): Draft => ({
  hook: "Most people set up an AI agent wrong.",
  script: GOOD_SCRIPT,
  caption: "Three steps to a useful AI agent. Save this for later.",
  hashtags: ["ai", "automation", "productivity", "aitips", "singapore"],
  mediaIds: [],
  ...over,
});
const opts = { format: "short_video", language: "English", hasSources: false };

describe("lintDraft", () => {
  it("passes a clean, specific draft with a full score", () => {
    const r = lintDraft(good(), opts);
    expect(r.issues).toEqual([]);
    expect(r.score).toBe(100);
    expect(r.blocking).toBe(false);
  });

  it("blocks a missing hook", () => {
    const r = lintDraft(good({ hook: "  " }), opts);
    expect(r.blocking).toBe(true);
    expect(r.issues.map((i) => i.rule)).toContain("hook_missing");
  });

  it("flags clichés, and blocks when there are several", () => {
    const one = lintDraft(good({ script: `${GOOD_SCRIPT} This is a game-changer.` }), opts);
    expect(one.issues.find((i) => i.rule === "cliche")?.severity).toBe("warn");
    const many = lintDraft(good({ script: `In today's fast-paced world, unlock the power of AI. ${GOOD_SCRIPT} It is a game-changer.` }), opts);
    expect(many.issues.find((i) => i.rule === "cliche")?.severity).toBe("block");
  });

  it("does not flag ordinary phrases as clichés", () => {
    const r = lintDraft(good({ script: `${GOOD_SCRIPT} Take your time and insert the SIM card.` }), opts);
    expect(r.issues.map((i) => i.rule)).not.toContain("cliche");
    expect(r.issues.map((i) => i.rule)).not.toContain("placeholder");
  });

  it("blocks placeholder or unfinished text", () => {
    const r = lintDraft(good({ caption: "Follow {{handle}} for more." }), opts);
    expect(r.blocking).toBe(true);
    expect(r.issues.map((i) => i.rule)).toContain("placeholder");
  });

  it("warns when there is no call to action", () => {
    const noCta = GOOD_SCRIPT.replace(" Which task would you hand to an agent first? Comment below and follow for the next tip.", "");
    const r = lintDraft(good({ script: noCta, caption: "Three steps to a useful AI agent." }), opts);
    expect(r.issues.map((i) => i.rule)).toContain("cta_missing");
    expect(r.blocking).toBe(false);
  });

  it("auto-fixes hashtags: strips #, de-duplicates, trims to 12", () => {
    const tags = ["#AI", "ai", " #Auto mation ", "", ...Array.from({ length: 20 }, (_, i) => `tag${i}`)];
    const r = lintDraft(good({ hashtags: tags }), opts);
    expect(r.fixed.hashtags).toHaveLength(12);
    expect(r.fixed.hashtags[0]).toBe("ai"); // last casing of a duplicate wins
    expect(r.fixed.hashtags).toContain("Automation");
    expect(r.fixed.hashtags.every((h) => !h.startsWith("#") && !/\s/.test(h))).toBe(true);
  });

  it("blocks an unsourced statistic, but allows it when sources are attached", () => {
    const withStat = good({ script: `${GOOD_SCRIPT} About 73% of teams already do this.` });
    expect(lintDraft(withStat, opts).issues.map((i) => i.rule)).toContain("unverified_stat");
    expect(lintDraft(withStat, { ...opts, hasSources: true }).issues.map((i) => i.rule)).not.toContain("unverified_stat");
  });

  it("flags a script that is far too short for the format", () => {
    const r = lintDraft(good({ script: "Too short. Follow me." }), opts);
    expect(r.issues.find((i) => i.rule === "too_short")?.severity).toBe("block");
  });

  it("flags a language mismatch", () => {
    const r = lintDraft(good(), { ...opts, language: "Hindi" });
    expect(r.issues.map((i) => i.rule)).toContain("lang_mismatch");
  });

  it("produces reviser feedback lines", () => {
    const r = lintDraft(good({ hook: "" }), opts);
    expect(lintFeedback(r)[0]).toMatch(/^Must fix:/);
  });
});
