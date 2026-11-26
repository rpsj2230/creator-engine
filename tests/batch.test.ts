import { describe, expect, it } from "vitest";
import { holdForBatch, importStatus, normalizeCode, parseAnswers, parseWritingMode, partPrompt, postBrief, postCode, splitParts, type BatchPost } from "@/lib/content/batch-core";
import { compactContext, compactInput, needsCompact } from "@/lib/ai/compact";

const post = (over: Partial<BatchPost> = {}): BatchPost => ({
  id: "3f9a1c22-1111-2222-3333-444455556666",
  code: postCode("3f9a1c22-1111-2222-3333-444455556666"),
  title: "Three ways to check an AI answer",
  format: "short_video",
  language: "English",
  date: "2026-12-05",
  pillar: "AI for everyday work",
  angle: null,
  sources: [],
  campaign: null,
  ...over,
});

describe("writing batches", () => {
  it("names posts with short stable codes and reads them back in any form", () => {
    expect(postCode("3f9a1c22-1111-2222-3333-444455556666")).toBe("P-3F9A1C");
    expect(normalizeCode("p-3f9a1c")).toBe("P-3F9A1C");
    expect(normalizeCode("3F9A1C")).toBe("P-3F9A1C");
    expect(normalizeCode("")).toBe("");
  });

  it("briefs each post with what the writer needs", () => {
    const brief = postBrief(post({ campaign: { name: "December", keyPoints: "CPF basics" }, sources: [{ title: "MOM", url: "https://mom.gov.sg", date: "2026-11-01" }] }), "2026-11-25");
    expect(brief).toContain("### P-3F9A1C");
    expect(brief).toContain("95 to 135 words");
    expect(brief).toContain("Must cover: CPF basics");
    expect(brief).toContain("https://mom.gov.sg");
    expect(postBrief(post(), "2026-11-25")).toContain("Sources: none");
    const prompt = partPrompt("GUIDE", [post()], "2026-11-25", 1, 3);
    expect(prompt.startsWith("GUIDE")).toBe(true);
    expect(prompt).toContain("part 1 of 3");
    expect(prompt).toContain("ONLY a JSON array");
  });

  it("splits into parts, a long video alone", () => {
    const posts = [post(), post(), post({ format: "long_video" }), post(), post(), post(), post()];
    expect(splitParts(posts, 5).map((p) => p.length)).toEqual([1, 5, 1]);
  });

  it("reads answers pasted with words and code fences around them", () => {
    const text = `Here are your posts:\n\`\`\`json\n[{"id": "P-3F9A1C", "hook": "Never copy an AI answer.", "script": "Never copy an AI answer. Check the source.", "caption": "Save this.", "hashtags": "#ai #tips"}]\n\`\`\`\nAnd part 2:\n[{"id": "p-aaaaaa", "hook": "", "script": "First line. Second line.", "caption": "", "hashtags": []}, {"id": "P-3F9A1C", "script": "duplicate"}]`;
    const answers = parseAnswers(text);
    expect(answers.map((a) => a.code)).toEqual(["P-3F9A1C", "P-AAAAAA"]);
    expect(answers[0].draft.hashtags).toEqual(["ai", "tips"]);
    // A missing hook is taken from the first sentence.
    expect(answers[1].draft.hook).toBe("First line.");
    expect(parseAnswers("no json here")).toEqual([]);
    expect(parseAnswers('{"posts": [{"id": "P-BBBBBB", "script": "Hello there."}]}').map((a) => a.code)).toEqual(["P-BBBBBB"]);
  });

  it("sends imported posts to approval or to Fix and approve by the rules", () => {
    expect(importStatus(90, false)).toBe("ready_for_approval");
    expect(importStatus(80, false)).toBe("needs_revision");
    expect(importStatus(95, true)).toBe("needs_revision");
  });

  it("holds posts for batches; the app writes them only close to their date", () => {
    const batch = parseWritingMode({ mode: "batch", appWithinDays: 2 });
    expect(parseWritingMode(null)).toEqual({ mode: "app", worker: false, appWithinDays: 2 });
    expect(holdForBatch(batch, "2026-12-10", "2026-11-25", false)).toBe(true);
    expect(holdForBatch(batch, "2026-11-27", "2026-11-25", false)).toBe(false);
    expect(holdForBatch(batch, null, "2026-11-25", false)).toBe(true);
    expect(holdForBatch(parseWritingMode({ mode: "batch", appWithinDays: 0 }), "2026-11-26", "2026-11-25", false)).toBe(true);
    expect(holdForBatch(parseWritingMode({ mode: "app" }), "2026-12-10", "2026-11-25", false)).toBe(false);
    // A post the owner copied into a chat app is kept for them in any mode.
    expect(holdForBatch(parseWritingMode({ mode: "app" }), "2026-11-26", "2026-11-25", true)).toBe(true);
  });
});

describe("short requests for free and local models", () => {
  it("knows which providers get them", () => {
    expect(needsCompact({ name: "Groq", base_url: "https://api.groq.com/openai/v1" })).toBe(true);
    expect(needsCompact({ name: "Ollama (your computer)", base_url: "https://abc.trycloudflare.com/v1" })).toBe(true);
    expect(needsCompact({ name: "Anthropic (Claude)", base_url: "https://api.anthropic.com" })).toBe(false);
    expect(needsCompact({ name: "Google Gemini", base_url: "https://generativelanguage.googleapis.com/v1beta/openai" })).toBe(false);
  });

  it("cuts Constitution sections and facts, keeps the headings", () => {
    const long = "x ".repeat(2000);
    const facts = Array.from({ length: 50 }, (_, i) => `- fact ${i}`).join("\n");
    const text = `# Brand context for X\n\nPrimary language: English\n\n## Brand Constitution (approved version 3)\n\n### Voice\n${long}\n\n### Audience\nIndians in Singapore.\n\n## Verified personal knowledge from the owner\n${facts}`;
    const out = compactContext(text);
    expect(out.length).toBeLessThan(text.length / 2);
    expect(out).toContain("### Voice");
    expect(out).toContain("Indians in Singapore.");
    expect(out).toContain("- fact 0");
    expect(out).not.toContain("- fact 40");
    expect(out).toContain("more facts left out");
  });

  it("keeps one example post and always the reply format", () => {
    const input = `Topic: T\n\nStyle references (examples):\nReference 1:\nHOOK: a\n\nSCRIPT:\nfirst\n\nReference 2:\nHOOK: b\n\nSCRIPT:\nsecond\n\nQuality rules: be specific.\n\nReply with only a JSON object.`;
    const out = compactInput(input);
    expect(out).toContain("first");
    expect(out).not.toContain("second");
    expect(out).toContain("Reply with only a JSON object.");
    const huge = `${"y".repeat(30_000)}\n\nReply with only a JSON object.`;
    const cut = compactInput(huge, 14_000);
    expect(cut.length).toBeLessThanOrEqual(14_010);
    expect(cut.endsWith("Reply with only a JSON object.")).toBe(true);
  });
});

describe("who writes the posts, in order", () => {
  it("puts the AI providers first by default, the owner first in writing batches", async () => {
    const { writerOrder } = await import("@/lib/content/batch-core");
    const app = writerOrder(parseWritingMode({ mode: "app", worker: true }), ["Google Gemini", "Groq"]);
    expect(app.map((s) => s.key)).toEqual(["providers", "worker", "owner", "evergreen", "reserve"]);
    expect(app[0].detail).toContain("Google Gemini → Groq");
    expect(app[2].on).toBe(false);
    const batch = writerOrder(parseWritingMode({ mode: "batch", worker: false, appWithinDays: 2 }), []);
    expect(batch.map((s) => s.key)).toEqual(["owner", "worker", "providers", "evergreen", "reserve"]);
    expect(batch[1].on).toBe(false);
    expect(batch[2].detail).toContain("None ready");
  });
});

describe("claims to check and the owner's phrases", () => {
  it("reads ChatGPT's checks in any usual shape, without repeats", async () => {
    const { parseChecks } = await import("@/lib/content/batch-core");
    expect(
      parseChecks([
        { claim: "The EP minimum salary is S$5,600", verify: "MOM website, Employment Pass page" },
        { statement: "the ep minimum salary is s$5,600", source: "MOM" },
        "CPF contribution is 20% for employees",
        { claim: "ok" },
        null,
      ]),
    ).toEqual([
      { claim: "The EP minimum salary is S$5,600", verify: "MOM website, Employment Pass page" },
      { claim: "CPF contribution is 20% for employees", verify: "" },
    ]);
    expect(parseChecks("none")).toEqual([]);
  });

  it("finds the checks inside a pasted reply", async () => {
    const { parseAnswers } = await import("@/lib/content/batch-core");
    const reply = JSON.stringify([{ id: "P-ABC123", hook: "Moving to Singapore?", script: "Moving to Singapore? Here is what an Employment Pass needs. Follow for more.", caption: "c", hashtags: ["sg"], checks: [{ claim: "EP needs a degree", verify: "MOM" }] }]);
    expect(parseAnswers(reply)[0].checks).toEqual([{ claim: "EP needs a degree", verify: "MOM" }]);
  });

  it("takes the owner's phrases one per line or comma-separated", async () => {
    const { phrasesFromText } = await import("@/lib/content/batch-core");
    expect(phrasesFromText("singapore mrt crowd\nhawker centre lunch, office laptop typing\n\nok")).toEqual(["singapore mrt crowd", "hawker centre lunch", "office laptop typing"]);
  });
});
