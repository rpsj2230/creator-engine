import { describe, expect, it } from "vitest";
import { buildSrt, cuesFromScenes, srtFromScenes } from "@/lib/media/srt";

describe("cuesFromScenes", () => {
  it("times each caption to its scene duration, skipping empty captions", () => {
    const cues = cuesFromScenes([
      { caption: "Hook line", seconds: 3 },
      { caption: "", seconds: 2 },
      { caption: "Third", seconds: 4 },
    ]);
    expect(cues).toEqual([
      { index: 1, start: 0, end: 3, text: "Hook line" },
      { index: 2, start: 5, end: 9, text: "Third" },
    ]);
  });
});

describe("buildSrt", () => {
  it("formats SubRip with HH:MM:SS,mmm timestamps", () => {
    const srt = buildSrt([{ index: 1, start: 0, end: 3.5, text: "Hello" }]);
    expect(srt).toBe("1\n00:00:00,000 --> 00:00:03,500\nHello\n");
  });
  it("is empty for no cues", () => {
    expect(buildSrt([])).toBe("");
  });
});

describe("srtFromScenes", () => {
  it("builds a full subtitle file from a scene plan", () => {
    const srt = srtFromScenes([{ caption: "One", seconds: 2 }, { caption: "Two", seconds: 2 }]);
    expect(srt).toContain("00:00:00,000 --> 00:00:02,000\nOne");
    expect(srt).toContain("00:00:02,000 --> 00:00:04,000\nTwo");
  });
});
