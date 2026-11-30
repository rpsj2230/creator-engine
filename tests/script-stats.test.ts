import { describe, expect, it } from "vitest";
import { scriptStats, scriptStatsText } from "@/lib/content/script-stats";

describe("how long a script is when spoken", () => {
  it("counts spoken words only (chapter lines are shown, not said) and the chapters", () => {
    const script = ["Bold opening line here.", "Chapter: What it is", "One two three.", "", "Chapter: How to use it", "Four five six seven."].join("\n");
    expect(scriptStats(script)).toEqual({ words: 11, seconds: 4, chapters: 2 });
  });

  it("a long video's script reads as minutes, a short one as seconds", () => {
    const long = Array.from({ length: 1612 }, () => "word").join(" ");
    expect(scriptStatsText(`Chapter: One\n${long}`)).toBe("1,612 words · about 11 minutes spoken · 1 chapter");
    const short = Array.from({ length: 130 }, () => "word").join(" ");
    expect(scriptStatsText(short)).toBe("130 words · about 50 seconds spoken");
  });

  it("nothing for an empty script; punctuation alone is not a word", () => {
    expect(scriptStatsText("")).toBe("");
    expect(scriptStatsText(null)).toBe("");
    expect(scriptStats("Yes — no.").words).toBe(2);
  });
});
