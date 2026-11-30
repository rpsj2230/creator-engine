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

describe("the long-video course series: AI Decoded, from zero to agents", () => {
  const course = SERIES.find((s) => s.key === "ai-decoded")!;

  it("makes the episodes in learning order, one after another", async () => {
    const { nextCourseEpisode } = await import("@/lib/content/series");
    expect(course.format).toBe("long_video");
    expect(course.name).toBe("AI Decoded");
    expect(course.fullName).toBe("AI Decoded: From Zero to Agents");
    expect(course.ideas.length).toBe(16);
    expect(course.ideas).toEqual(course.course!.map((e) => e.topic));
    const first = nextCourseEpisode(course, [])!;
    expect(first).toMatchObject({ episode: 1, index: 0, topic: course.ideas[0], previous: null, next: course.ideas[1] });
    expect(first.level).toMatchObject({ number: 1, total: 5, name: "Start from zero" });
    const titles = [episodeTitle(course, 1, course.ideas[0]), episodeTitle(course, 2, course.ideas[1])];
    expect(nextCourseEpisode(course, titles)).toMatchObject({ episode: 3, topic: course.ideas[2], previous: course.ideas[1] });
    const all = course.ideas.map((topic, i) => episodeTitle(course, i + 1, topic));
    expect(nextCourseEpisode(course, all)).toBeNull();
  });

  it("climbs the five levels in order, from zero to building agents", () => {
    const levels = course.course!.map((e) => e.level);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(new Set(levels)).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(course.levels!.map((l) => l.name)).toEqual(["Start from zero", "The brain", "Memory and senses", "Hands and mind", "Build agents"]);
    // Agents are the destination from the first episode to the last.
    expect(course.course![0].teach).toMatch(/agent/i);
    expect(course.ideas[15]).toMatch(/zero to building AI agents/);
  });

  it("adds every part of the agent exactly once, before it is built", () => {
    const added = course.course!.map((e) => e.adds).filter(Boolean);
    expect([...added].sort()).toEqual([...course.parts!].sort());
    const build = course.ideas.findIndex((t) => /Build your first AI agent/.test(t));
    const loop = course.course!.findIndex((e) => e.adds === "Loop");
    expect(loop).toBeLessThan(build);
  });

  it("keeps titles and thumbnail words short enough", () => {
    for (const [i, e] of course.course!.entries()) {
      expect(episodeTitle(course, i + 1, e.topic).length).toBeLessThanOrEqual(100);
      expect(e.cover.length).toBeLessThanOrEqual(42);
      expect(e.cover.split(/\s+/).length).toBeLessThanOrEqual(7);
      expect(seriesLabel(episodeTitle(course, i + 1, e.topic))!.length).toBeLessThanOrEqual(40);
    }
  });

  it("puts the level on the thumbnail label and plans the cover words", async () => {
    const { courseCover } = await import("@/lib/content/series");
    const title = episodeTitle(course, 4, course.ideas[3]);
    expect(seriesLabel(title)).toBe("AI DECODED · #4 · THE BRAIN");
    expect(courseCover(title)).toBe("Why ChatGPT makes things up");
    expect(courseCover("AI in 60 Seconds #4: What is RAG?")).toBeNull();
    expect(seriesHashtag(title)).toBe("AIDecoded");
  });

  it("shows the agent filling in, one part at a time", async () => {
    const { agentDiagramNote, courseVisualRule } = await import("@/lib/content/series");
    expect(agentDiagramNote(course, 0)).toContain("Here is the AI agent we will build together: Senses, Memory, Brain, Hands, Loop, Guardrails.");
    expect(agentDiagramNote(course, 1)).toContain("brain, which arrives in episode 4");
    expect(agentDiagramNote(course, 3)).toContain("Here is our agent so far: Brain.”");
    expect(agentDiagramNote(course, 3)).toContain("new today: Brain");
    // Senses come before memory in how the agent works, though built later.
    expect(agentDiagramNote(course, 8)).toContain("Here is our agent so far: Senses, Memory, Brain.”");
    expect(agentDiagramNote(course, 10)).toContain("still to come: Loop, Guardrails");
    expect(agentDiagramNote(course, 13)).toContain("Here is our agent team");
    expect(agentDiagramNote(course, 14)).toContain("every part is now in place");
    expect(courseVisualRule(episodeTitle(course, 9, course.ideas[8]))).toContain('"flow" board');
    expect(courseVisualRule("A normal post")).toBe("");
  });

  it("is made by the weekly long-video job, not planned by campaigns", () => {
    const rule = seriesPlanRule({ titles: [], days: 28, pillars: ["AI & Work"] });
    expect(rule).not.toContain("AI Decoded");
  });

  it("briefs the writer with the episode's level, lesson and agent scene", async () => {
    const { courseEpisodeNote } = await import("@/lib/content/long-videos-core");
    const { nextCourseEpisode } = await import("@/lib/content/series");
    const titles = course.ideas.slice(0, 7).map((t, i) => episodeTitle(course, i + 1, t));
    const next = nextCourseEpisode(course, titles)!;
    const note = courseEpisodeNote({ series: course.fullName!, episode: next.episode, total: 16, topic: next.topic, previous: next.previous, next: next.next, level: next.level, teach: next.lesson?.teach, agent: next.agent, cover: next.lesson?.cover });
    expect(note).toContain("episode 8 of 16");
    expect(note).toContain("AI Decoded: From Zero to Agents");
    expect(note).toContain("level 3 of 5, “Memory and senses”");
    expect(note).toContain("load, chunk, embed, store, search");
    expect(note).toContain("Here is our agent so far: Memory, Brain.”");
    expect(note).toContain("embeddings, made visual");
    expect(note).toContain("next episode is “Giving AI eyes and ears");
    expect(note).toContain("AI that knows your files");
    expect(note).toContain("own words");
  });
});
