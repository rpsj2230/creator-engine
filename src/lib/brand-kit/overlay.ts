// Where branding sits on an image or video frame. Pure, so the placement is
// tested without any renderer, and the same numbers drive the live preview and
// the real FFmpeg/Remotion overlay later.

export type WatermarkPosition = "top_left" | "top_right" | "bottom_left" | "bottom_right";

export type WatermarkSettings = {
  enabled: boolean;
  position: WatermarkPosition;
  opacity: number; // 0..1
  scale: number; // watermark width as a fraction of the frame width
  margin: number; // gap from the edges as a fraction of the frame width
};

export type Box = { x: number; y: number; width: number; height: number };

// Pixel box for the watermark, given the frame size and the logo's own aspect
// ratio (height / width). Clamped so it can never fall off the frame.
export function watermarkBox(
  frame: { width: number; height: number },
  logoAspect: number,
  s: Pick<WatermarkSettings, "position" | "scale" | "margin">,
): Box {
  const width = Math.round(frame.width * clamp(s.scale, 0.02, 0.5));
  const height = Math.round(width * clamp(logoAspect, 0.05, 20));
  const margin = Math.round(frame.width * clamp(s.margin, 0, 0.2));
  const right = Math.max(0, frame.width - width - margin);
  const bottom = Math.max(0, frame.height - height - margin);
  const left = s.position === "top_left" || s.position === "bottom_left";
  const top = s.position === "top_left" || s.position === "top_right";
  return { x: left ? margin : right, y: top ? margin : bottom, width, height };
}

// The same placement as CSS percentages, for the in-app preview.
export function watermarkCssPercent(logoAspect: number, s: Pick<WatermarkSettings, "position" | "scale" | "margin">) {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const widthPct = round(clamp(s.scale, 0.02, 0.5) * 100);
  const marginPct = round(clamp(s.margin, 0, 0.2) * 100);
  const left = s.position === "top_left" || s.position === "bottom_left";
  const top = s.position === "top_left" || s.position === "top_right";
  return {
    widthPct,
    aspect: clamp(logoAspect, 0.05, 20),
    insetX: marginPct,
    insetY: marginPct,
    side: (left ? "left" : "right") as "left" | "right",
    vertical: (top ? "top" : "bottom") as "top" | "bottom",
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Platform frame sizes the renderer targets.
export const FRAME_SIZES = {
  vertical: { width: 1080, height: 1920 }, // Reels, Shorts, Stories
  square: { width: 1080, height: 1080 }, // feed image / carousel
  wide: { width: 1920, height: 1080 }, // YouTube landscape
  thumbnail: { width: 1280, height: 720 },
} as const;
export type FrameName = keyof typeof FRAME_SIZES;
