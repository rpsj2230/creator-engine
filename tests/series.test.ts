import { describe, expect, it } from "vitest";
import { episodeTitle, episodeTopic, nextEpisodes, onReleaseCalendar, SERIES, seriesHashtag, seriesLabel, seriesOf, seriesPlanRule, seriesWriteRule } from "@/lib/content/series";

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
  const at = (re: RegExp) => course.ideas.findIndex((t) => re.test(t));

  it("course posts (trailer and episodes) keep their release dates; other series posts do not", () => {
    expect(onReleaseCalendar(ep(14))).toBe(true);
    expect(onReleaseCalendar(episodeTitle(course, 0, course.trailer!.topic))).toBe(true);
    expect(onReleaseCalendar(episodeTitle(ai, 3, ai.ideas[0]))).toBe(false);
    expect(onReleaseCalendar("Five things to do in your first week abroad")).toBe(false);
    expect(onReleaseCalendar(null)).toBe(false);
  });

  it("titles lead with what the episode teaches and end with the series and number", () => {
    expect(ep(14)).toBe("RAG Explained: Make AI Answer From Your Own Documents | AI Decoded #14");
    expect(seriesOf(ep(14))).toEqual({ key: "ai-decoded", name: "AI Decoded", episode: 14 });
    expect(seriesOf("Something else | AI Decoded #3")?.episode).toBe(3);
    expect(episodeTopic(ep(9))).toBe(course.ideas[8]);
    // A topic that already carries the series is not doubled.
    expect(episodeTitle(course, 2, ep(14))).toBe("RAG Explained: Make AI Answer From Your Own Documents | AI Decoded #2");
    // The other series keep their name first.
    expect(episodeTitle(ai, 5, "What is an AI agent?")).toBe("AI in 60 Seconds #5: What is an AI agent?");
    for (const [i, title] of course.ideas.entries()) {
      // The main thing to learn comes first, before a colon or a question mark.
      expect(title).toMatch(/^[A-Z][^:?]{3,60}[:?]/);
      expect(ep(i + 1).length).toBeLessThanOrEqual(100);
    }
  });

  it("finds its episodes in the database by the end of the title", async () => {
    const { seriesTitlePattern } = await import("@/lib/content/series");
    expect(seriesTitlePattern(course)).toBe("%| AI Decoded%");
    expect(seriesTitlePattern(course, 0)).toBe("%| AI Decoded Trailer");
    expect(seriesTitlePattern(course, 4)).toBe("%AI Decoded #4");
    expect(seriesTitlePattern(ai, 4)).toBe("AI in 60 Seconds #4:%");
  });

  it("makes the episodes in learning order, one after another", async () => {
    const { nextCourseEpisode } = await import("@/lib/content/series");
    expect(course.format).toBe("long_video");
    expect(course.fullName).toBe("AI Decoded: From Zero to Agents");
    expect(course.ideas.length).toBe(30);
    expect(course.ideas).toEqual(course.course!.map((e) => e.topic));
    const first = nextCourseEpisode(course, [])!;
    expect(first).toMatchObject({ episode: 1, index: 0, topic: course.ideas[0], previous: null, next: course.ideas[1], endsLevel: false });
    expect(first.level).toMatchObject({ number: 1, total: 7, name: "Start from zero" });
    expect(nextCourseEpisode(course, [ep(1), ep(2), ep(3)])).toMatchObject({ episode: 4, topic: course.ideas[3], previous: course.ideas[2], endsLevel: true });
    const all = course.ideas.map((_, i) => ep(i + 1));
    expect(nextCourseEpisode(course, all)).toBeNull();
  });

  it("climbs seven levels in order, from zero to agents in the real world", () => {
    const levels = course.course!.map((e) => e.level);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(new Set(levels)).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]));
    expect(course.levels!.map((l) => l.name)).toEqual(["Start from zero", "The brain", "Your workshop", "Memory and senses", "Hands and mind", "Build agents", "Real-world agents"]);
    expect(course.course![0].teach).toMatch(/build one on their own/);
    expect(course.ideas[29]).toMatch(/Design Your Own AI Agent From Scratch/);
  });

  it("teaches every key term in exactly one episode, in plain words", async () => {
    const { courseGlossary, earlierTerms } = await import("@/lib/content/series");
    const glossary = courseGlossary(course);
    expect(glossary.length).toBeGreaterThan(180);
    const names = glossary.map((t) => t.term.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    for (const t of glossary) {
      expect(t.meaning.length).toBeGreaterThan(25);
      expect(t.meaning.length).toBeLessThanOrEqual(240);
    }
    for (const e of course.course!) expect(e.terms.length).toBeGreaterThanOrEqual(4);
    // The terms people ask about most are all taught.
    const must = ["guardrails", "vector database", "embedding", "rag (retrieval-augmented generation)", "chunking", "large language model (llm)", "token", "context window", "temperature", "hallucination", "prompt injection", "fine-tuning", "mcp (model context protocol)", "function calling (tool calling)", "ai agent", "agentic ai", "multi-agent system", "langgraph", "langchain", "hybrid search", "re-ranking", "llmops", "mlops", "human-in-the-loop", "cosine similarity", "transformer", "attention", "neural network", "overfitting", "evals (evaluation)", "pii masking", "knowledge graph", "cag (cache-augmented generation)", "context engineering", "react", "observability", "api", "json"];
    for (const m of must) expect(names).toContain(m);
    expect(earlierTerms(course, 0)).toEqual([]);
    expect(earlierTerms(course, 2)).toContain("Supervised learning");
    expect(earlierTerms(course, 2)).not.toContain("Overfitting");
  });

  it("covers every concept the AI campaigns explain", async () => {
    const { EXPLAINERS } = await import("@/lib/campaigns/explainers");
    const { courseGlossary } = await import("@/lib/content/series");
    const taught = new Set(courseGlossary(course).map((t) => t.term));
    // Each campaign concept and the course terms that teach it. A new
    // concept added to the campaigns must be added here (and to the course).
    const map: Record<string, string[]> = {
      "rag-basics": ["RAG (retrieval-augmented generation)"],
      "rag-parts": ["Retriever", "Ingestion pipeline", "Knowledge base"],
      ingestion: ["Ingestion pipeline"],
      chunking: ["Chunking", "Chunk size and overlap"],
      embeddings: ["Embedding", "Cosine similarity"],
      "vector-db": ["Vector database", "Vector index (HNSW)"],
      retrievers: ["Keyword search (BM25)", "Re-ranking", "Metadata filtering"],
      "hybrid-search": ["Hybrid search"],
      "advanced-rag": ["Query rewriting", "Context compression"],
      "rag-eval": ["Faithfulness", "Answer relevance", "Context precision and recall"],
      "rag-fixes": ["Data cleaning", "Re-ranking"],
      "rag-prompt": ["Augmented prompt"],
      "data-ready": ["Document parsing", "PII masking", "Data freshness"],
      parsing: ["Document parsing", "OCR"],
      metadata: ["Metadata"],
      "semantic-layer": ["Semantic layer"],
      pii: ["PII (personal data)", "PII masking"],
      cdc: ["Change data capture (CDC)"],
      "eval-sets": ["Golden set"],
      "ai-agentic-rag": ["Traditional AI", "Agentic AI", "Agentic RAG"],
      "rag-cag-kag": ["CAG (cache-augmented generation)", "KAG (knowledge-augmented generation)", "Knowledge graph"],
      "prompt-rag-tune": ["Prompt engineering", "Fine-tuning"],
      "agent-loop": ["Agent loop", "Guardrails"],
    };
    for (const e of EXPLAINERS) {
      expect(map[e.key], `no course terms listed for ${e.key}`).toBeDefined();
      for (const term of map[e.key]) expect(taught.has(term), `${e.key}: ${term}`).toBe(true);
    }
  });

  it("gives every episode an outcome and a hands-on step, and teaches the tools before the code", () => {
    for (const e of course.course!) {
      expect(e.outcome.length).toBeGreaterThan(20);
      expect(e.practice.task.length).toBeGreaterThan(30);
    }
    const firstBuild = course.course!.findIndex((e) => e.practice.kind === "build");
    expect(course.ideas[firstBuild]).toMatch(/Python for AI Beginners/);
    expect(course.course!.slice(firstBuild).every((e) => e.practice.kind === "build")).toBe(true);
    // The loop is written by hand before any framework is used.
    const loop = course.course!.findIndex((e) => e.adds === "Loop");
    expect(loop).toBeLessThan(at(/LangGraph/));
    expect(course.course![loop].topic).toMatch(/From Scratch/);
    // Embeddings and vector databases come before RAG, RAG before better RAG.
    expect(at(/^Embeddings/)).toBeLessThan(at(/^Vector Databases/));
    expect(at(/^Vector Databases/)).toBeLessThan(at(/^RAG Explained/));
    expect(at(/^RAG Explained/)).toBeLessThan(at(/^Better RAG/));
    expect(course.stack).toMatch(/Google Colab/);
    expect(course.project).toMatch(/research assistant/);
  });

  it("adds every part of the agent exactly once, before the agent is put together", () => {
    const added = course.course!.map((e) => e.adds).filter(Boolean);
    expect([...added].sort()).toEqual([...course.parts!].sort());
    expect(course.course!.findIndex((e) => e.adds === "Loop")).toBeLessThan(at(/^Build Your First AI Agent/));
  });

  it("keeps thumbnail words and labels short enough", () => {
    for (const [i, e] of course.course!.entries()) {
      expect(e.cover.length).toBeLessThanOrEqual(42);
      expect(e.cover.split(/\s+/).length).toBeLessThanOrEqual(7);
      expect(seriesLabel(ep(i + 1))!.length).toBeLessThanOrEqual(40);
    }
  });

  it("puts the level on the thumbnail label and plans the cover words", async () => {
    const { courseCover } = await import("@/lib/content/series");
    expect(seriesLabel(ep(6))).toBe("AI DECODED · #6 · THE BRAIN");
    expect(seriesLabel(ep(11))).toBe("AI DECODED · #11 · YOUR WORKSHOP");
    expect(courseCover(ep(7))).toBe("Why ChatGPT makes things up");
    expect(courseCover("AI in 60 Seconds #4: What is RAG?")).toBeNull();
    expect(seriesHashtag(ep(4))).toBe("AIDecoded");
  });

  it("shows the agent filling in, one part at a time", async () => {
    const { agentDiagramNote, courseVisualRule } = await import("@/lib/content/series");
    expect(agentDiagramNote(course, 0)).toContain("Here is the AI agent we will build together: Senses, Memory, Brain, Hands, Loop, Guardrails.");
    expect(agentDiagramNote(course, 1)).toContain("brain, which arrives in episode 6");
    expect(agentDiagramNote(course, 5)).toContain("Here is our agent so far: Brain.”");
    expect(agentDiagramNote(course, 5)).toContain("new today: Brain");
    // Senses come before memory in how the agent works, though built later.
    expect(agentDiagramNote(course, at(/^Multimodal/))).toContain("Here is our agent so far: Senses, Memory, Brain.”");
    expect(agentDiagramNote(course, at(/^AI Automation vs/))).toContain("still to come: Loop, Guardrails");
    expect(agentDiagramNote(course, at(/^Multi-Agent/))).toContain("Here is our agent team");
    expect(agentDiagramNote(course, at(/^LLMOps/))).toContain("every part is now in place");
    const rule = courseVisualRule(ep(13));
    expect(rule).toContain('"flow" board');
    expect(rule).toContain('"term" board');
    expect(rule).toContain("Vector database");
    expect(courseVisualRule("A normal post")).toBe("");
    // With only the brain built, the agent scene is one card.
    expect(courseVisualRule(ep(7))).toContain("when it names only one part, a \"term\" board");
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

  it("briefs the writer with the level, the terms, the hands-on step and the agent scene", async () => {
    const { courseEpisodeNote } = await import("@/lib/content/long-videos-core");
    const { earlierTerms, nextCourseEpisode } = await import("@/lib/content/series");
    const brief = (done: number) => {
      const next = nextCourseEpisode(course, course.ideas.slice(0, done).map((_, i) => ep(i + 1)))!;
      return courseEpisodeNote({ series: course.fullName!, episode: next.episode, total: 30, topic: next.topic, previous: next.previous, next: next.next, level: next.level, teach: next.lesson?.teach, agent: next.agent, cover: next.lesson?.cover, outcome: next.lesson?.outcome, practice: next.lesson?.practice, stack: course.stack, project: course.project, endsLevel: next.endsLevel, terms: next.lesson?.terms, earlier: earlierTerms(course, next.index) });
    };
    const vectors = brief(at(/^Vector Databases/));
    expect(vectors).toContain("episode 13 of 30");
    expect(vectors).toContain("8 to 11 minutes");
    expect(vectors).toContain("Many viewers will find only this episode");
    expect(vectors).toContain("level 4 of 7, “Memory and senses”");
    expect(vectors).toContain("- Vector database: A database built to store embeddings");
    expect(vectors).toContain("term card");
    expect(vectors).toMatch(/Terms taught in earlier episodes: .*Embedding;/);
    expect(vectors).toContain("Hands-on (build-along): Store your notes in Chroma");
    expect(vectors).toContain("Here is our agent so far: Brain.”");
    expect(vectors).not.toContain("Level check");
    // A concept episode has a no-code exercise, and the end of a level its check.
    const nets = brief(3);
    expect(nets).toContain("Hands-on (try it, no code): Open TensorFlow Playground");
    expect(nets).toContain("6 to 9 minutes");
    expect(nets).not.toContain("Google Colab");
    expect(nets).toContain("“Level check”");
    expect(nets).toContain("- Backpropagation:");
  });
});
