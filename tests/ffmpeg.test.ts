import { describe, expect, it } from "vitest";
import { buildFfmpegArgs, ffColor, type RenderFiles } from "@/lib/media/ffmpeg";
import type { RenderSpec } from "@/lib/media/render-spec";
import { fitScenesToAudio, VOICE_TAIL_SECONDS } from "@/lib/media/scenes";

const baseSpec = (over: Partial<RenderSpec> = {}): RenderSpec => ({
  width: 1080,
  height: 1920,
  fps: 30,
  backgroundColor: "#04050c",
  accentColor: "#38bdf8",
  textColor: "#ffffff",
  headingFont: "Inter",
  audioUrl: "audio",
  musicUrl: null,
  watermark: { url: "wm", position: "bottom_right", opacity: 0.85, scale: 0.14, margin: 0.04 },
  scenes: [
    { index: 0, caption: "Hook line", seconds: 3, mediaUrl: "a", mediaKind: "image" },
    { index: 1, caption: "Second", seconds: 4, mediaUrl: "b", mediaKind: "video" },
  ],
  ...over,
});

const files = (over: Partial<RenderFiles> = {}): RenderFiles => ({
  scenePaths: ["/t/a.jpg", "/t/b.mp4"],
  captionFiles: ["/t/c0.txt", "/t/c1.txt"],
  audioPath: "/t/voice.mp3",
  watermarkPath: "/t/wm.png",
  fontPath: "/t/font.ttf",
  outPath: "/t/out.mp4",
  ...over,
});

describe("ffColor", () => {
  it("maps #RRGGBB to FFmpeg 0xRRGGBB and rejects junk", () => {
    expect(ffColor("#38bdf8")).toBe("0x38bdf8");
    expect(ffColor("not-a-color")).toBe("0x000000");
  });
});

describe("buildFfmpegArgs", () => {
  it("produces a valid-looking two-scene graph with audio and watermark", () => {
    const args = buildFfmpegArgs(baseSpec(), files());
    const joined = args.join(" ");
    const graph = args[args.indexOf("-filter_complex") + 1];

    // Image scene (Ken Burns) reads a single frame; video scene is duration-limited.
    expect(joined).toContain("-loop 1 -i /t/a.jpg");
    expect(joined).toContain("-t 4 -i /t/b.mp4");
    // Scenes scaled/cropped to the frame and cross-dissolved (not hard-cut).
    expect(graph).toContain("scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920");
    expect(graph).toContain("xfade=transition=fade");
    expect(graph).toContain("fade=t=in:st=0");
    // Captions burned from files, colors converted.
    expect(graph).toContain("textfile='/t/c0.txt'");
    expect(graph).toContain("fontcolor=0xffffff");
    // Watermark overlaid bottom-right with opacity.
    expect(graph).toContain("colorchannelmixer=aa=0.85");
    expect(graph).toContain("overlay=main_w-overlay_w-43:main_h-overlay_h-43:format=auto[vout]");
    // Captions get an outline + shadow for readability (no box).
    expect(graph).toContain("borderw=");
    expect(graph).toContain("shadowx=2");
    // Final mapping: composited video + the loudness-normalized voiceover.
    expect(joined).toContain("-map [vout]");
    expect(graph).toContain("loudnorm=");
    expect(joined).toContain("-map [aout]");
    expect(joined).toContain("-preset veryfast -crf 20 -maxrate 8000k");
    expect(joined).toContain("-shortest");
    expect(args[0]).toBe("-y");
    expect(args[args.length - 1]).toBe("/t/out.mp4");
  });

  it("uses a branded background input when a scene has no media", () => {
    const spec = baseSpec({
      scenes: [{ index: 0, caption: "", seconds: 2, mediaUrl: null, mediaKind: null }],
      watermark: null,
    });
    const args = buildFfmpegArgs(spec, files({ scenePaths: [null], captionFiles: [null], watermarkPath: null }));
    const joined = args.join(" ");
    expect(joined).toContain("-f lavfi -t 2 -i color=c=0x04050c:s=1080x1920:r=30");
    // No caption → a passthrough; single scene → the faded stream is mapped.
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("null[v0]");
    expect(joined).toContain("-map [vfade]");
    expect(joined).toContain("-map [aout]");
  });

  it("gives still images a Ken Burns zoom, off when motion is disabled", () => {
    const withMotion = buildFfmpegArgs(baseSpec(), files());
    expect(withMotion[withMotion.indexOf("-filter_complex") + 1]).toContain("zoompan=");
    // Disable transitions too, so the scene isn't extended for the overlap.
    const noMotion = buildFfmpegArgs(baseSpec({ motion: false, transitions: false }), files());
    expect(noMotion.join(" ")).not.toContain("zoompan=");
    // Without Ken Burns the image is duration-limited on input again.
    expect(noMotion.join(" ")).toContain("-loop 1 -t 3 -i /t/a.jpg");
  });

  it("hard-cuts when transitions are disabled", () => {
    const graph = (() => {
      const a = buildFfmpegArgs(baseSpec({ transitions: false }), files());
      return a[a.indexOf("-filter_complex") + 1];
    })();
    expect(graph).toContain("concat=n=2:v=1:a=0[vcat]");
    expect(graph).not.toContain("xfade=");
  });

  it("mixes a music bed under the normalized voiceover when provided", () => {
    const graph = (() => {
      const a = buildFfmpegArgs(baseSpec({ musicUrl: "m" }), files({ musicPath: "/t/music.mp3" }));
      return a;
    })();
    const joined = graph.join(" ");
    // The bed loops, bounded to a few seconds past the video.
    expect(joined).toMatch(/-stream_loop -1 -t [\d.]+ -i \/t\/music\.mp3/);
    const fc = graph[graph.indexOf("-filter_complex") + 1];
    expect(fc).toContain("amix=inputs=2:duration=longest:normalize=0[aout]");
    expect(fc).toContain(`volume=`);
  });

  it("mixes the music first and the voice second, so the narration's last words are never dropped", () => {
    // amix throws away what its first input still has buffered when it ends,
    // and loudnorm only releases its final ~3 s at the end: voice-first lost them.
    const args = buildFfmpegArgs(baseSpec({ musicUrl: "m" }), files({ musicPath: "/t/music.mp3" }));
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).toContain("[a2][a1]amix=");
    expect(fc).not.toContain("[a1][a2]amix=");
    expect(fc).not.toContain("duration=first");
    const voice = fc.split(";").find((f) => f.endsWith("[a1]")) ?? "";
    const music = fc.split(";").find((f) => f.endsWith("[a2]")) ?? "";
    expect(voice).toContain("loudnorm=");
    expect(music).toContain("volume=0.12");
    // Both sides are brought to the same format before they meet.
    for (const side of [voice, music]) expect(side).toContain("aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo");
  });

  it("keeps the music input longer than the video, so the bed cannot run out early", () => {
    const spec = baseSpec({ musicUrl: "m" });
    const args = buildFfmpegArgs(spec, files({ musicPath: "/t/music.mp3" }));
    const bound = Number(args[args.indexOf("/t/music.mp3") - 2]);
    const total = spec.scenes.reduce((sum, sc) => sum + Math.max(1, sc.seconds), 0);
    expect(args[args.indexOf("/t/music.mp3") - 3]).toBe("-t");
    expect(bound).toBeGreaterThan(total + 1);
  });

  it("always encodes 48 kHz stereo audio, with or without music", () => {
    for (const args of [buildFfmpegArgs(baseSpec(), files()), buildFfmpegArgs(baseSpec({ musicUrl: "m" }), files({ musicPath: "/t/music.mp3" }))]) {
      expect(args[args.indexOf("-ar") + 1]).toBe("48000");
      expect(args[args.indexOf("-ac") + 1]).toBe("2");
    }
  });

  it("fades the music bed in at the start and out with the video", () => {
    const args = buildFfmpegArgs(baseSpec({ musicUrl: "m" }), files({ musicPath: "/t/music.mp3" }));
    const fc = args[args.indexOf("-filter_complex") + 1];
    const music = fc.split(";").find((f) => f.includes("volume=0.12")) ?? "";
    expect(music).toMatch(/afade=t=in:st=0:d=0\.800/);
    const out = /afade=t=out:st=([\d.]+):d=([\d.]+)\[a2\]/.exec(music);
    expect(out).not.toBeNull();
    // The fade-out ends exactly where the video's own closing fade ends.
    const videoFade = /fade=t=out:st=([\d.]+):d=([\d.]+)\[vfade\]/.exec(fc)!;
    expect(Number(out![1]) + Number(out![2])).toBeCloseTo(Number(videoFade[1]) + Number(videoFade[2]), 2);
  });

  it("leaves the audio graph untouched when there is no music", () => {
    const args = buildFfmpegArgs(baseSpec(), files());
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).not.toContain("afade");
    expect(fc).not.toContain("amix");
  });

  it("places the watermark per position", () => {
    const tl = buildFfmpegArgs(baseSpec({ watermark: { url: "w", position: "top_left", opacity: 0.5, scale: 0.1, margin: 0.05 } }), files());
    expect(tl.join(" ")).toContain("overlay=54:54:format=auto");
  });

  it("colour-grades and sharpens the owner's media by default", () => {
    const graph = (() => {
      const a = buildFfmpegArgs(baseSpec(), files());
      return a[a.indexOf("-filter_complex") + 1];
    })();
    expect(graph).toContain("eq=contrast=1.06:saturation=1.12");
    expect(graph).toContain("unsharp=");
  });

  it("skips the grade when enhance is off", () => {
    const a = buildFfmpegArgs(baseSpec({ enhance: false }), files());
    expect(a[a.indexOf("-filter_complex") + 1]).not.toContain("eq=contrast");
  });

  it("never grades a solid branded background", () => {
    const spec = baseSpec({ scenes: [{ index: 0, caption: "", seconds: 2, mediaUrl: null, mediaKind: null }], watermark: null });
    const a = buildFfmpegArgs(spec, files({ scenePaths: [null], captionFiles: [null], watermarkPath: null }));
    expect(a[a.indexOf("-filter_complex") + 1]).not.toContain("eq=contrast");
  });

  it("rejects mismatched inputs and empty scene lists", () => {
    expect(() => buildFfmpegArgs(baseSpec(), files({ scenePaths: ["/only-one.jpg"] }))).toThrow(/match the scene count/);
    expect(() => buildFfmpegArgs(baseSpec({ scenes: [] }), files({ scenePaths: [], captionFiles: [] }))).toThrow(/no scenes/);
  });
});

describe("fitting scenes to the recorded voice", () => {
  const plan = [
    { caption: "a", seconds: 2 },
    { caption: "b", seconds: 6 },
    { caption: "c", seconds: 4 },
  ];
  const total = (scenes: { seconds: number }[]) => scenes.reduce((sum, s) => sum + s.seconds, 0);

  it("shortens the plan when the voice reads faster, ending just after the last word", () => {
    const fitted = fitScenesToAudio(plan, 9);
    expect(total(fitted)).toBeCloseTo(9 + VOICE_TAIL_SECONDS, 1);
  });

  it("lengthens the plan when the voice reads slower, so the narration is never cut short", () => {
    const fitted = fitScenesToAudio(plan, 15);
    expect(total(fitted)).toBeCloseTo(15 + VOICE_TAIL_SECONDS, 1);
  });

  it("keeps each scene's share of the time, so captions stay with their words", () => {
    const fitted = fitScenesToAudio(plan, 18);
    expect(fitted[0].seconds).toBeCloseTo(3, 2);
    expect(fitted[1].seconds).toBeCloseTo(9, 2);
    expect(fitted.map((s) => s.caption)).toEqual(["a", "b", "c"]);
  });

  it("adds the closing pause to the last scene only, so earlier scenes are not pushed out of step", () => {
    const fitted = fitScenesToAudio(plan, 12);
    expect(fitted[0].seconds).toBe(2);
    expect(fitted[1].seconds).toBe(6);
    expect(fitted[2].seconds).toBeCloseTo(4 + VOICE_TAIL_SECONDS, 2);
  });

  it("never makes a scene shorter than a second", () => {
    expect(fitScenesToAudio(plan, 2).every((s) => s.seconds >= 1)).toBe(true);
  });

  it("leaves the plan alone when the voice length is unknown", () => {
    expect(fitScenesToAudio(plan, 0)).toBe(plan);
    expect(fitScenesToAudio([], 30)).toEqual([]);
  });
});

describe("a carousel's video", () => {
  const slides = baseSpec({
    watermark: null,
    scenes: [
      { index: 0, caption: "", seconds: 4, mediaUrl: "a", mediaKind: "image", fit: "contain" },
      { index: 1, caption: "", seconds: 5, mediaUrl: "b", mediaKind: "image", fit: "contain" },
    ],
  });
  const slideFiles = files({ scenePaths: ["/t/s0.jpg", "/t/s1.jpg"], captionFiles: [null, null], watermarkPath: null });

  it("shows each slide whole over a blurred copy of itself, without zooming or cropping it", () => {
    const args = buildFfmpegArgs(slides, slideFiles);
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("split=2[s0fg0][s0bg0]");
    expect(graph).toContain("[s0fg0]scale=1080:1920:force_original_aspect_ratio=decrease");
    expect(graph).toContain("boxblur=");
    expect(graph).toContain("overlay=(W-w)/2:(H-h)/2");
    expect(graph).not.toContain("zoompan");
    // The slide itself is never cut to fill the frame.
    expect(graph).not.toContain("[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920");
    // Each still is held for its scene (plus the cross-dissolve overlap).
    expect(args.join(" ")).toContain("-loop 1 -t 4.3 -i /t/s0.jpg");
    expect(graph).toContain("xfade=transition=fade");
  });

  it("is a valid graph that FFmpeg could run", () => {
    const graph = buildFfmpegArgs(slides, slideFiles)[buildFfmpegArgs(slides, slideFiles).indexOf("-filter_complex") + 1];
    // Every label made is used once.
    const made = [...graph.matchAll(/\[(s\d+(?:fg0|bg0|fg|bg|pre))\]/g)].map((m) => m[1]);
    for (const label of new Set(made)) expect(made.filter((l) => l === label)).toHaveLength(2);
  });
});

describe("the owner as presenter", () => {
  const presenter = { hookSeconds: 3, circleStart: 2.96, circle: { x: 54, y: 230, d: 324, ring: 6 }, ring: "#38bdf8" };
  const graphOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];
  const both = { presenterHookPath: "/t/hook.mp4", presenterCirclePath: "/t/circle.mp4" };

  it("fills the frame for the hook, then sits in a ringed circle", () => {
    const args = buildFfmpegArgs(baseSpec({ presenter }), files({ ...both, captionsAssPath: "/t/c.ass" }));
    const graph = graphOf(args);
    // The hook and the close-up are two more inputs, after the scenes.
    expect(args.join(" ")).toContain("-i /t/hook.mp4 -i /t/circle.mp4");
    // Full screen until the hook ends, then a dissolve as long as the scenes' own.
    expect(graph).toContain("trim=end=3.300");
    expect(graph).toContain("fade=t=out:st=3.000:d=0.300:alpha=1[pvhook]");
    expect(graph).toMatch(/\]\[pvhook\]overlay=0:0/);
    // No caption band over the owner while they fill the frame.
    expect(graph).toContain("between(t,0,3.000)");
    // The close-up starts where its file begins, already cut to the circle's size.
    expect(graph).toContain("setpts=PTS-STARTPTS+2.960/TB,fps=30,scale=324:324");
    expect(graph).toContain("alphamerge");
    expect(graph).toContain("geq=r='56':g='189':b='248'");
    expect(graph).toContain("overlay=48:224:format=auto:eof_action=pass:enable='gte(t,3.000)'[vpring]");
    // Its last frame holds if the video runs a little longer than the voice.
    expect(graph).toContain("[vpring][pcircle]overlay=54:230:format=auto:eof_action=repeat");
    // The circle goes on after the captions, so it stays above them, and before the final fade.
    expect(graph.indexOf("[pcircle]overlay")).toBeGreaterThan(graph.indexOf("ass=/t/c.ass"));
    expect(graph).toContain("[vpres]fade=t=in");
  });

  it("works in wide (16:9) videos too", () => {
    const wide = { ...presenter, hookSeconds: 4, circleStart: 3.96, circle: { x: 1592, y: 606, d: 280, ring: 6 } };
    const graph = graphOf(buildFfmpegArgs(baseSpec({ presenter: wide, width: 1920, height: 1080 }), files(both)));
    expect(graph).toContain("scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080");
    expect(graph).toContain("[vpring][pcircle]overlay=1592:606");
  });

  it("goes straight to the circle when there is no hook", () => {
    const graph = graphOf(buildFfmpegArgs(baseSpec({ presenter: { ...presenter, hookSeconds: 0, circleStart: 0 } }), files(both)));
    expect(graph).not.toContain("[pvhook]");
    expect(graph).toContain("enable='gte(t,0.000)'");
    expect(graph).not.toContain("fade=t=in:st=0.000:d=0.300:alpha=1[pring]");
  });

  it("never runs the hook past the end of the video", () => {
    const graph = graphOf(buildFfmpegArgs(baseSpec({ presenter: { ...presenter, hookSeconds: 60 } }), files(both)));
    expect(graph).not.toContain("st=60.000");
  });

  it("leaves out whichever file is missing", () => {
    const none = buildFfmpegArgs(baseSpec({ presenter }), files());
    expect(none.join(" ")).not.toContain("/t/hook.mp4");
    expect(graphOf(none)).not.toContain("pcircle");
    expect(graphOf(none)).not.toContain("pvhook");
    const hookOnly = graphOf(buildFfmpegArgs(baseSpec({ presenter }), files({ presenterHookPath: "/t/hook.mp4" })));
    expect(hookOnly).toContain("[pvhook]");
    expect(hookOnly).not.toContain("pcircle");
    const circleOnly = graphOf(buildFfmpegArgs(baseSpec({ presenter }), files({ presenterCirclePath: "/t/circle.mp4" })));
    expect(circleOnly).not.toContain("[pvhook]");
    expect(circleOnly).toContain("enable='gte(t,2.960)'");
  });
});
