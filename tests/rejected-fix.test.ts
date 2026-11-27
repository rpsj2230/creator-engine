import { describe, expect, it } from "vitest";

describe("Fix with ChatGPT: what ChatGPT is told about a rejected post", () => {
  it("gives the reason and the reviewers' open points, without the score line", async () => {
    const { rejectedNote } = await import("@/lib/content/batch-core");
    const note = rejectedNote("Did not pass quality review after three attempts.", "Score 61/100 after 3 attempts. Open points: hook too generic; no example; CTA missing");
    expect(note).toContain("This post was rejected; rewrite it so it can be approved.");
    expect(note).toContain("Why it was rejected: Did not pass quality review after three attempts.");
    expect(note).toContain("The reviewers' points to fix: hook too generic; no example; CTA missing");
    expect(note).not.toContain("Score 61/100");
  });

  it("asks for a different angle when the post repeated another", async () => {
    const { rejectedNote } = await import("@/lib/content/batch-core");
    const note = rejectedNote("Repeats another post: “Three things to check before renting a room in Singapore”", null);
    expect(note).toContain("clearly different angle");
    expect(note).not.toContain("reviewers' points");
  });
});

describe("ChatGPT prompt: hook, cover and script quality", () => {
  it("gives the hook contest, the cover rules and the script rules with every prompt", async () => {
    const { batchGuide, OUTPUT_RULES } = await import("@/lib/content/batch-core");
    const guide = batchGuide({ brandName: "Brand", context: "Context" });
    expect(guide).toContain("write five different hooks");
    expect(guide).toContain("Never open with a source, company or date");
    expect(guide).toContain("THE COVER");
    expect(guide).toContain("pay off the hook");
    expect(OUTPUT_RULES).toContain('"cover": "3 to 6 words for the thumbnail"');
  });

  it("reads the cover words from ChatGPT's reply", async () => {
    const { parseAnswers } = await import("@/lib/content/batch-core");
    const reply = JSON.stringify([{ id: "P-ABC123", hook: "Your AI gives two answers. Here's why.", cover: "Same prompt, 2 answers: why", script: "Your AI gives two answers. Here's why. It samples words, so each run can differ. Save this.", caption: "c", hashtags: ["ai"] }]);
    const [a] = parseAnswers(reply);
    expect(a.cover).toBe("Same prompt, 2 answers: why");
    const [b] = parseAnswers(JSON.stringify([{ id: "P-ABC124", hook: "h", script: "A full script here. With words.", caption: "c" }]));
    expect(b.cover).toBeNull();
  });
});
