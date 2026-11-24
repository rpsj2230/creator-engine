import { describe, expect, it } from "vitest";
import {
  assColor,
  assText,
  canGhost,
  GHOST,
  mix,
  parseBbox,
  parseSlides,
  placeBlock,
  SLIDE_FRAME,
  SLIDE_MARGIN,
  SLIDE_SAFE,
  SLIDE_SCALES,
  slideAlphaArgs,
  slideAss,
  slideBlock,
  slideMeasureArgs,
  slideRenderArgs,
  type SlideTheme,
} from "@/lib/media/slides";
import { hasSlides } from "@/lib/media/slides-queue";
import { LIBRARY } from "@/lib/content/library";
import { buildFfmpegArgs } from "@/lib/media/ffmpeg";
import type { RenderSpec } from "@/lib/media/render-spec";

const theme: SlideTheme = { background: "#04050c", accent: "#38bdf8", text: "#ffffff", font: "Inter", label: "AI & Automation", handle: "@thenritechie", tagline: "Bridging Innovation Across Borders", language: "English" };
const carousel = "Five small automations worth setting up this weekend\n---\n1. Email filters. Send receipts to their own folders automatically.\n---\n2. Calendar rules. Block focus time every morning.\n---\nStart with the one that annoys you most. Save this and tell me which one you will set up first.";

describe("parseSlides", () => {
  it("turns a carousel into a cover, numbered points and a closing slide", () => {
    const slides = parseSlides("carousel", "", carousel);
    expect(slides.map((s) => s.role)).toEqual(["cover", "point", "point", "closing"]);
    expect(slides[0]).toMatchObject({ index: 0, total: 4, heading: "Five small automations worth setting up this weekend", body: "", numeral: "" });
    expect(slides[1]).toMatchObject({ numeral: "01", heading: "Email filters", body: "Send receipts to their own folders automatically." });
    expect(slides[2]).toMatchObject({ numeral: "02", heading: "Calendar rules" });
    expect(slides[3]).toMatchObject({ numeral: "", heading: "Start with the one that annoys you most", body: "Save this and tell me which one you will set up first." });
  });
  it("splits a Hindi slide at the Hindi full stop", () => {
    const [, point] = parseSlides("carousel", "", "शीर्षक\n---\nपहला: उसे भूमिका दीजिए। बताइए कि उसे किसकी तरह जवाब देना है।\n---\nअंत");
    expect(point).toMatchObject({ heading: "पहला: उसे भूमिका दीजिए", body: "बताइए कि उसे किसकी तरह जवाब देना है।" });
  });
  it("uses a slide's own lines when it has them, and one headline when it is a single thought", () => {
    const slides = parseSlides("carousel", "", "Cover\n---\nA guide to renting\nShort and practical.\n---\nA single long thought that has no second sentence at all\n---\nEnd");
    expect(slides[1]).toMatchObject({ heading: "A guide to renting", body: "Short and practical." });
    expect(slides[2]).toMatchObject({ heading: "A single long thought that has no second sentence at all", body: "" });
  });
  it("accepts slides separated by blank lines when there are no --- lines", () => {
    expect(parseSlides("carousel", "", "One\n\nTwo. More.\n\nThree")).toHaveLength(3);
  });
  it("makes one slide for an image post: the hook as headline, a line or two beneath", () => {
    const [slide, ...rest] = parseSlides("image", "A clear prompt beats a clever one.", "A clear prompt beats a clever one. Say who it is for. Then let the tool do the typing.");
    expect(rest).toHaveLength(0);
    expect(slide).toMatchObject({ role: "single", total: 1, heading: "A clear prompt beats a clever one", body: "Say who it is for. Then let the tool do the typing." });
    const long = parseSlides("image", "Hook.", `Hook. ${"A sentence of moderate length to fill the slide. ".repeat(10)}`)[0];
    expect(long.body.length).toBeLessThanOrEqual(190);
  });
  it("has no slides for videos, text posts or empty posts", () => {
    expect(parseSlides("short_video", "h", "A script.")).toEqual([]);
    expect(parseSlides("text", "h", "A post.")).toEqual([]);
    expect(parseSlides("image", "", "")).toEqual([]);
    expect(hasSlides("carousel")).toBe(true);
    expect(hasSlides("Image")).toBe(true);
    expect(hasSlides("short video")).toBe(false);
    expect(hasSlides(null)).toBe(false);
  });
  it.each(LIBRARY.filter((p) => p.format === "carousel" || p.format === "image").map((p) => [p.key, p] as const))("gives %s a sensible set of slides", (_key, post) => {
    const slides = parseSlides(post.format, post.hook, post.script);
    expect(slides.length).toBeGreaterThanOrEqual(post.format === "carousel" ? 5 : 1);
    expect(slides.length).toBeLessThanOrEqual(20);
    for (const s of slides) {
      expect(s.heading.trim().length).toBeGreaterThan(3);
      expect(s.heading.length).toBeLessThanOrEqual(120);
      expect(`${s.heading}${s.body}`).not.toContain("---");
    }
    if (post.format === "carousel") expect([slides[0].role, slides.at(-1)!.role]).toEqual(["cover", "closing"]);
  });
});

describe("colour and text", () => {
  it("mixes colours and writes them the way the subtitle format wants (blue first)", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#102030", "#ffffff", 0)).toBe("#102030");
    expect(assColor("#38bdf8")).toBe("&HF8BD38&");
    expect(assColor("nonsense")).toBe("&H000000&");
  });
  it("neutralises characters the subtitle format would read as commands", () => {
    expect(assText("a {b} \\c\nd")).toBe("a (b) /c\\Nd");
  });
  it("gives a very long unbroken run places to wrap, and leaves normal words alone", () => {
    const url = "https://example.com/a/very/long/path/that/never/ends/and/has/no/spaces/at/all";
    expect(assText(url).split(" ").every((part) => part.length <= 22)).toBe(true);
    expect(assText(url).replace(/ /g, "")).toBe(url);
    expect(assText("An ordinary sentence with internationalisation in it.")).toBe("An ordinary sentence with internationalisation in it.");
  });
});

describe("slideAss", () => {
  const slides = parseSlides("carousel", "", carousel);
  it("lays out the page at the slide size with the brand font and wrapping margins", () => {
    const ass = slideAss(slides[1], theme, { scale: 1, top: 400 });
    expect(ass).toContain(`PlayResX: ${SLIDE_FRAME.width}`);
    expect(ass).toContain(`PlayResY: ${SLIDE_FRAME.height}`);
    expect(ass).toMatch(new RegExp(`Style: Main,Inter,.*,7,${SLIDE_MARGIN},${SLIDE_MARGIN},0,1`));
    expect(ass).toContain("Email filters");
    expect(ass).toContain("@thenritechie");
    expect(ass).toContain("02 / 04");
    expect(ass).toContain("Swipe");
  });
  it("draws only the main text when measuring", () => {
    const ass = slideAss(slides[1], theme, { scale: 1, top: 200, measure: true });
    expect((ass.match(/^Dialogue:/gm) ?? []).length).toBe(1);
    expect(ass).not.toContain("@thenritechie");
  });
  it("puts the pillar above the cover title, the tagline on the closing slide, and no counter on a single image", () => {
    expect(slideBlock(slides[0], theme, 1)).toContain("AI & AUTOMATION");
    const closing = slideAss(slides[3], theme, { scale: 1, top: 400 });
    expect(closing).toContain("Bridging Innovation Across Borders");
    expect(closing).not.toContain("Swipe");
    const single = slideAss(parseSlides("image", "A hook.", "A hook. More.")[0], theme, { scale: 1, top: 400 });
    expect(single).not.toMatch(/\d\d \/ \d\d/);
  });
  it("invites a swipe in the post's language", () => {
    expect(slideAss(slides[1], { ...theme, language: "Hindi" }, { scale: 1, top: 400 })).toContain("स्वाइप");
  });
  it("shrinks every text size with the scale", () => {
    const size = (block: string) => Number(/\\fs(\d+)\\c[^}]*}Email filters/.exec(block)![1]);
    expect(size(slideBlock(slides[1], theme, 0.6))).toBeLessThan(size(slideBlock(slides[1], theme, 1)));
    expect([...SLIDE_SCALES]).toEqual([...SLIDE_SCALES].sort((a, b) => b - a));
  });
  it("never lets a font name break the style line", () => {
    expect(slideAss(slides[1], { ...theme, font: "Evil,Font{\\b1}" }, { scale: 1, top: 400 })).toContain("Style: Main,Evil Font  b1");
  });
});

describe("fitting the text", () => {
  it("reads the measured box and centres the block in the safe band", () => {
    const box = parseBbox("[Parsed_bbox_1 @ 0x1] n:0 pts:0 pts_time:0 x1:96 x2:700 y1:230 y2:630 w:605 h:401")!;
    expect(box).toEqual({ x1: 96, x2: 700, y1: 230, y2: 630 });
    const place = placeBlock(box, 200, "point");
    expect(place.fits).toBe(true);
    // The first drawn pixel lands where intended, and the bar sits just above it.
    const firstPixel = place.top + (box.y1 - 200);
    expect(place.barY).toBe(firstPixel - 44);
    const height = box.y2 - box.y1;
    expect(firstPixel).toBeGreaterThanOrEqual(SLIDE_SAFE.top);
    expect(firstPixel + height).toBeLessThanOrEqual(SLIDE_SAFE.bottom);
    expect(placeBlock(box, 200, "cover").top).toBeLessThan(place.top);
  });
  it("rejects a block that is too tall or runs past the right margin", () => {
    expect(placeBlock({ x1: 96, x2: 700, y1: 230, y2: 1200 }, 200, "point").fits).toBe(false);
    expect(placeBlock({ x1: 96, x2: 1060, y1: 230, y2: 500 }, 200, "point").fits).toBe(false);
    expect(parseBbox("no box here")).toBeNull();
  });
  it("measures on plain black and draws on a per-pixel wash that is identical every time", () => {
    expect(slideMeasureArgs("/t/s.ass").join(" ")).toContain("ass=/t/s.ass,bbox");
    const args = slideRenderArgs({ assPath: "/t/s.ass", outPath: "/t/o.jpg", theme, barY: 400 });
    const graph = args[args.indexOf("-vf") + 1];
    expect(graph).toContain("geq=r=");
    expect(graph).not.toContain("gradients");
    expect(graph).toContain("drawbox=x=96:y=400");
    expect(graph.indexOf("drawbox")).toBeLessThan(graph.indexOf("ass="));
    expect(args.slice(-1)[0]).toBe("/t/o.jpg");
    expect(args.join(" ")).toContain("-frames:v 1");
    expect(slideRenderArgs({ assPath: "/t/s.ass", outPath: "/t/o.jpg", theme, barY: 400 })).toEqual(args);
  });
});

describe("the brand mark on a slide", () => {
  const base = { assPath: "/t/s.ass", outPath: "/t/o.jpg", theme, barY: 400 };
  it("goes in the corner at the kit's size and opacity", () => {
    const args = slideRenderArgs({ ...base, watermark: { path: "/t/wm.png", scale: 0.14, opacity: 0.85 } });
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(args).toContain("/t/wm.png");
    expect(graph).toContain(`scale=${Math.round(SLIDE_FRAME.width * 0.14)}:-1`);
    expect(graph).toContain("colorchannelmixer=aa=0.85");
    expect(graph).not.toContain("lutrgb");
  });
  it("is also drawn large and faint behind the text when it has a transparent background", () => {
    const args = slideRenderArgs({ ...base, watermark: { path: "/t/wm.png", scale: 0.14, opacity: 0.85, ghost: true } });
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("split=2");
    // Whole and centred: it is fitted inside a box, never cropped by the edge.
    expect(graph).toContain(`scale=w=${Math.round(SLIDE_FRAME.width * GHOST.width)}:h=${Math.round(SLIDE_FRAME.height * GHOST.height)}:force_original_aspect_ratio=decrease`);
    expect(graph).toContain("[ghost]overlay=(main_w-overlay_w)/2:(main_h-overlay_h)/2");
    expect(GHOST.width).toBeLessThan(1);
    expect(graph).toContain(`colorchannelmixer=aa=${GHOST.opacity}`);
    // Recoloured to the text colour, and placed under the words, not over them.
    expect(graph).toContain("lutrgb=r=255:g=255:b=255");
    expect(graph.indexOf("[ghost]overlay")).toBeLessThan(graph.indexOf("ass="));
    expect(GHOST.opacity).toBeLessThan(0.1);
  });
  it("only uses a mark as a background when it really is transparent", () => {
    expect(slideAlphaArgs("/t/wm.png").join(" ")).toContain("alphaextract,signalstats");
    expect(canGhost("frame:0 pts:0\nlavfi.signalstats.YAVG=41.5")).toBe(true);
    expect(canGhost("lavfi.signalstats.YAVG=255")).toBe(false); // a logo on a solid background
    expect(canGhost("")).toBe(false);
  });
});

describe("Hindi captions in videos", () => {
  const spec = (caption: string) => ({ width: 270, height: 480, fps: 30, backgroundColor: "#000000", accentColor: "#38bdf8", textColor: "#ffffff", headingFont: "Inter", audioUrl: "", musicUrl: null, watermark: null, scenes: [{ index: 0, caption, seconds: 3, mediaUrl: null, mediaKind: null }] }) as unknown as RenderSpec;
  const files = { scenePaths: [null], captionFiles: ["/t/c0.txt"], audioPath: "/t/a.mp3", watermarkPath: null, fontPath: "/f/regular.ttf", fontPathBold: "/f/bold.ttf", fontPathDevanagari: "/f/hindi.ttf", outPath: "/t/o.mp4" };
  const graph = (args: string[]) => args[args.indexOf("-filter_complex") + 1];
  it("uses the Hindi font for a caption with Hindi letters, and the usual one otherwise", () => {
    expect(graph(buildFfmpegArgs(spec("बस कुछ आदतें चाहिए"), files))).toContain("fontfile='/f/hindi.ttf'");
    expect(graph(buildFfmpegArgs(spec("Just a few habits"), files))).toContain("fontfile='/f/bold.ttf'");
  });
  it("falls back to the usual font when no Hindi font is installed", () => {
    expect(graph(buildFfmpegArgs(spec("बस कुछ आदतें चाहिए"), { ...files, fontPathDevanagari: undefined }))).toContain("fontfile='/f/bold.ttf'");
  });
});
