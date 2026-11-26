import { describe, expect, it } from "vitest";
import { matchPillar, parseIdeas, planPrompt, recentFor } from "@/lib/content/plan-core";

describe("planning a campaign in a chat app", () => {
  it("asks for the right number of new ideas, with the brand's pillars and its posts to avoid", () => {
    const text = planPrompt({ context: "BRAND", pillars: ["AI for everyday work", "Life in Singapore"], recent: ["How to check an AI answer"], name: "December", brief: "Money tips", from: "2026-12-01", to: "2026-12-31", count: 30 });
    expect(text.startsWith("BRAND")).toBe(true);
    expect(text).toContain("Number of posts: 30");
    expect(text).toContain("AI for everyday work; Life in Singapore");
    expect(text).toContain("- How to check an AI answer");
    expect(text).toContain("ONLY a JSON array");
  });

  it("reads the ideas from a pasted answer, dropping duplicates and unknown formats", () => {
    const answer = 'Sure! Here you go:\n```json\n[{"title": "Sending money home in December", "angle": "Fees and timing", "format": "carousel", "pillar": "Life in Singapore"}, {"title": "Sending money home in December", "format": "short_video"}, {"title": "Year-end bonus: three smart uses", "format": "reel"}, {"title": "x"}]\n```';
    const ideas = parseIdeas(answer);
    expect(ideas.map((i) => i.title)).toEqual(["Sending money home in December", "Year-end bonus: three smart uses"]);
    expect(ideas[0].format).toBe("carousel");
    expect(ideas[1].format).toBe("short_video");
    expect(parseIdeas("no list here")).toEqual([]);
  });

  it("matches the pillar by name", () => {
    const pillars = [{ id: "a", name: "AI for everyday work" }, { id: "b", name: "Life in Singapore" }];
    expect(matchPillar("Life in Singapore", pillars)).toBe("b");
    expect(matchPillar("life in singapore", pillars)).toBe("b");
    expect(matchPillar("AI", pillars)).toBe("a");
    expect(matchPillar("", pillars)).toBeNull();
  });
});

describe("recentFor (start again)", () => {
  const recent = ["Cost of living in Singapore 2026", "Job search on LinkedIn", "Top AI tools this week"];

  it("keeps the whole list when the campaign is only adding topics", () => {
    expect(recentFor(recent, false, ["Job search on LinkedIn"])).toEqual(recent);
  });

  it("leaves out the posts being replaced (any case or spacing)", () => {
    expect(recentFor(recent, true, ["job  search on linkedin "])).toEqual(["Cost of living in Singapore 2026", "Top AI tools this week"]);
  });

  it("changes nothing when there is nothing to replace", () => {
    expect(recentFor(recent, true, [])).toEqual(recent);
  });
});
