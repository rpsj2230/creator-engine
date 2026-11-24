import { describe, expect, it } from "vitest";
import { cloudflareImageUrl, DEFAULT_IMAGE_MODEL, imagePrompt, sceneSubject } from "@/lib/media/image-gen";

describe("imagePrompt", () => {
  it("asks for a photograph of a scene, never the caption's own words", () => {
    const p = imagePrompt("Which weekly task would you hand over first? Tell me in the comments");
    expect(p).toMatch(/photograph/i);
    expect(p).toMatch(/9:16/);
    expect(p).not.toMatch(/hand over|comments|Which/);
  });
  it("never names lettering, which would invite the model to paint some", () => {
    for (const caption of ["Start with one narrow job, prove it works, then add the next.", "Send money home without losing 3% to fees", "एक काम से शुरू कीजिए।"]) {
      const p = imagePrompt(caption);
      expect(p).not.toMatch(/\b(text|letters?|words?|captions?|typography|watermark|logo|poster|sign(age|s)?|says?|written|title)\b/i);
      expect(p).not.toMatch(/["“”?]/);
    }
  });
  it("uses a given subject when there is one", () => {
    expect(imagePrompt("   ", { subject: "the Singapore skyline at dusk" })).toContain("the Singapore skyline at dusk");
  });
  it("varies the angle from scene to scene", () => {
    expect(imagePrompt("Automate your reports", { index: 0 })).not.toBe(imagePrompt("Automate your reports", { index: 1 }));
  });
});

describe("sceneSubject", () => {
  it("pictures what the caption is about", () => {
    expect(sceneSubject("Sort your inbox in ten minutes")).toMatch(/messages|laptop/);
    expect(sceneSubject("Send money home without losing fees")).toMatch(/finances|notebook/);
    expect(sceneSubject("Your first week in Singapore")).toMatch(/city|commuter|planner|week/);
    expect(sceneSubject("Give your AI agent one job")).toMatch(/laptop|developer|professional/);
  });
  it("falls back to a general scene, rotating so neighbours differ", () => {
    expect(sceneSubject("Here is how", 0)).not.toBe(sceneSubject("Here is how", 1));
    expect(sceneSubject("", 0)).toBeTruthy();
  });
  it("gives a Hindi caption a general scene rather than failing", () => {
    expect(sceneSubject("एक काम से शुरू कीजिए।", 2)).toMatch(/person|people|hands|professional/);
  });
});

describe("cloudflareImageUrl", () => {
  it("targets the account's Workers AI run endpoint", () => {
    expect(cloudflareImageUrl("acct123", DEFAULT_IMAGE_MODEL)).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct123/ai/run/@cf/black-forest-labs/flux-1-schnell",
    );
  });
});
