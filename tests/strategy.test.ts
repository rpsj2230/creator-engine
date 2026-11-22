import { describe, expect, it } from "vitest";
import { buildStrategyPrompt, parseIdeas, parseProposals, type StrategyContext } from "@/lib/campaigns/strategy";
import { extractJson } from "@/lib/content/quality";

const ctx: StrategyContext = {
  brandName: "The NRI Techie",
  today: "2027-01-10",
  constitutionSummary: "Teach AI simply.",
  pillars: [
    { id: "p-ai", name: "AI agents", share: 15, parentName: "AI" },
    { id: "p-sg", name: "Singapore lifestyle", share: 15, parentName: "NRI" },
  ],
  research: [{ title: "New agent release", source: "News: AI agents", publishedAt: "2027-01-08T00:00:00Z" }],
  history: [{ title: "What is an agent?", status: "published", date: "2026-12-01", pillar: "AI agents", campaign: null }],
  campaigns: [],
  media: [{ id: "00000000-0000-4000-8000-000000000001", kind: "image", title: "Hawker centre", description: "Lunch crowd", tags: ["food"] }],
};

describe("buildStrategyPrompt", () => {
  it("includes the brand's pillars, recent posts, research and library", () => {
    const prompt = buildStrategyPrompt(ctx, "propose");
    expect(prompt).toContain("AI > AI agents: 15%");
    expect(prompt).toContain("What is an agent?");
    expect(prompt).toContain("New agent release");
    expect(prompt).toContain("Hawker centre");
  });
  it("asks for ideas when filling a specific campaign", () => {
    const prompt = buildStrategyPrompt({ ...ctx, focus: { name: "Hawker week", brief: null, objective: null, research: [], mediaIds: [] } }, "ideas");
    expect(prompt).toContain("CAMPAIGN TO FILL: Hawker week");
    expect(prompt).toContain('"ideas"');
  });
});

describe("parseProposals", () => {
  const reply = JSON.stringify({
    campaigns: [
      {
        name: "Agents in a week",
        objective: "Teach agents",
        brief: "Five days, one agent each.",
        pillar: "ai agents",
        start_date: "2027-02-01",
        end_date: "2027-02-28",
        target_count: 500,
        rationale: "Recent release",
        idea_titles: ["Build your first agent", "x"],
        media_ids: ["00000000-0000-4000-8000-000000000001", "not-in-library"],
        research_topics: ["AI agents"],
      },
      { name: "" },
      "junk",
    ],
  });
  it("keeps valid proposals and maps pillar names to ids", () => {
    const [p] = parseProposals(reply, ctx, extractJson);
    expect(p.name).toBe("Agents in a week");
    expect(p.pillarId).toBe("p-ai");
  });
  it("clamps the post count and drops ideas that are too short", () => {
    const [p] = parseProposals(reply, ctx, extractJson);
    expect(p.targetCount).toBe(40);
    expect(p.ideaTitles).toEqual(["Build your first agent"]);
  });
  it("keeps only media that is in the library", () => {
    const [p] = parseProposals(reply, ctx, extractJson);
    expect(p.mediaIds).toEqual(["00000000-0000-4000-8000-000000000001"]);
  });
  it("replaces an end date that comes before the start", () => {
    const [p] = parseProposals(JSON.stringify({ campaigns: [{ name: "Gap", start_date: "2027-03-10", end_date: "2027-03-01" }] }), ctx, extractJson);
    expect(p.endDate > p.startDate).toBe(true);
  });
  it("returns nothing for a reply that is not a proposal list", () => {
    expect(parseProposals("hello", ctx, extractJson)).toEqual([]);
  });
});

describe("parseIdeas", () => {
  it("reads ideas and maps their pillars", () => {
    const ideas = parseIdeas(JSON.stringify({ ideas: [{ title: "Automate your inbox", angle: "Filters", pillar: "Singapore lifestyle" }, { title: "no" }] }), ctx, extractJson);
    expect(ideas).toEqual([{ title: "Automate your inbox", angle: "Filters", pillarId: "p-sg" }]);
  });
});
