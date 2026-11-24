import { describe, expect, it } from "vitest";
import { assColour, assTime, buildCaptions, CAPTION_LAYOUT, CAPTION_SCRIM, captionColours, captionsAss, CHUNK_CHARS, chunkWords, fitScale, lightness, parseSilences, pauseBeats, shownWord, textWidth, timeWords, wordBeats } from "@/lib/media/captions";
import { buildFfmpegArgs, type RenderFiles } from "@/lib/media/ffmpeg";
import { kokoroArgs, parseSceneSeconds } from "@/lib/media/kokoro";
import type { RenderSpec } from "@/lib/media/render-spec";

const scene = (text: string, seconds: number) => ({ text, seconds });

describe("how long a word takes to say", () => {
  it("counts syllables, so a long word gets more time than a short one", () => {
    expect(wordBeats("automation")).toBeGreaterThan(wordBeats("job"));
    expect(wordBeats("make")).toBe(wordBeats("job"));
  });
  it("handles Hindi words by their written syllables", () => {
    expect(wordBeats("काम")).toBeLessThan(wordBeats("भरोसेमंद"));
  });
  it("leaves a longer pause after a full stop than after a comma", () => {
    expect(pauseBeats("jobs.")).toBeGreaterThan(pauseBeats("single,"));
    expect(pauseBeats("कीजिए।")).toBe(pauseBeats("jobs."));
    expect(pauseBeats("task")).toBe(0);
  });
});

describe("when each word is spoken", () => {
  it("keeps every scene's words inside that scene, in order, with no gaps", () => {
    const words = timeWords([scene("Your AI agent fails.", 2), scene("Here is how to fix that today.", 3)]);
    expect(words.filter((w) => w.scene === 0).every((w) => w.end <= 2.0001)).toBe(true);
    expect(words.filter((w) => w.scene === 1).every((w) => w.start >= 2 - 0.0001 && w.end <= 5.0001)).toBe(true);
    for (let i = 1; i < words.length; i++) expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].start);
    expect(words[0].start).toBe(0);
  });
  it("does not stretch the last words over the silence kept at the end", () => {
    const words = timeWords([scene("Tell me in the comments.", 3)], 0.8);
    expect(words[words.length - 1].end).toBeLessThanOrEqual(2.2001);
  });
  it("places a phrase exactly after the pause measured in the recording", () => {
    // "Step two:" is followed by a real pause from 1.0 to 1.4 seconds.
    const words = timeWords([scene("Step two: write the exact steps you follow.", 6)], 0, [[1.0, 1.4]]);
    expect(words.find((w) => w.text === "two:")!.end).toBeCloseTo(1.0, 5);
    expect(words.find((w) => w.text === "write")!.start).toBeCloseTo(1.4, 5);
  });
  it("matches a pause to the nearest comma, not simply to the longest silence", () => {
    // A longer silence late in the scene is not at the colon and must not be used for it.
    const words = timeWords([scene("Step four: run it on five real examples and read every output yourself.", 5)], 0, [[0.6, 0.86], [2.7, 3.0]]);
    expect(words.find((w) => w.text === "run")!.start).toBeCloseTo(0.86, 5);
  });
  it("ignores a measured pause that is nowhere near a comma or full stop", () => {
    const plain = timeWords([scene("Step two: write the exact steps you follow.", 6)]);
    const withFarPause = timeWords([scene("Step two: write the exact steps you follow.", 6)], 0, [[4.9, 5.2]]);
    expect(withFarPause).toEqual(plain);
  });
  it("ends speech where the scene's closing pause begins", () => {
    const words = timeWords([scene("Your AI agent fails.", 2), scene("Here is how.", 2)], 0, [[1.6, 2.0]]);
    expect(words.filter((w) => w.scene === 0).pop()!.end).toBeCloseTo(1.6, 5);
  });
});

describe("reading the measured pauses", () => {
  it("pairs each start with its end", () => {
    const log = "[silencedetect @ 0x1] silence_start: 1.53\n[silencedetect @ 0x1] silence_end: 1.81 | silence_duration: 0.28\n[silencedetect @ 0x1] silence_start: 3.25\n[silencedetect @ 0x1] silence_end: 3.65 | silence_duration: 0.4";
    expect(parseSilences(log)).toEqual([[1.53, 1.81], [3.25, 3.65]]);
  });
  it("copes with a recording that starts or ends in silence", () => {
    expect(parseSilences("silence_start: -0.01\nsilence_end: 0.2\nsilence_start: 9.5")).toEqual([[0, 0.2]]);
    expect(parseSilences("")).toEqual([]);
  });
});

describe("what is on screen together", () => {
  const chunks = (text: string, seconds = 8) => chunkWords(timeWords([scene(text, seconds)])).map((c) => c.words.map((w) => shownWord(w.text)).join(" "));

  it("shows a few words at a time, never a block of lines", () => {
    const groups = chunkWords(timeWords([scene("Step one: pick a single, boring task you repeat every week, like sorting support emails into folders.", 8)]));
    expect(groups.length).toBeGreaterThanOrEqual(5);
    for (const g of groups) {
      expect(g.words.length).toBeLessThanOrEqual(4);
      expect(g.words.map((w) => shownWord(w.text)).join(" ").length).toBeLessThanOrEqual(Math.round(CHUNK_CHARS * 1.25));
    }
  });
  it("does not end a group on a joining word, or run a group across a pause", () => {
    expect(chunks("Your AI agent fails because you gave it ten jobs.")).toEqual(["Your AI agent fails", "because you gave", "it ten jobs"]);
    expect(chunks("write the steps, in plain sentences, as if you were new.")).not.toContain("sentences as");
  });
  it("never joins words from two pictures", () => {
    const groups = chunkWords(timeWords([scene("One job.", 2), scene("Then two.", 2)]));
    expect(groups.every((g) => new Set(g.words.map((w) => w.scene)).size === 1)).toBe(true);
  });
  it("keeps each group up until the next one arrives", () => {
    const groups = chunkWords(timeWords([scene("Start with one narrow job, prove it works, then add the next.", 6)]));
    for (let i = 0; i < groups.length - 1; i++) expect(groups[i].end).toBeGreaterThanOrEqual(groups[i + 1].start);
  });
  it("leaves out punctuation that only marks a pause, and keeps a question mark", () => {
    expect(shownWord("single,")).toBe("single");
    expect(shownWord("jobs.")).toBe("jobs");
    expect(shownWord("first?")).toBe("first?");
    expect(shownWord("“Done”")).toBe("Done");
    expect(shownWord("कीजिए।")).toBe("कीजिए");
    expect(shownWord("{x}\\")).toBe("x");
  });
});

describe("colours that read on the dark band", () => {
  it("keeps the words light whatever the brand's text colour is", () => {
    expect(captionColours("#111827", "#38bdf8").text).toBe("#ffffff");
    expect(captionColours("#f8fafc", "#38bdf8").text).toBe("#f8fafc");
  });
  it("uses the brand's accent for the spoken word when it is light enough and different from the text", () => {
    expect(captionColours("#ffffff", "#38bdf8").accent).toBe("#38bdf8");
    expect(captionColours("#ffffff", "#0b1f4d").accent).toBe("#ffd54a");
    expect(captionColours("#ffffff", "#ffffff").accent).toBe("#ffd54a");
    expect(captionColours("#ffffff", "not a colour").accent).toBe("#ffd54a");
  });
  it("measures lightness from black to white", () => {
    expect(lightness("#000000")).toBe(0);
    expect(lightness("#ffffff")).toBeCloseTo(1, 5);
  });
});

describe("the subtitle file", () => {
  const ass = buildCaptions({ width: 1080, height: 1920, scenes: [scene("Your AI agent fails because you gave it ten jobs.", 4)], textColor: "#ffffff", accentColor: "#38bdf8", font: "Inter", hindiFont: "Noto Sans Devanagari" });
  const lines = ass.split("\n").filter((l) => l.startsWith("Dialogue:"));

  it("has one line per word, each showing only the words spoken so far", () => {
    expect(lines).toHaveLength(10);
    // First word of the first group: the rest are fully transparent, so the layout does not shift.
    expect(lines[0]).toContain("{\\alpha&H00&\\1c&HF8BD38&}Your {\\alpha&HFF&}AI");
    // Second word: the first is now plain, the second is in the accent colour.
    expect(lines[1]).toContain("{\\alpha&H00&\\1c&HFFFFFF&}Your {\\alpha&H00&\\1c&HF8BD38&}AI {\\alpha&HFF&}agent");
  });
  it("is large, bold and outlined, and sits clear of the bottom of the screen", () => {
    const style = ass.split("\n").find((l) => l.startsWith("Style: Cap"))!.split(",");
    expect(Number(style[2])).toBe(Math.round(1080 * CAPTION_LAYOUT.fontSize));
    expect(Number(style[2])).toBeGreaterThanOrEqual(110);
    expect(style[7]).toBe("-1"); // bold
    expect(Number(style[16])).toBeGreaterThanOrEqual(8); // outline
    expect(Number(style[21])).toBe(Math.round(1920 * CAPTION_LAYOUT.bottomMargin));
  });
  it("keeps every group on one line: wrapping is off and a long group is drawn smaller", () => {
    expect(lines.every((l) => l.includes("\\q2"))).toBe(true);
    expect(fitScale("it ten jobs", 127, 928)).toBe(100);
    const long = fitScale("Your AI agent fails now", 127, 928);
    expect(long).toBeLessThan(100);
    expect(textWidth("Your AI agent fails now") * 127 * 0.86 * (long / 100)).toBeLessThanOrEqual(928);
  });
  it("judges wide and narrow letters differently", () => {
    expect(textWidth("mmmm")).toBeGreaterThan(textWidth("illi"));
  });
  it("uses the Hindi font for Hindi words", () => {
    const hindi = buildCaptions({ width: 1080, height: 1920, scenes: [scene("एक काम से शुरू कीजिए।", 3)], textColor: "#ffffff", accentColor: "#38bdf8", font: "Inter", hindiFont: "Noto Sans Devanagari" });
    expect(hindi).toContain("\\fnNoto Sans Devanagari");
  });
  it("writes times and colours the way the format expects", () => {
    expect(assTime(7.254)).toBe("0:00:07.25");
    expect(assTime(3725.5)).toBe("1:02:05.50");
    expect(assColour("#38bdf8")).toBe("&HF8BD38&");
  });
  it("produces nothing to draw for an empty video", () => {
    expect(captionsAss({ width: 1080, height: 1920, chunks: [], textColor: "#fff", accentColor: "#000", font: "" })).not.toContain("Dialogue:");
  });
});

describe("the video builder with animated captions", () => {
  const spec: RenderSpec = {
    width: 1080, height: 1920, fps: 30, backgroundColor: "#04050c", accentColor: "#38bdf8", textColor: "#ffffff", headingFont: "Inter", audioUrl: "", musicUrl: null, watermark: null,
    scenes: [{ index: 0, caption: "One", seconds: 3, mediaUrl: null, mediaKind: null }, { index: 1, caption: "Two", seconds: 4, mediaUrl: null, mediaKind: null }],
  };
  const files: RenderFiles = { scenePaths: [null, null], captionFiles: ["/t/c0.txt", "/t/c1.txt"], audioPath: "/t/v.mp3", watermarkPath: null, fontPath: "/f.ttf", outPath: "/t/o.mp4" };
  const graph = (f: RenderFiles) => {
    const args = buildFfmpegArgs(spec, f);
    return args[args.indexOf("-filter_complex") + 1];
  };

  it("lays a dark band behind the words and burns the subtitle file in, instead of the old block captions", () => {
    const g = graph({ ...files, captionsAssPath: "/t/captions.ass", captionFontsDir: "/repo/assets/fonts" });
    expect(g).toContain("ass=/t/captions.ass:fontsdir=/repo/assets/fonts");
    expect(g).toContain(`${Math.round(255 * CAPTION_SCRIM.strength)}*min(1,Y/`);
    expect(g).not.toContain("drawtext");
    // The band and the words go on before the fades, so they fade with the picture.
    expect(g.indexOf("ass=")).toBeLessThan(g.indexOf("fade=t=in"));
  });
  it("still draws the plain captions when no subtitle file is given", () => {
    expect(graph(files)).toContain("drawtext");
    expect(graph(files)).not.toContain("ass=");
  });
  it("makes the band strong enough for white text on a white picture", () => {
    // White under the band becomes a grey of (1 - strength); white text on it must clear 4.5:1.
    const grey = 1 - CAPTION_SCRIM.strength;
    const linear = grey <= 0.03928 ? grey / 12.92 : Math.pow((grey + 0.055) / 1.055, 2.4);
    expect(1.05 / (linear + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("recording the voice scene by scene", () => {
  it("asks the voice script for each scene's length", () => {
    expect(kokoroArgs({ script: "k.py", model: "m", voices: "v", voice: "af_heart", lang: "en-us", out: "o.wav", segments: true })).toContain("--segments");
    expect(kokoroArgs({ script: "k.py", model: "m", voices: "v", voice: "af_heart", lang: "en-us", out: "o.wav" })).not.toContain("--segments");
  });
  it("reads the lengths from the last line the script prints", () => {
    expect(parseSceneSeconds('loading model\n{"durations": [3.6, 1.99, 6.7]}\n', 3)).toEqual([3.6, 1.99, 6.7]);
  });
  it("uses nothing when the lengths do not match the scenes, so the estimate stands", () => {
    expect(parseSceneSeconds('{"durations": [3.6, 1.99]}', 3)).toBeNull();
    expect(parseSceneSeconds('{"durations": [3.6, 0, 6.7]}', 3)).toBeNull();
    expect(parseSceneSeconds("done", 3)).toBeNull();
  });
});
