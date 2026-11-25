import { describe, expect, it } from "vitest";
import { avoidWordsIn, EMPTY_IDENTITY, parseIdentity, parseWordSwaps, voiceBrief, wordRules, wordSwapLines } from "@/lib/brand-kit/identity";
import { assembleBrandContext } from "@/lib/ai/context";

describe("always say it this way", () => {
  it("reads old → new lines, several old words per line", () => {
    expect(parseWordSwaps("AI chatbot / chatbot → AI agent\nguru -> expert\nbad line\nsame => same")).toEqual([
      { from: "AI chatbot", to: "AI agent" },
      { from: "chatbot", to: "AI agent" },
      { from: "guru", to: "expert" },
    ]);
    expect(parseWordSwaps([{ from: "chatbot", to: "AI agent" }])).toEqual([{ from: "chatbot", to: "AI agent" }]);
    expect(wordSwapLines([{ from: "chatbot", to: "AI agent" }])).toBe("chatbot → AI agent");
  });

  it("tells every agent, and treats the old words as words to avoid", () => {
    const identity = parseIdentity({ wordSwaps: "AI chatbot / chatbot → AI agent", avoidWords: "guru" });
    expect(wordRules(identity)).toContain("Always say “AI agent”, never “AI chatbot” or “chatbot”");
    expect(voiceBrief(identity)).toContain("Always say “AI agent”");
    expect(avoidWordsIn("Why a confident chatbot answer can be wrong", identity)).toEqual(["chatbot"]);
    expect(avoidWordsIn("What an AI agent does", identity)).toEqual([]);
    expect(wordRules(EMPTY_IDENTITY)).toBe("");
  });

  it("is part of the brand context", () => {
    const context = assembleBrandContext({
      brandName: "Test",
      primaryLanguage: "English",
      constitution: { id: "c", brand_id: "b", kind: "constitution", version: 1, status: "approved", content: { sections: [{ title: "Voice", body: "Plain words." }] } } as never,
      pillars: [{ id: "p", name: "AI", status: "approved", parent_id: null, sort_order: 0, target_share: 100 }] as never,
      knowledge: [],
      includePersonalKnowledge: false,
      wordRules: wordRules(parseIdentity({ wordSwaps: "chatbot → AI agent" })),
    });
    expect(JSON.stringify(context)).toContain("Always say “AI agent”, never “chatbot”");
  });
});
