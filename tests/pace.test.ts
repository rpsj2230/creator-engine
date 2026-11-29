import { describe, expect, it } from "vitest";
import { buildFfmpegArgs } from "@/lib/media/ffmpeg";
import { isKeyWord, PACE, punchIns, punchZoomExpr, sceneChanges, sceneShots, shotLengths, topicWords } from "@/lib/media/pace";
import type { RenderSpec } from "@/lib/media/render-spec";

describe("shorter cuts", () => {
  it("cuts a long scene into shots of about three seconds that add up exactly", () => {
    expect(shotLengths(2.5, PACE.maxShot)).toEqual([2.5]);
    const six = shotLengths(6.3, PACE.maxShot);
    expect(six.length).toBe(2);
    const nine = shotLengths(9.1, PACE.maxShot);
    expect(nine.length).toBe(3);
    expect(nine.reduce((a, b) => a + b, 0)).toBeCloseTo(9.1, 6);
    // Never a flash shorter than the minimum.
    for (const len of shotLengths(3.3, PACE.maxShot)) expect(len).toBeGreaterThanOrEqual(PACE.minShot);
  });

  it("takes later moments of a clip while it lasts, every other shot framed tighter", () => {
    const shots = sceneShots(9, { maxShot: PACE.maxShot, kind: "video", mediaSeconds: 20 });
    expect(shots.map((s) => s.offset)).toEqual([0, 3, 6]);
    expect(shots.map((s) => s.zoom)).toEqual([1, PACE.shotZoom, 1]);
    // A short clip is entered at another point, never past its end.
    const short = sceneShots(8, { maxShot: PACE.maxShot, kind: "video", mediaSeconds: 5 });
    for (const s of short) expect(s.offset + Math.min(s.seconds, 5)).toBeLessThanOrEqual(5 + s.seconds);
    expect(short[1].offset).toBeLessThan(5);
  });
});

describe("punch-ins on key words", () => {
  const word = (text: string, start: number, scene = 0) => ({ text, start, end: start + 0.4, scene });

  it("knows numbers, amounts, the topic's words and strong words", () => {
    const topic = topicWords(["Hidden fees", "CPF"]);
    expect(isKeyWord("30%", topic)).toBe(true);
    expect(isKeyWord("₹5,000", topic)).toBe(true);
    expect(isKeyWord("fees,", topic)).toBe(true);
    expect(isKeyWord("CPF", topic)).toBe(true);
    expect(isKeyWord("Never", topic)).toBe(true);
    expect(isKeyWord("people", topic)).toBe(false);
  });

  it("spaces them out, keeps them inside zoomable scenes and out of the title card", () => {
    const words = [word("30", 1), word("never", 3), word("free", 4), word("only", 8), word("zero", 12, 1), word("half", 15, 2)];
    const got = punchIns(words, { sceneStarts: [0, 10, 14], sceneSeconds: [10, 4, 6], allowed: (i) => i !== 1, from: 2.2 });
    expect(got.map((p) => p.start)).toEqual([3, 8, 15]);
    for (const p of got) expect(p.end).toBeGreaterThan(p.start);
    // Held past the word, but never past its scene.
    expect(got[1].end).toBeLessThanOrEqual(10);
  });

  it("builds one zoom expression that eases in and out", () => {
    expect(punchZoomExpr([])).toBeNull();
    const expr = punchZoomExpr([{ start: 3, end: 4.5 }]) ?? "";
    expect(expr).toContain("between(it,3,4.5)");
    expect(expr.startsWith(`1+${PACE.punchZoom}*(`)).toBe(true);
  });
});

describe("the faster edit in the video graph", () => {
  const spec = (pace: RenderSpec["pace"]): RenderSpec => ({
    width: 1080, height: 1920, fps: 30, backgroundColor: "#ffffff", accentColor: "#14b8a6", textColor: "#ffffff", headingFont: "Inter",
    audioUrl: "", musicUrl: null, watermark: null,
    scenes: [
      { index: 0, caption: "", seconds: 7, mediaUrl: "a", mediaKind: "video", mediaSeconds: 6 },
      { index: 1, caption: "", seconds: 4, mediaUrl: null, mediaKind: null },
      { index: 2, caption: "", seconds: 6, mediaUrl: "b", mediaKind: "image" },
    ],
    pace,
  });
  const files = { scenePaths: ["clip.mp4", null, "photo.png"], captionFiles: [null, null, null], audioPath: "voice.wav", watermarkPath: null, fontPath: "f.ttf", outPath: "out.mp4" };

  it("is left out unless asked for", () => {
    const graph = buildFfmpegArgs(spec(null), files).join(" ");
    expect(graph).not.toContain("anoisesrc");
    expect(graph).toContain("xfade=transition=fade");
  });

  it("cuts footage and pictures, punches in, and adds a whoosh at each scene change", () => {
    const args = buildFfmpegArgs(spec({ cuts: true, punchIns: [{ start: 3, end: 4 }], whoosh: true }), files);
    const graph = args.join(" ");
    // The clip is opened once per shot, the later shot further in.
    expect(args.filter((a) => a === "clip.mp4").length).toBe(3);
    expect(args).toContain("-ss");
    expect(graph).toContain(`xfade=transition=${PACE.transition}`);
    expect(graph).toContain("concat=n=3:v=1:a=0");
    expect(graph).toContain("[vpunch]");
    expect(graph).toContain("anoisesrc");
    expect((graph.match(/adelay=/g) ?? []).length).toBe(sceneChanges([7, 4, 6]).length);
    // The voice is the last input of the mix, so it always plays out in full.
    expect(graph).toMatch(/\[whd1\]\[a1\]amix=inputs=3/);
  });
});
