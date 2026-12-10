import { describe, expect, it } from "vitest";
import { backdropFilter, COVER_BACKDROP, COVER_FRAME, COVER_PERSON, COVER_SAFE, coverArgs, coverWatermarkPosition, coverAss, coverEvents, coverFontSize, coverHighlights, coverLine, coverPersonPlacement, coverText, displayWidth, layoutCover, onColor, THUMBNAIL_FRAME, titleCardEvent } from "@/lib/media/cover";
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
    const ys = [...ass.matchAll(/\\pos\(540,(\d+)\)/g)].map((m) => Number(m[1]));
    expect(ys.length).toBeGreaterThan(1);
    for (const y of ys) {
      expect(y).toBeGreaterThan(420);
      expect(y).toBeLessThan(1500);
    }
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain("NRI LIFE");
  });

  it("also open the video for its first seconds, over a dimmed frame, above the captions", () => {
    const events = titleCardEvent("Money habits abroad", theme, { width: 1080, height: 1920 }).split("\n");
    expect(events[0]).toMatch(/^Dialogue: 1,0:00:00.00,0:00:02.20,Cap,/);
    expect(events[0]).toContain("\\p1");
    for (const e of events) expect(e).toContain("\\fad(");
    const ys = events.slice(1).map((e) => Number(/\\pos\(540,(\d+)\)/.exec(e)?.[1] ?? 0)).filter((y) => y > 0);
    for (const y of ys) expect(y).toBeLessThan(1920 * 0.5);
  });
});

describe("the bold cover layout", () => {
  it("fills the width line by line, never wider than the frame", () => {
    for (const line of ["What is a vector database", "Why 90% of Indians fail to get Singapore jobs", "CPF vs EPF", "Five things to do in your first week abroad"]) {
      const { rows } = layoutCover(line, { label: "NRI life" });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(4);
      for (const r of rows) expect(displayWidth(r.text, r.size) + (r.box ? r.size * 0.2 : 0)).toBeLessThanOrEqual(1080 - 2 * 70 + 1);
      expect(rows.map((r) => r.text).join(" ")).toBe(line.toUpperCase().replace("NRIS", "NRIs"));
    }
  });

  it("boxes the key word in the accent colour and keeps linking words small", () => {
    const { rows } = layoutCover("What is a vector database");
    const boxed = rows.find((r) => r.box);
    expect(boxed?.text).toBe("DATABASE");
    const small = rows.find((r) => r.small);
    expect(small && small.size < Math.max(...rows.filter((r) => !r.small).map((r) => r.size))).toBe(true);
    // No line ends on a linking word ("… OF", "… TO").
    for (const r of layoutCover("Why 90% of Indians fail to get Singapore jobs").rows.slice(0, -1)) expect(r.text).not.toMatch(/ (OF|TO)$/);
  });

  it("stacks the lines from top to bottom without overlapping", () => {
    const { rows, label } = layoutCover("Tokens and the context window", { label: "AI agents" });
    expect(label?.text).toBe("AI AGENTS");
    for (let i = 1; i < rows.length; i += 1) expect(rows[i].centerY).toBeGreaterThan(rows[i - 1].centerY + rows[i - 1].size * 0.25);
  });

  it("writes dark words on a light accent and white on a dark one", () => {
    expect(onColor("#38bdf8")).toBe("#0b1220");
    expect(onColor("#1d4ed8")).toBe("#ffffff");
  });

  it("draws the box behind its word, and never lets a line wrap again", () => {
    const events = coverEvents(layoutCover("What is a vector database"), theme, { start: "0:00:00.00", end: "0:01:00.00", style: "Cover", width: 1080 });
    expect(events.some((e) => e.startsWith("Dialogue: 1,") && e.includes("\\p1"))).toBe(true);
    for (const e of events.filter((x) => x.startsWith("Dialogue: 2,"))) expect(e).toContain("\\q2");
    expect(events.join("\n")).toContain("\\fnAnton");
  });

  it("keeps Hindi in its own font, centred", () => {
    const ass = coverAss("पहले साल की 3 आदतें", theme);
    expect(ass).toContain("\\fnNoto Sans Devanagari");
    expect(ass).not.toContain("\\fnAnton");
  });
});

describe("drawing the cover", () => {
  it("fills the frame with the picture, blurred and darkened, and adds the words and the watermark", () => {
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
    // Blurred hard, so no words in the picture can be read behind the cover's.
    expect(graph).toMatch(/scale=108:192,gblur=sigma=\d+/);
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

describe("a cover with the owner beside the words", () => {
  const graphOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];
  // The x and y of each line of words (\pos), and their font sizes.
  const words = (ass: string) =>
    ass
      .split("\n")
      .filter((l) => l.startsWith("Dialogue: 2,"))
      .map((l) => {
        const m = /\\pos\((\d+),(\d+)\)/.exec(l);
        const size = /\\fs(\d+)/.exec(l);
        return { x: Number(m?.[1]), y: Number(m?.[2]), size: Number(size?.[1]) };
      });

  it("puts the owner on the right of a landscape thumbnail and the words on the left", () => {
    const place = coverPersonPlacement(THUMBNAIL_FRAME);
    expect(place.boxW).toBe(Math.round((1280 * COVER_PERSON.wide.box.width) / 2) * 2);
    // Against the right and bottom edges: the cut-out's cuts run along the
    // cover's edges, and its own clear margin keeps the rest off them.
    expect(place.x).toBe("W-w");
    expect(place.y).toBe("H-h");
    const lines = words(coverAss("Stop asking your AI", theme, { frame: THUMBNAIL_FRAME, person: true }));
    expect(lines.length).toBeGreaterThan(0);
    // Centred in the left part, clear of the owner on the right.
    for (const l of lines) expect(l.x).toBe(Math.round((Math.round(1280 * 0.035) + Math.round(1280 * 0.58)) / 2));
    for (const l of lines) expect(l.y).toBeGreaterThan(720 * 0.1 - 10);
    // Without the owner, the words are centred across the whole thumbnail.
    for (const l of words(coverAss("Stop asking your AI", theme, { frame: THUMBNAIL_FRAME }))) expect(l.x).toBe(640);
  });

  it("puts the words above the owner on a vertical cover, the face inside the middle square", () => {
    const place = coverPersonPlacement({ width: 1080, height: 1920 });
    expect(place.x).toBe("(W-w)/2");
    expect(place.y).toBe("H-h");
    // As wide as the cover, so a body cut at both sides meets both edges.
    expect(place.boxW).toBe(1080);
    // The cut-out is at most 60% of the height from the bottom: the head starts
    // below the words and inside the square every crop shows.
    expect(1920 - place.boxH).toBeGreaterThanOrEqual(COVER_PERSON.tall.words.bottom - 60);
    expect(1920 - place.boxH).toBeLessThan(COVER_SAFE.bottom - 400);
    const lines = words(coverAss("Money habits abroad", theme, { person: true }));
    for (const l of lines) {
      expect(l.y).toBeGreaterThanOrEqual(COVER_SAFE.top - 30);
      expect(l.y).toBeLessThanOrEqual(COVER_PERSON.tall.words.bottom);
    }
  });

  it("keeps Hindi covers as they are", () => {
    expect(coverAss("पहले साल की 3 आदतें", theme, { person: true })).toBe(coverAss("पहले साल की 3 आदतें", theme));
  });

  it("lays the owner, with a soft shadow, under the words and the watermark", () => {
    const args = coverArgs({
      picture: { path: "/t/p.jpg", kind: "image" },
      assPath: "/t/c.ass",
      background: "#04050c",
      watermark: { path: "/t/wm.png", position: "bottom_right", scale: 0.14, opacity: 0.85, margin: 0.04 },
      outPath: "/t/cover.jpg",
      frame: THUMBNAIL_FRAME,
      person: { path: "/t/person.png" },
    });
    const graph = graphOf(args);
    // The owner is the second input, the watermark the third.
    expect(args.join(" ")).toContain("-i /t/p.jpg -i /t/person.png -i /t/wm.png");
    expect(graph).toContain("[1:v]format=rgba,scale=588:698:force_original_aspect_ratio=decrease");
    // No padding: the shadow spreads only into the cut-out's own clear
    // margins, so none runs along a cut.
    expect(graph).not.toContain("pad=");
    expect(graph).toContain("[2:v]scale=");
    // The shadow: the cut-out's shape in black, softened, under it; no
    // white outline (it looked like a sticker on a photo).
    const spread = coverPersonPlacement(THUMBNAIL_FRAME).shadow;
    expect(graph).toContain(`a=val*${COVER_PERSON.shadow.opacity}`);
    expect(graph).toContain(`gblur=sigma=${(spread / 2).toFixed(1)}:planes=8`);
    expect(graph).not.toContain("dilation");
    expect(graph.indexOf("[ps]overlay")).toBeLessThan(graph.indexOf("[pc]overlay"));
    // The words go on after the owner, so they are never covered.
    expect(graph.indexOf("ass=/t/c.ass")).toBeGreaterThan(graph.indexOf("[pc]overlay"));
  });

  it("puts the owner on the brand's own backdrop, not on the picture", () => {
    const args = coverArgs({
      picture: { path: "/t/p.jpg", kind: "image" },
      assPath: "/t/c.ass",
      background: "#04050c",
      accent: "#38bdf8",
      outPath: "/t/cover.jpg",
      person: { path: "/t/person.png" },
    });
    expect(args.join(" ")).toContain("-f lavfi -i color=c=0x04050c:s=1080x1920:r=1 -i /t/person.png");
    expect(args).not.toContain("/t/p.jpg");
    const graph = graphOf(args);
    expect(graph).toContain(`[0:v]${backdropFilter("#04050c", "#38bdf8", COVER_FRAME)},setsar=1,format=yuv420p[pic]`);
    expect(graph).not.toContain("drawbox");
  });

  it("keeps the picture without the accent colour, and without the owner", () => {
    const withoutAccent = coverArgs({ picture: { path: "/t/p.jpg", kind: "image" }, assPath: null, background: "#04050c", outPath: "/t/c.jpg", person: { path: "/t/person.png" } });
    expect(withoutAccent).toContain("/t/p.jpg");
    const withoutPerson = coverArgs({ picture: { path: "/t/p.jpg", kind: "image" }, assPath: null, background: "#04050c", accent: "#38bdf8", outPath: "/t/c.jpg" });
    expect(withoutPerson).toContain("/t/p.jpg");
    expect(graphOf(withoutPerson)).not.toContain("geq=");
  });

  it("moves a bottom watermark to the top on a vertical cover with the owner", () => {
    const args = coverArgs({
      picture: null,
      assPath: "/t/c.ass",
      background: "#04050c",
      accent: "#38bdf8",
      watermark: { path: "/t/wm.png", position: "bottom_right", scale: 0.14, opacity: 0.85, margin: 0.04 },
      outPath: "/t/cover.jpg",
      person: { path: "/t/person.png" },
    });
    expect(graphOf(args)).toContain("overlay=main_w-overlay_w-43:43");
    expect(coverWatermarkPosition("bottom_left", COVER_FRAME, true)).toBe("top_left");
    expect(coverWatermarkPosition("top_right", COVER_FRAME, true)).toBe("top_right");
    expect(coverWatermarkPosition("bottom_right", COVER_FRAME, false)).toBe("bottom_right");
    expect(coverWatermarkPosition("bottom_right", THUMBNAIL_FRAME, true)).toBe("bottom_right");
  });

  it("paints the backdrop: the background at the edges, a soft accent glow in the upper right", () => {
    const f = backdropFilter("#04050c", "#38bdf8", COVER_FRAME);
    const cx = Math.round(1080 * COVER_BACKDROP.x);
    const cy = Math.round(1920 * COVER_BACKDROP.y);
    expect(f).toMatch(/^format=rgb24,geq=r='4\+[\d.]+\*pow/);
    expect(f).toContain(`hypot(X-${cx}\\,Y-${cy})`);
    // The glow's middle: the background moved part of the way to the accent.
    const strength = (from: number, to: number) => ((to - from) * COVER_BACKDROP.strength).toFixed(2);
    expect(f).toContain(`r='4+${strength(4, 0x38)}*`);
    expect(f).toContain(`g='5+${strength(5, 0xbd)}*`);
    expect(f).toContain(`b='12+${strength(12, 0xf8)}*`);
    // A colour that is not #RRGGBB counts as black rather than breaking the filter.
    expect(backdropFilter("navy", "#38bdf8", COVER_FRAME)).toContain("r='0+");
  });

  it("is left out without a cut-out", () => {
    const graph = graphOf(coverArgs({ picture: null, assPath: "/t/c.ass", background: "#112233", outPath: "/t/c.jpg", watermark: { path: "/t/wm.png", position: "top_left", scale: 0.1, opacity: 1, margin: 0.04 } }));
    expect(graph).not.toContain("dilation");
    expect(graph).toContain("[1:v]scale=");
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
