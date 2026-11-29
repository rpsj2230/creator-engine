import { describe, expect, it } from "vitest";
import { episodeTitle, episodeTopic, nextEpisodes, SERIES, seriesHashtag, seriesLabel, seriesOf, seriesPlanRule, seriesWriteRule } from "@/lib/content/series";

const ai = SERIES.find((s) => s.key === "ai-in-60")!;

describe("series", () => {
  it("knows an episode by its title", () => {
    expect(seriesOf("AI in 60 Seconds #4: What is RAG?")).toEqual({ key: "ai-in-60", name: "AI in 60 Seconds", episode: 4 });
    expect(seriesOf("nri money myths #12 – NRE and NRO are the same")?.episode).toBe(12);
    expect(seriesOf("What is RAG?")).toBeNull();
    expect(episodeTitle(ai, 5, "What is an AI agent?")).toBe("AI in 60 Seconds #5: What is an AI agent?");
    expect(episodeTitle(ai, 5, "AI in 60 Seconds #2: What is an AI agent?")).toBe("AI in 60 Seconds #5: What is an AI agent?");
    expect(episodeTopic("AI in 60 Seconds #5: What is an AI agent?")).toBe("What is an AI agent?");
  });

  it("numbers the next episodes after the highest so far", () => {
    const next = nextEpisodes(["AI in 60 Seconds #1: What is an LLM?", "AI in 60 Seconds #3: What is RAG?", "Other post"]);
    expect(next.get("ai-in-60")).toBe(4);
    expect(next.get("nri-money-myths")).toBe(1);
  });

  it("tells planners how many episodes, from which number, and the topics still free", () => {
    const rule = seriesPlanRule({ titles: ["AI in 60 Seconds #2: What is RAG?"], days: 28, pillars: ["AI & Work", "Money for NRIs"] });
    expect(rule).toContain("AI in 60 Seconds");
    expect(rule).toContain("numbered from #3");
    expect(rule).toContain("4 episodes");
    expect(rule).not.toContain("What is RAG?;");
    expect(rule).toContain("NRI Money Myths");
    // A brand with no matching topics gets no series.
    expect(seriesPlanRule({ titles: [], days: 28, pillars: ["Cooking"] })).toBe("");
  });

  it("gives the writer the series shape, and the cover and caption their marks", () => {
    const rule = seriesWriteRule("NRI Money Myths #3: Gifts are always taxed");
    expect(rule).toContain("NRI Money Myths #3");
    expect(rule).toContain("Myth.");
    expect(seriesWriteRule("A normal post")).toBe("");
    expect(seriesLabel("AI in 60 Seconds #4: What is RAG?")).toBe("AI IN 60 SECONDS · #4");
    expect(seriesHashtag("AI in 60 Seconds #4: What is RAG?")).toBe("AIin60Seconds");
  });
});
