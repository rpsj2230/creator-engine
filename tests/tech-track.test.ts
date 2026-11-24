import { describe, expect, it } from "vitest";
import { DEFAULT_TECH_TOPICS, parseTechTopics, TECH_NEWS_TOPICS, techTopicsFor, techTrackRule, topicsFromText } from "@/lib/campaigns/tech-track";
import { buildStrategyPrompt, type StrategyContext } from "@/lib/campaigns/strategy";

const ctx = (over: Partial<StrategyContext> = {}): StrategyContext => ({
  brandName: "The NRI Techie",
  today: "2026-11-24",
  constitutionSummary: "",
  pillars: [{ id: "p1", name: "AI, agents and automation", share: 50, parentName: null }],
  research: [],
  history: [],
  campaigns: [],
  media: [],
  ...over,
});

describe("the monthly technical track", () => {
  it("covers agents, RAG, embeddings, vector databases, LLMs, LangGraph and agentic patterns", () => {
    const all = DEFAULT_TECH_TOPICS.join(" ");
    for (const word of ["agent", "RAG", "Embeddings", "Vector databases", "LLM", "LangGraph", "Agentic"]) expect(all).toContain(word);
  });

  it("takes three topics a month, moving on each month and wrapping round", () => {
    const dec = techTopicsFor("2026-12", DEFAULT_TECH_TOPICS);
    const jan = techTopicsFor("2027-01", DEFAULT_TECH_TOPICS);
    expect(dec).toHaveLength(3);
    expect(jan).toHaveLength(3);
    expect(dec.some((t) => jan.includes(t))).toBe(false);
    const year = Array.from({ length: 4 }, (_, i) => techTopicsFor(`2027-0${i + 1}`, DEFAULT_TECH_TOPICS)).flat();
    expect(new Set(year).size).toBe(12);
  });

  it("uses the owner's own list when saved, one topic per line", () => {
    expect(topicsFromText("- RAG\n\n2. Embeddings\n• LangGraph")).toEqual(["RAG", "Embeddings", "LangGraph"]);
    expect(parseTechTopics({ topics: ["RAG", "x"] })).toEqual(["RAG"]);
    expect(parseTechTopics(null)).toBe(DEFAULT_TECH_TOPICS);
  });

  it("is a required campaign in the monthly plan, with accuracy rules", () => {
    const prompt = buildStrategyPrompt(ctx({ techTopics: ["RAG (retrieval-augmented generation): how it works"] }), "propose");
    expect(prompt).toContain("Technical track (required)");
    expect(prompt).toContain("RAG (retrieval-augmented generation)");
    expect(prompt).toContain("No hype, no invented numbers");
    expect(techTrackRule([])).toBe("");
  });

  it("gives way to the owner's own direction when they give one", () => {
    const prompt = buildStrategyPrompt(ctx({ techTopics: ["RAG"], direction: "A 2-week series on money tips for new arrivals" }), "propose");
    expect(prompt).toContain("The owner's direction");
    expect(prompt).toContain("A 2-week series on money tips for new arrivals");
    expect(prompt).not.toContain("Technical track (required)");
  });
});

describe("the technical track is not limited to the list", () => {
  it("draws on the technical news it collects, and treats the list as a starting point", () => {
    const prompt = buildStrategyPrompt(ctx({ techTopics: ["RAG"], techResearch: ["A new open-source agent memory library (2026-11-20)"] }), "propose");
    expect(prompt).toContain("a starting point, not a limit");
    expect(prompt).toContain("A new open-source agent memory library");
    expect(prompt).toContain("at least one should be new or in the news");
  });

  it("follows the technical news on agents, LLMs, RAG, vector databases, LangGraph and MCP", () => {
    expect(TECH_NEWS_TOPICS).toEqual(expect.arrayContaining(["AI agents", "large language models", "retrieval augmented generation", "vector database", "LangGraph", "Model Context Protocol"]));
  });
});
