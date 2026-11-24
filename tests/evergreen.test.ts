import { describe, expect, it } from "vitest";
import {
  evergreenBrief,
  parseTopics,
  pickBanked,
  pickTopic,
  TARGET_CAROUSELS,
  TARGET_VIDEOS,
  topicPrompt,
  topUpPlan,
  type BankedPost,
} from "@/lib/content/evergreen";
import { standIn } from "@/lib/content/fallback";
import { lintDraft } from "@/lib/content/lint";
import { WRITTEN_BY_LABEL } from "@/lib/content/labels";

const A = { id: "a", name: "AI & Automation" };
const B = { id: "b", name: "NRI life" };
const video = (pillar_id: string | null, language = "English") => ({ pillar_id, format: "short_video", language });

describe("topUpPlan", () => {
  it("tops pillars up evenly, the emptiest first", () => {
    const plan = topUpPlan({ pillars: [A, B], available: [], language: "English", max: 3 });
    expect(plan.map((s) => `${s.pillar.id}:${s.format}`)).toEqual(["a:short_video", "b:short_video", "a:short_video"]);
  });
  it("writes for the pillar that is short, and stops at the per-run cap", () => {
    const available = [...Array(TARGET_VIDEOS).fill(video("a")), video("b")];
    const plan = topUpPlan({ pillars: [A, B], available, language: "English", max: 2 });
    expect(plan.map((s) => s.pillar.id)).toEqual(["b", "b"]);
  });
  it("moves on to carousels once videos are in reserve, then writes nothing when fully stocked", () => {
    const videos = [...Array(TARGET_VIDEOS).fill(video("a")), ...Array(TARGET_VIDEOS).fill(video("b"))];
    expect(topUpPlan({ pillars: [A, B], available: videos, language: "English", max: 5 }).map((s) => s.format)).toEqual(["carousel", "carousel"]);
    const full = [...videos, ...Array(TARGET_CAROUSELS).fill({ pillar_id: "a", format: "carousel", language: "English" }), ...Array(TARGET_CAROUSELS).fill({ pillar_id: "b", format: "carousel", language: "English" })];
    expect(topUpPlan({ pillars: [A, B], available: full, language: "English", max: 5 })).toEqual([]);
  });
  it("counts only posts in the brand's language", () => {
    const hindiOnly = Array(TARGET_VIDEOS).fill(video("a", "Hindi"));
    expect(topUpPlan({ pillars: [A], available: hindiOnly, language: "English", max: 1 })).toHaveLength(1);
  });
});

describe("topics", () => {
  it("asks for timeless topics and lists what to avoid", () => {
    const prompt = topicPrompt({ pillarName: "NRI life", language: "English", avoidTitles: ["Renting abroad"] });
    expect(prompt).toContain('"NRI life"');
    expect(prompt).toMatch(/no news, dates, prices, statistics/);
    expect(prompt).toContain("- Renting abroad");
  });
  it("reads topics from JSON or from a plain list, dropping junk and duplicates", () => {
    expect(parseTopics('Sure: {"topics": ["How to brief an AI tool", "how to brief an AI tool", "x", 7]}')).toEqual(["How to brief an AI tool"]);
    expect(parseTopics("1. How to check an AI answer\n- “Renting abroad: what to read first”\n\nok")).toEqual(["How to check an AI answer", "Renting abroad: what to read first"]);
  });
  it("picks the first topic the brand does not already have", () => {
    expect(pickTopic(["Renting Abroad", "Calling home weekly"], ["renting  abroad"])).toBe("Calling home weekly");
    expect(pickTopic(["Renting abroad"], ["renting abroad"])).toBeNull();
  });
});

describe("evergreenBrief", () => {
  it("has no sources and tells the writer to stay timeless", () => {
    const brief = evergreenBrief({ title: "T", pillarName: "AI", format: "short video", language: "hindi" });
    expect(brief.sources).toEqual([]);
    expect(brief.angle).toMatch(/Evergreen/);
    expect(brief.format).toBe("short_video");
    expect(brief.language).toBe("Hindi");
  });
  it("means a statistic is blocked by the linter, because nothing can back it", () => {
    const script = `${"This is a practical step you can act on today. ".repeat(12)} About 73% of people agree. Tell me in the comments.`;
    const r = lintDraft({ hook: "A hook.", script, caption: "c", hashtags: ["a", "b", "c"], mediaIds: [] }, { format: "short_video", language: "English", hasSources: false });
    expect(r.issues.map((i) => i.rule)).toContain("unverified_stat");
  });
});

const banked = (over: Partial<BankedPost> = {}): BankedPost => ({
  id: "bank-1",
  pillar_id: "a",
  format: "short_video",
  language: "English",
  title: "A banked evergreen post",
  hook: "Most people skip this simple check.",
  script:
    "Most people skip this simple check. Here is how to do it properly. First, write down the one outcome you want, in a single sentence. " +
    "Second, list the steps you already follow, in plain words. Third, decide what a good result looks like before you begin. " +
    "Fourth, try it on one small example and read the result yourself. The common mistake is doing everything at once and checking nothing. " +
    "Start small, check the output, then add the next piece. A clear plan beats a clever tool, every single time you use it. " +
    "Which step would you start with? Tell me in the comments.",
  caption: "One outcome, clear steps, a definition of done. Save this.",
  hashtags: ["productivity", "planning", "techtips"],
  ...over,
});

describe("pickBanked", () => {
  it("prefers a post from the same pillar, then one saved without a pillar", () => {
    const bank = [banked({ id: "none", pillar_id: null, title: "No pillar" }), banked({ id: "same", pillar_id: "a", title: "Same pillar" })];
    expect(pickBanked({ bank, pillarId: "a", format: "short_video", language: "English" })?.id).toBe("same");
    expect(pickBanked({ bank, pillarId: "b", format: "short_video", language: "English" })?.id).toBe("none");
  });
  it("never borrows another pillar's post, the wrong format or language, or a used title", () => {
    const bank = [banked()];
    expect(pickBanked({ bank, pillarId: "b", format: "short_video", language: "English" })).toBeNull();
    expect(pickBanked({ bank, pillarId: "a", format: "carousel", language: "English" })).toBeNull();
    expect(pickBanked({ bank, pillarId: "a", format: "short_video", language: "Hindi" })).toBeNull();
    expect(pickBanked({ bank, pillarId: "a", format: "short_video", language: "English", usedTitles: ["a banked evergreen post"] })).toBeNull();
  });
});

describe("standIn with a bank", () => {
  const base = { pillarName: "AI & Automation", format: "short_video", language: "English", usedTitles: [] as string[], research: [], dateLabel: "12 Feb" };
  it("uses the brand's own banked post before the built-in library", () => {
    const s = standIn({ ...base, bank: [banked()], pillarId: "a" })!;
    expect(s.bankId).toBe("bank-1");
    expect(s.key).toBe("bank:bank-1");
    expect(s.note).toMatch(/your evergreen bank/);
  });
  it("falls back to the built-in library when the bank has nothing for the slot", () => {
    const s = standIn({ ...base, bank: [], pillarId: "a" })!;
    expect(s.bankId).toBeUndefined();
    expect(s.kind).toBe("library");
  });
});

describe("written-by labels", () => {
  it("names every way a post can be produced", () => {
    expect(Object.keys(WRITTEN_BY_LABEL).sort()).toEqual(["ai", "library", "owner", "reading_list"]);
    expect(WRITTEN_BY_LABEL.library).toMatch(/no AI/);
  });
});
