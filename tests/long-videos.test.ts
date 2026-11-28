import { describe, expect, it } from "vitest";
import { chapterTitles, planScenes, spokenScript, voiceScenes } from "@/lib/media/scenes";
import { youtubeChapters } from "@/lib/social/chapters";
import { longVideoDate, longVideoNote, parseLongPerWeek } from "@/lib/content/long-videos-core";
import { channelsThatTake } from "@/lib/content/default-channels";
import { captionsAss } from "@/lib/media/captions";
import { boardEvents } from "@/lib/media/boards";
import { formatTarget } from "@/lib/content/produce";
import { wordRange } from "@/lib/content/lint";

const SCRIPT = `Most RAG demos work. Most RAG products fail.

Chapter: What RAG really does
It searches your notes first. Then it answers from what it found.

Chapter 2 - Where it breaks
Bad chunks give bad answers.

Chapter: Recap
Search, pick, answer.`;

describe("long YouTube videos", () => {
  it("reads chapter lines: each title is spoken as its own scene and marked as a chapter", () => {
    expect(chapterTitles(SCRIPT)).toEqual(["What RAG really does", "Where it breaks", "Recap"]);
    expect(spokenScript(SCRIPT)).not.toMatch(/Chapter/);
    const scenes = voiceScenes("long_video", SCRIPT);
    expect(scenes.filter((s) => s.chapter).map((s) => [s.chapter, s.narration])).toEqual([
      ["What RAG really does", "What RAG really does."],
      ["Where it breaks", "Where it breaks."],
      ["Recap", "Recap."],
    ]);
    expect(scenes.map((s) => s.index)).toEqual(scenes.map((_, i) => i));
    // A Short without chapter lines is split as before.
    expect(planScenes("One. Two.").every((s) => !s.chapter)).toBe(true);
  });

  it("writes the chapters into the YouTube description, from the real scene lengths", () => {
    const scenes = [{ seconds: 30 }, { seconds: 3, chapter: "What RAG really does" }, { seconds: 70 }, { seconds: 3, chapter: "Where it breaks" }, { seconds: 95 }, { seconds: 2, chapter: "Recap" }, { seconds: 20 }];
    expect(youtubeChapters(scenes)).toBe(["Chapters", "0:00 Intro", "0:30 What RAG really does", "1:43 Where it breaks", "3:21 Recap"].join("\n"));
    // Fewer than three timestamps (YouTube's minimum): nothing.
    expect(youtubeChapters([{ seconds: 30 }, { seconds: 5, chapter: "Only one" }])).toBe("");
    // A chapter less than 10 seconds after the previous one is left out (YouTube's rule).
    expect(youtubeChapters([{ seconds: 20 }, { seconds: 2, chapter: "A" }, { seconds: 3, chapter: "B" }, { seconds: 40 }, { seconds: 3, chapter: "C" }, { seconds: 30 }])).toBe(["Chapters", "0:00 Intro", "0:20 A", "1:05 C"].join("\n"));
  });

  it("asks the writer for a chaptered script of 6 to 9 minutes, and checks its length", () => {
    expect(formatTarget("long_video")).toContain("1,000 to 1,400 words");
    expect(formatTarget("long_video")).toContain('"Chapter: <a short title>"');
    expect(wordRange("long_video")).toEqual([800, 1700]);
  });

  it("plans one a week by default, dated on a Saturday with time to approve", () => {
    expect(parseLongPerWeek(null)).toBe(1);
    expect(parseLongPerWeek({ perWeek: 0 })).toBe(0);
    expect(parseLongPerWeek({ perWeek: 9 })).toBe(1);
    // Wednesday 25 Nov + 4 days is Sunday 29 Nov: the next Saturday is 5 Dec.
    expect(longVideoDate("2026-11-25")).toBe("2026-12-05");
    expect(new Date(`${longVideoDate("2026-11-25")}T00:00:00Z`).getUTCDay()).toBe(6);
    expect(longVideoNote({ title: "RAG explained", hook: null, script: "Short script." })).toContain('our Short "RAG explained"');
  });

  it("goes whole to YouTube, Facebook and LinkedIn, and to Instagram as its vertical teaser", () => {
    const fit = channelsThatTake(["youtube", "instagram", "facebook", "linkedin"], { hasVideo: true, slideCount: 0, asSlides: false, wide: true });
    expect(fit.ok).toEqual(["youtube", "instagram", "facebook", "linkedin"]);
    expect(fit.skipped).toEqual([]);
  });

  it("sizes captions and boards for the landscape frame", () => {
    const wide = captionsAss({ width: 1920, height: 1080, chunks: [], textColor: "#fff", accentColor: "#38bdf8", font: "Inter" });
    const tall = captionsAss({ width: 1080, height: 1920, chunks: [], textColor: "#fff", accentColor: "#38bdf8", font: "Inter" });
    const size = (ass: string) => Number(/Style: Cap,[^,]+,(\d+),/.exec(ass)?.[1]);
    expect(size(wide)).toBeLessThan(size(tall));
    expect(size(wide)).toBeGreaterThan(50);
    const card = boardEvents({ type: "term", term: "Chapter 2", meaning: "Where it breaks" }, { start: 0, end: 4, frame: { width: 1920, height: 1080 }, theme: { accent: "#38bdf8", text: "#ffffff", font: "Inter" } }).join("\n");
    expect(card).toContain("CHAPTER 2");
    expect(card).toContain("WHERE IT BREAKS");
    expect(card).not.toContain("IN PLAIN WORDS");
  });
});
