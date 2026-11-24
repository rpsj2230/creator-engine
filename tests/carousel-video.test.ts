import { describe, expect, it } from "vitest";
import { carouselChunks, carouselScenes, planScenes, spokenScript, voiceScenes } from "@/lib/media/scenes";
import { parseSlides } from "@/lib/media/slides";
import { waitsForSlides } from "@/lib/media/video-queue-core";

const SCRIPT = `Money habits for your first year abroad
---
1. Open a local account in week one
Salary, rent and bills all run through it.
---
2. Keep three months of costs aside
---
Save this for your first month.`;

describe("a carousel read slide by slide", () => {
  it("has one spoken part per slide, matching the drawn slides", () => {
    const scenes = carouselScenes(SCRIPT);
    expect(scenes).toHaveLength(parseSlides("carousel", "", SCRIPT).length);
    expect(scenes).toHaveLength(4);
    expect(scenes[0].narration).toBe("Money habits for your first year abroad.");
    expect(scenes[1].narration).toBe("1. Open a local account in week one. Salary, rent and bills all run through it.");
    // No caption: the slide shows its own words.
    expect(scenes.every((s) => s.caption === "")).toBe(true);
    // Every slide stays up long enough to be read.
    expect(scenes.every((s) => s.seconds >= 3)).toBe(true);
  });

  it("splits at blank lines when the writer used no separators, as the slides do", () => {
    const plain = "First slide\n\nSecond slide words\n\nThird";
    expect(carouselChunks(plain)).toEqual(["First slide", "Second slide words", "Third"]);
    expect(carouselScenes(plain)).toHaveLength(parseSlides("carousel", "", plain).length);
  });

  it("is used only for carousels; other posts are voiced sentence by sentence", () => {
    expect(voiceScenes("carousel", SCRIPT)).toHaveLength(4);
    expect(voiceScenes("short_video", SCRIPT)).toEqual(planScenes(spokenScript(SCRIPT)));
    expect(voiceScenes("Carousel", "")).toEqual(planScenes(""));
  });
});

describe("a carousel's video", () => {
  it("waits while its slides are being drawn, but not when they failed", () => {
    expect(waitsForSlides({ format: "carousel", slides_status: "pending" })).toBe(true);
    expect(waitsForSlides({ format: "carousel", slides_status: "rendering" })).toBe(true);
    expect(waitsForSlides({ format: "carousel", slides_status: "ready" })).toBe(false);
    expect(waitsForSlides({ format: "carousel", slides_status: "failed" })).toBe(false);
    expect(waitsForSlides({ format: "short_video", slides_status: "pending" })).toBe(false);
  });
});
