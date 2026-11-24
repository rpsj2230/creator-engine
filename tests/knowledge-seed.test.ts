import { describe, expect, it } from "vitest";
import { KNOWLEDGE_PROMPTS, knowledgeSeed, seedTag, type SeedFacts } from "@/lib/knowledge/seed";

const facts: SeedFacts = {
  brandName: "The NRI Techie",
  tagline: "Bridging Innovation Across Borders",
  handle: "@thenritechie",
  mission: "The NRI Techie makes AI and automation practical for everyday work.",
  audience: "Working professionals and students in India, and Indians living abroad.",
  pillars: ["AI, agents and automation", "NRI life and Singapore"],
  languages: ["en", "hi"],
  timezone: "Asia/Kolkata",
  toneWords: ["clear", "practical"],
  preferredWords: [],
  avoidWords: ["guru"],
  disclaimer: "Views are my own. Nothing here is financial, legal or immigration advice.",
  signOff: "",
  voiceEnglish: "the voice “Indian, female”",
  voiceHindi: "the voice “Hindi, female”",
  channels: ["YouTube (The NRI Techie)"],
};

describe("personal knowledge drafted from what the owner already said", () => {
  const entries = knowledgeSeed(facts);

  it("gives between 15 and 20 items for a filled-in Brand Kit, each with its source", () => {
    expect(entries.length).toBeGreaterThanOrEqual(15);
    expect(entries.length).toBeLessThanOrEqual(20);
    for (const entry of entries) expect(entry.body, entry.title).toMatch(/\n\nFrom: .+\.$/);
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
  });

  it("uses the owner's own words and settings", () => {
    const by = (key: string) => entries.find((e) => e.key === key)?.body ?? "";
    expect(by("mission")).toContain("makes AI and automation practical");
    expect(by("identity")).toContain('The NRI Techie: "Bridging Innovation Across Borders". Handle @thenritechie.');
    expect(by("languages")).toContain("I post in English and Hindi, English first and Hindi second");
    expect(by("voice")).toContain("दिखाऊँगी");
    expect(by("words")).toContain("Never use: guru.");
    expect(by("advice")).toContain("Nothing here is financial, legal or immigration advice.");
    expect(by("channels")).toContain("YouTube (The NRI Techie)");
  });

  it("leaves out what the owner has not given, instead of inventing it", () => {
    const empty = knowledgeSeed({ ...facts, mission: "", audience: "", pillars: [], toneWords: [], avoidWords: [], disclaimer: "", channels: [], tagline: "", handle: "" });
    const keys = empty.map((e) => e.key);
    for (const key of ["mission", "audience", "topics", "tone", "words", "advice", "channels", "signoff"]) expect(keys, key).not.toContain(key);
    // No item claims an employer, a number of years, a city lived in, or a personal story.
    for (const entry of knowledgeSeed(facts)) expect(entry.body, entry.title).not.toMatch(/\b\d+\s+years\b|\bworked at\b|\bmy wife\b|\bmy husband\b/i);
  });

  it("is tagged so the same item is never added twice", () => {
    expect(seedTag("mission")).toBe("seed:mission");
  });

  it("offers prompts, not answers, for real experiences", () => {
    expect(KNOWLEDGE_PROMPTS.length).toBeGreaterThanOrEqual(8);
    for (const p of KNOWLEDGE_PROMPTS) expect(p.prompt.trim().endsWith("?") || p.prompt.trim().endsWith(".") || p.prompt.trim().endsWith(")")).toBe(true);
  });
});
