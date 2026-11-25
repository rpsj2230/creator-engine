import { describe, expect, it } from "vitest";
import { isRepeat, repeatPairs, topicSimilarity, topicWords, withoutRepeats, wordWeights, MAYBE_REPEAT_AT } from "@/lib/content/repeats";

const POSTS = [
  "Three tasks you should not hand to AI yet",
  "Four questions to ask before accepting a Singapore job offer",
  "Renting a room in Singapore: three things I wish I had checked",
  "RAG explained: the open-book exam for AI",
  "RAG is not magic: where it still gets answers wrong",
  "Agent memory explained: short-term vs long-term",
  "What actually makes an AI agent an agent",
  "Give your AI agent one job",
  "Overseas job agents: what to check before you pay anyone",
].map((title, i) => ({ id: `p${i}`, title }));
const W = wordWeights(POSTS.map((p) => p.title));

describe("near-repeat posts", () => {
  it("reads a title as its meaningful words", () => {
    expect(topicWords("Three tasks you should not hand to an AI agent yet")).toEqual(["3", "task", "hand", "ai"]);
  });

  it("catches the same post in other words", () => {
    expect(isRepeat("Three tasks you should not hand to an AI agent yet", POSTS[0].title, W)).toBe(true);
    expect(isRepeat("Questions to ask before saying yes to a Singapore job offer", POSTS[1].title, W)).toBe(true);
    expect(isRepeat("Three things to check before renting a room in Singapore", POSTS[2].title, W)).toBe(true);
  });

  it("does not call posts on one subject repeats", () => {
    expect(isRepeat(POSTS[3].title, POSTS[4].title, W)).toBe(false);
    expect(isRepeat(POSTS[5].title, POSTS[6].title, W)).toBe(false);
    expect(isRepeat(POSTS[7].title, POSTS[6].title, W)).toBe(false);
    expect(isRepeat("Overseas job agents: what to check before you pay anyone", "Four questions to ask before accepting a Singapore job offer", W)).toBe(false);
  });

  it("leaves out ideas that repeat a post or an earlier idea, keeping the rest in order", () => {
    const ideas = [
      { id: "i1", title: "Three tasks you should not give an AI agent yet" },
      { id: "i2", title: "How vector databases store meaning" },
      { id: "i3", title: "What a vector database stores, in plain words" },
      { id: "i4", title: "Singapore MRT etiquette for new arrivals" },
    ];
    const { keep, repeats } = withoutRepeats(ideas, POSTS);
    expect(keep.map((i) => i.id)).toEqual(["i2", "i4"]);
    expect(repeats.map((r) => [r.idea.id, r.like.id])).toEqual([["i1", "p0"], ["i3", "i2"]]);
  });

  it("lists pairs of upcoming posts that may repeat, each once", () => {
    const upcoming = [...POSTS, { id: "x", title: "Three tasks you should not hand to an AI agent yet" }];
    const pairs = repeatPairs(upcoming, W, MAYBE_REPEAT_AT);
    expect(pairs.map(([a, b]) => [a.id, b.id])).toEqual([["p0", "x"]]);
    expect(topicSimilarity("", "anything")).toBe(0);
  });
});

describe("the meaning check (one AI request per batch)", () => {
  it("lists existing posts and new ideas by number and reads the answer back", async () => {
    const { parseRepeatCheck, repeatCheckPrompt } = await import("@/lib/content/repeats");
    const ideas = [{ id: "a", title: "Check an AI Hindi message before it reaches your family" }, { id: "b", title: "Singapore MRT etiquette" }, { id: "c", title: "Hindi texts to family: what AI gets wrong" }];
    const posts = [{ id: "p1", title: "English to Hindi with free AI: three checks before you send it to your parents" }];
    const prompt = repeatCheckPrompt(ideas, posts);
    expect(prompt).toContain("P1. English to Hindi");
    expect(prompt).toContain("N2. Singapore MRT etiquette");
    const found = parseRepeatCheck('Sure: {"repeats":[{"idea":"N1","like":"P1"},{"idea":"N3","like":"N1"},{"idea":"N1","like":"N3"},{"idea":"N2","like":"N9"}]}', ideas, posts);
    expect(found.map((f) => [f.idea.id, f.like.id])).toEqual([["a", "p1"], ["c", "a"]]);
    expect(parseRepeatCheck("no json", ideas, posts)).toEqual([]);
  });
});
