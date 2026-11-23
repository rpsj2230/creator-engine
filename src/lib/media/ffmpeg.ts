// Builds the FFmpeg argument list that assembles one post into a vertical MP4:
// each scene's clip or image is scaled to cover and cropped to the 9:16 frame,
// still images get a gentle Ken Burns zoom, the caption is burned in from a text
// file (so no escaping can break it), scenes are joined with short cross-dissolves
// (duration-compensated so audio never desyncs), the brand watermark is overlaid,
// the loudness-normalized voiceover is muxed in over an optional music bed, and a
// soft fade opens and closes the video. Pure and tested: the worker supplies local
// file paths and runs the args, but the graph is built and checked here.
import type { RenderSpec } from "./render-spec";
import type { WatermarkPosition } from "@/lib/brand-kit/overlay";

export type RenderFiles = {
  // Local path to each scene's media, or null for a plain branded background.
  scenePaths: (string | null)[];
  // Local path to each scene's caption text file, or null for no caption.
  captionFiles: (string | null)[];
  audioPath: string;
  watermarkPath: string | null;
  // Optional background-music track (looped, mixed low under the narration).
  musicPath?: string | null;
  fontPath: string;
  // A bold font for captions; falls back to fontPath when not given.
  fontPathBold?: string;
  outPath: string;
};

const TRANSITION = 0.3; // cross-dissolve length, seconds
const FADE = 0.4; // open/close fade, seconds
const MUSIC_VOLUME = 0.12;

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
  const n = scenes.length;
  if (n === 0) throw new Error("Cannot render a video with no scenes.");
  if (files.scenePaths.length !== n || files.captionFiles.length !== n) {
    throw new Error("Scene media and caption file lists must match the scene count.");
  }

  const enhance = spec.enhance !== false;
  const motionOn = enhance && spec.motion !== false;
  const transitionsOn = spec.transitions !== false && n >= 2;
  const t = transitionsOn ? TRANSITION : 0;
  const captionFont = files.fontPathBold || files.fontPath;

  const durs = scenes.map((s) => Math.max(1, s.seconds));
  const totalD = durs.reduce((sum, d) => sum + d, 0);

  const inputArgs: string[] = [];
  const filters: string[] = [];
  const sceneLabels: string[] = [];
  let inputIndex = 0;

  scenes.forEach((scene, i) => {
    const d = durs[i];
    // Extend every scene but the last by the overlap, so the cross-dissolves
    // cancel out and the final length still equals the sum of scene durations.
    const a = transitionsOn && i < n - 1 ? d + t : d;
    const path = files.scenePaths[i];
    const kind = scene.mediaKind;
    const hasMedia = Boolean(path) && kind !== null;
    const kenBurns = hasMedia && kind === "image" && motionOn;

    if (!hasMedia) {
      inputArgs.push("-f", "lavfi", "-t", String(a), "-i", `color=c=${ffColor(spec.backgroundColor)}:s=${W}x${H}:r=${fps}`);
    } else if (kind === "image") {
      // Ken Burns reads a single frame (no -t) and lets zoompan generate motion.
      if (kenBurns) inputArgs.push("-loop", "1", "-i", path as string);
      else inputArgs.push("-loop", "1", "-t", String(a), "-i", path as string);
    } else {
      inputArgs.push("-t", String(a), "-i", path as string);
    }
    const idx = inputIndex++;

    const chain = [`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, `setsar=1`];
    if (!kenBurns) chain.push(`fps=${fps}`); // zoompan sets fps itself
    chain.push(`format=yuv420p`);
    if (hasMedia && enhance) chain.push("eq=contrast=1.06:saturation=1.12:brightness=0.02", "unsharp=5:5:0.4:5:5:0.0");
    if (kenBurns) {
      const frames = Math.max(1, Math.round(a * fps));
      const step = (0.1 / frames).toFixed(6); // ~10% zoom across the scene
      chain.push(
        `zoompan=z='min(zoom+${step},1.10)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`,
      );
    }
    chain.push(`trim=duration=${a}`, `setpts=PTS-STARTPTS`);
    const pre = `s${i}pre`;
    filters.push(`[${idx}:v]${chain.join(",")}[${pre}]`);

    const label = `v${i}`;
    const caption = files.captionFiles[i];
    if (caption) {
      const fontSize = Math.round(W * 0.058);
      const border = Math.max(2, Math.round(W * 0.004));
      const lineSpacing = Math.round(W * 0.012);
      const y = Math.round(H * 0.66);
      filters.push(
        `[${pre}]drawtext=fontfile='${captionFont}':textfile='${caption}':fontcolor=${ffColor(spec.textColor)}:fontsize=${fontSize}:` +
          `borderw=${border}:bordercolor=0x000000:shadowcolor=0x000000:shadowx=2:shadowy=2:line_spacing=${lineSpacing}:` +
          `x=(w-text_w)/2:y=${y}[${label}]`,
      );
    } else {
      filters.push(`[${pre}]null[${label}]`);
    }
    sceneLabels.push(label);
  });

  // Join the scenes: cross-dissolve when enabled, else a hard concat.
  let assembled: string;
  if (transitionsOn) {
    let acc = durs[0] + t; // length of scene 0 (extended)
    let prev = sceneLabels[0];
    for (let k = 1; k < n; k++) {
      const out = k === n - 1 ? "vasm" : `xf${k}`;
      const offset = (acc - t).toFixed(3);
      filters.push(`[${prev}][${sceneLabels[k]}]xfade=transition=fade:duration=${t}:offset=${offset}[${out}]`);
      const aK = k < n - 1 ? durs[k] + t : durs[k];
      acc = acc + aK - t;
      prev = out;
    }
    assembled = "vasm";
  } else if (n === 1) {
    assembled = sceneLabels[0];
  } else {
    filters.push(`${sceneLabels.map((l) => `[${l}]`).join("")}concat=n=${n}:v=1:a=0[vcat]`);
    assembled = "vcat";
  }

  // A soft open/close fade (does not change the total duration).
  filters.push(`[${assembled}]fade=t=in:st=0:d=${FADE},fade=t=out:st=${Math.max(0, totalD - FADE).toFixed(3)}:d=${FADE}[vfade]`);
  let videoOut = "vfade";

  if (spec.watermark && files.watermarkPath) {
    const wmIndex = inputIndex++;
    inputArgs.push("-i", files.watermarkPath);
    const wmWidth = Math.max(8, Math.round(W * spec.watermark.scale));
    const opacity = Math.min(1, Math.max(0, spec.watermark.opacity));
    const margin = W * spec.watermark.margin;
    const { x, y } = overlayXY(spec.watermark.position, margin);
    filters.push(`[${wmIndex}:v]scale=${wmWidth}:-1,format=rgba,colorchannelmixer=aa=${opacity}[wm]`);
    filters.push(`[vfade][wm]overlay=${x}:${y}:format=auto[vout]`);
    videoOut = "vout";
  }

  // Voiceover: loudness-normalized, over an optional looped music bed.
  const audioIndex = inputIndex++;
  inputArgs.push("-i", files.audioPath);
  if (spec.musicUrl && files.musicPath) {
    const musicIndex = inputIndex++;
    inputArgs.push("-stream_loop", "-1", "-i", files.musicPath);
    filters.push(`[${audioIndex}:a]loudnorm=I=-16:TP=-1.5:LRA=11[a1]`);
    filters.push(`[${musicIndex}:a]volume=${MUSIC_VOLUME}[a2]`);
    filters.push(`[a1][a2]amix=inputs=2:duration=first:normalize=0[aout]`);
  } else {
    filters.push(`[${audioIndex}:a]loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
  }

  return [
    "-y",
    ...inputArgs,
    "-filter_complex",
    filters.join(";"),
    "-map",
    `[${videoOut}]`,
    "-map",
    "[aout]",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "19",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(fps),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    "-movflags",
    "+faststart",
    files.outPath,
  ];
}
