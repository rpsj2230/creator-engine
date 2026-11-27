import { describe, expect, it } from "vitest";
import { isVideoFormat, parseExtraSlides, slidesFromScript } from "@/lib/media/extra-slides-core";
import { parseSlides } from "@/lib/media/slides";
import { postBrief, type BatchPost } from "@/lib/content/batch-core";

const gold = {
  title: "Flying home with gold? The new weight-based jewellery rule",
  hook: "Carrying gold home to India? The jewellery rule now works by weight.",
  script:
    "Carrying gold home to India? The jewellery rule now works by weight. India's Baggage Rules 2026, announced on 2 February 2026, removed the old value caps on duty-free jewellery. Here is how it works now. If you are an eligible returning resident or tourist of Indian origin, and you have stayed abroad for more than one year, women can bring up to 40 grams duty-free. Everyone else can bring up to 20 grams. Step one: count your time abroad honestly. Step two: weigh your jewellery before you pack, not at the airport. Step three: read the official rules on the CBIC website to confirm you are eligible. The common mistake is assuming a short stay abroad qualifies. Views are my own, and this is not customs advice. Tag someone flying home with gold.",
};

describe("carousel slides for a video post", () => {
  it("turns the gold-rule script into a cover, its three steps and its call to action", () => {
    const text = slidesFromScript(gold);
    const blocks = text.split("\n---\n");
    expect(blocks[0]).toBe(gold.hook);
    expect(blocks).toContain("1. Count your time abroad honestly.");
    expect(blocks).toContain("2. Weigh your jewellery before you pack, not at the airport.");
    expect(blocks.at(-1)).toBe("Tag someone flying home with gold.");
    // The disclaimer stays in the caption, not on a slide.
    expect(text).not.toMatch(/Views are my own/);
    // Drawn as a carousel: cover, numbered points, closing.
    const slides = parseSlides("carousel", gold.hook, text);
    expect(slides[0].role).toBe("cover");
    expect(slides.at(-1)!.role).toBe("closing");
    expect(slides.filter((s) => s.numeral).map((s) => s.numeral)).toEqual(["01", "02", "03"]);
  });

  it("groups a script without steps into short points, at most eight slides", () => {
    const script = Array.from({ length: 20 }, (_, i) => `Point number ${i + 1} explains one useful thing for people abroad.`).join(" ");
    const blocks = slidesFromScript({ title: "Ten tips", hook: "", script }).split("\n---\n");
    expect(blocks[0]).toBe("Ten tips");
    expect(blocks.length).toBeLessThanOrEqual(8);
    expect(blocks.at(-1)).toMatch(/Save this/);
  });

  it("reads the saved choice and knows video formats", () => {
    expect(parseExtraSlides({ on: true, text: "  A\n---\nB " })).toEqual({ on: true, text: "A\n---\nB" });
    expect(parseExtraSlides({ on: "yes" })).toEqual({ on: false, text: null });
    expect(isVideoFormat("short_video")).toBe(true);
    expect(isVideoFormat("Long video")).toBe(true);
    expect(isVideoFormat("carousel")).toBe(false);
  });
});

describe("ChatGPT rewrite prompt", () => {
  it("gives ChatGPT the current script and the owner's note", () => {
    const post: BatchPost = { id: "x", code: "P-ABC123", title: "Gold rule", format: "short_video", language: "English", date: "2026-11-29", pillar: "NRI life", angle: null, sources: [], campaign: null, note: "Make the hook about the 40 grams.", current: "Carrying gold home to India? ..." };
    const brief = postBrief(post, "2026-11-27");
    expect(brief).toContain("Current script (revise it as the owner's note asks; keep what works):\nCarrying gold home to India? ...");
    expect(brief).toContain("The owner's note for this post: Make the hook about the 40 grams.");
    expect(postBrief({ ...post, current: null, note: null }, "2026-11-27")).not.toContain("Current script");
  });
});
