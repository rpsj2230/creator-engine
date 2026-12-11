import { describe, expect, it } from "vitest";
import { COVER_FRAME, COVER_SAFE, coverPlan, styledCoverArgs, styledCoverAss, THUMBNAIL_FRAME, type CoverFrame, type CoverPlan } from "@/lib/media/cover";
import { BUILT_IN_STYLES, COVER_BACKDROPS, COVER_KEYS, COVER_SIDES, COVER_TONES, COVER_WORDS, COVER_YOU, fixStyle } from "@/lib/media/cover-style-core";
import type { FacePlace } from "@/lib/media/presenter-core";

// Faces as the worker measures them on a calm frame (a 9:16 still) and on
// its cut-out (head and shoulders, cut at both sides).
const STILL: FacePlace = { x: 0.45, y: 0.28, size: 0.17, width: 1080, height: 1920 };
const CUTOUT: FacePlace = { x: 0.45, y: 0.5, size: 0.35, width: 1080, height: 915, cutLeft: true, cutRight: true };
const THEME = { accent: "#38bdf8", text: "#ffffff", font: "Anton", hindiFont: "Noto Sans Devanagari" };
const FRAMES: [string, CoverFrame][] = [
  ["vertical", COVER_FRAME],
  ["wide", THUMBNAIL_FRAME],
];

const plans = (frame: CoverFrame) => BUILT_IN_STYLES.map((s) => ({ key: s.key, plan: coverPlan(s.spec, frame, { still: STILL, cutout: CUTOUT }) as CoverPlan }));

// Where the face lands on the cover, from a placed picture.
function faceOnCover(plan: CoverPlan): { x: number; y: number; half: number } | null {
  if (plan.person) {
    const { x, y, width, height } = plan.person;
    return { x: x + CUTOUT.x * width, y: y + CUTOUT.y * height, half: (CUTOUT.size * height) / 2 };
  }
  const placed = plan.photo;
  if (placed) return { x: placed.x + STILL.x * placed.width, y: placed.y + STILL.y * placed.height, half: (STILL.size * placed.height) / 2 };
  return null;
}

describe("planning a styled cover", () => {
  it("plans all ten styles in both sizes", () => {
    for (const [, frame] of FRAMES) for (const { key, plan } of plans(frame)) expect(plan, key).not.toBeNull();
  });

  it("needs the face of the picture the style uses", () => {
    const cut = fixStyle({ you: "cutout" });
    const photo = fixStyle({ you: "photo" });
    expect(coverPlan(cut, COVER_FRAME, { still: STILL, cutout: null })).toBeNull();
    expect(coverPlan(photo, COVER_FRAME, { still: null, cutout: CUTOUT })).toBeNull();
    expect(coverPlan(cut, COVER_FRAME, { cutout: CUTOUT })).not.toBeNull();
  });

  it("keeps the words on the cover, and on a vertical cover inside the middle every crop shows", () => {
    for (const [name, frame] of FRAMES)
      for (const { key, plan } of plans(frame)) {
        const w = plan.words;
        expect(w.left, `${name} ${key}`).toBeGreaterThanOrEqual(0);
        expect(w.right, `${name} ${key}`).toBeLessThanOrEqual(frame.width);
        expect(w.top, `${name} ${key}`).toBeGreaterThanOrEqual(0);
        expect(w.bottom, `${name} ${key}`).toBeLessThanOrEqual(frame.height);
        expect(w.bottom - w.top, `${name} ${key}`).toBeGreaterThan(frame.height * 0.12);
        expect(w.right - w.left, `${name} ${key}`).toBeGreaterThan(frame.width * 0.3);
        if (name === "vertical") {
          expect(w.top, key).toBeGreaterThanOrEqual(COVER_SAFE.top - 60);
          expect(w.bottom, key).toBeLessThanOrEqual(COVER_SAFE.bottom + 60);
        }
      }
  });

  it("keeps the face clear of the words, except where they go behind the owner", () => {
    for (const [name, frame] of FRAMES)
      for (const { key, plan } of plans(frame)) {
        const face = faceOnCover(plan);
        if (!face || plan.spec.behind) continue;
        const w = plan.words;
        const across = face.x > w.left && face.x < w.right;
        const down = face.y + face.half > w.top && face.y - face.half < w.bottom;
        expect(across && down, `${name} ${key}: face at ${Math.round(face.x)},${Math.round(face.y)}`).toBe(false);
      }
  });

  it("keeps the face on the cover and of a readable size", () => {
    for (const [name, frame] of FRAMES)
      for (const { key, plan } of plans(frame)) {
        const face = faceOnCover(plan);
        if (!face) continue;
        expect(face.x, `${name} ${key}`).toBeGreaterThan(0);
        expect(face.x, `${name} ${key}`).toBeLessThan(frame.width);
        expect(face.y - face.half, `${name} ${key}`).toBeGreaterThan(0);
        expect(face.half * 2, `${name} ${key}`).toBeGreaterThan(frame.height * 0.1);
      }
  });

  it("stands a cut-out on the bottom edge", () => {
    for (const [, frame] of FRAMES)
      for (const { key, plan } of plans(frame)) if (plan.person) expect(plan.person.y + plan.person.height, key).toBeGreaterThanOrEqual(frame.height - 2);
  });

  it("puts a landscape thumbnail's words and watermark on the side away from the owner", () => {
    for (const { key, plan } of plans(THUMBNAIL_FRAME)) {
      const face = faceOnCover(plan) ?? (plan.circle ? { x: plan.circle.cx } : plan.card ? { x: plan.card.cx } : null);
      if (!face) continue;
      const wordsMiddle = (plan.words.left + plan.words.right) / 2;
      const ownerLeft = face.x < THUMBNAIL_FRAME.width / 2;
      expect(wordsMiddle < THUMBNAIL_FRAME.width / 2, key).toBe(!ownerLeft);
      expect(plan.watermark, key).toBe(ownerLeft ? "bottom_right" : "bottom_left");
    }
  });

  it("uses dark words on the accent colour, light words elsewhere", () => {
    const byKey = Object.fromEntries(plans(COVER_FRAME).map((p) => [p.key, p.plan]));
    expect(byKey.pop.ink).toBe("dark");
    expect(byKey.fade.ink).toBe("light");
    expect(byKey.left.ink).toBe("light");
  });

  it("plans every combination of parts without failing", () => {
    for (const you of COVER_YOU)
      for (const side of COVER_SIDES)
        for (const words of COVER_WORDS)
          for (const backdrop of COVER_BACKDROPS)
            for (const tone of COVER_TONES)
              for (const keys of COVER_KEYS)
                for (const [, frame] of FRAMES) {
                  const spec = fixStyle({ you, side, words, backdrop, tone, keys, behind: true });
                  const plan = coverPlan(spec, frame, { still: STILL, cutout: CUTOUT });
                  expect(plan).not.toBeNull();
                  expect(Number.isFinite(plan!.words.top + plan!.words.bottom + plan!.words.left + plan!.words.right)).toBe(true);
                }
  });
});

describe("drawing a styled cover", () => {
  const args = (plan: CoverPlan, over: Partial<Parameters<typeof styledCoverArgs>[0]> = {}) =>
    styledCoverArgs({
      plan,
      still: plan.photo || plan.blur || plan.crop ? { path: "/job/still.jpg" } : null,
      cutout: plan.person ? { path: "/job/cutout.png" } : null,
      assPath: "/job/cover.ass",
      fontsDir: "/fonts",
      background: "#04050c",
      accent: "#38bdf8",
      outPath: "/job/cover.jpg",
      ...over,
    });
  const graph = (a: string[]) => a[a.indexOf("-filter_complex") + 1];

  it("reads each picture once, and only the ones the style needs", () => {
    for (const [, frame] of FRAMES)
      for (const { key, plan } of plans(frame)) {
        const a = args(plan);
        expect(a.filter((x) => x === "/job/still.jpg").length, key).toBe(plan.photo || plan.blur || plan.crop ? 1 : 0);
        expect(a.filter((x) => x === "/job/cutout.png").length, key).toBe(plan.person ? 1 : 0);
        expect(a.at(-1)).toBe("/job/cover.jpg");
      }
  });

  it("paints on a canvas FFmpeg can lay a soft shadow on, and ends as a JPEG frame", () => {
    for (const { key, plan } of plans(COVER_FRAME)) {
      const g = graph(args(plan));
      expect(g, key).toMatch(/(^|;)[^;]*format=yuv444p[^;]*\[c0\]/);
      expect(g.endsWith("format=yuv420p[fin]"), key).toBe(true);
      expect(args(plan), key).toContain("[fin]");
    }
  });

  it("draws the words behind the owner only in that style", () => {
    for (const { key, plan } of plans(COVER_FRAME)) {
      if (!plan.person) continue;
      const g = graph(args(plan));
      const words = g.indexOf("ass=/job/cover.ass");
      const person = g.indexOf("[2:v]") >= 0 ? g.indexOf("[2:v]") : g.indexOf("[1:v]");
      expect(words, key).toBeGreaterThan(0);
      expect(person, key).toBeGreaterThan(0);
      if (plan.spec.behind) expect(words, key).toBeLessThan(g.lastIndexOf("overlay"));
      else expect(words, key).toBeGreaterThan(g.lastIndexOf("overlay"));
    }
  });

  it("turns black and white and brand duotone into colour filters", () => {
    const byKey = Object.fromEntries(plans(COVER_FRAME).map((p) => [p.key, p.plan]));
    expect(graph(args(byKey.mono))).toContain("colorchannelmixer");
    expect(graph(args(byKey.duotone))).toContain("lutrgb");
    expect(graph(args(byKey.fade))).not.toContain("lutrgb");
  });

  it("adds the watermark, on a thumbnail in the corner the plan chose", () => {
    const wide = plans(THUMBNAIL_FRAME).find((p) => p.key === "left")!.plan;
    const a = args(wide, { watermark: { path: "/job/mark.png", position: "bottom_left", scale: 0.15, opacity: 0.9, margin: 40 } });
    expect(a).toContain("/job/mark.png");
    // The owner is on the left, so the mark moves to the bottom right.
    expect(wide.watermark).toBe("bottom_right");
    expect(graph(a)).toMatch(/overlay=W-w-\d+:H-h-\d+|overlay=main_w-overlay_w/);
  });

  it("writes the words, the label and the key words for the style", () => {
    const byKey = Object.fromEntries(plans(COVER_FRAME).map((p) => [p.key, p.plan]));
    const light = styledCoverAss("RAG in five minutes", THEME, byKey.fade, { label: "AI DECODED", keys: ["RAG"], background: "#04050c" });
    expect(light).toContain("RAG");
    expect(light).toContain("AI DECODED");
    expect(light).toContain("PlayResX: 1080");
    const dark = styledCoverAss("RAG in five minutes", THEME, byKey.pop, { label: "AI DECODED", keys: ["RAG"], background: "#04050c" });
    // Dark words on the accent colour: the background colour (BGR in ASS) is used for the ink.
    expect(dark).toContain("&H0C0504&");
  });
});
