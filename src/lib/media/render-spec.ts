// A render spec: everything the video worker needs to assemble one post, with
// no secrets. The worker reads it and runs FFmpeg. Pure and tested, so the shape
// is reliable even though the render itself runs elsewhere.
import type { WatermarkPosition } from "@/lib/brand-kit/overlay";

export type RenderScene = {
  index: number;
  caption: string;
  seconds: number;
  // A source clip or image for this scene; null means a plain branded background.
  mediaUrl: string | null;
  mediaKind: "image" | "video" | null;
  // "contain" shows the whole picture (a carousel slide, whose words must not
  // be cut off) over a blurred, enlarged copy of itself; the default fills
  // the frame and crops what does not fit.
  fit?: "cover" | "contain";
  // A whiteboard scene: no dark caption band behind it (its words are on the board).
  bare?: boolean;
  // How long the scene's clip is, when known, so shorter cuts take later moments of it.
  mediaSeconds?: number | null;
};

export type RenderSpec = {
  width: number;
  height: number;
  fps: number;
  // Apply an automatic colour grade + sharpen to the owner's clips/images so
  // they look polished and on-brand rather than raw. Defaults to on.
  enhance?: boolean;
  // Gentle Ken Burns zoom on still images (defaults to on when enhance is on).
  motion?: boolean;
  // Cross-dissolve between scenes (defaults to on for 2+ scenes).
  transitions?: boolean;
  backgroundColor: string;
  accentColor: string;
  textColor: string;
  headingFont: string;
  audioUrl: string;
  musicUrl: string | null;
  // How loud the music is, from 0 to 1. Left out, it sits quietly under the
  // voice; a video with no voice sets it higher.
  musicVolume?: number;
  watermark: { url: string; position: WatermarkPosition; opacity: number; scale: number; margin: number } | null;
  scenes: RenderScene[];
  // Faster editing (see pace.ts): footage and picture scenes cut into shorter
  // shots, punch-ins on key words, a soft whoosh at each scene change, and a
  // quick push between scenes. Left out, none of it.
  pace?: { cuts?: boolean; punchIns?: { start: number; end: number }[]; whoosh?: boolean } | null;
  // The owner as presenter (presenter-core.ts): their lip-synced video fills
  // the frame for the hook, then sits in a ringed circle to the end.
  // `circleStart` is when the round close-up's file begins, in seconds from
  // the video's start (at or just before the hook's end).
  presenter?: {
    hookSeconds: number;
    circleStart: number;
    circle: { x: number; y: number; d: number; ring: number };
    ring: string;
  } | null;
};

export type SceneInput = { caption: string; seconds: number; mediaUrl?: string | null; mediaKind?: "image" | "video" | null };

export function buildRenderSpec(input: {
  frame: { width: number; height: number };
  fps?: number;
  kit: {
    background_color: string;
    accent_color: string;
    text_color: string;
    heading_font: string;
    watermark_enabled: boolean;
    watermark_position: WatermarkPosition;
    watermark_opacity: number;
    watermark_scale: number;
    watermark_margin: number;
  };
  audioUrl: string;
  musicUrl?: string | null;
  watermarkUrl?: string | null;
  scenes: SceneInput[];
}): RenderSpec {
  return {
    width: input.frame.width,
    height: input.frame.height,
    fps: input.fps ?? 30,
    backgroundColor: input.kit.background_color,
    accentColor: input.kit.accent_color,
    textColor: input.kit.text_color,
    headingFont: input.kit.heading_font,
    audioUrl: input.audioUrl,
    musicUrl: input.musicUrl ?? null,
    watermark:
      input.kit.watermark_enabled && input.watermarkUrl
        ? {
            url: input.watermarkUrl,
            position: input.kit.watermark_position,
            opacity: input.kit.watermark_opacity,
            scale: input.kit.watermark_scale,
            margin: input.kit.watermark_margin,
          }
        : null,
    scenes: input.scenes.map((s, index) => ({
      index,
      caption: s.caption,
      seconds: Math.max(1, Math.round(s.seconds * 10) / 10),
      mediaUrl: s.mediaUrl ?? null,
      mediaKind: s.mediaKind ?? null,
    })),
  };
}
