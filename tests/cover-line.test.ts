import { describe, expect, it } from "vitest";
import { coverLine } from "@/lib/media/cover";
import { acceptCoverLine, cleanCoverLine, coverLineKey, coverLinePrompt, keyTerms, parseCoverRecord, savedCoverLine } from "@/lib/media/cover-line";

const SG = "Four questions to ask before accepting a Singapore job offer";

describe("cover words written for a title", () => {
  it("finds the names a cover must keep", () => {
    expect(keyTerms(SG)).toEqual(["Singapore"]);
    expect(keyTerms("Three things NRIs should know about CPF before switching jobs")).toEqual(["NRIs", "CPF"]);
    expect(keyTerms("What is a vector database")).toEqual([]);
    // Title Case gives no signal from capitals: only abbreviations count.
    expect(keyTerms("Moving To Singapore: The First Week Checklist For NRIs")).toEqual(["NRIs"]);
  });

  it("accepts a short line that names the topic", () => {
    expect(acceptCoverLine('"Singapore job offer? Ask these 4 first."', SG)).toBe("Singapore job offer? Ask these 4 first");
    expect(acceptCoverLine("Singaporean offer? 4 checks first 🚀", SG)).toBe("Singaporean offer? 4 checks first");
    expect(acceptCoverLine("Cover: Your Singapore offer, 4 checks", SG)).toBe("Your Singapore offer, 4 checks");
  });

  it("refuses a line that loses the topic, runs long or carries tags", () => {
    expect(acceptCoverLine("4 questions before saying yes", SG)).toBeNull();
    expect(acceptCoverLine("Before you accept that Singapore offer abroad, ask these four questions", SG)).toBeNull();
    expect(acceptCoverLine("Singapore offer? #jobs", SG)).toBeNull();
    expect(acceptCoverLine("Singapore", SG)).toBeNull();
    expect(acceptCoverLine("", SG)).toBeNull();
  });

  it("takes only the first line of the answer", () => {
    expect(cleanCoverLine("```\nSingapore job offer? Ask 4 first\nBecause…")).toBe("Singapore job offer? Ask 4 first");
  });

  it("asks for a short line naming the topic, in the title's language", () => {
    const prompt = coverLinePrompt({ title: SG, hook: "More money, but far from family.", script: "It is a trade-off." });
    expect(prompt).toContain(`Title: ${SG}`);
    expect(prompt).toContain("3 to 6 words");
    expect(prompt).toContain("same language as the title");
    expect(coverLinePrompt({ title: "सिंगापुर में नौकरी", language: "Hindi" })).toContain("Devanagari");
  });

  it("keeps the AI's line only for the title and hook it was written from; the owner's always", () => {
    const key = coverLineKey(SG, "More money, but far from family.");
    expect(coverLineKey(SG, "More money, but far from family.")).toBe(key);
    expect(coverLineKey(SG, "Another hook")).not.toBe(key);
    const ai = parseCoverRecord({ line: "Singapore job offer? Ask 4 first", key, by: "ai" });
    expect(savedCoverLine(ai, key)).toBe("Singapore job offer? Ask 4 first");
    expect(savedCoverLine(ai, "t:other")).toBeNull();
    const own = parseCoverRecord({ line: "My Singapore offer story", key: null, by: "owner" });
    expect(savedCoverLine(own, "t:other")).toBe("My Singapore offer story");
    // An emptied box hands the cover back to the AI.
    expect(parseCoverRecord({ line: "", by: "ai" })).toBeNull();
    expect(parseCoverRecord(null)).toBeNull();
  });
});

describe("a long title shortened by rule (when no AI line is accepted)", () => {
  it("keeps what the video is about instead of cutting the end off", () => {
    expect(coverLine(SG)).toBe("4 questions before accepting Singapore job offer");
  });

  it("writes counts as digits", () => {
    expect(coverLine("Three habits that saved my first year abroad")).toBe("3 habits that saved my first year abroad");
    expect(coverLine("Give your AI agent one job")).toBe("Give your AI agent one job");
  });

  it("never ends on a dangling word", () => {
    expect(coverLine("Three things NRIs should know about CPF before switching jobs")).toBe("3 things NRIs should know about CPF");
  });
});

describe("the topic's name coloured on the cover", () => {
  it("colours the number and the name the title is about", async () => {
    const { coverHighlights } = await import("@/lib/media/cover");
    expect(coverHighlights("Singapore job offer? Ask these 4 first", ["Singapore"])).toEqual([0, 5]);
    expect(coverHighlights("4 questions before accepting Singapore job offer", ["Singapore"])).toEqual([0, 4]);
    // Without names: as before (the number alone).
    expect(coverHighlights("Ask these 4 first")).toEqual([2]);
  });
});
