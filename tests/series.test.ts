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

describe("the long-video course series", () => {
  it("makes the episodes in learning order, one after another", async () => {
    const { nextCourseEpisode } = await import("@/lib/content/series");
    const course = SERIES.find((s) => s.key === "ai-basics-to-advanced")!;
    expect(course.format).toBe("long_video");
    expect(course.ideas.length).toBe(16);
    const first = nextCourseEpisode(course, [])!;
    expect(first).toMatchObject({ episode: 1, topic: course.ideas[0], previous: null, next: course.ideas[1] });
    const titles = [episodeTitle(course, 1, course.ideas[0]), episodeTitle(course, 2, course.ideas[1])];
    expect(nextCourseEpisode(course, titles)).toMatchObject({ episode: 3, topic: course.ideas[2], previous: course.ideas[1] });
    const all = course.ideas.map((topic, i) => episodeTitle(course, i + 1, topic));
    expect(nextCourseEpisode(course, all)).toBeNull();
  });

  it("is made by the weekly long-video job, not planned by campaigns", () => {
    const rule = seriesPlanRule({ titles: [], days: 28, pillars: ["AI & Work"] });
    expect(rule).not.toContain("AI from Basics to Advanced");
    expect(seriesLabel("AI from Basics to Advanced #3: Deep learning and neural networks, without the maths")).toBe("AI FROM BASICS TO ADVANCED · #3");
  });

  it("briefs the writer with the episode's place in the course", async () => {
    const { courseEpisodeNote } = await import("@/lib/content/long-videos-core");
    const note = courseEpisodeNote({ series: "AI from Basics to Advanced", episode: 7, total: 16, topic: "RAG: giving AI your own documents", previous: "Embeddings and vector databases: how AI finds meaning", next: "NLP: how AI reads and understands text" });
    expect(note).toContain("episode 7 of 16");
    expect(note).toContain("Embeddings and vector databases");
    expect(note).toContain("next episode is “NLP");
    expect(note).toContain("own words");
  });
});
