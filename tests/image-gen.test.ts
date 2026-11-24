import { describe, expect, it } from "vitest";
import { cloudflareImageUrl, DEFAULT_IMAGE_MODEL, imagePrompt, visualIdea } from "@/lib/media/image-gen";

describe("imagePrompt", () => {
  it("asks for a photograph that illustrates the caption's idea", () => {
    const p = imagePrompt("What is an AI agent?");
    expect(p).toContain("What is an AI agent");
    expect(p).toMatch(/9:16/);
    expect(p).toMatch(/photograph/i);
  });
  it("never names lettering, which would invite the model to paint some", () => {
    const p = imagePrompt("Start with one narrow job, prove it works, then add the next.");
    expect(p).not.toMatch(/\b(text|letters?|words?|captions?|typography|watermark|logo|poster|sign(age|s)?)\b/i);
    expect(p).not.toMatch(/["“”]/);
  });
  it("falls back to a subject when the caption is empty", () => {
    expect(imagePrompt("   ", { subject: "Singapore skyline" })).toContain("Singapore skyline");
  });
  it("collapses whitespace and newlines", () => {
    expect(imagePrompt("line one\n\nline two")).toContain("line one line two");
  });
});

describe("visualIdea", () => {
  it("drops list markers, so a step is pictured by what it is about", () => {
    expect(visualIdea("Step two: write the exact steps you follow")).toBe("write the exact steps you follow");
    expect(visualIdea("Tip 3 - check every output")).toBe("check every output");
  });
  it("drops calls to action, which are not something to picture", () => {
    expect(visualIdea("Which weekly task would you hand over first? Tell me in the comments")).toBe("Which weekly task would you hand over first");
    expect(visualIdea("Save this for later. Automate your inbox")).toBe("Automate your inbox");
  });
  it("removes quotes and punctuation, and keeps the phrase short", () => {
    expect(visualIdea("“Done” is better than perfect, always.")).toBe("Done is better than perfect always");
    expect(visualIdea(Array.from({ length: 40 }, (_, i) => `w${i}`).join(" ")).split(" ")).toHaveLength(18);
  });
  it("keeps Hindi captions intact", () => {
    expect(visualIdea("एक काम से शुरू कीजिए।")).toBe("एक काम से शुरू कीजिए");
  });
});

describe("cloudflareImageUrl", () => {
  it("targets the account's Workers AI run endpoint", () => {
    expect(cloudflareImageUrl("acct123", DEFAULT_IMAGE_MODEL)).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct123/ai/run/@cf/black-forest-labs/flux-1-schnell",
    );
  });
});
