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
