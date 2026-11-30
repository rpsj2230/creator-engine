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
  const ep = (n: number) => episodeTitle(course, n, course.ideas[n - 1]);

  it("makes the episodes in learning order, one after another", async () => {
    const { nextCourseEpisode } = await import("@/lib/content/series");
    expect(course.format).toBe("long_video");
    expect(course.name).toBe("AI Decoded");
    expect(course.fullName).toBe("AI Decoded: From Zero to Agents");
    expect(course.ideas.length).toBe(21);
    expect(course.ideas).toEqual(course.course!.map((e) => e.topic));
    const first = nextCourseEpisode(course, [])!;
    expect(first).toMatchObject({ episode: 1, index: 0, topic: course.ideas[0], previous: null, next: course.ideas[1], endsLevel: false });
    expect(first.level).toMatchObject({ number: 1, total: 7, name: "Start from zero" });
    expect(nextCourseEpisode(course, [ep(1), ep(2)])).toMatchObject({ episode: 3, topic: course.ideas[2], previous: course.ideas[1], endsLevel: true });
    const all = course.ideas.map((_, i) => ep(i + 1));
    expect(nextCourseEpisode(course, all)).toBeNull();
  });

  it("climbs seven levels in order, from zero to agents in the real world", () => {
    const levels = course.course!.map((e) => e.level);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(new Set(levels)).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]));
    expect(course.levels!.map((l) => l.name)).toEqual(["Start from zero", "The brain", "Your workshop", "Memory and senses", "Hands and mind", "Build agents", "Real-world agents"]);
    // Agents are the destination from the first episode to the last.
    expect(course.course![0].teach).toMatch(/build one on their own/);
    expect(course.ideas[20]).toMatch(/Your own agent from a blank page/);
  });

  it("gives every episode an outcome and a hands-on step, and teaches the tools before the code", () => {
    for (const e of course.course!) {
      expect(e.outcome.length).toBeGreaterThan(20);
      expect(e.practice.task.length).toBeGreaterThan(30);
    }
    const firstBuild = course.course!.findIndex((e) => e.practice.kind === "build");
    expect(course.ideas[firstBuild]).toMatch(/Just enough Python/);
    expect(course.course!.slice(firstBuild).every((e) => e.practice.kind === "build")).toBe(true);
    // The loop is written by hand before any framework is used.
    const loop = course.course!.findIndex((e) => e.adds === "Loop");
    const framework = course.ideas.findIndex((t) => /LangGraph/.test(t));
    expect(loop).toBeLessThan(framework);
    expect(course.course![loop].topic).toMatch(/from scratch/);
    // One set of free tools all the way through.
    expect(course.stack).toMatch(/Google Colab/);
    expect(course.stack).toMatch(/never typed into the code/);
    expect(course.project).toMatch(/research assistant/);
  });

  it("adds every part of the agent exactly once, before the agent is put together", () => {
    const added = course.course!.map((e) => e.adds).filter(Boolean);
    expect([...added].sort()).toEqual([...course.parts!].sort());
    const build = course.ideas.findIndex((t) => /Build your first complete AI agent/.test(t));
    expect(course.course!.findIndex((e) => e.adds === "Loop")).toBeLessThan(build);
  });

  it("keeps titles and thumbnail words short enough", () => {
    for (const [i, e] of course.course!.entries()) {
      expect(ep(i + 1).length).toBeLessThanOrEqual(100);
      expect(e.cover.length).toBeLessThanOrEqual(42);
      expect(e.cover.split(/\s+/).length).toBeLessThanOrEqual(7);
      expect(seriesLabel(ep(i + 1))!.length).toBeLessThanOrEqual(40);
    }
  });

  it("puts the level on the thumbnail label and plans the cover words", async () => {
    const { courseCover } = await import("@/lib/content/series");
    expect(seriesLabel(ep(4))).toBe("AI DECODED · #4 · THE BRAIN");
    expect(seriesLabel(ep(8))).toBe("AI DECODED · #8 · YOUR WORKSHOP");
    expect(courseCover(ep(4))).toBe("Why ChatGPT makes things up");
    expect(courseCover("AI in 60 Seconds #4: What is RAG?")).toBeNull();
    expect(seriesHashtag(ep(4))).toBe("AIDecoded");
  });

  it("shows the agent filling in, one part at a time", async () => {
    const { agentDiagramNote, courseVisualRule } = await import("@/lib/content/series");
    expect(agentDiagramNote(course, 0)).toContain("Here is the AI agent we will build together: Senses, Memory, Brain, Hands, Loop, Guardrails.");
    expect(agentDiagramNote(course, 1)).toContain("brain, which arrives in episode 4");
    expect(agentDiagramNote(course, 3)).toContain("Here is our agent so far: Brain.”");
    expect(agentDiagramNote(course, 3)).toContain("new today: Brain");
    // Senses come before memory in how the agent works, though built later.
    expect(agentDiagramNote(course, 10)).toContain("Here is our agent so far: Senses, Memory, Brain.”");
    expect(agentDiagramNote(course, 12)).toContain("still to come: Loop, Guardrails");
    expect(agentDiagramNote(course, 16)).toContain("Here is our agent team");
    expect(agentDiagramNote(course, 18)).toContain("every part is now in place");
    expect(courseVisualRule(ep(11))).toContain('"flow" board');
    expect(courseVisualRule("A normal post")).toBe("");
  });

  it("links each episode's YouTube description to its build-along page", async () => {
    const { courseLinkLines } = await import("@/lib/content/series");
    const lines = courseLinkLines(ep(9), "https://example.org");
    expect(lines).toContain("https://example.org/learn/ai-decoded/9");
    expect(lines).toContain("The full free course, from zero to building AI agents: https://example.org/learn/ai-decoded");
    expect(courseLinkLines(ep(9), null)).toBe("");
    expect(courseLinkLines("A normal post", "https://example.org")).toBe("");
  });

  it("is made by the weekly long-video job, not planned by campaigns", () => {
    const rule = seriesPlanRule({ titles: [], days: 28, pillars: ["AI & Work"] });
    expect(rule).not.toContain("AI Decoded");
  });

  it("briefs the writer with the level, the outcome, the hands-on step and the agent scene", async () => {
    const { courseEpisodeNote } = await import("@/lib/content/long-videos-core");
    const { nextCourseEpisode } = await import("@/lib/content/series");
    const brief = (done: number) => {
      const next = nextCourseEpisode(course, course.ideas.slice(0, done).map((_, i) => ep(i + 1)))!;
      return courseEpisodeNote({ series: course.fullName!, episode: next.episode, total: 21, topic: next.topic, previous: next.previous, next: next.next, level: next.level, teach: next.lesson?.teach, agent: next.agent, cover: next.lesson?.cover, outcome: next.lesson?.outcome, practice: next.lesson?.practice, stack: course.stack, project: course.project, endsLevel: next.endsLevel });
    };
    const rag = brief(9);
    expect(rag).toContain("episode 10 of 21");
    expect(rag).toContain("8 to 11 minutes");
    expect(rag).toContain("able to build AI agents on their own");
    expect(rag).toContain("level 4 of 7, “Memory and senses”");
    expect(rag).toContain("By the end the viewer can build a RAG pipeline");
    expect(rag).toContain("Hands-on (build-along): Store your notes in Chroma");
    expect(rag).toContain("never read symbols aloud");
    expect(rag).toContain("build-along page linked in the description");
    expect(rag).toContain("Google Colab");
    expect(rag).toContain("Here is our agent so far: Memory, Brain.”");
    expect(rag).not.toContain("Level check");
    expect(rag).toContain("AI that knows your files");
    // A concept episode has a no-code exercise, and the end of a level its check.
    const nets = brief(2);
    expect(nets).toContain("Hands-on (try it, no code): Open TensorFlow Playground");
    expect(nets).toContain("6 to 9 minutes");
    expect(nets).not.toContain("Google Colab");
    expect(nets).toContain("“Level check”");
  });
});
