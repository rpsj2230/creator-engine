import { describe, expect, it } from "vitest";
import { whiteboardEvents, whiteboardTheme } from "@/lib/media/whiteboard";
import { boardStyleFor, dropCaptionsDuring, parseVideoStyle, sceneWindows } from "@/lib/media/video-style";
import { buildFfmpegArgs } from "@/lib/media/ffmpeg";

const theme = whiteboardTheme({ accent: "#38bdf8" });

describe("whiteboard scenes", () => {
  it("use the brand accent darkened until it reads on white, and the handwriting font", () => {
    expect(theme.accent).not.toBe("#38bdf8");
    expect(theme.font).toBe("Kalam");
  });

  it("write each board type by hand, with a pen following, inside the scene", () => {
    const boards = [
      { type: "term" as const, term: "Vector database", meaning: "stores meaning as numbers" },
      { type: "steps" as const, title: "How RAG answers", items: ["Search", "Pick", "Answer"] },
      { type: "flow" as const, items: ["Question", "Search", "Answer"] },
      { type: "stat" as const, value: "90%", label: "of drafts" },
      { type: "compare" as const, left: { title: "Chat", points: ["Replies"] }, right: { title: "Agent", points: ["Acts"] } },
      { type: "math" as const, expression: "1,000 tokens ≈ 750 words", note: "roughly" },
    ];
    for (const board of boards) {
      const events = whiteboardEvents(board, { start: 10, end: 16, theme });
      expect(events.length).toBeGreaterThan(3);
      expect(events.some((e) => e.includes("\\clip(") && e.includes("\\t("))).toBe(true);
      expect(events.some((e) => e.includes("\\move("))).toBe(true);
      for (const e of events) expect(e).toMatch(/^Dialogue: \d,0:00:1\d\.\d\d,0:00:1\d\.\d\d,Cap,/);
    }
  });
});

describe("video style per topic", () => {
  it("defaults to whiteboard, with captions off over boards", () => {
    const style = parseVideoStyle(null);
    expect(boardStyleFor(style, "11111111-1111-4111-8111-111111111111")).toBe("whiteboard");
    expect(style.captionsOnBoards).toBe(false);
  });
  it("follows the topic's choice, or its parent's", () => {
    const style = parseVideoStyle({ byPillar: { "11111111-1111-4111-8111-111111111111": "footage", bad: "dark" }, captionsOnBoards: true });
    expect(boardStyleFor(style, "22222222-2222-4222-8222-222222222222", "11111111-1111-4111-8111-111111111111")).toBe("footage");
    expect(style.captionsOnBoards).toBe(true);
    expect(Object.keys(style.byPillar)).toHaveLength(1);
  });
  it("drops only the running captions that start during whiteboard scenes", () => {
    const windows = sceneWindows([4, 5, 3], (i) => i === 1);
    expect(windows).toEqual([[4, 9]]);
    const ass = ["[Events]", "Dialogue: 0,0:00:01.00,0:00:02.00,Cap,,0,0,0,,keep", "Dialogue: 0,0:00:05.00,0:00:06.00,Cap,,0,0,0,,drop", "Dialogue: 0,0:00:09.50,0:00:10.00,Cap,,0,0,0,,keep too"].join("\n");
    const out = dropCaptionsDuring(ass, windows);
    expect(out).toContain("keep");
    expect(out).toContain("keep too");
    expect(out).not.toContain(",drop");
  });
  it("leaves the caption band out behind whiteboard scenes", () => {
    const spec = { width: 1080, height: 1920, fps: 30, backgroundColor: "#04050c", accentColor: "#38bdf8", textColor: "#ffffff", headingFont: "Inter", audioUrl: "", musicUrl: null, watermark: null, scenes: [{ index: 0, caption: "a", seconds: 4, mediaUrl: null, mediaKind: null }, { index: 1, caption: "b", seconds: 5, mediaUrl: "/t/wb.mp4", mediaKind: "video" as const, bare: true }] };
    const args = buildFfmpegArgs(spec, { scenePaths: [null, "/t/wb.mp4"], captionFiles: [null, null], audioPath: "/t/a.mp3", watermarkPath: null, fontPath: "/t/f.ttf", captionsAssPath: "/t/c.ass", outPath: "/t/o.mp4" });
    expect(args.join(" ")).toContain("enable='not(between(t,4.000,9.000))'");
  });
});
