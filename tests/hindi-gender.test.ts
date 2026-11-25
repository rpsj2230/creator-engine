import { describe, expect, it } from "vitest";
import { agreeWithNarrator, hasHindiVerbs, narratorNote } from "@/lib/media/hindi-gender";

describe("matching a Hindi script to the voice that reads it", () => {
  it("gives a female voice a woman's verbs", () => {
    expect(agreeWithNarrator("आज मैं आपको दिखाऊँगा कि यह कैसे होता है।", "female", "Hindi")).toBe("आज मैं आपको दिखाऊँगी कि यह कैसे होता है।");
    expect(agreeWithNarrator("मैं बताऊंगा, फिर करूँगा और आपको दूँगा।", "female", "Hindi")).toBe("मैं बताऊंगी, फिर करूँगी और आपको दूँगी।");
    expect(agreeWithNarrator("मैं रोज़ यही करता हूँ और अब बता रहा हूँ।", "female", "Hindi")).toBe("मैं रोज़ यही करती हूँ और अब बता रही हूँ।");
    expect(agreeWithNarrator("मैं यह नहीं करता हूं। मैं आ गया हूँ।", "female", "Hindi")).toBe("मैं यह नहीं करती हूं। मैं आ गई हूँ।");
    expect(agreeWithNarrator("मैं बताने वाला हूँ और करता रहूँगा।", "female", "Hindi")).toBe("मैं बताने वाली हूँ और करती रहूँगी।");
  });

  it("gives a male voice a man's verbs", () => {
    expect(agreeWithNarrator("आज मैं आपको दिखाऊँगी।", "male", "Hindi")).toBe("आज मैं आपको दिखाऊँगा।");
    expect(agreeWithNarrator("मैं रोज़ यही करती हूँ और अब बता रही हूँ।", "male", "Hindi")).toBe("मैं रोज़ यही करता हूँ और अब बता रहा हूँ।");
    expect(agreeWithNarrator("मैं आ गई हूँ।", "male", "Hindi")).toBe("मैं आ गया हूँ।");
  });

  it("leaves what is said about others, and nouns, alone", () => {
    const others = "वह कल आएगा और आपको दिखाएगा। आप क्या करेंगे? यह काम करता है। वह जाती है।";
    expect(agreeWithNarrator(others, "female", "Hindi")).toBe(others);
    expect(agreeWithNarrator(others, "male", "Hindi")).toBe(others);
    expect(agreeWithNarrator("मैं एक नेता हूँ और पिता हूँ।", "female", "Hindi")).toBe("मैं एक नेता हूँ और पिता हूँ।");
    expect(agreeWithNarrator("मैं गुजराती हूँ।", "male", "Hindi")).toBe("मैं गुजराती हूँ।");
    expect(agreeWithNarrator("मूँगा एक रत्न है।", "female", "Hindi")).toBe("मूँगा एक रत्न है।");
  });

  it("handles Hindi written in Latin letters, only in Hindi or Hinglish posts", () => {
    expect(agreeWithNarrator("Aaj main aapko dikhaunga, phir bataunga.", "female", "Hinglish")).toBe("Aaj main aapko dikhaungi, phir bataungi.");
    expect(agreeWithNarrator("Main dikhauga aur karunga.", "female", "Hinglish")).toBe("Main dikhaugi aur karungi.");
    expect(agreeWithNarrator("Main roz karta hoon, abhi bata raha hoon.", "female", "Hinglish")).toBe("Main roz karti hoon, abhi bata rahi hoon.");
    expect(agreeWithNarrator("Main dikhaungi.", "male", "Hinglish")).toBe("Main dikhaunga.");
    // An English post is never altered, whatever its words look like.
    expect(agreeWithNarrator("The beluga and the tunga are here.", "female", "English")).toBe("The beluga and the tunga are here.");
    expect(agreeWithNarrator("A beluga swims.", "female", "Hinglish")).toBe("A beluga swims.");
  });

  it("does nothing without a known voice or without Hindi", () => {
    expect(agreeWithNarrator("मैं दिखाऊँगा।", null, "Hindi")).toBe("मैं दिखाऊँगा।");
    expect(agreeWithNarrator("I will show you.", "female", "English")).toBe("I will show you.");
    expect(agreeWithNarrator("", "female", "Hindi")).toBe("");
    // Hindi script inside a post marked English is still matched.
    expect(agreeWithNarrator("मैं दिखाऊँगा।", "female", "English")).toBe("मैं दिखाऊँगी।");
  });

  it("knows which posts can carry Hindi verbs", () => {
    expect(hasHindiVerbs("Hindi")).toBe(true);
    expect(hasHindiVerbs("Hinglish")).toBe(true);
    expect(hasHindiVerbs("English", "plain words")).toBe(false);
    expect(hasHindiVerbs("English", "नमस्ते")).toBe(true);
  });

  it("tells the writer who is speaking, for Hindi only", () => {
    expect(narratorNote("female", "Hindi")).toContain("दिखाऊँगी");
    expect(narratorNote("male", "Hinglish")).toContain("दिखाऊँगा");
    expect(narratorNote("female", "English")).toBe("");
    expect(narratorNote(null, "Hindi")).toBe("");
  });
});

describe("the writer and the narrator", () => {
  type Run = Parameters<typeof import("@/lib/content/produce").produceContent>[1];
  const base = { title: "T", pillar: "AI", format: "short_video", angle: null, sources: [] };

  it("is told who reads a Hindi post aloud, and not for an English one", async () => {
    const { produceContent } = await import("@/lib/content/produce");
    const inputs: string[] = [];
    const run: Run = async (request) => {
      inputs.push(request.input);
      return { ok: false, reason: "no_model_available", detail: "No model", skipped: [] };
    };
    await produceContent({ ...base, language: "Hindi", narrator: "female" }, run);
    expect(inputs[0]).toContain("Narrator: a woman reads this aloud.");
    await produceContent({ ...base, language: "English", narrator: "female" }, run);
    expect(inputs[1]).not.toContain("Narrator:");
    await produceContent({ ...base, language: "Hindi" }, run);
    expect(inputs[2]).not.toContain("Narrator:");
  });

  it("has its draft matched to the voice even when it ignores the instruction", async () => {
    const { produceContent } = await import("@/lib/content/produce");
    const draft = { hook: "आज मैं आपको एक तरीका दिखाऊँगा।", script: "आज मैं आपको एक तरीका दिखाऊँगा। मैं रोज़ यही करता हूँ। आप भी आज़माइए।", caption: "एक तरीका।", hashtags: ["ai"], media: [] };
    const run: Run = async (request) =>
      request.agentKey === "scriptwriter"
        ? { ok: true, text: JSON.stringify(draft), model: "m", family: "f", provider: "p", attempts: 1, degraded: false, constitutionVersion: 1 }
        : { ok: false, reason: "no_model_available", detail: "No reviewer", skipped: [] };
    const result = await produceContent({ ...base, language: "Hindi", narrator: "female" }, run, { lint: false, candidates: 1, hookContest: false });
    const written = result.drafts[0];
    expect(written.hook).toBe("आज मैं आपको एक तरीका दिखाऊँगी।");
    expect(written.script).toContain("दिखाऊँगी");
    expect(written.script).toContain("करती हूँ");
    expect(written.script).not.toContain("दिखाऊँगा");
  });
});
