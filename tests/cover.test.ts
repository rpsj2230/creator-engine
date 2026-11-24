import { describe, expect, it } from "vitest";
import { COVER_SAFE, coverArgs, coverAss, coverFontSize, coverHighlights, coverLine, coverText, titleCardEvent } from "@/lib/media/cover";
import { putFirst } from "@/lib/ai/route-view";

const theme = { accent: "#38bdf8", text: "#ffffff", font: "Inter", hindiFont: "Noto Sans Devanagari" };

describe("the words on a video's cover", () => {
  it("are the title when it is short enough to read at a glance", () => {
    expect(coverLine("Money habits for your first year abroad.")).toBe("Money habits for your first year abroad");
    expect(coverLine("", "Stop asking your AI. Brief it instead.")).toBe("Stop asking your AI");
  });

  it("keep the part before a colon or dash of a long title", () => {
    expect(coverLine("CPF vs EPF: what changes when an NRI moves back to India after ten years")).toBe("CPF vs EPF");
  });

  it("cut a long title at a word, never ending on a small word", () => {
    const line = coverLine("5 mistakes NRIs make with their CPF and EPF savings when they move back to India for good");
    expect(line).toBe("5 mistakes NRIs make with their CPF");
    expect(line.split(" ").length).toBeLessThanOrEqual(8);
    expect(coverLine("Five things to check in the first week of a new job in Singapore for")).not.toMatch(/\bfor$/);
  });

  it("colour a number first, then a short name, then the longest word", () => {
    expect(coverHighlights("5 mistakes NRIs make")).toEqual([0]);
    expect(coverHighlights("Brief your AI instead of asking it")).toEqual([2]);
    expect(coverHighlights("Money habits for your first year abroad")).toEqual([6]);
  });

  it("are drawn larger when there are fewer letters", () => {
    expect(coverFontSize("Save first")).toBeGreaterThan(coverFontSize("Money habits for your first year abroad"));
  });

  it("are in capitals for English, keeping plurals of names, and plain for Hindi", () => {
    const english = coverText("5 mistakes NRIs make", theme);
    expect(english).toContain("MISTAKES");
    expect(english).toContain("NRIs");
    const hindi = coverText("पहले साल की 3 आदतें", theme, { label: "NRI जीवन" });
    expect(hindi).toContain("\\fnNoto Sans Devanagari");
    // Letter spacing would break how Hindi letters join.
    expect(hindi).not.toMatch(/\\fsp[1-9]/);
  });

  it("sit in the middle square, which every app's crop shows", () => {
    const ass = coverAss("Money habits abroad", theme, { label: "NRI life" });
    const y = Number(/\\pos\(540,(\d+)\)/.exec(ass)?.[1]);
    expect(y).toBeGreaterThan(COVER_SAFE.top);
    expect(y).toBeLessThan(COVER_SAFE.bottom);
    expect(y).toBeGreaterThan(420);
    expect(y).toBeLessThan(1500);
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain("NRI LIFE");
  });

  it("also open the video for its first seconds, above the captions", () => {
    const event = titleCardEvent("Money habits abroad", theme, { width: 1080, height: 1920 });
    expect(event).toMatch(/^Dialogue: 2,0:00:00.00,0:00:02.20,Cap,/);
    expect(event).toContain("\\pos(540,576)");
    expect(event).toContain("\\fad(");
  });
});

describe("drawing the cover", () => {
  it("fills the frame with the picture, darkens it a little and adds the words and the watermark", () => {
    const args = coverArgs({
      picture: { path: "/t/p.jpg", kind: "image" },
      assPath: "/t/c.ass",
      fontsDir: "/t/fonts",
      background: "#04050c",
      watermark: { path: "/t/wm.png", position: "bottom_right", scale: 0.14, opacity: 0.85, margin: 0.04 },
      outPath: "/t/cover.jpg",
    });
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920");
    expect(graph).toContain("drawbox=x=0:y=0:w=iw:h=ih:color=black@");
    expect(graph).toContain("ass=/t/c.ass:fontsdir=/t/fonts");
    expect(graph).toContain("overlay=main_w-overlay_w-43:main_h-overlay_h-43");
    expect(args.slice(-1)[0]).toBe("/t/cover.jpg");
    expect(args).toContain("-frames:v");
  });

  it("shows a carousel's first slide whole, with no words added", () => {
    const args = coverArgs({ picture: { path: "/t/slide.jpg", kind: "image", fit: "contain" }, assPath: null, background: "#04050c", outPath: "/t/c.jpg" });
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("force_original_aspect_ratio=decrease");
    expect(graph).not.toContain("ass=");
  });

  it("takes a frame a second into a clip, or the brand colour when there is no picture", () => {
    expect(coverArgs({ picture: { path: "/t/clip.mp4", kind: "video" }, assPath: null, background: "#04050c", outPath: "/t/c.jpg" }).join(" ")).toContain("-ss 1 -i /t/clip.mp4");
    expect(coverArgs({ picture: null, assPath: "/t/c.ass", background: "#112233", outPath: "/t/c.jpg" }).join(" ")).toContain("color=c=0x112233:s=1080x1920");
  });
});

describe("putting one model first for every agent", () => {
  it("moves it to the top and keeps the others in order", () => {
    expect(putFirst(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(putFirst(["a", "b"], "z")).toEqual(["z", "a", "b"]);
    expect(putFirst([], "z")).toEqual(["z"]);
    expect(putFirst(["a", "b", "c"], "z", 2)).toEqual(["z", "a"]);
  });
});
