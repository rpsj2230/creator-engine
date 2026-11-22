// Builds the FFmpeg argument list that assembles one post into a vertical MP4:
// each scene's clip or image is scaled to cover and cropped to the 9:16 frame,
// the caption is burned in from a text file (so no escaping can break it), the
// scenes are concatenated, the brand watermark is overlaid, and the voiceover
// is muxed in. Pure and tested: the worker supplies local file paths and runs
// the args, but the graph itself is built and checked here.
import type { RenderSpec } from "./render-spec";
import type { WatermarkPosition } from "@/lib/brand-kit/overlay";

export type RenderFiles = {
  // Local path to each scene's media, or null for a plain branded background.
  scenePaths: (string | null)[];
  // Local path to each scene's caption text file, or null for no caption.
  captionFiles: (string | null)[];
  audioPath: string;
  watermarkPath: string | null;
  fontPath: string;
  outPath: string;
};

// FFmpeg colors use 0xRRGGBB; the kit stores #RRGGBB.
export function ffColor(hex: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? `0x${hex.slice(1)}` : "0x000000";
}

function overlayXY(position: WatermarkPosition, margin: number): { x: string; y: string } {
  const m = Math.max(0, Math.round(margin));
  const left = position === "top_left" || position === "bottom_left";
  const top = position === "top_left" || position === "top_right";
  return {
    x: left ? `${m}` : `main_w-overlay_w-${m}`,
    y: top ? `${m}` : `main_h-overlay_h-${m}`,
  };
}

export function buildFfmpegArgs(spec: RenderSpec, files: RenderFiles): string[] {
  const { width: W, height: H, fps } = spec;
  const scenes = spec.scenes;
  if (scenes.length === 0) throw new Error("Cannot render a video with no scenes.");
  if (files.scenePaths.length !== scenes.length || files.captionFiles.length !== scenes.length) {
    throw new Error("Scene media and caption file lists must match the scene count.");
  }

  const inputArgs: string[] = [];
  const filters: string[] = [];
  let inputIndex = 0;

  // One input per scene, with the options that fix its duration.
  scenes.forEach((scene, i) => {
    const dur = Math.max(1, scene.seconds);
    const path = files.scenePaths[i];
    const kind = scene.mediaKind;
    if (!path || kind === null) {
      // A solid branded background for the scene's duration.
      inputArgs.push("-f", "lavfi", "-t", String(dur), "-i", `color=c=${ffColor(spec.backgroundColor)}:s=${W}x${H}:r=${fps}`);
    } else if (kind === "image") {
      inputArgs.push("-loop", "1", "-t", String(dur), "-i", path);
    } else {
      // Read only the first `dur` seconds of the clip.
      inputArgs.push("-t", String(dur), "-i", path);
    }
    const idx = inputIndex++;
    const pre = `s${i}pre`;
    const hasMedia = Boolean(path) && kind !== null;
    // Scale to cover and crop to the vertical frame.
    const chain = [`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, `setsar=1`, `fps=${fps}`, `format=yuv420p`];
    // Improve the owner's raw media: a subtle, consistent colour grade and a
    // light sharpen. Skipped for solid branded backgrounds (nothing to grade).
    if (hasMedia && spec.enhance !== false) {
      chain.push("eq=contrast=1.06:saturation=1.12:brightness=0.02", "unsharp=5:5:0.4:5:5:0.0");
    }
    chain.push(`trim=duration=${dur}`, `setpts=PTS-STARTPTS`);
    filters.push(`[${idx}:v]${chain.join(",")}[${pre}]`);
    const caption = files.captionFiles[i];
    if (caption) {
      const fontSize = Math.round(W * 0.05);
      const border = Math.round(W * 0.02);
      const lineSpacing = Math.round(W * 0.012);
      const y = Math.round(H * 0.7);
      filters.push(
        `[${pre}]drawtext=fontfile='${files.fontPath}':textfile='${caption}':fontcolor=${ffColor(spec.textColor)}:fontsize=${fontSize}:` +
          `box=1:boxcolor=${ffColor(spec.backgroundColor)}@0.55:boxborderw=${border}:line_spacing=${lineSpacing}:` +
          `x=(w-text_w)/2:y=${y}[v${i}]`,
      );
    } else {
      filters.push(`[${pre}]null[v${i}]`);
    }
  });

  // Concatenate the scenes into one stream.
  const concatInputs = scenes.map((_, i) => `[v${i}]`).join("");
  filters.push(`${concatInputs}concat=n=${scenes.length}:v=1:a=0[vcat]`);

  // The voiceover is the next input.
  const audioIndex = inputIndex++;
  inputArgs.push("-i", files.audioPath);

  // The watermark, overlaid once on the concatenated video.
  let videoOut = "vcat";
  if (spec.watermark && files.watermarkPath) {
    const wmIndex = inputIndex++;
    inputArgs.push("-i", files.watermarkPath);
    const wmWidth = Math.max(8, Math.round(W * spec.watermark.scale));
    const opacity = Math.min(1, Math.max(0, spec.watermark.opacity));
    const margin = W * spec.watermark.margin;
    const { x, y } = overlayXY(spec.watermark.position, margin);
    filters.push(`[${wmIndex}:v]scale=${wmWidth}:-1,format=rgba,colorchannelmixer=aa=${opacity}[wm]`);
    filters.push(`[vcat][wm]overlay=${x}:${y}:format=auto[vout]`);
    videoOut = "vout";
  }

  return [
    "-y",
    ...inputArgs,
    "-filter_complex",
    filters.join(";"),
    "-map",
    `[${videoOut}]`,
    "-map",
    `${audioIndex}:a`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(fps),
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-shortest",
    "-movflags",
    "+faststart",
    files.outPath,
  ];
}
